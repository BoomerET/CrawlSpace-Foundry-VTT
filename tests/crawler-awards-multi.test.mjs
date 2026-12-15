import { test } from 'node:test'
import assert from 'node:assert/strict'
import { awardsEach, missingBoxes } from '../src/rules/crawler-awards.ts'

test('awardsEach: a box of their own only for two or more crawlers, when asked, from a generated or prepared box', () => {
  assert.equal(awardsEach(1, true, 'generate'), false)
  assert.equal(awardsEach(2, false, 'generate'), false)
  assert.equal(awardsEach(2, true, 'generate'), true)
  assert.equal(awardsEach(3, true, 'prepared'), true)
  // A named box rolls its contents when each crawler opens it, so it is never copied.
  assert.equal(awardsEach(3, true, 'named'), false)
})

test('missingBoxes: names the crawlers still without a box', () => {
  const crawlers = [{ uuid: 'Actor.a', name: 'Ana' }, { uuid: 'Actor.b', name: 'Bo' }, { uuid: 'Actor.c', name: 'Cy' }]
  assert.deepEqual(missingBoxes(crawlers, { 'Actor.a': {}, 'Actor.c': {} }), ['Bo'])
  assert.deepEqual(missingBoxes(crawlers, {}), ['Ana', 'Bo', 'Cy'])
  assert.deepEqual(missingBoxes(crawlers, { 'Actor.a': 'x', 'Actor.b': 'y', 'Actor.c': 'z' }), [])
})
