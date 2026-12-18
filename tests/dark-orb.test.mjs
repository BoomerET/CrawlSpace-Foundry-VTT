import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actorOrb, orbLight } from '../src/rules/light-orb.ts'

const rule = (key, bright, dim, range = 0) => ({ type: 'crawlspace.special', key, value: JSON.stringify({ target: String(bright), dimFeet: String(dim), value: String(range) }) })
const actor = (...changes) => ({ appliedEffects: changes.map((change) => ({ system: { changes: [change] } })) })

test('a Dark rule gives a darkness orb', () => {
  const orb = actorOrb(actor(rule('darkOrb', 10, 20, 30)))
  assert.deepEqual(orb, { bright: 10, dim: 20, range: 30, dark: true })
  assert.equal(orbLight(orb).negative, true)
})

test('darkness wins over a wider light', () => {
  assert.equal(actorOrb(actor(rule('lightOrb', 40, 80), rule('darkOrb', 5, 10))).dark, true)
  assert.equal(actorOrb(actor(rule('darkOrb', 5, 10), rule('lightOrb', 40, 80))).dark, true)
})

test('light alone stays light, the widest wins', () => {
  const orb = actorOrb(actor(rule('lightOrb', 20, 40), rule('lightOrb', 30, 60)))
  assert.deepEqual(orb, { bright: 30, dim: 60, range: 0, dark: false })
  assert.equal(orbLight(orb).negative, false)
})
