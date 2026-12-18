import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copySystem, isCopyOf } from '../src/rules/item-copies.ts'

test('isCopyOf matches the same kind and name, not the item itself', () => {
  const source = { uuid: 'Item.a', type: 'spell', name: 'Fireball' }
  assert.equal(isCopyOf(source, { uuid: 'Actor.x.Item.b', type: 'spell', name: ' fireball ' }), true)
  assert.equal(isCopyOf(source, { uuid: 'Actor.x.Item.c', type: 'skill', name: 'Fireball' }), false)
  assert.equal(isCopyOf(source, { uuid: 'Actor.x.Item.d', type: 'spell', name: 'Fireball II' }), false)
  assert.equal(isCopyOf(source, { uuid: 'Item.a', type: 'spell', name: 'Fireball' }), false)
})

test('copySystem takes the source data but keeps the copy state', () => {
  const source = { range: '90 ft', damage: { formula: '3d6' }, rank: { value: 0, override: null }, marked: false, quantity: 1, equipped: false, usage: 'learned' }
  const copy = { range: '60 ft', damage: { formula: '2d6' }, rank: { value: 7, override: null }, marked: true, quantity: 4, equipped: true, usage: 'inherent' }
  assert.deepEqual(copySystem(source, copy), { range: '90 ft', damage: { formula: '3d6' }, rank: { value: 7, override: null }, marked: true, quantity: 4, equipped: true, usage: 'inherent' })
})

test('copySystem only keeps fields the source kind has', () => {
  assert.deepEqual(copySystem({ formula: '1d4' }, { formula: '1d6', quantity: 3 }), { formula: '1d4' })
})
