import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BROWSER_TABS,
  checkBucket,
  consumableKind,
  emptyState,
  entryMatches,
  filterEntries,
  groupOptions,
  numberBounds,
  parsePreset,
  tabFor,
  tabSpec,
  tagOptions,
  toEntry,
} from '../src/rules/compendium-browser.ts'

const pack = { id: 'crawlspace-content.items', label: 'Items' }
const item = (name, type, system = {}) => toEntry({ uuid: `Compendium.x.Item.${name}`, name, img: '', type, system }, 'Item', pack)
const state = (patch = {}) => ({ ...emptyState(), ...patch })

const sword = item('Longsword', 'weapon', { weaponType: 'melee', damage: { types: ['Slashing'], formula: '1d8' }, rarity: 'Common', goldValue: 40, tags: ['Blade', 'Steel'] })
const bow = item('Shortbow', 'weapon', { weaponType: 'ranged', twoHanded: true, damage: { types: ['Piercing'] }, rarity: 'Rare', goldValue: 120, tags: ['Wood'] })
const club = item('Club', 'weapon', { weaponType: 'melee', damage: { types: ['Bludgeoning'] }, goldValue: 0 })

test('every document type the browser lists has exactly one tab', () => {
  const seen = new Map()
  for (const tab of BROWSER_TABS) for (const type of tab.types) {
    assert.ok(!seen.has(`${tab.documentName}.${type}`), `${type} is on two tabs`)
    seen.set(`${tab.documentName}.${type}`, tab.id)
  }
  assert.equal(tabFor('Item', 'weapon'), 'items')
  assert.equal(tabFor('Item', 'ammunition'), 'items')
  assert.equal(tabFor('Item', 'equipment'), 'items')
  assert.equal(tabFor('Actor', 'mob'), 'bestiary')
  assert.equal(tabFor('Actor', 'companion'), 'companions')
  assert.equal(tabFor('ActiveEffect', 'base'), 'effects')
  assert.equal(tabFor('Item', 'condition'), 'effects')
  assert.equal(tabFor('Item', 'nonsense'), null)
  assert.equal(tabSpec('nope').id, BROWSER_TABS[0].id)
})

test('index entries flatten into filter values, numbers and row stats', () => {
  assert.deepEqual(sword.fields.weaponType, ['melee'])
  assert.deepEqual(sword.fields.damage, ['Slashing'])
  assert.deepEqual(sword.fields.hands, ['one'])
  assert.deepEqual(bow.fields.hands, ['two'])
  assert.equal(sword.numbers.price, 40)
  assert.equal(sword.badge, 'Common')
  assert.equal(sword.cols[0], '1d8')
  assert.ok(sword.search.includes('blade'))
  const hidden = toEntry({ uuid: 'u', name: 'Gem', type: 'loot', system: { goldValue: 500 } }, 'Item', pack, false)
  assert.equal(hidden.numbers.price, null, 'players who do not see values get no price')
})

test('skills and spells file their checks the way the sheet tables do', () => {
  assert.equal(checkBucket('Dex-Opposed'), 'Opposed')
  assert.equal(checkBucket('INT Opposed'), 'Opposed')
  assert.equal(checkBucket('attack'), 'Attack')
  assert.equal(checkBucket(''), 'Unopposed')
  assert.equal(checkBucket('Constant'), 'Other')
  const spell = item('Fireball', 'spell', { stat: 'int', checkType: 'Dex-Opposed', mana: '8', isAttack: true, actionKind: 'both', damage: { types: ['Fire'] } })
  assert.deepEqual(spell.fields.stat, ['INT'])
  assert.deepEqual(spell.fields.check, ['Opposed'])
  assert.deepEqual(spell.fields.use, ['attack', 'action', 'interrupt'])
  assert.equal(spell.numbers.mana, 8)
})

test('consumables are grouped like the inventory groups them', () => {
  assert.equal(consumableKind('Healing Potion'), 'potion')
  assert.equal(consumableKind('scroll'), 'scroll')
  assert.equal(consumableKind('Grenade'), 'explosives')
  assert.equal(consumableKind(''), 'other')
  assert.deepEqual(item('Arrow', 'ammunition', { ammoType: 'Arrow' }).fields.subtype, ['ammunition'])
})

test('mobs, companions and effects get their own fields', () => {
  const mob = toEntry({ uuid: 'm', name: 'Goblin', type: 'mob', system: { kind: 'boss', level: '7', floor: 3, size: 'Small', type: 'Humanoid', bossTier: 'Borough', elite: true } }, 'Actor', pack)
  assert.equal(mob.numbers.level, 7)
  assert.equal(mob.numbers.floor, 3)
  assert.deepEqual(mob.fields.kind, ['boss'])
  assert.deepEqual(mob.fields.bossTier, ['Borough'])
  assert.equal(mob.badge, 'Elite')
  const plain = toEntry({ uuid: 'p', name: 'Rat', type: 'mob', system: { kind: 'mob', bossTier: 'Neighborhood' } }, 'Actor', pack)
  assert.deepEqual(plain.fields.bossTier, [], 'a plain mob has no boss tier')
  const effect = toEntry({ uuid: 'e', name: 'Stunned', system: { conditionType: 'debuff' }, statuses: ['stun'] }, 'ActiveEffect', pack)
  assert.deepEqual(effect.fields.condition, ['debuff'])
  assert.deepEqual(effect.tags, ['stun'])
  const custom = toEntry({ uuid: 'c', name: 'Sticky', type: 'condition', system: { conditionType: 'buff', durationText: '1 minute' } }, 'Item', pack)
  assert.deepEqual(custom.fields.condition, ['buff'])
  assert.equal(custom.badge, 'buff')
  assert.equal(custom.cols[0], '1 minute')
})

test('checkbox groups are OR within a group and AND across groups', () => {
  const all = [sword, bow, club]
  assert.deepEqual(filterEntries(all, state({ values: { weaponType: ['melee'] } })).map((e) => e.name), ['Club', 'Longsword'])
  assert.deepEqual(filterEntries(all, state({ values: { damage: ['Slashing', 'Piercing'] } })).map((e) => e.name), ['Longsword', 'Shortbow'])
  assert.deepEqual(filterEntries(all, state({ values: { weaponType: ['melee'], damage: ['Piercing'] } })), [])
  assert.ok(entryMatches(sword, state({ values: { rarity: ['common'] } })), 'values match regardless of case')
  assert.ok(entryMatches(sword, state({ values: { weaponType: [] } })), 'an empty group filters nothing')
})

test('search matches every word, in the name or tags', () => {
  assert.ok(entryMatches(sword, state({ search: 'long' })))
  assert.ok(entryMatches(sword, state({ search: 'sword steel' })))
  assert.ok(!entryMatches(sword, state({ search: 'sword wood' })))
})

test('ranges keep entries inside them and drop entries without the number', () => {
  const all = [sword, bow, club, item('Sack', 'loot')]
  assert.deepEqual(filterEntries(all, state({ ranges: { price: { min: 10, max: 100 } } })).map((e) => e.name), ['Longsword'])
  assert.deepEqual(filterEntries(all, state({ ranges: { price: { min: null, max: 0 } } })).map((e) => e.name), ['Club'])
  assert.equal(filterEntries(all, state({ ranges: { price: { min: null, max: null } } })).length, 4)
  assert.deepEqual(numberBounds(all, 'price'), { min: 0, max: 120 })
})

test('tags match all or any of the picked ones', () => {
  assert.ok(entryMatches(sword, state({ tags: ['blade', 'Steel'] })))
  assert.ok(!entryMatches(sword, state({ tags: ['Blade', 'Wood'] })))
  assert.ok(entryMatches(sword, state({ tags: ['Blade', 'Wood'], tagMode: 'any' })))
  assert.deepEqual(tagOptions([sword, bow]), ['Blade', 'Steel', 'Wood'])
})

test('compendium filter keeps only the ticked packs', () => {
  const other = toEntry({ uuid: 'h', name: 'Homebrew Axe', type: 'weapon', system: {} }, 'Item', { id: 'crawlspace.homebrew-items', label: 'Homebrew' })
  assert.deepEqual(filterEntries([sword, other], state({ packs: ['crawlspace.homebrew-items'] })).map((e) => e.name), ['Homebrew Axe'])
})

test('sorting by a number puts entries without it last, in either direction', () => {
  const sack = item('Sack', 'loot')
  assert.deepEqual(filterEntries([sword, bow, club, sack], state({ sort: 'price' })).map((e) => e.name), ['Club', 'Longsword', 'Shortbow', 'Sack'])
  assert.deepEqual(filterEntries([sword, bow, club, sack], state({ sort: 'price', desc: true })).map((e) => e.name), ['Shortbow', 'Longsword', 'Club', 'Sack'])
  assert.deepEqual(filterEntries([sword, bow, club], state({ desc: true })).map((e) => e.name), ['Shortbow', 'Longsword', 'Club'])
})

test('group options list the values present with counts; fixed lists keep their order', () => {
  assert.deepEqual(groupOptions([sword, bow, club], 'weaponType'), [{ value: 'melee', count: 2 }, { value: 'ranged', count: 1 }])
  assert.deepEqual(groupOptions([sword, bow], 'weaponType', ['ranged', 'thrown', 'melee']), [{ value: 'ranged', count: 1 }, { value: 'melee', count: 1 }])
})

test('button presets parse into filters, ranges, tags and search', () => {
  const weapons = tabSpec('bestiary')
  assert.deepEqual(parsePreset('type:action;kind:interrupt'), { values: { type: ['action'], kind: ['interrupt'] } })
  assert.deepEqual(parsePreset('type:material, craftingTable'), { values: { type: ['material', 'craftingTable'] } })
  assert.deepEqual(parsePreset('level:3-8;search:goblin king;tags:a,b', weapons), { ranges: { level: { min: 3, max: 8 } }, search: 'goblin king', tags: ['a', 'b'] })
  assert.deepEqual(parsePreset('floor:5-', weapons), { ranges: { floor: { min: 5, max: null } } })
  assert.deepEqual(parsePreset(''), {})
  assert.deepEqual(parsePreset('broken;:x;y:'), {})
})
