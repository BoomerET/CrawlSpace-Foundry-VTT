import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calmHourMana, calmHoursDue, canMeditate, clockCalmHours, combatRecoveryMana, pressedCalmHours, meditationMana, meditationTier, recentMeditations } from '../src/rules/mana-recovery.ts'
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

// Times count up in seconds; the floor clock counts down, so "4h 37m left" is 37m before "4h 00m left".
const M = 60
const H = 3600

test('Pressed Hourly Recovery: a Meditation in it or less than an hour before it takes one hour', () => {
  const meditated = 10 * H
  // Meditate, GM doesn't skip, rest 13 minutes later for an hour: no mana that hour.
  assert.equal(pressedCalmHours(1, [meditated], meditated + 13 * M + H), 0)
  // Meditate, GM skips 10 minutes, rest 43 minutes after the Meditation began: still that hour's mana.
  assert.equal(pressedCalmHours(1, [meditated], meditated + 43 * M + H), 0)
  // Rest 2h 23m later: a full Calm Hour.
  assert.equal(pressedCalmHours(1, [meditated], meditated + 143 * M + H), 1)
  // Exactly an hour later: a full Calm Hour.
  assert.equal(pressedCalmHours(1, [meditated], meditated + H + H), 1)
  // Only one hour of a longer rest.
  assert.equal(pressedCalmHours(2, [meditated], meditated + 13 * M + 2 * H), 1)
  // Meditate during an hour that already passed on the clock, then recover it without moving the clock.
  assert.equal(pressedCalmHours(1, [meditated], meditated + 30 * M), 0)
  // Rest, then Meditate 30 minutes later: that rest already paid out; the Meditation takes the next one if soon.
  assert.equal(pressedCalmHours(1, [meditated], meditated - 30 * M), 1)
  assert.equal(pressedCalmHours(1, [meditated], meditated + 20 * M + H), 0)
  // Counted once: a second recovery straight after doesn't count it again.
  assert.equal(pressedCalmHours(1, [meditated], meditated + 13 * M + 2 * H, meditated + 13 * M + H), 1)
  assert.equal(pressedCalmHours(3, [], 10800), 3)
})

test('Calm hours on the clock: whole hours since calm time began', () => {
  assert.equal(calmHoursDue(1000, 1000 + H - 1), 0)
  assert.equal(calmHoursDue(1000, 1000 + H), 1)
  assert.equal(calmHoursDue(1000, 1000 + 2.5 * H), 2)
  assert.equal(calmHoursDue(1000, 500), 0)
})

test('Calm hours on the clock: a Meditation in them takes one hour, and denied hours go to it first', () => {
  const since = 10 * H
  // Combat ends, Meditate 5 minutes later, an hour passes: health, no mana.
  assert.equal(clockCalmHours(1, 1, [since + 5 * M], since), 0)
  // Meditation 40 minutes into the hour: the same.
  assert.equal(clockCalmHours(1, 1, [since + 40 * M], since), 0)
  // Two hours due, one Meditation: one Calm Hour.
  assert.equal(clockCalmHours(2, 2, [since + 70 * M], since), 1)
  // Two due, GM allows one, one Meditation: the denied hour is the Meditation's, so the allowed one is calm.
  assert.equal(clockCalmHours(2, 1, [since + 70 * M], since), 1)
  // A Meditation before calm time began (before the combat) doesn't count.
  assert.equal(clockCalmHours(1, 1, [since - 20 * M], since), 1)
  // Already counted by an earlier recovery that ended after it.
  assert.equal(clockCalmHours(1, 1, [since + 5 * M], since, since + H), 1)
  // A Meditation the moment the last calm hour ended (clock stopped) belongs to the next hour.
  assert.equal(clockCalmHours(1, 1, [since], since, since), 0)
  assert.equal(clockCalmHours(1, 1, [since + H], since), 1)
  assert.equal(clockCalmHours(3, 3, [], since), 3)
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
