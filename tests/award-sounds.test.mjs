import { test } from 'node:test'
import assert from 'node:assert/strict'
import { awardSoundSource, hearsCrawlerSound, newQuests } from '../src/rules/award-sounds.ts'

test('an achievement or quest sound plays only when the GM set one and this computer allows sound bites', () => {
  assert.equal(awardSoundSource('', true), null)
  assert.equal(awardSoundSource('   ', true), null)
  assert.equal(awardSoundSource(undefined, true), null)
  assert.equal(awardSoundSource(' sounds/ding.ogg ', true), 'sounds/ding.ogg')
  assert.equal(awardSoundSource('sounds/ding.ogg', false), null)
})

test('a quest is new to the crawlers when it is accepted for the first time', () => {
  const before = new Map([['offered', 'offered'], ['old', 'accepted'], ['done', 'completed']])
  const quests = [
    { id: 'offered', status: 'accepted' },
    { id: 'old', status: 'accepted' },
    { id: 'done', status: 'accepted' },
    { id: 'brandNew', status: 'accepted' },
    { id: 'stillOffered', status: 'offered' },
    { id: 'finished', status: 'completed' },
  ]
  assert.deepEqual(newQuests(before, quests), ['offered', 'brandNew'])
})

test("only a crawler's own players hear its sound, never the GM", () => {
  assert.equal(hearsCrawlerSound({ isGM: false }, true), true)
  assert.equal(hearsCrawlerSound({ isGM: false }, false), false)
  assert.equal(hearsCrawlerSound({ isGM: true }, true), false)
})
