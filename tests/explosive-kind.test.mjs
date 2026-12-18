import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isExplosive, isExplosiveKind } from '../src/rules/explosives.ts'

test('explosive kinds in any wording', () => {
  for (const kind of ['explosives', 'Explosive', 'Bomb', 'grenade', 'Goblin bomb']) assert.equal(isExplosiveKind(kind), true, kind)
  for (const kind of ['other', 'potion', '', undefined]) assert.equal(isExplosiveKind(kind), false, String(kind))
  assert.equal(isExplosive({ type: 'consumable', name: 'Dynamite', system: { consumableType: 'Explosive' } }), true)
  assert.equal(isExplosive({ type: 'weapon', name: 'Bomb', system: { consumableType: 'explosives' } }), false)
})
