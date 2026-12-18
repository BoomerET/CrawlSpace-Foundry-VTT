import test from 'node:test'
import assert from 'node:assert/strict'
import { catcherDr, catcherIgnoresDebuffs, dodgeFreeEvade, dodgeMarksOnEvade, tauntedAttackCount, tauntEvadeAdvantage, tauntFreeEvade, tauntRangeFeet, triesSkillOn } from '../src/rules/catcher.ts'

test('Catcher adds 5 DR at Ranks 5, 10 and 15', () => {
  assert.equal(catcherDr(0), 0)
  assert.equal(catcherDr(4), 0)
  assert.equal(catcherDr(5), 5)
  assert.equal(catcherDr(9), 5)
  assert.equal(catcherDr(10), 10)
  assert.equal(catcherDr(15), 15)
  assert.equal(catcherDr(20), 15)
  assert.equal(catcherIgnoresDebuffs(14), false)
  assert.equal(catcherIgnoresDebuffs(15), true)
})

test('an untried skill is picked up on the tutorial floors (1 to 3), as upkeep can learn it there', () => {
  assert.equal(triesSkillOn(1), true)
  assert.equal(triesSkillOn(2), true)
  assert.equal(triesSkillOn(3), true)
  assert.equal(triesSkillOn(4), false)
  assert.equal(triesSkillOn(undefined), true)
})

test('Dodge marks on Evade below Rank 5 and makes Evade free at Rank 15', () => {
  assert.equal(dodgeMarksOnEvade(0), true)
  assert.equal(dodgeMarksOnEvade(4), true)
  assert.equal(dodgeMarksOnEvade(5), false)
  assert.equal(dodgeFreeEvade(14), false)
  assert.equal(dodgeFreeEvade(15), true)
})

test('Taunt takes one attack per degree of Success, with free Evades from Rank 5', () => {
  assert.equal(tauntedAttackCount('Miss'), 0)
  assert.equal(tauntedAttackCount('Hit'), 1)
  assert.equal(tauntedAttackCount('Amazing hit'), 2)
  assert.equal(tauntedAttackCount('Critical hit'), 3)
  assert.equal(tauntFreeEvade(4), false)
  assert.equal(tauntFreeEvade(5), true)
  assert.equal(tauntEvadeAdvantage(14), false)
  assert.equal(tauntEvadeAdvantage(15), true)
  assert.equal(tauntRangeFeet(9), 30)
  assert.equal(tauntRangeFeet(10), 60)
})
