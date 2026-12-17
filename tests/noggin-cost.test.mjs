import test from 'node:test'
import assert from 'node:assert/strict'
import { inRankWindow } from '../src/rules/rank-values.ts'
import { REWARD_KINDS, rewardAmount } from '../src/effects/benefit-rules.ts'
import { compileRule } from '../src/import/homebrew-format.ts'
import { matchTriggers, unwrapTriggered } from '../src/effects/trigger-events.ts'

test('a Rank window: Required Rank opens it, Until Rank closes it', () => {
  // Noggin Nocker's Health Bar slot cost: Ranks 0–4, gone from Rank 5.
  for (const rank of [0, 1, 4]) assert.equal(inRankWindow(rank, null, 5), true, `rank ${rank}`)
  for (const rank of [5, 10, 15]) assert.equal(inRankWindow(rank, null, 5), false, `rank ${rank}`)
  // Required Rank alone, as before.
  assert.equal(inRankWindow(4, 5, null), false)
  assert.equal(inRankWindow(5, 5, undefined), true)
  // Both: Ranks 5–9.
  assert.deepEqual([4, 5, 9, 10].map((rank) => inRankWindow(rank, 5, 10)), [false, true, true, false])
  assert.equal(inRankWindow(0, null, null), true)
})

test('a Reward can be a cost: losing Health Bar slots on a successful attack', () => {
  assert.ok(REWARD_KINDS.includes('loseSlots'))
  assert.equal(rewardAmount('1', 3), 1)
  const change = compileRule({ rule: 'reward', award: 'loseSlots', amount: '1', when: 'rollAnySuccess', timing: 'after' })
  const rule = unwrapTriggered(change)
  assert.equal(rule.when, 'rollAnySuccess')
  assert.equal(rule.timing, 'after')
  assert.deepEqual(JSON.parse(rule.change.value), { award: 'loseSlots', amount: '1' })
  // On the skill, it fires for its own attacks only, when the hit's damage lands.
  const entry = { ...rule, source: 'Noggin Nocker', effectId: 'e', itemId: 'i', itemName: 'Noggin Nocker', itemType: 'skill', index: 0 }
  const hit = { timing: 'after', afterPhase: true }
  assert.equal(matchTriggers([entry], ['rollSuccess', 'rollAnySuccess'], { ...hit, sources: ['Noggin Nocker'] }).length, 1)
  assert.equal(matchTriggers([entry], ['rollSuccess', 'rollAnySuccess'], { ...hit, sources: ['Pugilism'] }).length, 0)
  assert.equal(matchTriggers([entry], ['rollFail', 'rollAnyFail'], { ...hit, sources: ['Noggin Nocker'] }).length, 0)
  assert.equal(matchTriggers([entry], ['rollAnySuccess'], { timing: 'before', afterPhase: true, sources: ['Noggin Nocker'] }).length, 0)
})
