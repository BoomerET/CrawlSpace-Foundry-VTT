import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { BOX_CONTENT_TYPES, addedQuantity, enteredQuantity, fitsInBox, isRolledQuantity, keepsRecord, openedQuantity, openingGold, planGold, stacksFromBox } from '../src/rules/box-contents.ts'
import { LOOT_TYPES } from '../src/rules/looting.ts'

// The loot tables use the shared loot data's extensionless imports: bundled for Node, as loot-tables.test.mjs does.
const dir = mkdtempSync(join(tmpdir(), 'crawl-box-contents-'))
const outfile = join(dir, 'loot-tables.mjs')
buildSync({ entryPoints: ['src/rules/loot-tables.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' })
const { planCell } = await import(pathToFileURL(outfile).href)
rmSync(dir, { recursive: true, force: true })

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

test('only a plan’s gold rewards count toward Gold rolled at opening', () => {
  const plan = { draws: [{ entry: { kind: 'gold' }, count: 30 }, { entry: { kind: 'item' }, count: 4 }, { entry: { kind: 'reward' }, count: 1 }, { entry: { kind: 'gold' }, count: 5 }] }
  assert.equal(planGold(plan), 35)
  assert.equal(planGold({ draws: [] }), 0)
})

test('the Default box’s tier gold is what a box rolls at opening, and none where gold isn’t allowed', () => {
  const cell = { fixed: [{ id: 'default-gold', kind: 'gold', weight: 1, quantity: 'tier' }, { id: 'items', kind: 'generated', weight: 1, quantity: '3' }], entries: [] }
  const options = (goldAllowed) => ({ key: 'Adventurer|Bronze', goldAllowed, tierGold: () => 42, lookup: () => null })
  assert.equal(planGold(planCell(cell, options(true))), 42)
  assert.equal(planGold(planCell(cell, options(false))), 0)
  assert.equal(planGold(planCell(cell, { ...options(true), settings: { generosity: 1.5 } })), 63)
  assert.equal(planGold(planCell(cell, { ...options(true), settings: { gold: false } })), 0)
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
