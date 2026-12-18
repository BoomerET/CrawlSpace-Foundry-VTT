import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestionsFor } from '../src/sheets/suggest.ts'

const names = ['Throwing', 'Bow', 'Explosives Handling', 'Crossbow', 'Fireball']

test('an empty box lists every option', () => assert.deepEqual(suggestionsFor(names, ''), names))
test('names starting with the text come first, then ones containing it', () => assert.deepEqual(suggestionsFor(names, 'bo'), ['Bow', 'Crossbow']))
test('matching ignores case', () => assert.deepEqual(suggestionsFor(names, 'FIRE'), ['Fireball']))
test('the list is capped', () => assert.equal(suggestionsFor(names, '', 2).length, 2))
