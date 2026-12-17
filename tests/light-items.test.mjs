import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LIGHT_GEAR_TYPES, afterBurnOut, burnRemaining, burnSeconds, burnedSeconds, hasLightRule, litStartTime, pickLight } from '../src/rules/light-items.ts'

test('light gear is a carried item with a Light rule', () => {
  assert.equal(hasLightRule([{ type: 'crawlspace.special', key: 'lightOrb' }]), true)
  assert.equal(hasLightRule([{ type: 'crawlspace.special', key: 'shield' }]), false)
  assert.equal(hasLightRule(undefined), false)
  for (const type of ['equipment', 'weapon', 'consumable', 'loot']) assert.equal(LIGHT_GEAR_TYPES.has(type), true, type)
  for (const type of ['spell', 'skill', 'race']) assert.equal(LIGHT_GEAR_TYPES.has(type), false, type)
})

test('only a light with a time limit burns', () => {
  assert.equal(burnSeconds(5), 5)
  assert.equal(burnSeconds(3600.9), 3600)
  assert.equal(burnSeconds(Infinity), null)
  assert.equal(burnSeconds(0), null)
  assert.equal(burnSeconds(undefined), null)
})

test('a lit torch counts down on the game clock', () => {
  const lit = litStartTime(1000, 0)
  assert.equal(burnRemaining({ total: 5, startTime: lit, now: 1000 }), 5)
  assert.equal(burnRemaining({ total: 5, startTime: lit, now: 1003 }), 2)
  assert.equal(burnRemaining({ total: 5, startTime: lit, now: 1005 }), 0)
  assert.equal(burnRemaining({ total: 5, startTime: lit, now: 2000 }), 0)
})

test('a torch put out keeps what it burned, and carries on from there when relit', () => {
  const burned = burnedSeconds({ total: 60, startTime: litStartTime(100, 0), now: 140 })
  assert.equal(burned, 40)
  // Unlit: no clock running, the burned seconds kept.
  assert.equal(burnRemaining({ total: 60, startTime: null, burned, now: 5000 }), 20)
  // Relit later: the start is backdated by what already burned.
  const relit = litStartTime(5000, burned)
  assert.equal(relit, 4960)
  assert.equal(burnRemaining({ total: 60, startTime: relit, now: 5010 }), 10)
  // Never more burned than it lasts.
  assert.equal(burnedSeconds({ total: 60, startTime: 0, now: 999 }), 60)
})

test('a burned-out torch uses up one of the stack, never the whole stack', () => {
  assert.deepEqual(afterBurnOut(5), { remove: false, quantity: 4 })
  assert.deepEqual(afterBurnOut(2), { remove: false, quantity: 1 })
  assert.deepEqual(afterBurnOut(1), { remove: true })
  assert.deepEqual(afterBurnOut(0), { remove: true })
})

test('the HUD button puts out a lit light, else lights a half-burned torch first', () => {
  const entry = (id, more = {}) => ({ id, lit: false, usable: true, burned: 0, burns: true, ...more })
  assert.deepEqual(pickLight([entry('a'), entry('b', { lit: true })]), { id: 'b', light: false })
  assert.deepEqual(pickLight([entry('a'), entry('b', { burned: 30 })]), { id: 'b', light: true })
  assert.deepEqual(pickLight([entry('lantern', { burns: false }), entry('torch')]), { id: 'torch', light: true })
  assert.deepEqual(pickLight([entry('broken', { usable: false })]), null)
  assert.equal(pickLight([]), null)
})
