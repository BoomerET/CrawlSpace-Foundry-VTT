import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BOX_CONTENT_TYPES, addedQuantity, enteredQuantity, fitsInBox, isRolledQuantity, keepsRecord, openedQuantity, openingGold, stacksFromBox, tierGoldFormula } from '../src/rules/box-contents.ts'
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

test('Gold rolled at opening replaces the sealed Gold, rounded down', () => {
  assert.equal(openingGold(40, false, () => 999), 40)
  assert.equal(openingGold('12.9', false, () => 999), 12)
  assert.equal(openingGold(40, true, () => 17.8), 17)
  assert.equal(openingGold(40, true, () => -5), 0)
  assert.equal(openingGold(undefined, false, () => 3), 0)
})

test('a box whose Gold rolls when opened rolls its tier’s standard Gold, and none where Gold isn’t allowed', () => {
  const bronze = { dice: 1, sides: 10, multiplier: 1 }
  assert.equal(tierGoldFormula(bronze, true), '1d10')
  assert.equal(tierGoldFormula({ dice: 1, sides: 10, multiplier: 100 }, true), '1d10 * 100')
  assert.equal(tierGoldFormula({ dice: 2, sides: 6, multiplier: 1000 }, true), '2d6 * 1000')
  assert.equal(tierGoldFormula({ dice: 0, sides: 0, multiplier: 0 }, true), '')
  assert.equal(tierGoldFormula(bronze, false), '')
  assert.equal(tierGoldFormula(undefined, true), '')
})

// Foundry's Roll.validate stands in: dice, numbers and arithmetic.
const validate = (formula) => /^[\dd+\-*/() ]+$/i.test(formula) && /\d/.test(formula)

test('a sealed count is a plain number or a roll formula', () => {
  assert.equal(enteredQuantity('3', validate), '3')
  assert.equal(enteredQuantity(' 2.7 ', validate), '2')
  assert.equal(enteredQuantity('0', validate), '1')
  for (const formula of ['1d4', '2d6+1', '1d3*10']) assert.equal(enteredQuantity(formula, validate), formula)
  assert.equal(enteredQuantity(' 1d4 ', validate), '1d4')
  assert.equal(enteredQuantity('lots', validate), null)
  assert.equal(enteredQuantity('', validate), null)
  // Actor data has no place in a box's count.
  assert.equal(enteredQuantity('@level', () => true), null)
  assert.equal(isRolledQuantity('1d4'), true)
  assert.equal(isRolledQuantity('4'), false)
  assert.equal(isRolledQuantity(4), false)
  assert.equal(isRolledQuantity(undefined), false)
})

test('an opened box rolls formula counts, rounded down, at least 1', async () => {
  const rolled = []
  const roll = (value) => (formula) => (rolled.push(formula), value)
  assert.equal(await openedQuantity('2d6+1', roll(9)), 9)
  assert.equal(await openedQuantity('1d3*10', roll(14.9)), 14)
  // Whatever is put in a box gives at least 1.
  assert.equal(await openedQuantity('1d4-2', roll(-1)), 1)
  assert.equal(await openedQuantity('1d4-5', roll(0)), 1)
  assert.equal(await openedQuantity('1d2-1', roll(1.5)), 1)
  assert.equal(await openedQuantity('1d4', async () => 3), 3)
  assert.deepEqual(rolled, ['2d6+1', '1d3*10', '1d4-2', '1d4-5', '1d2-1'])
  // Plain counts, as old boxes hold them, aren't rolled.
  const never = () => assert.fail('a plain count was rolled')
  assert.equal(await openedQuantity('3', never), 3)
  assert.equal(await openedQuantity(5, never), 5)
  assert.equal(await openedQuantity(undefined, never), 1)
  assert.equal(await openedQuantity('0', never), 1)
})

test('dropping more of an item adds to its count, or onto its formula', () => {
  assert.equal(addedQuantity('2', 3), '5')
  assert.equal(addedQuantity(undefined, 1), '2')
  assert.equal(addedQuantity('1d4', 2), '1d4+2')
})
