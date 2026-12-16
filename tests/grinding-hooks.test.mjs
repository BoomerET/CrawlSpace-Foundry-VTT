import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../src/apps/grinding.ts', import.meta.url), 'utf8')

test('the Grinding window lets modules add sections and hears back once the session is done', () => {
  const options = source.indexOf("Hooks.callAll('crawlspace.grindingOptions'")
  const prompt = source.indexOf('DialogV2.prompt', options)
  const complete = source.indexOf("Hooks.callAll('crawlspace.grindingComplete'")
  assert.ok(options > 0 && prompt > options, 'sections are gathered before the window opens')
  assert.ok(source.includes('${sections.join(\'\')}'), 'the sections are in the window')
  assert.equal(source.split("Hooks.callAll('crawlspace.grindingComplete'").length, 2, 'fired in one place')
  // After the last chat card, so a cancelled session (any early return) never fires it.
  assert.ok(complete > source.lastIndexOf('await ChatMessage.create('))
  const end = source.slice(complete)
  assert.ok(!/return\b/.test(end.slice(0, end.indexOf('\n}'))))
})

test('the search check uses the floor skill Difficulty and the system roll', () => {
  const explore = readFileSync(new URL('../src/apps/explore-check.ts', import.meta.url), 'utf8')
  assert.match(explore, /floorCheckDc\([^)]*'skill'\)/)
  assert.match(explore, /rollCheck\(actor/)
  assert.match(readFileSync(new URL('../src/crawlspace.ts', import.meta.url), 'utf8'), /exploreCheck \}/)
})

test('grinding hours are the crawlers\' alone, and a level they bring levels the crawler\'s pets', () => {
  const grinding = readFileSync(new URL('../src/apps/grinding.ts', import.meta.url), 'utf8')
  assert.match(grinding, /actors = actors\.filter\(\(actor: any\) => actor\?\.type === 'crawler'\)/)
  assert.match(grinding, /levelPetsWith\(entry\.actor, gained\)/)
  assert.match(readFileSync(new URL('../src/actors/space-training.ts', import.meta.url), 'utf8'), /levelPetsWith\(crawler, level - startLevel\)/)
  assert.match(readFileSync(new URL('../src/apps/table-tools.ts', import.meta.url), 'utf8'), /levelPetsWith\(actor, amount\)/)
})
