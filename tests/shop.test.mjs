import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  appraisalPrice,
  buyPrice,
  categoryOf,
  dealsIn,
  haggleFor,
  haggleShift,
  lessonPrice,
  merchantPurse,
  merchantState,
  negotiatedToday,
  purseLeft,
  repairPrice,
  repairSteps,
  sellOffer,
  SUCCESS_LEVELS,
} from '../src/rules/shop.ts'

test('specialty shops sell at list, general stores at triple', () => {
  assert.equal(buyPrice(500, 'specialty'), 500)
  assert.equal(buyPrice(500, 'general'), 1500)
})

test('haggling moves the price 10% a success level, capped at 30%, never under 70% of list', () => {
  assert.equal(haggleShift(SUCCESS_LEVELS['Success']), 0.1)
  assert.equal(haggleShift(SUCCESS_LEVELS['Critical Success']), 0.3)
  assert.equal(haggleShift(5), 0.3)
  assert.equal(haggleShift(SUCCESS_LEVELS['Critical Fail']), -0.2)
  assert.equal(buyPrice(500, 'specialty', 0.2), 400)
  assert.equal(buyPrice(500, 'specialty', 0.9), 350)
  assert.equal(buyPrice(500, 'specialty', -0.2), 600)
  assert.equal(buyPrice(500, 'general', 0.3), 1050)
})

test('merchants buy at half (specialty) or a third (general), plus the haggle', () => {
  assert.equal(sellOffer(500, 'specialty'), 250)
  assert.equal(sellOffer(500, 'general'), 166)
  assert.equal(sellOffer(500, 'specialty', 0.1), 275)
  assert.equal(sellOffer(500, 'specialty', -0.1), 225)
})

test('a purse is 500 × Floor² a day and refills on a new day', () => {
  assert.equal(merchantPurse(3), 4500)
  assert.equal(merchantPurse(0), 500)
  assert.equal(purseLeft({ day: 4, spent: 1000 }, 4, 3), 3500)
  assert.equal(purseLeft({ day: 3, spent: 1000 }, 4, 3), 4500)
  assert.equal(purseLeft({ day: 4, spent: 9000 }, 4, 3), 0)
})

test('items fall into shop categories', () => {
  assert.equal(categoryOf({ type: 'weapon' }), 'weapons')
  assert.equal(categoryOf({ type: 'equipment' }), 'armor')
  assert.equal(categoryOf({ type: 'consumable', name: 'Healing Potion', system: { consumableType: 'potion' } }), 'potions')
  assert.equal(categoryOf({ type: 'consumable', name: 'Spell Scroll', system: { consumableType: 'scroll' } }), 'magic')
  assert.equal(categoryOf({ type: 'consumable', name: 'Dynamite', system: { consumableType: 'explosives' } }), 'weapons')
  assert.equal(categoryOf({ type: 'consumable', name: 'Torches', system: { consumableType: 'other' } }), 'supplies')
  assert.equal(categoryOf({ type: 'craftingTable' }), 'crafting')
  assert.equal(dealsIn({ kind: 'general' }, 'magic'), true)
  assert.equal(dealsIn({ kind: 'specialty', categories: ['potions'] }, 'magic'), false)
})

test('services: lessons, repairs, appraisal', () => {
  assert.equal(lessonPrice(4), 400)
  assert.equal(repairSteps({ broken: true, drLost: 2 }), 3)
  assert.equal(repairPrice(500, 3), 150)
  assert.equal(repairPrice(5, 1), 1)
  assert.equal(repairPrice(500, 0), 0)
  assert.equal(appraisalPrice(3500), 175)
  assert.equal(appraisalPrice(0), 1)
})

test('merchant state reads its flag safely; one negotiation a day', () => {
  const state = merchantState({ enabled: true, kind: 'specialty', categories: ['potions', 'nope'], haggles: { a1: { shift: 0.2, day: 5 } } })
  assert.deepEqual(state.categories, ['potions'])
  assert.equal(state.services.repair, false)
  assert.equal(haggleFor(state, 'a1', 5), 0.2)
  assert.equal(haggleFor(state, 'a1', 6), 0)
  assert.equal(negotiatedToday(state, 'a1', 5), true)
  assert.equal(negotiatedToday(state, 'a2', 5), false)
  assert.equal(merchantState(null).kind, 'general')
})
