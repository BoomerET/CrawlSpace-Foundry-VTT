import test from 'node:test'
import assert from 'node:assert/strict'
import { isOpposed, normalizeCheckType, opposedDifficulty, opposedStat, opposedStatsIn } from '../src/rules/opposed.ts'

test('a check type names the stat it opposes', () => {
  assert.equal(opposedStat('Cha-Opposed'), 'cha')
  assert.equal(opposedStat('INT Opposed'), 'int')
  assert.equal(opposedStat('Strength-Opposed'), 'str')
  assert.equal(opposedStat('Opposed'), null)
  assert.equal(opposedStat('Unopposed'), null)
  assert.equal(opposedStat('Attack'), null)
})

test('a plain Opposed check takes its stat from the text; others are left alone', () => {
  assert.equal(normalizeCheckType('Opposed', '<p>After seeing where the Mob Attacks are headed, make an Int-Opposed Skill Check.</p>'), 'Int-Opposed')
  assert.equal(normalizeCheckType('opposed', 'Make a STR-Opposed Escape Artist Skill Check.'), 'Str-Opposed')
  assert.equal(normalizeCheckType('Opposed', 'Roll against the target.'), 'Opposed')
  assert.equal(normalizeCheckType('CHA opposed'), 'Cha-Opposed')
  assert.equal(normalizeCheckType('Unopposed', 'make an Int-Opposed check'), 'Unopposed')
  assert.equal(normalizeCheckType('Attack', 'Dex-Opposed'), 'Attack')
})

test('texts list each opposed stat once, in order; Unopposed and words like Constant are not stats', () => {
  assert.deepEqual(opposedStatsIn('a Cha-Opposed check, then a Dex Opposed one, then Cha-Opposed again'), ['cha', 'dex'])
  assert.deepEqual(opposedStatsIn('Unopposed. Constant opposed pressure.'), [])
})

test('opposed checks of any kind, and the target Difficulty', () => {
  assert.ok(isOpposed('Opposed'))
  assert.ok(isOpposed('Int-Opposed'))
  assert.ok(!isOpposed('Unopposed'))
  assert.equal(opposedDifficulty(3, 4), 17)
  assert.equal(opposedDifficulty(-1, 2), 11)
  assert.equal(opposedDifficulty(undefined, undefined), 10)
})

test('book text: non-breaking hyphens, "Opposed by INT", and undamaging Attacks that are opposed checks', async () => {
  const { opposedInsteadOfAttack, opposedCheckIn } = await import('../src/rules/opposed.ts')
  assert.equal(normalizeCheckType('Opposed', 'Lie or misdirect, opposed by INT.'), 'Int-Opposed')
  assert.equal(normalizeCheckType('Opposed', 'Detect deception, opposed by CHA.'), 'Cha-Opposed')
  assert.equal(opposedCheckIn('Make a single Cha‑Opposed Spell Check vs. the Undead Mobs'), 'cha')
  assert.equal(opposedInsteadOfAttack('Attack', '', 'Make an Int‑Opposed Spell Check against a non-Boss target'), 'Int-Opposed')
  assert.equal(opposedInsteadOfAttack('Attack', '2d6', 'Make an Int-Opposed Spell Check'), null)
  assert.equal(opposedInsteadOfAttack('Attack', '', 'The Rank of this Spell is used in the Opposed Difficulty to escape'), null)
  assert.equal(opposedInsteadOfAttack('Unopposed', '', 'Make an Int-Opposed Spell Check'), null)
})
