import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BOX_CONTENT_TYPES, fitsInBox, keepsRecord, stacksFromBox } from '../src/rules/box-contents.ts'
import { LOOT_TYPES } from '../src/rules/looting.ts'

test('every item type a crawler carries fits in a loot box', () => {
  for (const type of ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'material', 'craftingTable', 'lootBox']) assert.equal(fitsInBox(type), true, type)
  // The same types a body's inventory can be looted for.
  assert.deepEqual([...BOX_CONTENT_TYPES].sort(), [...LOOT_TYPES].sort())
})

test('skills, spells and the like stay out of boxes', () => {
  for (const type of ['skill', 'spell', 'ability', 'class', 'race', 'achievement', 'condition', 'trap', 'gearSet', 'spaceUpgrade', undefined]) assert.equal(fitsInBox(type), false, String(type))
})

test('crafting materials, tables and boxes keep their own Foundry data', () => {
  for (const type of ['material', 'craftingTable', 'lootBox']) assert.equal(keepsRecord(type), false, type)
  for (const type of ['weapon', 'equipment', 'consumable', 'tattoo', 'loot']) assert.equal(keepsRecord(type), true, type)
})

test('a box out of a box never merges into another box', () => {
  assert.equal(stacksFromBox('lootBox'), false)
  assert.equal(stacksFromBox('material'), true)
})
