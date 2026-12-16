import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attackAtRange, coverApplies, edgeDistance, spellAtRange, withinReach } from '../src/rules/proximity.ts'

test('melee spells are not ranged; ranged spells are', () => {
  for (const range of ['Melee', 'Touch', 'Self', '5 ft', '5 feet', '5 ft Burst', '', null]) assert.equal(spellAtRange(range), false, String(range))
  for (const range of ['30 feet', '30 ft', '100 ft', 'Line of Sight', '10 ft', '80 ft Blast']) assert.equal(spellAtRange(range), true, String(range))
})

test('areas from the caster are not at range; areas thrown at a point are', () => {
  for (const range of ['20 ft Cone', '50 ft Burst', '30 ft Line', '15 ft Emanation', 'Self (10 ft radius around you)', '10 ft Aura']) assert.equal(spellAtRange(range), false, range)
  // Read from the spell's area when its Range is only a distance.
  assert.equal(spellAtRange('30 ft', [{ type: 'cone' }]), false)
  assert.equal(spellAtRange('60 ft', [{ type: 'ray' }]), false)
  assert.equal(spellAtRange('30 ft', [{ type: 'circle', aura: { kind: 'aura' } }]), false)
  // A Fireball: a circle placed where it lands, or at the end of its line.
  assert.equal(spellAtRange('80 ft', [{ type: 'circle' }]), true)
  assert.equal(spellAtRange('80 ft', [{ type: 'ray' }, { type: 'circle', atEnd: true }]), false)
  assert.equal(spellAtRange('80 ft', [{ type: 'cone', atEnd: true }]), true)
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
