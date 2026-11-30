import test from 'node:test'
import assert from 'node:assert/strict'
import { applyChoice, meetsTier, narrow, readChoice, rewardAmount, skillChoices } from '../src/effects/benefit-rules.ts'
import { limitPeriod, matchTriggers, spendUse, unwrapTriggered, wrapTriggered } from '../src/effects/trigger-events.ts'

test('a choice fills {choice} in keys and JSON values, once per pick', () => {
  const changes = [
    { key: '{choice}', type: 'crawlspace.baseSkillRank', value: 2, phase: 'initial' },
    { key: 'rankCap', type: 'crawlspace.special', value: '{"target":"{choice}","value":"20"}', phase: 'initial' },
    { key: 'system.dr.bonus', type: 'add', value: 1, phase: 'initial' },
  ]
  const one = applyChoice(changes, ['Longsword'])
  assert.equal(one.length, 3)
  assert.equal(one[0].key, 'Longsword')
  assert.equal(JSON.parse(one[1].value).target, 'Longsword')
  assert.deepEqual(one[2], changes[2])
  const two = applyChoice(changes, ['Smithing', 'Arcane'])
  assert.deepEqual(two.map((change) => change.key), ['Smithing', 'Arcane', 'rankCap', 'rankCap', 'system.dr.bonus'])
  // A quote in a pick stays valid JSON.
  assert.equal(JSON.parse(applyChoice([changes[1]], ['Wrasslin"'])[0].value).target, 'Wrasslin"')
  assert.equal(applyChoice(changes, []), changes)
  // A stat pick fills a stat path with the stat's key.
  assert.equal(applyChoice([{ key: 'system.attributes.{choice}.value', type: 'add', value: 2 }], ['CHA'])[0].key, 'system.attributes.cha.value')
})

test('choices read safely and offer the right skills', () => {
  assert.equal(readChoice(null), null)
  assert.equal(readChoice({ kind: 'option' }), null)
  assert.deepEqual(readChoice({ kind: 'skill', filter: 'weapon', count: '2' }), { kind: 'skill', filter: 'weapon', options: [], count: 2, prompt: '' })
  const skills = [
    { name: 'Longsword', isAttack: true },
    { name: 'Bow', isAttack: true, ranged: true },
    { name: 'Smithing', crafting: true },
    { name: 'Dodge' },
    { name: 'longsword', isAttack: true },
  ]
  assert.deepEqual(skillChoices({ kind: 'skill', filter: 'weapon' }, skills), ['Bow', 'longsword'])
  assert.deepEqual(skillChoices({ kind: 'skill', filter: 'melee' }, skills), ['longsword'])
  assert.deepEqual(skillChoices({ kind: 'skill', filter: 'ranged' }, skills), ['Bow'])
  assert.deepEqual(skillChoices({ kind: 'skill', filter: 'crafting' }, skills), ['Smithing'])
  assert.deepEqual(narrow({ kind: 'skill', options: ['rapier', 'Longsword'] }, ['Longsword', 'Rapier']), ['Rapier', 'Longsword'])
})

test('result tiers and rewards', () => {
  assert.equal(meetsTier('Amazing hit', 'amazing'), true)
  assert.equal(meetsTier('Critical hit', 'amazing'), true)
  assert.equal(meetsTier('Hit', 'amazing'), false)
  assert.equal(meetsTier('Hit', 'success'), true)
  assert.equal(meetsTier('Miss', 'success'), false)
  assert.equal(meetsTier(null, 'success'), false)
  assert.equal(rewardAmount('1', 3), 1)
  assert.equal(rewardAmount('F', 3), 3)
  assert.equal(rewardAmount('F/2', 3), 1)
  assert.equal(rewardAmount('nonsense', 3), 0)
})

test('kill triggers: limits and attack filters', () => {
  const wrapped = wrapTriggered({ key: 'rollCheck', type: 'crawlspace.special', value: '{}' }, 'kill', 'before', { limit: 'combat', with: 'Pugilism, Unarmed Combat' })
  const read = unwrapTriggered(wrapped)
  assert.equal(read.when, 'kill')
  assert.equal(read.limit, 'combat')
  assert.equal(read.uses, 1)
  assert.equal(read.with, 'Pugilism, Unarmed Combat')
  const entry = { ...read, source: 'x', effectId: 'e', itemId: 'i', itemName: 'Prizefighter', itemType: 'ability', index: 0 }
  assert.equal(matchTriggers([entry], ['kill'], { timing: 'before', afterPhase: false, sources: ['Weapon', 'Longsword'] }).length, 0)
  assert.equal(matchTriggers([entry], ['kill'], { timing: 'before', afterPhase: false, sources: ['pugilism'] }).length, 1)
  // No limit stored when none is set.
  assert.equal(JSON.parse(wrapTriggered({ key: 'note', type: 'x', value: '' }, 'kill').value).limit, undefined)

  assert.equal(limitPeriod('combat', { combatId: null }), null)
  assert.equal(limitPeriod('combat', { combatId: 'c1', round: 3 }), 'c1')
  assert.equal(limitPeriod('round', { combatId: 'c1', round: 3 }), 'c1:3')
  assert.equal(limitPeriod('day', { worldTime: 86400 * 2 + 5 }), 'day:2')
  let use = spendUse(undefined, 'c1', 1)
  assert.equal(use.allowed, true)
  assert.equal(spendUse(use.record, 'c1', 1).allowed, false)
  assert.equal(spendUse(use.record, 'c2', 1).allowed, true)
  use = spendUse(use.record, 'c1', 5)
  assert.deepEqual(use.record, { period: 'c1', used: 2 })
  // Outside its period (per combat, with no combat) it isn't counted.
  assert.equal(spendUse({ period: 'c1', used: 9 }, null, 1).allowed, true)
})
