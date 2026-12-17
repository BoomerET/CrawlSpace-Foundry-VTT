import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  animalDifficulty,
  canCarry,
  followerRank,
  guideResult,
  mountHealthSlots,
  petHealthSlots,
  petLevelAfterCrawlerLevel,
  petLevelAfterCrawlerLevels,
  petPendingStatPoints,
  ranksFollowFloor,
  regenerationAfterDeath,
  sizeValue,
  tameResult,
  tierOf,
} from '../src/rules/pets.ts'
import { durationSeconds } from '../src/rules/time.ts'

test('pets level twice per crawler level until 15, then once', () => {
  assert.equal(petLevelAfterCrawlerLevel(1), 3)
  assert.equal(petLevelAfterCrawlerLevel(13), 15)
  assert.equal(petLevelAfterCrawlerLevel(14), 15)
  assert.equal(petLevelAfterCrawlerLevel(15), 16)
  assert.equal(petLevelAfterCrawlerLevel(20), 21)
})

test('a crawler gaining several levels at once (1d2 grinding, an award) levels its pet once for each', () => {
  assert.equal(petLevelAfterCrawlerLevels(1, 1), 3)
  assert.equal(petLevelAfterCrawlerLevels(1, 2), 5)
  assert.equal(petLevelAfterCrawlerLevels(13, 2), 16)
  assert.equal(petLevelAfterCrawlerLevels(4, 0), 4)
  assert.equal(petLevelAfterCrawlerLevels(4, -1), 4)
})

test('pet health slots: size at level 1, +1 a level, at most 10; mounts keep their size', () => {
  assert.equal(petHealthSlots('2', 1), 2)
  assert.equal(petHealthSlots('3', 4), 6)
  assert.equal(petHealthSlots('5', 12), 10)
  assert.equal(petHealthSlots('', 1), 4)
  assert.equal(mountHealthSlots('5'), 5)
  assert.equal(sizeValue('9'), 8)
})

test('3 stat points per level gained', () => {
  assert.equal(petPendingStatPoints(3, 1), 6)
  assert.equal(petPendingStatPoints(3, 3), 0)
  assert.equal(petPendingStatPoints(1, 1), 0)
})

test('pet and minion Ranks are the floor, unless overridden', () => {
  assert.equal(followerRank(4), 4)
  assert.equal(followerRank(4, 7), 7)
  assert.equal(followerRank(4, null), 4)
  assert.ok(ranksFollowFloor({ type: 'companion' }))
  assert.ok(ranksFollowFloor({ type: 'minion' }))
  assert.ok(!ranksFollowFloor({ type: 'crawler' }))
  assert.ok(!ranksFollowFloor({ type: 'mob' }))
})

test('taming climbs the attitude ladder', () => {
  assert.equal(animalDifficulty(1, 3), 14)
  assert.deepEqual(tameResult('hostile', 'success'), { attitude: 'hostile', outcome: 'none' })
  assert.deepEqual(tameResult('hostile', 'amazing'), { attitude: 'calm', outcome: 'up' })
  assert.deepEqual(tameResult('calm', 'success'), { attitude: 'friendly', outcome: 'up' })
  assert.deepEqual(tameResult('friendly', 'critical'), { attitude: 'bonded', outcome: 'up' })
  assert.deepEqual(tameResult('friendly', 'majorFail'), { attitude: 'friendly', outcome: 'lockout' })
  assert.deepEqual(tameResult('calm', 'criticalFail'), { attitude: 'hostile', outcome: 'attacks' })
})

test('guiding a pet into a fight', () => {
  assert.equal(guideResult(tierOf('Hit')), 'fights')
  assert.equal(guideResult(tierOf('Amazing hit')), 'frothing')
  assert.equal(guideResult(tierOf('Critical hit')), 'frothing')
  assert.equal(guideResult(tierOf('Miss')), 'staysOut')
  assert.equal(guideResult(tierOf('Major miss')), 'hides')
  assert.equal(guideResult(tierOf('Crit miss')), 'hides')
})

test('mounts carry smaller riders; regeneration reverts every fifth death', () => {
  assert.ok(canCarry('5', '4'))
  assert.ok(!canCarry('4', '4'))
  assert.deepEqual(regenerationAfterDeath(0), { deaths: 1, revert: false })
  assert.deepEqual(regenerationAfterDeath(4), { deaths: 5, revert: true })
})

test('durations per Rank scale with the Rank and stay manual without one', () => {
  assert.equal(durationSeconds('1 minute per Rank', 4), 240)
  assert.equal(durationSeconds('2 minutes per Rank', 7), 840)
  assert.equal(durationSeconds('3 minutes per rank.', 12), 2160)
  assert.equal(durationSeconds('1 minute per Rank'), null)
  assert.equal(durationSeconds('1 minute per Rank', 0), null)
  assert.equal(durationSeconds('10 minutes'), 600)
  assert.equal(durationSeconds('1 hour or 1 hour'), 3600)
})

test('a pet places its stat points from Floor 3, as a crawler does', () => {
  const source = readFileSync(new URL('../src/actors/pets.ts', import.meta.url), 'utf8')
  const assign = source.slice(source.indexOf('export async function assignPetStats'))
  assert.match(assign.slice(0, assign.indexOf('DialogV2.prompt')), /if \(!canAssignStats\(Number\(actor\.system\.floor\) \|\| 0\)\) return/)
})

test('a pet\'s stat point button shows while points wait, usable only from its floor 3', async () => {
  const { petStatButton } = await import('../src/rules/pets.ts')
  assert.equal(petStatButton(1, 1, 5), null)
  assert.deepEqual(petStatButton(3, 1, 1), { points: 6, ready: false })
  assert.deepEqual(petStatButton(3, 1, 2), { points: 6, ready: false })
  assert.deepEqual(petStatButton(3, 1, 3), { points: 6, ready: true })
  // The sheet disables the button, with its reason, until then.
  const header = readFileSync(new URL('../templates/actor/mob-header.hbs', import.meta.url), 'utf8')
  assert.match(header, /data-action="assignPetStats" \{\{#unless petHeader\.statButton\.ready\}\}disabled/)
})
