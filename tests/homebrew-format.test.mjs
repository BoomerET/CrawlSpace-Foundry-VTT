import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileRule, overrideRuleEffects, readImport } from '../src/import/homebrew-format.ts'
import { unwrapTriggered } from '../src/effects/trigger-events.ts'

const example = (name) => JSON.parse(readFileSync(new URL(`../docs/import-examples/${name}.json`, import.meta.url), 'utf8'))

test('the documented examples import without problems', () => {
  const one = readImport(example('one-class'))
  assert.deepEqual(one.errors, [])
  assert.deepEqual(one.items.map((item) => `${item.type}:${item.name}`), ['class:Arena Showboat'])
  const batch = readImport(example('batch'))
  assert.deepEqual(batch.errors, [])
  assert.deepEqual(batch.items.map((item) => item.type), ['race', 'class', 'skill', 'spell'])
})

test('a class: build effect, benefit rules, choices and kill triggers', () => {
  const [showboat] = readImport(example('one-class')).items
  assert.equal(showboat.system.source.book, 'Import Examples')
  const [build, ...rules] = showboat.effects
  assert.equal(build.flags.crawlspace.build, true)
  assert.ok(build.system.changes.some((change) => change.key === 'Performance' && change.type === 'crawlspace.baseSkillRank'))
  const named = Object.fromEntries(rules.map((effect) => [effect.name, effect]))
  assert.deepEqual(named['Signature Weapon'].flags.crawlspace.choice, { kind: 'skill', filter: 'weapon', options: [], count: 1, prompt: '' })
  assert.equal(named['Signature Weapon'].system.changes[0].key, '{choice}')
  assert.equal(JSON.parse(named['Bloodied Showboat'].system.changes[0].value).damageScope, 'melee')
  const kill = unwrapTriggered(named['Crowd Favorite'].system.changes[0])
  assert.equal(kill.when, 'kill')
  assert.equal(kill.limit, 'combat')
  assert.deepEqual(JSON.parse(kill.change.value), { skill: 'Performance', atLeast: 'amazing', award: 'popularity', amount: '1' })
  // Every effect has a stable id, so a re-import replaces rather than duplicates.
  assert.deepEqual(readImport(example('one-class')).items[0].effects.map((effect) => effect._id), showboat.effects.map((effect) => effect._id))
})

test('a whole-class choice, rank rules, and reward options', () => {
  const [, duelist, wall] = readImport(example('batch')).items
  const pit = duelist.effects.find((effect) => effect.flags.crawlspace.choice)
  assert.equal(pit.flags.crawlspace.benefit, undefined)
  assert.equal(pit.flags.crawlspace.choice.count, 2)
  const purse = unwrapTriggered(duelist.effects.find((effect) => effect.name === 'Purse Cut').system.changes[0])
  assert.equal(purse.with, 'Melee')
  assert.equal(purse.uses, 5)
  assert.deepEqual(wall.effects.map((effect) => effect.system.requiredRank ?? 0), [0, 5, 10])
})

test('mistakes are reported by entry, and good entries still import', () => {
  const { items, errors } = readImport({
    crawlspaceImport: 1,
    entries: [
      { type: 'class', name: 'Good' },
      { type: 'class', name: 'Typo', benefits: [{ name: 'B', rules: [{ rule: 'statBonsu', stat: 'STR', value: 1 }] }] },
      { type: 'skill', name: 'Bad Field', rules: [{ rule: 'dr', value: 1, colour: 'red' }] },
      { type: 'class', name: 'No Pick', benefits: [{ name: 'C', rules: [{ rule: 'baseSkillRank', target: '{choice}', value: 2 }] }] },
      { type: 'class', name: 'Bad Limit', benefits: [{ name: 'D', rules: [{ rule: 'reward', when: 'kill', limit: 'week', award: 'gold', amount: 1 }] }] },
      { type: 'monster', name: 'Nope' },
    ],
  })
  assert.deepEqual(items.map((item) => item.name), ['Good'])
  assert.equal(errors.length, 5)
  assert.match(errors[0], /statBonsu/)
  assert.match(errors[1], /colour/)
  assert.match(errors[2], /\{choice\}/)
  assert.match(errors[3], /Bad Limit .*limit must be one of/)
  assert.deepEqual(readImport({ crawlspaceImport: 99, entries: [] }).items, [])
  assert.equal(readImport([]).errors.length, 1)
  assert.equal(readImport({ type: 'skill', name: 'Single' }).items.length, 1)
})

test('compileRule and the content overrides', () => {
  assert.deepEqual(compileRule({ rule: 'resistance', value: 'Fire' }), { key: 'system.traits.resistances', type: 'add', value: 'Fire', phase: 'initial' })
  const move = unwrapTriggered(compileRule({ rule: 'move', value: 5, when: 'kill', limit: 'round' }))
  assert.equal(move.when, 'kill')
  assert.deepEqual(move.change, { key: 'system.move.bonus', type: 'add', value: 5 })
  assert.throws(() => compileRule({ rule: 'move', value: 5, when: 'sneeze' }), /sneeze/)
  const effects = overrideRuleEffects({ name: 'Gladiator' }, {
    'Murder Hobby': { choice: { kind: 'skill', filter: 'weapon' }, rules: [{ rule: 'baseSkillRank', target: '{choice}', value: 2 }] },
    '': [{ name: 'Pick two', choice: { kind: 'option', options: ['A', 'B', 'C'], count: 2 }, rules: [{ rule: 'baseSkillRank', target: '{choice}', value: 2 }] }],
  })
  assert.equal(effects.length, 2)
  assert.equal(effects[0].flags.crawlspace.benefit, 'Murder Hobby')
  assert.equal(effects[1].flags.crawlspace.benefit, undefined)
  assert.equal(effects[1].name, 'Pick two')
})

test('pick one: subraces', async () => {
  const { readPickOne, unpickedBenefits, pickOneKey } = await import('../src/effects/benefit-rules.ts')
  const { items, errors } = readImport({
    type: 'race',
    name: 'Feltanian',
    benefits: [
      { name: 'Fur' },
      { name: 'Porcine', pickOne: 'Subrace', rules: [{ rule: 'baseStatBonus', stat: 'STR', value: 5 }] },
      { name: 'Humanoid', pickOne: 'Subrace', choice: { kind: 'skill', count: 3 }, rules: [{ rule: 'baseSkillRank', target: '{choice}', value: 5 }] },
    ],
  })
  assert.deepEqual(errors, [])
  const groups = readPickOne(items[0].flags.crawlspace.pickOne)
  assert.deepEqual(groups, [{ group: 'Subrace', benefits: ['Porcine', 'Humanoid'] }])
  assert.equal(items[0].flags.crawlspace.homebrewImport, 1)
  assert.deepEqual([...unpickedBenefits(groups, { [pickOneKey('Subrace')]: ['porcine'] })], ['humanoid'])
  assert.deepEqual([...unpickedBenefits(groups, {})], ['porcine', 'humanoid'])
  assert.match(readImport({ type: 'race', name: 'Lonely', benefits: [{ name: 'Only', pickOne: 'Subrace' }] }).errors[0], /at least two/)
})
