import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MOB_GOLD_DICE, averageDice, mobDeathLoot, mobGoldDice, rollDice, setGold } from '../src/rules/mob-loot.ts'

test('gold dice by floor: none on 1, then the table', () => {
  assert.equal(mobGoldDice(1), '')
  assert.equal(mobGoldDice(0), '')
  assert.equal(mobGoldDice(undefined), '')
  assert.equal(mobGoldDice(2), '1d6')
  assert.equal(mobGoldDice(3), '2d4')
  assert.equal(mobGoldDice(4), '2d6')
  assert.equal(mobGoldDice(5), '2d8')
  assert.equal(mobGoldDice(8), '3d10')
  assert.equal(mobGoldDice(18), '9d12')
  assert.equal(mobGoldDice(25), '9d12')
  assert.equal(mobGoldDice('7.9'), '2d12')
})

test('every floor from 2 to 18 averages more gold than the one before', () => {
  let last = 0
  for (let floor = 2; floor <= 18; floor++) {
    const average = averageDice(MOB_GOLD_DICE[floor])
    assert.ok(average > last, `floor ${floor}: ${average} > ${last}`)
    last = average
  }
})

test('dice roll between their least and most', () => {
  assert.equal(rollDice('3d6', () => 0), 3)
  assert.equal(rollDice('3d6', () => 0.9999), 18)
  assert.equal(rollDice('', () => 0.5), 0)
  assert.equal(rollDice('junk', () => 0.5), 0)
  for (let i = 0; i < 200; i++) {
    const value = rollDice('2d4')
    assert.ok(value >= 2 && value <= 8)
  }
})

test('a gold amount set on the sheet stands; blank rolls', () => {
  assert.equal(setGold(null), null)
  assert.equal(setGold(undefined), null)
  assert.equal(setGold(''), null)
  assert.equal(setGold(0), 0)
  assert.equal(setGold(12.7), 12)
  assert.equal(setGold(-4), 0)
})

test('a death rolls junk, and gold unless the GM set it, once', () => {
  const max = () => 0.9999
  assert.deepEqual(mobDeathLoot({ floor: 4, gold: null, rolled: false }, max), { gold: 12, goldRolled: true, junk: 6 })
  assert.deepEqual(mobDeathLoot({ floor: 4, gold: 30, rolled: false }, max), { gold: 30, goldRolled: false, junk: 6 })
  assert.deepEqual(mobDeathLoot({ floor: 1, gold: null, rolled: false }, () => 0), { gold: 0, goldRolled: true, junk: 1 })
  assert.equal(mobDeathLoot({ floor: 4, gold: null, rolled: true }, max), null)
})
