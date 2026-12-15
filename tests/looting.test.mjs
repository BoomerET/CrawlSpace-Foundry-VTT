import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanLootState, isLootType, lootClosed, lootCombatEnded, lootOpened, lootSeconds, lootTurn, mayLoot, newLootState, takeCount } from '../src/rules/looting.ts'

const ON = { firstPick: true, seconds: 60 }
const OFF = { firstPick: false, seconds: 60 }
const KILLER = 'Actor.carl'
const OTHER = 'Actor.donut'
const T0 = 1_000_000

test('a body with a killer is the killer’s alone until the wait runs out', () => {
  const state = newLootState(KILLER, T0)
  assert.deepEqual(lootTurn(state, ON, T0), { open: 'killer', killer: KILLER, secondsLeft: 60 })
  assert.deepEqual(lootTurn(state, ON, T0 + 59_999), { open: 'killer', killer: KILLER, secondsLeft: 1 })
  assert.deepEqual(lootTurn(state, ON, T0 + 60_000), { open: 'all' })
  assert.equal(mayLoot(state, ON, T0 + 1000, KILLER), true)
  assert.equal(mayLoot(state, ON, T0 + 1000, OTHER), false)
  assert.equal(mayLoot(state, ON, T0 + 61_000, OTHER), true)
})

test('the wait follows the setting', () => {
  const state = newLootState(KILLER, T0)
  assert.equal(mayLoot(state, { firstPick: true, seconds: 10 }, T0 + 10_000, OTHER), true)
  assert.equal(mayLoot(state, { firstPick: true, seconds: 120 }, T0 + 100_000, OTHER), false)
  // A wait of 0 lets everyone in at once.
  assert.equal(mayLoot(state, { firstPick: true, seconds: 0 }, T0, OTHER), true)
})

test('with the rule off, or no killer, anyone may loot at once', () => {
  assert.equal(mayLoot(newLootState(KILLER, T0), OFF, T0, OTHER), true)
  // The GM placed it dead, or killed it by hand: no state, or no killer.
  assert.equal(mayLoot(null, ON, T0, OTHER), true)
  assert.equal(mayLoot(newLootState('', T0), ON, T0, OTHER), true)
  assert.equal(mayLoot(newLootState(undefined, T0), ON, T0, OTHER), true)
})

test('a GM may always loot', () => {
  assert.equal(mayLoot(newLootState(KILLER, T0), ON, T0, '', true), true)
})

test('the killer opening the window stops the wait; closing it opens the body to everyone', () => {
  const state = newLootState(KILLER, T0)
  assert.equal(lootOpened(state, ON, T0 + 5000, OTHER, 'u2'), null)
  const opened = lootOpened(state, ON, T0 + 5000, KILLER, 'u1')
  assert.deepEqual(opened, { killer: KILLER, diedAt: T0, openedBy: 'u1' })
  // Long past the wait, still theirs while the window is open.
  assert.deepEqual(lootTurn(opened, ON, T0 + 600_000), { open: 'killer', killer: KILLER, secondsLeft: null })
  assert.equal(mayLoot(opened, ON, T0 + 600_000, OTHER), false)
  // A second window does not take it over.
  assert.equal(lootOpened(opened, ON, T0 + 6000, KILLER, 'u3'), null)
  // Only the user who opened it ends the turn.
  assert.equal(lootClosed(opened, 'u2'), null)
  const closed = lootClosed(opened, 'u1')
  assert.deepEqual(closed, { killer: KILLER, diedAt: T0, done: true })
  assert.equal(mayLoot(closed, ON, T0 + 7000, OTHER), true)
  assert.equal(lootClosed(closed, 'u1'), null)
})

test('opening it after the wait ran out changes nothing', () => {
  const state = newLootState(KILLER, T0)
  assert.equal(lootOpened(state, ON, T0 + 61_000, KILLER, 'u1'), null)
  assert.equal(lootOpened(state, OFF, T0, KILLER, 'u1'), null)
})

test('the wait setting is whole seconds between 0 and an hour', () => {
  assert.equal(lootSeconds(undefined), 60)
  assert.equal(lootSeconds(''), 60)
  assert.equal(lootSeconds('abc'), 60)
  assert.equal(lootSeconds(45.9), 45)
  assert.equal(lootSeconds(-3), 0)
  assert.equal(lootSeconds(99999), 3600)
})

test('saved states are cleaned', () => {
  assert.equal(cleanLootState(null), null)
  assert.equal(cleanLootState({ killer: KILLER }), null)
  assert.deepEqual(cleanLootState({ killer: 5, diedAt: '12.7', openedBy: '', done: 0 }), { killer: '', diedAt: 12 })
  assert.deepEqual(cleanLootState({ killer: KILLER, diedAt: 3, openedBy: 'u1', done: true }), { killer: KILLER, diedAt: 3, openedBy: 'u1', done: true })
})

test('only inventory can be looted', () => {
  for (const type of ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'lootBox', 'material', 'craftingTable']) assert.equal(isLootType(type), true, type)
  for (const type of ['spell', 'skill', 'class', 'race', 'ability', 'achievement', 'condition', undefined]) assert.equal(isLootType(type), false, String(type))
})

test('takes at least one and at most the stack', () => {
  assert.equal(takeCount(undefined, 5), 5)
  assert.equal(takeCount(2, 5), 2)
  assert.equal(takeCount(9, 5), 5)
  assert.equal(takeCount(0, 5), 5)
  assert.equal(takeCount(2.8, 5), 2)
  assert.equal(takeCount(3, undefined), 1)
})

test('a body that died in a fight is the killer’s until the fight ends, then the wait starts', () => {
  const state = newLootState(KILLER, T0, 'combat1')
  assert.deepEqual(state, { killer: KILLER, diedAt: T0, combat: 'combat1' })
  // Long into the fight, still the killer's alone.
  assert.deepEqual(lootTurn(state, ON, T0 + 600_000), { open: 'killer', killer: KILLER, secondsLeft: null, afterCombat: true })
  assert.equal(mayLoot(state, ON, T0 + 600_000, KILLER), true)
  assert.equal(mayLoot(state, ON, T0 + 600_000, OTHER), false)
  // Another combat ending changes nothing.
  assert.equal(lootCombatEnded(state, 'combat2', T0 + 600_000), null)
  const ended = lootCombatEnded(state, 'combat1', T0 + 600_000)
  assert.deepEqual(ended, { killer: KILLER, diedAt: T0 + 600_000 })
  assert.deepEqual(lootTurn(ended, ON, T0 + 630_000), { open: 'killer', killer: KILLER, secondsLeft: 30 })
  assert.equal(mayLoot(ended, ON, T0 + 660_000, OTHER), true)
  assert.equal(lootCombatEnded(ended, 'combat1', T0), null)
  // The killer may still open it during the fight, and closing it opens the body to everyone.
  const opened = lootOpened(state, ON, T0 + 1000, KILLER, 'u1')
  assert.deepEqual(opened, { killer: KILLER, diedAt: T0, combat: 'combat1', openedBy: 'u1' })
  assert.equal(mayLoot(lootClosed(opened, 'u1'), ON, T0 + 2000, OTHER), true)
  // With the rule off, or no killer, the fight doesn't matter.
  assert.equal(mayLoot(state, OFF, T0, OTHER), true)
  assert.equal(mayLoot(newLootState('', T0, 'combat1'), ON, T0, OTHER), true)
  assert.deepEqual(cleanLootState({ killer: KILLER, diedAt: 5, combat: 'c' }), { killer: KILLER, diedAt: 5, combat: 'c' })
})
