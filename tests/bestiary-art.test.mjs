import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ART_VERSION, TOKEN_INDEX_FILE, autoRunReason, hasOwnArt, isPlaceholderArt, knownToken, needsArt, parseTokenIndex, styleFolder, tokenFileName } from '../src/rules/bestiary-art.ts'

test('core icons and empty pictures are placeholders', () => {
  assert.equal(isPlaceholderArt(''), true)
  assert.equal(isPlaceholderArt(undefined), true)
  assert.equal(isPlaceholderArt('icons/svg/mystery-man.svg'), true)
  assert.equal(isPlaceholderArt('icons/svg/paw.svg'), true)
  assert.equal(isPlaceholderArt('modules/crawlspace-bestiary/media/painted/goblin.webp'), false)
  assert.equal(isPlaceholderArt('worlds/x/goblin.png'), false)
})

test('a mob keeps its own portrait or token; placeholders are filled', () => {
  assert.equal(hasOwnArt({ img: 'icons/svg/mystery-man.svg', tokenSrc: 'icons/svg/mystery-man.svg' }), false)
  assert.equal(hasOwnArt({ img: 'icons/svg/mystery-man.svg', tokenSrc: '' }), false)
  assert.equal(hasOwnArt({ img: 'art/goblin.webp', tokenSrc: 'icons/svg/mystery-man.svg' }), true, 'own portrait')
  assert.equal(hasOwnArt({ img: 'icons/svg/mystery-man.svg', tokenSrc: 'tokens/goblin.png' }), true, 'own token')
})

test('it runs by itself the first time, to resume, and after an update, but not after a Skip', () => {
  const versions = { 'crawlspace-content': '0.9.9.36', 'crawlspace-bestiary': '1.3.1' }
  assert.equal(autoRunReason(undefined, versions), 'first')
  assert.equal(autoRunReason({ status: 'running' }, versions), 'resume')
  assert.equal(autoRunReason({ status: 'paused' }, versions), 'resume')
  assert.equal(autoRunReason({ status: 'skipped' }, versions), null)
  assert.equal(autoRunReason({ status: 'done', versions }, versions), null)
  assert.equal(autoRunReason({ status: 'done', versions: { ...versions, 'crawlspace-content': '0.9.9.35' } }, versions), 'update')
  assert.equal(autoRunReason({ status: 'done', versions: { 'crawlspace-content': '0.9.9.36' } }, versions), 'update', 'bestiary newly tracked')
})

test('token files are named by mob and compendium id, the same in every world', () => {
  assert.equal(tokenFileName('Brindle Grub (Large)', 'Compendium.crawlspace-content.mobs.Actor.abcDEF1234567890'), 'brindle-grub-large-34567890.png')
  assert.equal(tokenFileName('!!!', 'Compendium.x.y.Actor.ab'), 'mob-ab.png')
  assert.equal(styleFolder('Painted'), 'painted')
  assert.equal(styleFolder(undefined), 'default')
})

test('tokens an earlier version made are redone; the current ones and the GM’s own art are kept', () => {
  const folders = { root: 'crawlspace-tokens/bestiary', current: 'crawlspace-tokens/bestiary/anime-popout-v2', portraits: 'modules/crawlspace-bestiary/' }
  const book = 'modules/crawlspace-bestiary/media/painted/goblin.webp'
  assert.equal(needsArt({ img: 'icons/svg/skull.svg', tokenSrc: 'icons/svg/skull.svg' }, folders), true, 'placeholder')
  assert.equal(needsArt({ img: book, tokenSrc: 'crawlspace-tokens/bestiary/painted/goblin-x.png' }, folders), true, 'first version')
  assert.equal(needsArt({ img: book, tokenSrc: 'crawlspace-tokens/bestiary/anime-popout-v2/goblin-x.png' }, folders), false, 'current')
  assert.equal(needsArt({ img: 'worlds/w/my-goblin.webp', tokenSrc: 'crawlspace-tokens/bestiary/painted/goblin-x.png' }, folders), false, 'GM’s own portrait since')
  assert.equal(needsArt({ img: 'icons/svg/skull.svg', tokenSrc: 'tokens/mine.png' }, folders), false, 'GM’s own token')
})

test('a new token look makes a finished world run again', () => {
  const versions = { art: ART_VERSION, 'crawlspace-content': '1' }
  assert.equal(autoRunReason({ status: 'done', versions: { 'crawlspace-content': '1' } }, versions), 'update')
  assert.equal(autoRunReason({ status: 'done', versions }, versions), null)
})

test('the token index reads only name → true/false entries', () => {
  assert.deepEqual(parseTokenIndex('{"goblin-abc.png":true,"rat-def.png":false,"bad":1}'), { 'goblin-abc.png': true, 'rat-def.png': false })
  assert.deepEqual(parseTokenIndex(''), {})
  assert.deepEqual(parseTokenIndex('not json'), {})
  assert.deepEqual(parseTokenIndex('[true]'), {})
  assert.equal(TOKEN_INDEX_FILE, 'index.json')
})

test('a token is linked again without drawing only when its file and its look are both known', () => {
  const files = new Set(['goblin-abc.png', 'rat-def.png', 'bat-ghi.png'])
  const index = { 'goblin-abc.png': true, 'rat-def.png': false, 'lost-jkl.png': true }
  assert.deepEqual(knownToken('goblin-abc.png', files, index), { popOut: true })
  assert.deepEqual(knownToken('rat-def.png', files, index), { popOut: false })
  assert.equal(knownToken('bat-ghi.png', files, index), null, 'file but no index entry: fit it once')
  assert.equal(knownToken('lost-jkl.png', files, index), null, 'index entry but the file is gone: draw it')
})
