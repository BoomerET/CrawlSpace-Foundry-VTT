import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ammoFits, ammoKey, compatibleAmmo, isInfiniteAmmo, loadedAmmo, withAmmoDamage } from '../src/rules/ammunition.ts'
import { ITEM_TYPE_GROUPS, itemTypeGroup } from '../src/apps/item-create.ts'

const bow = { id: 'bow', name: 'Longbow', type: 'weapon', system: { ammunition: 'Arrows', loadedAmmo: '' } }
const arrows = { id: 'a1', name: 'Arrows', type: 'ammunition', system: { ammoType: 'Arrow', quantity: 0 } }
const fire = {
  id: 'a2',
  name: 'Fire Arrow',
  type: 'ammunition',
  system: { ammoType: 'arrow', special: true, quantity: 3, damage: { formula: '1d6', types: ['Fire'], armorPiercing: false, magic: true }, replaceTypes: false },
}
const anyAmmo = { id: 'a3', name: 'Elemental Round', type: 'ammunition', system: { ammoType: '', special: true, quantity: 1, damage: { formula: '', types: ['Ice'] }, replaceTypes: true } }
const bolts = { id: 'b1', name: 'Bolts', type: 'ammunition', system: { ammoType: 'Bolt', quantity: 10 } }
const plainAny = { id: 'b2', name: 'Mystery Ammo', type: 'ammunition', system: { ammoType: '', special: false, quantity: 5 } }
const oldStyle = { id: 'c1', name: 'Arrows', type: 'consumable', system: { quantity: 4 } }

test('ammunition kinds ignore case, spacing and plurals', () => {
  assert.equal(ammoKey(' Arrows '), 'arrow')
  assert.equal(ammoKey('Sling Stones'), 'sling stone')
  assert.equal(ammoKey('Glass'), 'glass')
  assert.equal(ammoKey(''), '')
})

test('what fits a weapon: its kind, kindless special ammunition, or an item of that name', () => {
  assert.ok(ammoFits('Arrows', arrows))
  assert.ok(ammoFits('Arrows', fire))
  assert.ok(ammoFits('Arrows', anyAmmo))
  assert.ok(!ammoFits('Arrows', bolts))
  assert.ok(!ammoFits('Arrows', plainAny))
  assert.ok(ammoFits('Arrows', oldStyle))
  assert.ok(!ammoFits('', arrows))
})

test('compatible ammunition lists ammunition items before older consumables', () => {
  const list = compatibleAmmo(bow, [oldStyle, bolts, fire, arrows, anyAmmo, bow])
  assert.deepEqual(list.map((item) => item.id), ['a1', 'a3', 'a2', 'c1'])
  assert.deepEqual(compatibleAmmo({ ...bow, system: { ammunition: '' } }, [arrows]), [])
})

test('the loaded ammunition: the pick while it fits, else the first with any left', () => {
  const items = [arrows, fire, bolts]
  assert.equal(loadedAmmo(bow, items)?.id, 'a2', 'arrows are empty, so the fire arrows')
  assert.equal(loadedAmmo({ ...bow, system: { ...bow.system, loadedAmmo: 'a1' } }, items)?.id, 'a1')
  assert.equal(loadedAmmo(bow, items, 'b1')?.id, 'a2', 'bolts do not fit a bow')
  assert.equal(loadedAmmo(bow, [arrows])?.id, 'a1', 'none left: still the arrows, which warn when spent')
  assert.equal(loadedAmmo(bow, [bolts]), null)
})

test('special ammunition adds damage and types, or replaces the types', () => {
  const base = { formula: '1d8+@dexMod', types: ['Piercing'], armorPiercing: false, magic: false, rankDice: '' }
  assert.deepEqual(withAmmoDamage(base, arrows), base)
  const fiery = withAmmoDamage(base, fire)
  assert.equal(fiery.formula, '1d8+@dexMod + 1d6')
  assert.deepEqual(fiery.types, ['Piercing', 'Fire'])
  assert.equal(fiery.magic, true)
  const icy = withAmmoDamage(base, anyAmmo)
  assert.equal(icy.formula, '1d8+@dexMod')
  assert.deepEqual(icy.types, ['Ice'])
  assert.equal(withAmmoDamage(base, { ...fire, system: { ...fire.system, damage: { formula: '-2', types: [] } } }).formula, '1d8+@dexMod - 2')
  assert.equal(withAmmoDamage(base, oldStyle), base)
})

test('the Create Item dialog groups: physical items, character building, other', () => {
  assert.equal(itemTypeGroup('ammunition'), 'physical')
  assert.equal(itemTypeGroup('weapon'), 'physical')
  assert.equal(itemTypeGroup('race'), 'character')
  assert.equal(itemTypeGroup('trap'), 'other')
  assert.equal(itemTypeGroup('gearSet'), 'other')
  assert.deepEqual(ITEM_TYPE_GROUPS.map((group) => group.id), ['physical', 'character', 'other'])
})

test('infinite ammunition is never empty, so it is loaded even at quantity 0', () => {
  const quiver = { id: 'a0', name: 'Endless Quiver', type: 'ammunition', system: { ammoType: 'Arrow', quantity: 0, infinite: true } }
  assert.ok(isInfiniteAmmo(quiver))
  assert.ok(!isInfiniteAmmo(arrows))
  assert.ok(!isInfiniteAmmo({ ...oldStyle, system: { infinite: true } }))
  assert.equal(loadedAmmo(bow, [arrows, quiver])?.id, 'a0')
})
