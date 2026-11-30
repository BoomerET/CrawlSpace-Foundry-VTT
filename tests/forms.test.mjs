import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formChanges, formConfig, formKey, keepsRanks, partKept, pickRandom, poolAt, suggestForm } from '../src/rules/forms.ts'

test('an adopt-form rule fills in defaults and keeps what it sets', () => {
  assert.deepEqual(formConfig({}), {
    kind: 'race',
    pool: 'library',
    offer: 3,
    anyFromRank: 0,
    stats: 'yes',
    skills: 'yes',
    abilities: 'yes',
    roll: '1d2',
    need: 2,
    lasts: 'revert',
    keepRanksFromRank: 0,
  })
  // A Character Actor: a class from three random ones each floor, each benefit on a 2 on 1d2, any class from Rank 15.
  const actor = formConfig({ kind: 'class', pool: 'random', offer: '3', anyFromRank: '15', stats: 'roll', skills: 'roll', abilities: 'roll', lasts: 'floor', keepRanksFromRank: '10' })
  assert.equal(actor.kind, 'class')
  assert.equal(actor.pool, 'random')
  assert.equal(actor.anyFromRank, 15)
  assert.equal(actor.lasts, 'floor')
  assert.equal(formConfig({ pool: 'nonsense', stats: 'maybe', offer: -2 }).pool, 'library')
  assert.equal(formConfig({ stats: 'maybe' }).stats, 'yes')
})

test('the pool opens to any form once the Rank reaches the rule says', () => {
  const config = formConfig({ pool: 'random', anyFromRank: 15 })
  assert.equal(poolAt(config, 14), 'random')
  assert.equal(poolAt(config, 15), 'any')
  assert.equal(poolAt(formConfig({ pool: 'library' }), 20), 'library')
})

test('ranked-up skills stay only from the Rank the rule names', () => {
  const config = formConfig({ keepRanksFromRank: 10 })
  assert.equal(keepsRanks(config, 9), false)
  assert.equal(keepsRanks(config, 10), true)
  assert.equal(keepsRanks(formConfig({}), 20), false)
})

test('a Changeling takes a race without its stat bonuses and skill ranks, but with the rest', () => {
  const changes = [
    { key: 'system.attributes.con.bonus', type: 'add', value: 4 },
    { key: 'con', type: 'crawlspace.statPercent', value: 10 },
    { key: 'Intimidation', type: 'crawlspace.skillRank', value: 2 },
    { key: 'Fireball', type: 'crawlspace.baseSpellRank', value: 1 },
    { key: 'system.dr.bonus', type: 'add', value: 2 },
    { key: 'system.traits.resistances', type: 'add', value: 'Poison' },
  ]
  assert.deepEqual(
    formChanges(changes, { stats: false, skills: false }).map((change) => change.key),
    ['system.dr.bonus', 'system.traits.resistances'],
  )
  assert.equal(formChanges(changes, { stats: true, skills: false }).length, 4)
  assert.equal(formChanges(changes, { stats: true, skills: true }).length, 6)
})

test('random choices never repeat', () => {
  const rolls = [0.9, 0.9, 0.9]
  const picked = pickRandom(['Bard', 'Monk', 'Wizard', 'Thief'], 3, () => rolls.shift())
  assert.deepEqual(picked, ['Thief', 'Wizard', 'Monk'])
  assert.deepEqual(pickRandom(['Bard'], 3), ['Bard'])
})

test('each part comes along always, never, or on its roll', () => {
  assert.equal(partKept('yes', null, 2), true)
  assert.equal(partKept('no', null, 2), false)
  assert.equal(partKept('roll', 2, 2), true)
  assert.equal(partKept('roll', 1, 2), false)
  assert.equal(formKey('item1', 'effect1'), 'item1-effect1')
  assert.equal(formKey('', 'effect1'), 'actor-effect1')
})

test('a mob is matched to the race its name names, the longest match first', () => {
  const races = [{ name: 'Elf' }, { name: 'High Elf' }, { name: 'Crocodilian' }, { name: 'Orc' }]
  assert.equal(suggestForm('City Elf', races)?.name, 'Elf')
  assert.equal(suggestForm('High Elf Mage', races)?.name, 'High Elf')
  assert.equal(suggestForm('Orcs of the Swamp', races)?.name, 'Orc')
  assert.equal(suggestForm('Brain Boiler', races), null)
})
