import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calmHourMana, calmHours, canMeditate, combatRecoveryMana, meditationMana, meditationTier, recentMeditations } from '../src/rules/mana-recovery.ts'
import { recoverCrawler } from '../src/rules/upkeep.ts'
import { floorCheckDc } from '../src/rules/floor-checks.ts'

test('Calm Hour recovers 20% of max mana, rounded down, minimum 5', () => {
  assert.equal(calmHourMana(25), 5)
  assert.equal(calmHourMana(60), 12)
  assert.equal(calmHourMana(110), 22)
  assert.equal(calmHourMana(10), 5)
  assert.equal(calmHourMana(0), 5)
})

test('Combat Recovery is half the floor, rounded up', () => {
  assert.equal(combatRecoveryMana(3), 2)
  assert.equal(combatRecoveryMana(6), 3)
  assert.equal(combatRecoveryMana(11), 6)
  assert.equal(combatRecoveryMana(0), 0)
})

test('Meditation DC is 10 + floor', () => {
  assert.equal(floorCheckDc(4, 'stat'), 14)
})

test('Meditation results map to the four tiers', () => {
  assert.equal(meditationTier('Critical hit'), 'criticalSuccess')
  assert.equal(meditationTier('Amazing hit'), 'success')
  assert.equal(meditationTier('Hit'), 'success')
  assert.equal(meditationTier('Miss'), 'failure')
  assert.equal(meditationTier('Major miss'), 'failure')
  assert.equal(meditationTier('Crit miss'), 'criticalFailure')
})

test('Meditation recovers a share of max mana, rounded down', () => {
  assert.equal(meditationMana('criticalSuccess', 60), 12)
  assert.equal(meditationMana('success', 60), 6)
  assert.equal(meditationMana('failure', 30), 1)
  assert.equal(meditationMana('criticalFailure', 110), 0)
})

test('Meditation once per hour', () => {
  assert.equal(canMeditate([], 10000), true)
  assert.equal(canMeditate([7000], 10600), true)
  assert.equal(canMeditate([7000], 10599), false)
  assert.equal(canMeditate([7500], 10000), false)
  assert.deepEqual(recentMeditations([0, 50000, 90000], 100000), [50000, 90000])
})

test('Hours used for Meditation are not Calm Hours', () => {
  assert.equal(calmHours(3, [10000], 10800), 2)
  assert.equal(calmHours(1, [3000], 10800), 1)
  assert.equal(calmHours(1, [10000], 10800), 0)
  assert.equal(calmHours(3, [], 10800), 3)
  // Meditate, then Hourly Recovery: the clock moves from 7200 to 10800 after the Meditation at 7200.
  assert.equal(calmHours(1, [7200], 10800), 0)
  // Hourly Recovery that skips time: the Meditation is at the same moment.
  assert.equal(calmHours(1, [10800], 10800), 0)
  assert.equal(calmHours(2, [7200, 10800], 10800), 0)
  // Meditation moved the clock from 6600 to 7200, then Hourly Recovery ran from 7200 to 10800.
  assert.equal(calmHours(1, [6600], 10800), 0)
  // A Meditation that ended well before this recovery began is not counted in it.
  assert.equal(calmHours(1, [6000], 10800), 1)
})

test('Hourly recovery: standard 5 per hour, house rule Calm Hours', () => {
  assert.equal(recoverCrawler('hourly', 50, 0, 60, 2).mana, 10)
  assert.equal(recoverCrawler('hourly', 50, 0, 60, 2, 2).mana, 24)
  assert.equal(recoverCrawler('hourly', 50, 0, 60, 2, 1).mana, 12)
  assert.equal(recoverCrawler('hourly', 50, 55, 60, 2, 2).mana, 60)
  // Meditating costs Calm Hour mana, not health recovery.
  assert.equal(recoverCrawler('hourly', 50, 0, 60, 2, 0).health, 70)
})

test('Short and Long Rests are unchanged', () => {
  assert.equal(recoverCrawler('short', 50, 0, 61).mana, 30)
  assert.equal(recoverCrawler('long', 50, 0, 61).mana, 61)
  assert.equal(recoverCrawler('full', 50, 0, 61).mana, 61)
})
