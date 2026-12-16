import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attackAtRange, coverApplies, edgeDistance, spellAtRange, withinReach } from '../src/rules/proximity.ts'

test('melee spells are not ranged; ranged spells are', () => {
  for (const range of ['Melee', 'Touch', 'Self', '5 ft', '5 feet', '5 ft Burst', '', null]) assert.equal(spellAtRange(range), false, String(range))
  for (const range of ['30 feet', '30 ft', '100 ft', 'Line of Sight', '20 ft Cone', '50 ft Burst', '10 ft']) assert.equal(spellAtRange(range), true, String(range))
})

test('what is made at range: ranged weapons and ranged spells, not magic melee weapons', () => {
  assert.equal(attackAtRange({ ranged: true }), true)
  assert.equal(attackAtRange({ ranged: false }), false)
  assert.equal(attackAtRange({ ranged: false, spell: true, spellRange: 'Melee' }), false)
  assert.equal(attackAtRange({ ranged: false, spell: true, spellRange: '30 feet' }), true)
  // A magic weapon swung in melee has no spell Range.
  assert.equal(attackAtRange({ ranged: false, spell: false, spellRange: '30 feet' }), false)
})

test('melee reach is 5 ft edge to edge', () => {
  assert.equal(withinReach(edgeDistance(5, 1, 1, 5)), true)
  assert.equal(withinReach(edgeDistance(10, 1, 1, 5)), false)
  // A Large (2x2) token measures from its edge: next to it, centres are 7.5 ft apart.
  assert.equal(withinReach(edgeDistance(10, 2, 1, 5)), false)
  assert.equal(withinReach(edgeDistance(7.5, 2, 1, 5)), true)
})

test('Cover counts only beyond melee reach', () => {
  assert.equal(coverApplies(false, [false]), false)
  assert.equal(coverApplies(true, []), true)
  assert.equal(coverApplies(true, [true]), false)
  assert.equal(coverApplies(true, [true, false]), true)
})
