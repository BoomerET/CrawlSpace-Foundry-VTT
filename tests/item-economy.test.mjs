import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyPriceEntry,
  averageOf,
  cleanPrice,
  gearPrice,
  healingPrice,
  mundaneWeaponPrice,
  notForSale,
  priceKey,
  spellPrice,
  suggestPrice,
  tablePrice,
  tierForPrice,
  tierOf,
} from '../src/rules/item-economy.ts'

test('prices round down to clean steps', () => {
  assert.equal(cleanPrice(1), 1)
  assert.equal(cleanPrice(12.5), 12)
  assert.equal(cleanPrice(37), 35)
  assert.equal(cleanPrice(337.5), 330)
  assert.equal(cleanPrice(4550), 4500)
  assert.equal(cleanPrice(18999), 18500)
  assert.equal(cleanPrice(-4), 0)
})

test('gear is the tier base times power, clamped to ×0.5–×1.5', () => {
  assert.equal(gearPrice('Bronze'), 50)
  assert.equal(gearPrice('Silver', 1.2), 600)
  assert.equal(gearPrice('Gold', 0.6), 2100)
  assert.equal(gearPrice('Platinum', 3), 22500)
  assert.equal(gearPrice('Legendary', 0.1), 30000)
})

test('mundane weapons go by their largest die; crude ones are half', () => {
  assert.equal(mundaneWeaponPrice('1d8'), 40)
  assert.equal(mundaneWeaponPrice('2d6+1d4'), 25)
  assert.equal(mundaneWeaponPrice('1d6', true), 12)
  assert.equal(mundaneWeaponPrice(''), 5)
})

test('healing is 5 a slot plus injury cures', () => {
  assert.equal(healingPrice(5), 25)
  assert.equal(healingPrice(7, 'minor'), 135)
  assert.equal(healingPrice(9, 'all'), 2045)
  assert.equal(averageOf('2d6'), 7)
  assert.equal(averageOf('6'), 6)
  assert.equal(averageOf('1d4+2'), 4)
})

test('spells: 250 × Rank² for a book, a tenth for a scroll, by kind', () => {
  assert.equal(spellPrice(1), 25)
  assert.equal(spellPrice(3, 'attack'), 330)
  assert.equal(spellPrice(2, 'utility', true), 1000)
  assert.equal(spellPrice(15, 'utility', true), 56000)
})

test('crafting tables are 1,000 × tier²', () => {
  assert.equal(tablePrice(1), 1000)
  assert.equal(tablePrice(3), 9000)
})

test('boxes, Celestial, Unique and tagged items are not for sale', () => {
  assert.equal(notForSale({ type: 'lootBox' }), true)
  assert.equal(notForSale({ type: 'equipment', rarity: 'celestial' }), true)
  assert.equal(notForSale({ type: 'equipment', rarity: 'unique' }), true)
  assert.equal(notForSale({ type: 'loot', tags: ['Cursed'] }), true)
  assert.equal(notForSale({ type: 'equipment', rarity: 'rare' }), false)
  const nfs = suggestPrice({ type: 'equipment', name: 'Beret', rarity: 'celestial' })
  assert.equal(nfs.nfs, true)
  assert.equal(nfs.price, 0)
})

test('suggestions pick the right rule from the item', () => {
  assert.equal(suggestPrice({ type: 'weapon', name: 'Longsword', damageFormula: '1d8' }).price, 40)
  assert.equal(suggestPrice({ type: 'weapon', name: 'Club', damageFormula: '1d6' }).basis, 'MundaneCrude')
  assert.equal(suggestPrice({ type: 'weapon', name: 'Shotgun', damageFormula: '2d8' }).price, 200)
  assert.equal(suggestPrice({ type: 'weapon', name: 'Flame Sword', rarity: 'rare', bonusCount: 2 }).price, 4200)
  assert.equal(suggestPrice({ type: 'equipment', name: 'Ring', rarity: 'uncommon' }).price, 500)
  assert.equal(suggestPrice({ type: 'equipment', name: 'Hat', tier: 'Platinum' }).price, 15000)
  assert.equal(suggestPrice({ type: 'consumable', name: 'Healing Potion', healingFormula: '5' }).price, 25)
  assert.equal(suggestPrice({ type: 'consumable', name: 'Mana Potion', manaRestore: 'full' }).price, 50)
  assert.equal(suggestPrice({ type: 'consumable', name: '+2 Skill Potion' }).price, 3500)
  assert.equal(suggestPrice({ type: 'consumable', name: 'Spell Scroll', consumableType: 'scroll', spell: { name: 'Fireball', rank: 3 }, spellKind: 'attack' }).price, 330)
  assert.equal(suggestPrice({ type: 'consumable', name: 'Magic Tome', spell: { name: 'Blink', rank: 2, learn: true } }).price, 1000)
  assert.equal(suggestPrice({ type: 'consumable', name: 'Scroll of Upgrade', consumableType: 'scroll' }).price, 3500)
  assert.equal(suggestPrice({ type: 'consumable', name: 'Dynamite', consumableType: 'explosives', rarity: 'uncommon' }).price, 150)
  assert.equal(suggestPrice({ type: 'consumable', name: 'Scratcher', reusable: true, rarity: 'epic' }).price, 6000)
  assert.equal(suggestPrice({ type: 'ammunition', name: 'Bullets', ammoType: 'Bullet' }).price, 2)
  assert.equal(suggestPrice({ type: 'craftingTable', name: 'Forge', tableTier: 2 }).price, 4000)
  assert.equal(suggestPrice({ type: 'loot', name: 'Odd thing' }).basis, 'Unknown')
  assert.equal(suggestPrice({ type: 'material', name: 'Misc. Junk', rarity: 'common' }).basis, 'Unknown')
})

test('a priced value reads as the tier of its price band', () => {
  assert.equal(tierForPrice(50), 'Bronze')
  assert.equal(tierForPrice(600), 'Silver')
  assert.equal(tierForPrice(15000), 'Platinum')
  assert.equal(tierForPrice(1e6), 'Legendary')
  assert.equal(tierOf('Epic'), 'Platinum')
})

test('a price list entry sets value, blank rarity and the NFS tag', () => {
  const priced = applyPriceEntry({ system: { rarity: '', tags: [] } }, { price: 499.9, tier: 'Silver' })
  assert.equal(priced.system.goldValue, 499)
  assert.equal(priced.system.rarity, 'uncommon')
  const kept = applyPriceEntry({ system: { rarity: 'rare' } }, { price: 10, tier: 'Bronze' })
  assert.equal(kept.system.rarity, 'rare')
  const nfs = applyPriceEntry({ system: { goldValue: 5, tags: ['junk'] } }, { nfs: true, tier: 'Unique' })
  assert.deepEqual(nfs.system.tags, ['junk', 'nfs'])
  assert.equal(nfs.system.goldValue, 0)
  assert.equal(priceKey('Bernie’s  Boots '), "bernie's boots")
})

test('Determine Value reads tiers from the price bands when items are priced', async () => {
  const { likelyTier } = await import('../src/rules/item-value.ts')
  assert.equal(likelyTier({ system: { goldValue: 50 } }), 'Silver')
  assert.equal(likelyTier({ system: { goldValue: 50 } }, true), 'Bronze')
  assert.equal(likelyTier({ system: { goldValue: 15000 } }, true), 'Platinum')
  assert.equal(likelyTier({ system: { goldValue: 50, rarity: 'rare' } }, true), 'Gold')
  assert.equal(likelyTier({ system: { rarity: 'celestial' } }), 'Celestial')
})

test('a compendium build prices from the list first, then by rules it can trust', async () => {
  const { priceDocuments } = await import('../src/rules/item-economy.ts')
  const docs = [
    { name: 'Misc. Junk', type: 'material', system: { rarity: 'common' } },
    { name: 'Longsword', type: 'weapon', system: { damage: { formula: '1d8' } } },
    { name: 'Odd Ring', type: 'equipment', system: {} },
    { name: 'Gold Ring', type: 'equipment', system: { rarity: 'rare' } },
    { name: 'Set Price', type: 'equipment', system: { rarity: 'rare', goldValue: 7 } },
    { name: 'Fire Scroll', type: 'consumable', system: { consumableType: 'scroll', spell: { name: 'Fireball', rank: 2 } } },
    { name: 'A Spell', type: 'spell', system: {} },
  ]
  const result = priceDocuments(docs, { 'misc. junk': { price: 1 }, Nowhere: { price: 5 } }, ['Fireball'])
  assert.deepEqual(docs.map((doc) => doc.system.goldValue), [1, 40, undefined, 3500, 7, 150, undefined])
  assert.deepEqual(result, { listed: 1, ruled: 3, missing: ['nowhere'] })
})
