import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CRAWLER_SIGHT_RANGE, crawlerSight } from '../src/rules/token-vision.ts'

test('a crawler token starts seeing 60 ft unless it already has sight set', () => {
  assert.equal(CRAWLER_SIGHT_RANGE, 60)
  // Nothing given, or Foundry's own defaults (vision off, range 0): vision on at 60 ft.
  assert.deepEqual(crawlerSight(undefined), { enabled: true, range: 60 })
  assert.deepEqual(crawlerSight({}), { enabled: true, range: 60 })
  assert.deepEqual(crawlerSight({ enabled: false, range: 0 }), { enabled: true, range: 60 })
  // A range someone set, or vision turned on at range 0, stays.
  assert.equal(crawlerSight({ enabled: false, range: 30 }), null)
  assert.equal(crawlerSight({ enabled: true, range: 120 }), null)
  assert.equal(crawlerSight({ enabled: true, range: 0 }), null)
})

test('crawler creation and the one-time world update use it', () => {
  const actor = readFileSync(new URL('../src/documents/actor.ts', import.meta.url), 'utf8')
  assert.match(actor, /applyCrawlerSight\(this, data\)/)
  const vision = readFileSync(new URL('../src/actors/token-vision.ts', import.meta.url), 'utf8')
  assert.match(vision, /crawlerSightMigrated/)
  assert.match(vision, /actor\.type === 'crawler'/)
})
