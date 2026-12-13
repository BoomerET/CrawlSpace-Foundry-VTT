import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listedSkills, pickPotionSkill, potionAmount, raisedRank, statFromName, statTargetUnset, skillTargetUnset } from '../src/rules/rank-potions.ts'

test('a potion gives the ranks its name says, or its own amount', () => {
  assert.equal(potionAmount('+3 Skill Potion'), 3)
  assert.equal(potionAmount('Potion of +2 Lockpicking'), 2)
  assert.equal(potionAmount('Skill Rank Potion Max'), 'max')
  assert.equal(potionAmount('Potion of Maximum Lockpicking'), 'max')
  assert.equal(potionAmount('Strength Potion'), 1)
  assert.equal(potionAmount('+1 Skill Potion', 4), 4)
})

test('ranks rise to at most 15; a Max potion takes the skill to 15', () => {
  assert.equal(raisedRank(3, 2), 5)
  assert.equal(raisedRank(14, 5), 15)
  assert.equal(raisedRank(0, 'max'), 15)
  assert.equal(raisedRank(15, 'max'), 15)
})

const all = ['Lockpicking', 'Pugilism', 'Cooking']
const own = ['Pugilism']
const random = (value) => () => value

test('one listed skill is the one; several are a choice', () => {
  assert.deepEqual(pickPotionSkill({ mode: 'listed', skills: ['Cooking'] }, all, own, Math.random), { skill: 'Cooking' })
  assert.deepEqual(pickPotionSkill({ mode: 'listed', skills: ['Cooking', 'Lockpicking'] }, all, own, Math.random), { choose: ['Cooking', 'Lockpicking'] })
})

test('chosen at use (or never set): any skill', () => {
  assert.deepEqual(pickPotionSkill({ mode: 'atUse' }, all, own, Math.random), { choose: all })
  assert.deepEqual(pickPotionSkill({}, all, own, Math.random), { choose: all })
})

test('random from every skill, or from the crawler’s own', () => {
  assert.deepEqual(pickPotionSkill({ mode: 'random' }, all, own, random(0.99)), { skill: 'Cooking' })
  assert.deepEqual(pickPotionSkill({ mode: 'random' }, all, own, random(0)), { skill: 'Lockpicking' })
  assert.deepEqual(pickPotionSkill({ mode: 'randomOwn' }, all, own, random(0.5)), { skill: 'Pugilism' })
  assert.deepEqual(pickPotionSkill({ mode: 'randomOwn' }, all, [], random(0.5)), { none: true })
})

test('listed skills are tidied; targets know when they are unset', () => {
  assert.deepEqual(listedSkills(' Cooking, cooking ,, Pugilism'), ['Cooking', 'Pugilism'])
  assert.equal(skillTargetUnset({ mode: '' }), true)
  assert.equal(skillTargetUnset({ mode: 'random' }), false)
  assert.equal(statTargetUnset({ stat: '' }), true)
  assert.equal(statTargetUnset({ stat: 'dex' }), false)
  assert.equal(statFromName('Potion of +1 DEX'), 'dex')
  assert.equal(statFromName('Elixir of Charisma'), 'cha')
  assert.equal(statFromName('Mystery Potion'), null)
})

test("a generated potion's name gives its skill", async () => {
  const { namedPotionSkill } = await import('../src/rules/rank-potions.ts')
  assert.equal(namedPotionSkill('Potion of +2 Lockpicking'), 'Lockpicking')
  assert.equal(namedPotionSkill('Potion of Maximum Cooking'), 'Cooking')
  assert.equal(namedPotionSkill('Potion of +3 Skill'), null)
  assert.equal(namedPotionSkill('Potion of +1 Dexterity'), null)
  assert.equal(namedPotionSkill('+1 Skill Potion'), null)
})

test("the item sheet's comma-separated skills read as a list", () => {
  assert.deepEqual(listedSkills(['Cooking, Pugilism']), ['Cooking', 'Pugilism'])
})

test('a potion set to one skill or stat names it', async () => {
  const { potionNameFor, singleSkill } = await import('../src/rules/rank-potions.ts')
  assert.equal(potionNameFor('+2 Skill Potion', null, 'Lockpicking'), '+2 Skill Potion of Lockpicking')
  // Changed to another skill: the old one is swapped out.
  assert.equal(potionNameFor('+2 Skill Potion of Lockpicking', 'Lockpicking', 'Cooking'), '+2 Skill Potion of Cooking')
  // Changed to a choice or a random skill: the name goes back.
  assert.equal(potionNameFor('+2 Skill Potion of Lockpicking', 'Lockpicking', null), '+2 Skill Potion')
  // Already named.
  assert.equal(potionNameFor('Potion of +2 Lockpicking', null, 'Lockpicking'), 'Potion of +2 Lockpicking')
  assert.equal(potionNameFor('Potion of +2 Lockpicking', 'Lockpicking', 'Cooking'), 'Potion of +2 Cooking')
  assert.equal(potionNameFor('Strength Potion', null, 'Strength'), 'Strength Potion')
  assert.equal(potionNameFor('Odd Tonic', null, 'Charisma'), 'Odd Tonic of Charisma')
  assert.equal(potionNameFor('Skill Rank Potion Max', null, 'Swimming'), 'Skill Rank Potion Max of Swimming')
  assert.equal(singleSkill({ mode: 'listed', skills: ['Cooking'] }), 'Cooking')
  assert.equal(singleSkill({ mode: 'listed', skills: ['Cooking', 'Swimming'] }), null)
  assert.equal(singleSkill({ mode: 'random', skills: ['Cooking'] }), null)
})
