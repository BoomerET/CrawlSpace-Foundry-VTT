import test from 'node:test'
import assert from 'node:assert/strict'
import { editGrindingHours, normalizeGrinding } from '../src/rules/grinding.ts'

const limits = { dayHours: 30, skillLimits: { a: 4, b: 0 } }
const state = normalizeGrinding({ day: 3, hoursToday: 7, productiveToday: 6, bonusToday: 2, levelHours: 5, skillHours: { a: 2 }, attempted: { a: 3 } })

test('a hand edit sets level, today and skill hours, as whole numbers', () => {
  const next = editGrindingHours(state, { levelHours: '9', hoursToday: 8.7, skillHours: { a: 3, b: 1 } }, limits)
  assert.equal(next.levelHours, 9)
  assert.equal(next.hoursToday, 8)
  assert.deepEqual(next.skillHours, { a: 3, b: 1 })
  // The day and its checks stay.
  assert.equal(next.day, 3)
  assert.deepEqual(next.attempted, { a: 3 })
})

test('a hand edit stays within the day, the skill rank, and zero', () => {
  const next = editGrindingHours(state, { levelHours: -4, hoursToday: 99, skillHours: { a: 12, b: 5 } }, limits)
  assert.equal(next.levelHours, 0)
  assert.equal(next.hoursToday, 30)
  // A skill banks at most its rank; one hour at Rank 0.
  assert.deepEqual(next.skillHours, { a: 4, b: 1 })
})

test('blank or missing fields keep their value; fewer hours today trim the productive and bonus hours', () => {
  const kept = editGrindingHours(state, { levelHours: '', skillHours: { a: 'x' } }, limits)
  assert.equal(kept.levelHours, 5)
  assert.equal(kept.hoursToday, 7)
  assert.deepEqual(kept.skillHours, { a: 2 })
  const fewer = editGrindingHours(state, { hoursToday: 3 }, limits)
  assert.equal(fewer.productiveToday, 3)
  assert.equal(fewer.bonusToday, 0)
})
