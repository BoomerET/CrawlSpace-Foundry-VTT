import test from 'node:test'
import assert from 'node:assert/strict'
import { damageEffectFill, damageRollFormula, effectMultiplier, joinFormula, linkedDamageEffects, multiplierPart } from '../src/rules/damage-effects.ts'

// Foundry's parser rejects a term that starts with * or /: "1d4+@strMod+*2" was the Smush damage roll error.
const parsable = (formula) => !/(^|[+\-*/(])\s*[*/×÷]/.test(formula) && !/\(\)/.test(formula)

test('a multiplier joined as a formula part multiplies what comes before it', () => {
  assert.equal(joinFormula('1d4+@strMod', '×2'), '(1d4+@strMod)*2')
  assert.equal(joinFormula('1d4+@strMod', '*2'), '(1d4+@strMod)*2')
  assert.equal(joinFormula('1d4+@strMod', 'x2'), '(1d4+@strMod)*2')
  assert.equal(joinFormula('1d4', '/2'), '(1d4)/2')
  // Nothing to multiply: dropped, never a bare "*2".
  assert.equal(joinFormula('', '×2'), '')
  assert.equal(joinFormula('×2', '1d4'), '1d4')
  assert.equal(joinFormula('1d4×2'), '1d4*2')
})

test('Smush written as ×2 in add mode multiplies the total instead of breaking the formula', () => {
  const smush = { name: 'Smush', rank: 3, effect: { enabled: true, skills: ['Foot Soldier'], damageMode: '' }, damage: { base: '×2', dice: '', tier: '×2' } }
  const [option] = linkedDamageEffects([smush], 'Foot Soldier', [{ name: 'Goblin', health: 10 }])
  assert.equal(option.damage, '')
  assert.equal(option.totalMultiplier, 2)
  const formula = damageRollFormula({ formula: '1d4+STR', totalMultiplier: option.totalMultiplier }, { floor: 3, tier: 'critical' })
  assert.equal(formula, '(2d4+@strMod)*2')
})

test('no damage roll formula has an operator where a term belongs', () => {
  const parts = ['', '×2', '*2', 'x2', '/2', '1d4', '+1d6', '-1', 'STR', 'RANK']
  for (const formula of parts) for (const undoubled of parts) for (const rankDice of parts)
    for (const tier of ['normal', 'amazing', 'critical']) for (const totalMultiplier of [1, 2]) {
      const result = damageRollFormula({ formula, undoubled, rankDice, totalMultiplier, diceMultiplier: 3 }, { floor: 2, tier })
      assert.ok(parsable(result), `${JSON.stringify({ formula, undoubled, rankDice, tier, totalMultiplier })} gave ${result}`)
    }
})

test('multiplierPart reads multipliers, not formulas', () => {
  assert.equal(multiplierPart('×2'), '2')
  assert.equal(multiplierPart('x RANK'), 'RANK')
  assert.equal(multiplierPart('1d4'), null)
  assert.equal(multiplierPart(''), null)
  assert.equal(effectMultiplier({ damageEffect: { enabled: true, damageMode: 'multiplyTotal' }, damage: { tier: '×3' }, rank: { total: 5 } }), 3)
})

const smushSource = {
  cooldown: '1 round',
  damage: { formula: '2' },
  upgrades: { rank5Damage: '3', rank10Damage: '', rank15Damage: '4', rank10Cooldown: '0 rounds' },
  damageEffect: { enabled: true, damageMode: 'multiplyTotal', condition: { type: 'targetHealthAtMost', value: '20', rank5: '30', rank10: '', rank15: '40' } },
}

test('Smush only works on a target at 20% health or less (30% from Rank 5, 40% from Rank 15)', () => {
  const smush = (rank) => ({ name: 'Smush', rank, effect: { ...smushSource.damageEffect, skills: ['Foot Soldier'] }, damage: { base: '', dice: '', tier: rank >= 15 ? '4' : rank >= 5 ? '3' : '2' } })
  const [full] = linkedDamageEffects([smush(1)], 'Foot Soldier', [{ name: 'Goblin', health: 100 }])
  assert.equal(full.enabled, false)
  assert.equal(full.unavailable.key, 'Condition.HealthAbove')
  const [none] = linkedDamageEffects([smush(1)], 'Foot Soldier', [])
  assert.equal(none.unavailable.key, 'Condition.NoTarget')
  const [low] = linkedDamageEffects([smush(1)], 'Foot Soldier', [{ name: 'Goblin', health: 20 }])
  assert.equal(low.enabled, true)
  assert.equal(low.unavailable, undefined)
  assert.equal(low.totalMultiplier, 2)
  assert.equal(linkedDamageEffects([smush(1)], 'Foot Soldier', [{ name: 'Goblin', health: 21 }])[0].enabled, false)
  const [rank5] = linkedDamageEffects([smush(5)], 'Foot Soldier', [{ name: 'Goblin', health: 30 }])
  assert.equal(rank5.enabled, true)
  assert.equal(rank5.totalMultiplier, 3)
  const [rank15] = linkedDamageEffects([smush(15)], 'Foot Soldier', [{ name: 'Goblin', health: 40 }])
  assert.equal(rank15.totalMultiplier, 4)
})

test('a Smush made before its compendium entry had rules takes them, keeping its own settings', () => {
  const old = { damage: { formula: '' }, upgrades: {}, cooldown: '', damageEffect: { enabled: true, skills: ['Foot Soldier'], damageMode: '', condition: { type: '' } } }
  assert.deepEqual(damageEffectFill(old, smushSource), {
    'damageEffect.damageMode': 'multiplyTotal',
    'damageEffect.condition': smushSource.damageEffect.condition,
    'damage.formula': '2',
    'upgrades.rank5Damage': '3',
    'upgrades.rank15Damage': '4',
    'upgrades.rank10Cooldown': '0 rounds',
    cooldown: '1 round',
  })
  // A multiplier the player typed stays; a skill with its own rules is left alone.
  assert.equal(damageEffectFill({ ...old, damage: { formula: '×2' } }, smushSource)['damage.formula'], undefined)
  assert.equal(damageEffectFill({ ...old, damageEffect: { ...old.damageEffect, damageMode: 'multiplyDice' } }, smushSource), null)
  assert.equal(damageEffectFill(old, { damageEffect: { enabled: true, damageMode: '', condition: { type: '' } } }), null)
})
