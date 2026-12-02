import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inventoryToItem } from '../src/import/convert.ts'
import { isEmptyScroll, isTome, pickedSpellUpdate, spellFromName } from '../src/actors/scroll-rules.ts'

const consumable = (name, spells) => inventoryToItem({ name, properties: { itemType: 'consumable', consumable: { type: 'other' }, spells } }, 'consumable')

test('a blank tome imports as a tome with no spell, so Foundry asks for one', () => {
  const item = consumable('Magic Tome (Weak)', [])
  assert.equal(item.type, 'consumable')
  assert.deepEqual(item.system.spell, { name: '', rank: 1, learn: true })
  assert.ok(isTome(item))
  assert.ok(isEmptyScroll(item))
})

test('a tome that names its spell keeps it and does not ask', () => {
  const item = consumable('Tome of Fireball', [{ usage: 'tome', rank: 2, spell: { name: 'Fireball' } }])
  assert.deepEqual(item.system.spell, { name: 'Fireball', rank: 2, learn: true })
  assert.equal(isEmptyScroll(item), false)


})

test('tomes are read by Teaches the spell, the Tome type or the name; scrolls stay scrolls', () => {
  const blank = (name, system = {}) => ({ type: 'consumable', name, system: { consumableType: 'other', spell: { name: '', rank: 1, learn: false }, ...system } })
  assert.ok(isTome(blank('Magic Tome (Rare)')))
  assert.ok(isTome(blank('Tome of Heal')))
  assert.ok(isTome(blank('Book', { consumableType: 'tome' })))
  assert.ok(isTome(blank('Book', { spell: { name: '', rank: 1, learn: true } })))
  assert.equal(isTome(blank('Tomato')), false)
  assert.equal(isTome(blank('Spell Scroll (Standard)', { consumableType: 'scroll' })), false)
  assert.ok(isEmptyScroll(blank('Spell Scroll (Standard)', { consumableType: 'scroll' })))
  assert.equal(isEmptyScroll(blank('Potion')), false)
})

test('picking a spell names the tome and keeps it a tome', () => {
  assert.equal(spellFromName('Tome of Magic Missile'), 'Magic Missile')
  assert.equal(spellFromName('Magic Tome (Weak)'), '')
  const tome = { type: 'consumable', name: 'Magic Tome (Weak)', system: { consumableType: 'other', spell: { name: '', rank: 1, learn: false } } }
  assert.deepEqual(pickedSpellUpdate(tome, { name: 'Heal', rank: 3 }), { name: 'Tome of Heal', system: { spell: { name: 'Heal', rank: 3, learn: true } } })
  const scroll = { type: 'consumable', name: 'Spell Scroll (Standard)', system: { consumableType: 'scroll', spell: { name: '', rank: 1, learn: false } } }
  assert.deepEqual(pickedSpellUpdate(scroll, { name: 'Heal', rank: 2 }), { name: 'Scroll of Heal', system: { spell: { name: 'Heal', rank: 2, learn: false } } })
})
