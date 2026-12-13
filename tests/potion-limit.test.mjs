import { test } from 'node:test'
import assert from 'node:assert/strict'
import { overPotionLimit, potionCounts, potionKindFromName, potionLimitKind } from '../src/rules/potion-limit.ts'

const potion = (name, potionLimit = 'auto') => ({ type: 'consumable', name, system: { potionLimit } })

test('skill potions are known by their names, database and generated', () => {
  for (const name of ['+1 Skill Potion', '+5 Skill Potion', 'Skill Rank Potion Max', 'Skill Rank Potion +2', 'Maximum Skill Potion', 'Potion of +3 Skill', 'Potion of +2 Lockpicking', 'Potion of Maximum Intimidation'])
    assert.equal(potionKindFromName(name), 'skill', name)
})

test('stat potions are known by a stat in the name', () => {
  for (const name of ['Strength Potion', 'Potion of +1 DEX', 'Potion of +2 Constitution', 'Elixir of Charisma', 'Intelligence Potion', 'potion of +1 str'])
    assert.equal(potionKindFromName(name), 'stat', name)
})

test('other potions, and Earth Hobby Potions, count toward neither', () => {
  for (const name of ['Healing Potion', 'Mana Potion', 'Good Mana Refill Potion', 'Heal Pet Potion', 'Potion of Reptile Repose', 'Earth Hobby Potion', 'Antidote', 'Iron Skin Potion'])
    assert.equal(potionKindFromName(name), null, name)
})

test("the item's own field wins over its name, except that Earth Hobby Potions never count", () => {
  assert.equal(potionLimitKind(potion('Strange Brew', 'stat')), 'stat')
  assert.equal(potionLimitKind(potion('Strange Brew', 'skill')), 'skill')
  assert.equal(potionLimitKind(potion('+1 Skill Potion', 'none')), null)
  assert.equal(potionLimitKind(potion('+1 Skill Potion')), 'skill')
  assert.equal(potionLimitKind(potion('Earth Hobby Potion', 'skill')), null)
  // Only consumables are drunk.
  assert.equal(potionLimitKind({ type: 'loot', name: '+1 Skill Potion', system: {} }), null)
})

test('two of each kind; the third goes past the limit', () => {
  assert.deepEqual(potionCounts(undefined), { skill: 0, stat: 0 })
  assert.deepEqual(potionCounts({ skill: '2', stat: -1.5 }), { skill: 2, stat: 0 })
  assert.equal(overPotionLimit({ skill: 1, stat: 0 }, 'skill'), false)
  assert.equal(overPotionLimit({ skill: 2, stat: 0 }, 'skill'), true)
  assert.equal(overPotionLimit({ skill: 2, stat: 0 }, 'stat'), false)
})
