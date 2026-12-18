import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extendRange, rangeAt, rangeBonus } from '../src/rules/rank-values.ts'

test('extendRange adds feet to a range that starts with a distance', () => {
  assert.equal(extendRange('60 ft', 30), '90 ft')
  assert.equal(extendRange('60 feet', 30), '90 feet')
  assert.equal(extendRange("60'", 15), "75'")
  assert.equal(extendRange('60', 30), '90')
  assert.equal(extendRange('60 ft / 120 ft', 30), '90 ft / 120 ft')
  assert.equal(extendRange('60 ft', -100), '0 ft')
  assert.equal(extendRange('60 ft', 0), '60 ft')
})

test('extendRange leaves Touch, Self, Melee, blank and areas alone', () => {
  for (const range of ['Touch', 'Self', 'Melee', 'Sight', '', 'Self (30-foot cone)', '10x10 square']) assert.equal(extendRange(range, 30), range)
})

test('rangeBonus adds the named bonus and All', () => {
  const bonuses = { fireball: 30, all: 10 }
  assert.equal(rangeBonus(bonuses, 'Fireball'), 40)
  assert.equal(rangeBonus(bonuses, 'Magic Missile'), 10)
  assert.equal(rangeBonus(undefined, 'Fireball'), 0)
})

test('rangeAt uses the highest Rank upgrade reached, then adds Range rules', () => {
  const system = { range: '60 ft', upgrades: { rank5Range: '', rank10Range: '90 ft', rank15Range: '120 ft' } }
  assert.equal(rangeAt(system, 4, {}, 'Bolt'), '60 ft')
  assert.equal(rangeAt(system, 7, {}, 'Bolt'), '60 ft')
  assert.equal(rangeAt(system, 10, {}, 'Bolt'), '90 ft')
  assert.equal(rangeAt(system, 15, { bolt: 30 }, 'Bolt'), '150 ft')
  assert.equal(rangeAt({ range: 'Touch', upgrades: { rank5Range: '30 ft' } }, 5, { all: 10 }, 'Grab'), '40 ft')
})
