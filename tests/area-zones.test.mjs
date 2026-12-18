import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zoneAffects, zoneIncludes, nextApplyState } from '../src/rules/area-zones.ts'

test('an effect set to In area works on whom it says', () => {
  assert.equal(zoneAffects({ transfer: false, flags: { crawlspace: { inArea: { affects: 'hostile' } } } }), 'hostile')
  assert.equal(zoneAffects({ transfer: false, flags: { crawlspace: { inArea: {} } } }), 'all')
})
test('self effects and plain target conditions are not area effects', () => {
  assert.equal(zoneAffects({ transfer: true, flags: { crawlspace: { inArea: { affects: 'all' } } } }), null)
  assert.equal(zoneAffects({ transfer: false }, 'Fireball'), null)
})
test('Confusing Fog covers friendly tokens by default, unless switched back to on target', () => {
  assert.equal(zoneAffects({ transfer: false }, 'Confusing Fog'), 'friendly')
  assert.equal(zoneAffects({ transfer: false, flags: { crawlspace: { inArea: false } } }, 'Confusing Fog'), null)
})
test('dispositions', () => {
  assert.ok(zoneIncludes('friendly', 1) && !zoneIncludes('friendly', -1))
  assert.ok(zoneIncludes('hostile', -1) && zoneIncludes('hostile', -2) && !zoneIncludes('hostile', 0))
  assert.ok(zoneIncludes('neutral', 0) && !zoneIncludes('neutral', 1))
  assert.ok([1, 0, -1, -2].every((d) => zoneIncludes('all', d)))
})
test('the Applies tag cycles self, target, area', () => {
  assert.equal(nextApplyState({ transfer: true, affects: null }), 'target')
  assert.equal(nextApplyState({ transfer: false, affects: null }), 'area')
  assert.equal(nextApplyState({ transfer: false, affects: 'all' }), 'self')
})
