import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HOMEBREW_SETTINGS, SETTING_GROUPS, groupSettings } from '../src/settings/groups.ts'

test('the CrawlSpace settings fall into boxes in a set order, with the empty ones left out', () => {
  const groups = groupSettings(['upkeepAutomation', 'crawlerMarks', 'crawlerFramePlayers', 'bossHealthBar', 'playerUpkeep'])
  assert.deepEqual(groups, [
    { id: 'frames', keys: ['crawlerFramePlayers', 'crawlerMarks'] },
    { id: 'bosses', keys: ['bossHealthBar'] },
    { id: 'upkeep', keys: ['upkeepAutomation', 'playerUpkeep'] },
  ])
})

test('a setting no box names goes in Other, last', () => {
  assert.deepEqual(groupSettings(['somethingNew', 'autoAdvancePhase']), [
    { id: 'combat', keys: ['autoAdvancePhase'] },
    { id: 'other', keys: ['somethingNew'] },
  ])
})

test('every setting is in one box only', () => {
  const keys = SETTING_GROUPS.flatMap((group) => group.keys)
  assert.equal(new Set(keys).size, keys.length)
})

test('the homebrew settings live in the Homebrew window, not in a box; the box holds only its button', () => {
  const boxed = new Set(SETTING_GROUPS.flatMap((group) => group.keys))
  for (const key of HOMEBREW_SETTINGS) assert.equal(boxed.has(key), false, key)
  assert.equal(new Set(HOMEBREW_SETTINGS).size, HOMEBREW_SETTINGS.length)
  assert.ok(HOMEBREW_SETTINGS.includes('manaRecoveryHouseRule'))
  assert.deepEqual(groupSettings(['homebrewMenu', 'autoAdvancePhase']), [
    { id: 'combat', keys: ['autoAdvancePhase'] },
    { id: 'compendiums', keys: ['homebrewMenu'] },
  ])
})
