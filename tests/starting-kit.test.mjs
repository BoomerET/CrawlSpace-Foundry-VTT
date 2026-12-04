import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STARTING_KIT, bareKitItem, wantsStartingKit } from '../src/rules/starting-kit.ts'

test('every new crawler starts with Unarmed Combat at Rank 3 and Heal on the hotlist', () => {
  assert.deepEqual(
    STARTING_KIT.map((entry) => [entry.type, entry.name, entry.rank, entry.hotlist]),
    [
      ['skill', 'Unarmed Combat', 3, false],
      ['spell', 'Heal', 1, true],
    ],
  )
})

test('only a crawler made blank gets the kit: not builder or imported crawlers, copies, compendium actors or mobs', () => {
  assert.equal(wantsStartingKit({ type: 'crawler', name: 'New' }), true)
  assert.equal(wantsStartingKit({ type: 'crawler', items: [] }), true)
  assert.equal(wantsStartingKit({ type: 'crawler', items: [{ name: 'Heal' }] }), false)
  assert.equal(wantsStartingKit({ type: 'crawler', _stats: { duplicateSource: 'Actor.abc' } }), false)
  assert.equal(wantsStartingKit({ type: 'crawler', _stats: { compendiumSource: 'Compendium.x.y.Actor.z' } }), false)
  assert.equal(wantsStartingKit({ type: 'mob' }), false)
})

test('with no compendium or world item, the kit falls back to bare named items with their Rank and no text', () => {
  assert.deepEqual(bareKitItem(STARTING_KIT[0]), { name: 'Unarmed Combat', type: 'skill', system: { rank: { value: 3 }, isUnarmed: true, isAttack: true } })
  assert.deepEqual(bareKitItem(STARTING_KIT[1]), { name: 'Heal', type: 'spell', system: { rank: { value: 1 } } })
})
