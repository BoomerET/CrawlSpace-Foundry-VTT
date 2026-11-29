import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCastChange, castChoices, isAdjustment, manaNumber, normalizeCastOptions } from '../src/rules/cast-options.ts'
import { damageTypesAtRank } from '../src/rules/rank-values.ts'
import { joinFormula, spaceDataMinus } from '../src/rules/damage-effects.ts'
import { applyDamageResponses } from '../src/rules/core.ts'

const missile = [
  { label: '', mana: '3', minRank: 5, damage: '−4', types: [], healing: '', details: '−4 damage' },
  { label: '', mana: '4', minRank: 5, damage: '-2', types: [], healing: '', details: '−2 damage' },
  { label: 'Overcharged', mana: '6', minRank: 5, damage: '+RANK_DIE', types: [], healing: '', details: 'Add 1 Rank damage die' },
]

test('Mana costs read as whole numbers', () => {
  assert.equal(manaNumber('5'), 5)
  assert.equal(manaNumber('5 Mana'), 5)
  assert.equal(manaNumber('7.9'), 7)
  assert.equal(manaNumber('None'), 0)
})

test('an option below its Rank is not offered; the usual cast is then the only choice', () => {
  const choices = castChoices({ mana: '5', rank: 4, options: missile }, 'Usual')
  assert.deepEqual(choices.map((choice) => choice.index), [-1])
})

test('open options sort by Mana with the usual cast among them', () => {
  const choices = castChoices({ mana: '5', rank: 5, options: missile }, 'Usual')
  assert.deepEqual(choices.map((choice) => [choice.index, choice.mana, choice.label]), [
    [0, 3, '3 Mana'],
    [1, 4, '4 Mana'],
    [-1, 5, 'Usual'],
    [2, 6, 'Overcharged'],
  ])
})

test('a change goes on top of the damage; Rank dice join the Rank dice', () => {
  assert.equal(isAdjustment('−4'), true)
  assert.equal(isAdjustment('3d4'), false)
  assert.deepEqual(applyCastChange({ formula: '2d4+@intMod', rankDice: '' }, '−4', 5), { formula: '2d4+@intMod - 4', rankDice: '' })
  assert.deepEqual(applyCastChange({ formula: '2d4+@intMod', rankDice: '' }, '+RANK_DIE', 5), { formula: '2d4+@intMod', rankDice: '(1d4)' })
  assert.deepEqual(applyCastChange({ formula: '2d4', rankDice: '(1d4)' }, '+RANK_DIE', 5), { formula: '2d4', rankDice: '(1d4)+(1d4)' })
})

test('a minus after a data reference is spaced, so Foundry does not read it as part of the name', () => {
  // Foundry looks "@intMod-2" up as the key "intMod-2" (missing, so 0): Magic Missile's 4 Mana cast rolled 3d4 + 0.
  assert.equal(spaceDataMinus('3d4+@intMod-2'), '3d4+@intMod - 2')
  assert.equal(spaceDataMinus('1d6+@abilities.str.mod-1'), '1d6+@abilities.str.mod - 1')
  assert.equal(spaceDataMinus('2d4-1'), '2d4-1')
  assert.equal(joinFormula('3d4+@intMod', '-2'), '3d4+@intMod - 2')
})

test('a formula of its own replaces the damage, RANK filled in', () => {
  assert.deepEqual(applyCastChange({ formula: '2d4', rankDice: '(1d4)' }, '3d4+RANK', 6), { formula: '3d4+6', rankDice: '' })
  assert.deepEqual(applyCastChange({ formula: '2d4', rankDice: '' }, '', 6), { formula: '2d4', rankDice: '' })
})

test('saved options are cleaned up and empty rows dropped', () => {
  assert.deepEqual(normalizeCastOptions([{ mana: ' 3 ', minRank: '5.7' }, {}, null]), [{ label: '', mana: '3', minRank: 5, damage: '', types: [], healing: '', details: '' }])
})

test('damage types change at Rank tiers, empty tiers keeping the one below', () => {
  const upgrades = { rank5DamageTypes: [], rank10DamageTypes: ['Force', 'Fire'], rank15DamageTypes: [] }
  assert.deepEqual(damageTypesAtRank(['Force'], upgrades, 9), ['Force'])
  assert.deepEqual(damageTypesAtRank(['Force'], upgrades, 10), ['Force', 'Fire'])
  assert.deepEqual(damageTypesAtRank(['Force'], upgrades, 15), ['Force', 'Fire'])
  assert.deepEqual(damageTypesAtRank(['Force'], { rank15DamageTypes: ['Cold'] }, 15), ['Cold'])
})

test('two damage types split the damage, each meeting its own resistance', () => {
  const responses = [{ damageType: 'Fire', response: 'Resistance' }]
  const result = applyDamageResponses(20, ['Force', 'Fire'], responses)
  assert.equal(result.damage, 15)
  assert.equal(result.resistanceBlocked, 5)
})
