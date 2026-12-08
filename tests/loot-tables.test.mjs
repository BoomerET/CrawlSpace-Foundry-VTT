import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { rewardTable } from '../src/rules/reward-tables.ts'

// The shared loot data uses extensionless imports, so bundle the module for Node.
const dir = mkdtempSync(join(tmpdir(), 'crawl-loot-tables-'))
const outfile = join(dir, 'loot-tables.mjs')
buildSync({ entryPoints: ['src/rules/loot-tables.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' })
const L = await import(pathToFileURL(outfile).href)
rmSync(dir, { recursive: true, force: true })

/** A fixed sequence of rng() values. */
const seq = (...values) => {
  let at = 0
  return () => values[at++ % values.length]
}
const plan = (cell, extra = {}) => L.planCell(cell, { key: 'Adventurer|Bronze', goldAllowed: true, tierGold: () => 100, lookup: () => null, ...extra })
const item = (id, weight = 1, quantity = '1') => ({ id, kind: 'item', uuid: `Item.${id}`, name: id, weight, quantity })
const custom = (base = 'default', id = 'c1') => L.newSystem('Mine', base, 1, id)

test('cell keys', () => {
  assert.equal(L.cellKey('Adventurer', 'Gold'), 'Adventurer|Gold')
  assert.deepEqual(L.parseCellKey('Adventurer|Gold'), { type: 'Adventurer', tier: 'Gold' })
  assert.equal(L.parseCellKey('Nope|Gold'), null)
  assert.equal(L.ALL_KEYS.length, 120)
})

test('Default and Homebrew cells', () => {
  const cell = L.defaultCell('Adventurer', 'Gold')
  assert.equal(cell.rolls, '0')
  assert.ok(cell.fixed.some((entry) => entry.kind === 'gold' && entry.quantity === 'tier'))
  assert.deepEqual(L.defaultCell('Earth', 'Bronze').fixed.map((entry) => entry.gen), ['earth'])
  const rows = rewardTable('Adventurer', 'Bronze')
  const homebrew = L.homebrewCell('Adventurer', 'Bronze')
  assert.equal(homebrew.entries.length, rows.length)
  assert.equal(homebrew.entries.reduce((sum, entry) => sum + entry.weight, 0), 100)
  // Not on the sheet: Default's cell.
  assert.deepEqual(L.homebrewCell('Adventurer', 'Celestial'), L.defaultCell('Adventurer', 'Celestial'))
})

test('frequency presets halve each step', () => {
  assert.deepEqual(L.FREQUENCIES.map(([, weight]) => weight), [16, 8, 4, 2, 1])
  assert.equal(L.frequencyOf(4), 'uncommon')
  assert.equal(L.frequencyOf(5), null)
  assert.equal(L.frequencyWeight('veryRare'), 1)
})

test('percentages round down; pickEntry skips zero weights', () => {
  assert.deepEqual(L.percentages([{ weight: 1 }, { weight: 2 }]), [33.3, 66.6])
  assert.deepEqual(L.percentages([{ weight: 0 }]), [0])
  const entries = [{ id: 'a', weight: 0 }, { id: 'b', weight: 3 }]
  assert.equal(L.pickEntry(entries, () => 0).id, 'b')
  assert.equal(L.pickEntry([{ weight: 0 }]), null)
})

test('rollDice, scaleFormula and addToFormula', () => {
  assert.equal(L.rollDice('3'), 3)
  assert.equal(L.rollDice('2d6', () => 0.99), 12)
  assert.equal(L.rollDice('1d4+1', () => 0), 2)
  assert.equal(L.rollDice('1d6 x 1,000', () => 0), 1000)
  assert.equal(L.rollDice('2d6*1.5', () => 0), 3)
  assert.equal(L.rollDice('1d4-5', () => 0), 0)
  assert.equal(L.rollDice('junk'), 0)
  assert.ok(L.validFormula('tier*2', true))
  assert.ok(!L.validFormula('tier*2'))
  assert.equal(L.goldAmount('tier*1.5', () => 101), 151)
  assert.equal(L.scaleFormula('tier', 2), 'tier*2')
  assert.equal(L.scaleFormula('tier*2', 0.5), 'tier')
  assert.equal(L.scaleFormula('2d6*100', 1.5), '2d6*150')
  assert.equal(L.scaleFormula('3', 1.5), '4')
  assert.equal(L.addToFormula('2', 1), '3')
  assert.equal(L.addToFormula('1', -5), '0')
  assert.equal(L.addToFormula('1d4', 1), '1d4+1')
  assert.equal(L.addToFormula('1d4+1', -1), '1d4')
})

test('planCell: guaranteed first, then random picks; gold follows the floor rule', () => {
  const cell = { rolls: '2', fixed: [{ id: 'g', kind: 'gold', weight: 1, quantity: 'tier' }], entries: [item('a', 1), item('b', 3)] }
  const result = plan(cell, { rng: seq(0, 0.9) })
  assert.deepEqual(result.draws.map((draw) => [draw.entry.id, draw.count, draw.random]), [['g', 100, false], ['a', 1, true], ['b', 1, true]])
  assert.deepEqual(result.picks, ['a', 'b'])
  assert.deepEqual(plan(cell, { goldAllowed: false, rng: () => 0 }).draws.map((draw) => draw.entry.id), ['a', 'a'])
})

test('planCell: generosity, tier bonus, gold off and unique', () => {
  const cell = { rolls: '2', fixed: [{ id: 'g', kind: 'gold', weight: 1, quantity: '10' }], entries: [item('a'), item('b')] }
  const generous = plan(cell, { rng: () => 0, settings: { generosity: 1.5, bonus: 1 } })
  // 2 rolls × 1.5 = 3, +1 = 4; gold 10 × 1.5 = 15.
  assert.equal(generous.picks.length, 4)
  assert.equal(generous.draws[0].count, 15)
  assert.equal(plan(cell, { rng: () => 0, settings: { gold: false } }).draws.filter((draw) => draw.entry.kind === 'gold').length, 0)
  const unique = plan(cell, { rng: () => 0, settings: { unique: true, bonus: 3 } })
  assert.deepEqual(unique.picks, ['a', 'b'])
  // A box with no random rewards puts bonus and generosity on its first generated reward.
  const generated = L.defaultCell('Adventurer', 'Bronze')
  const before = plan(generated, { rng: () => 0 }).draws.find((draw) => draw.entry.gen === 'item').count
  const after = plan(generated, { rng: () => 0, settings: { bonus: 2 } }).draws.find((draw) => draw.entry.gen === 'item').count
  assert.equal(after, before + 2)
})

test('planCell follows sub-tables and stops loops', () => {
  const loop = { rolls: '0', fixed: [{ id: 't', kind: 'table', weight: 1, quantity: '1', cell: 'Adventurer|Bronze' }, item('x')], entries: [] }
  const result = plan(loop, { lookup: () => loop })
  assert.equal(result.draws.filter((draw) => draw.entry.id === 'x').length, 5)
  assert.ok(result.notes.some((note) => note.includes('skipped')))
})

test('systems: built-ins resolve to their own cells; Custom inherits and overrides', () => {
  const homebrew = L.builtinSystem('homebrew')
  assert.equal(L.resolveCell(homebrew, 'Adventurer', 'Bronze').cell.entries.length, rewardTable('Adventurer', 'Bronze').length)
  assert.equal(L.resolveCell(homebrew, 'Adventurer', 'Bronze').inherited, false)
  const mine = custom('homebrew')
  assert.equal(L.resolveCell(mine, 'Adventurer', 'Bronze').inherited, true)
  const edited = L.editCell(mine, 'Adventurer|Bronze', (cell) => void (cell.rolls = '2'), 5)
  assert.equal(L.resolveCell(edited, 'Adventurer', 'Bronze').cell.rolls, '2')
  assert.equal(L.resolveCell(edited, 'Adventurer', 'Bronze').edited, true)
  assert.equal(mine.cells['Adventurer|Bronze'], undefined, 'the original system is not changed')
  assert.deepEqual(Object.keys(edited.cells), ['Adventurer|Bronze'], 'only the changed box is stored')
  assert.equal(edited.edited['Adventurer|Bronze'], 5)
  const reset = L.resetCell(edited, 'Adventurer|Bronze')
  assert.deepEqual(reset.cells, {})
  // A copy of another Custom system keeps its boxes and settings under a new id.
  const copy = L.newSystem('Copy', { ...edited, quick: { gold: false } }, 9, 'c2')
  assert.equal(copy.id, 'c2')
  assert.equal(copy.cells['Adventurer|Bronze'].rolls, '2')
  assert.equal(copy.quick.gold, false)
  assert.equal(L.newSystem('Blank', 'blank').base, 'blank')
})

test('Quick Settings: per system, box settings win', () => {
  const mine = { ...custom(), quick: { generosity: 2, bonus: { Gold: 1 } } }
  assert.deepEqual(L.quickSettings(L.builtinSystem('default')), L.QUICK_DEFAULTS)
  assert.equal(L.quickSettings(mine).bonus.Gold, 1)
  assert.equal(L.quickSettings(mine).bonus.Bronze, 0)
  const cell = { rolls: '1', fixed: [], entries: [], settings: { generosity: 0.5 } }
  assert.deepEqual(L.boxSettings(mine, cell, 'Gold'), { generosity: 0.5, bonus: 1, gold: true, unique: false })
})

test('templates', () => {
  assert.deepEqual(L.templateCell('generated', 'Adventurer', 'Gold'), L.defaultCell('Adventurer', 'Gold'))
  assert.equal(L.templateCell('curated', 'Adventurer', 'Gold').rolls, '1')
  const hybrid = L.templateCell('hybrid', 'Adventurer', 'Gold')
  assert.ok(hybrid.fixed.length && hybrid.rolls === '1')
  assert.equal(L.templateCell('guaranteed', 'Adventurer', 'Gold').rolls, '0')
  assert.deepEqual(L.cellKinds(L.homebrewCell('Adventurer', 'Bronze')), { generated: false, curated: true })
})

test('copyCell: parts, probabilities only, and no self sub-tables', () => {
  const source = { rolls: '2', fixed: [item('f')], entries: [item('a', 16), { id: 't', kind: 'table', weight: 1, quantity: '1', cell: 'Adventurer|Gold' }], settings: { gold: false } }
  const target = { rolls: '1', fixed: [], entries: [item('a', 1), item('b', 1)] }
  const all = L.copyCell(source, target, ['all'], 'Adventurer|Gold')
  assert.equal(all.entries.length, 1, 'the sub-table onto itself is dropped')
  assert.equal(all.rolls, '2')
  assert.deepEqual(all.settings, { gold: false })
  assert.notEqual(all.fixed[0].id, 'f')
  const weights = L.copyCell(source, target, ['weights'], 'Adventurer|Silver')
  assert.deepEqual(weights.entries.map((entry) => entry.weight), [16, 1])
  assert.deepEqual(weights.fixed, [])
  const fixed = L.copyCell(source, target, ['fixed'], 'Adventurer|Silver')
  assert.equal(fixed.fixed.length, 1)
  assert.equal(fixed.entries.length, 2)
})

test('bulk changes: targets, filters, preview and reset to inherited', () => {
  const mine = L.editCell(custom('default'), 'Adventurer|Bronze', (cell) => void cell.entries.push(item('a')))
  assert.equal(L.bulkTargets(mine, ['Adventurer'], ['Bronze', 'Silver'], 'all').length, 2)
  assert.deepEqual(L.bulkTargets(mine, ['Adventurer'], ['Bronze', 'Silver'], 'customized'), ['Adventurer|Bronze'])
  assert.deepEqual(L.bulkTargets(mine, ['Adventurer'], ['Bronze', 'Silver'], 'inherited'), ['Adventurer|Silver'])
  const keys = ['Adventurer|Bronze', 'Adventurer|Silver']
  const gold = L.applyBulk(mine, keys, { op: 'scaleGold', factor: 2 })
  assert.equal(gold.changed.length, 2)
  assert.equal(L.resolveCell(gold.system, 'Adventurer', 'Silver').cell.fixed.find((entry) => entry.kind === 'gold').quantity, 'tier*2')
  const removed = L.applyBulk(mine, keys, { op: 'removeRandom', match: 'item:Item.a' })
  assert.deepEqual(removed.changed, ['Adventurer|Bronze'])
  const swapped = L.applyBulk(mine, keys, { op: 'replaceGen', from: 'item', to: 'potion' })
  assert.ok(L.resolveCell(swapped.system, 'Adventurer', 'Silver').cell.fixed.every((entry) => entry.gen !== 'item'))
  const added = L.applyBulk(mine, ['Adventurer|Silver'], { op: 'addRandom', entry: item('z') })
  assert.equal(L.resolveCell(added.system, 'Adventurer', 'Silver').cell.rolls, '1', 'a box that never rolled now rolls once')
  const reset = L.applyBulk(mine, keys, { op: 'resetTable' })
  assert.deepEqual(reset.changed, ['Adventurer|Bronze'])
  assert.deepEqual(reset.system.cells, {})
  const equal = L.bulkCell({ rolls: '1', fixed: [], entries: [item('a', 1), item('b', 16)] }, { op: 'equalize' })
  assert.deepEqual(equal.entries.map((entry) => entry.weight), [8, 8])
})

test('cellIssues and simulate', () => {
  const lookup = () => null
  assert.deepEqual(L.cellIssues({ rolls: '1', fixed: [], entries: [] }, 'Adventurer|Bronze', lookup).map((issue) => issue.code), ['emptyTable', 'nothingAtAll'])
  const issues = L.cellIssues({ rolls: 'x', fixed: [{ id: 't', kind: 'table', weight: 1, quantity: '1', cell: 'Adventurer|Bronze' }], entries: [item('a', 0), item('b', 1, 'bad')] }, 'Adventurer|Bronze', lookup)
  assert.deepEqual(issues.map((issue) => issue.code).sort(), ['badQuantity', 'badRolls', 'selfTable', 'zeroWeight'])
  assert.deepEqual(L.cellIssues(L.defaultCell('Adventurer', 'Gold'), 'Adventurer|Gold', lookup), [])

  let state = 0
  const rng = () => ((state = (state * 9301 + 49297) % 233280) / 233280)
  const cell = { rolls: '1', fixed: [{ id: 'g', kind: 'gold', weight: 1, quantity: '10' }], entries: [item('a', 3), item('b', 1)] }
  const stats = L.simulate(cell, 1000, { key: 'Adventurer|Bronze', goldAllowed: true, tierGold: () => 0, lookup, rng })
  assert.equal(stats.boxes, 1000)
  assert.equal(stats.gold, 10000)
  assert.equal(stats.rewards, 1000)
  assert.equal(stats.random, 1000)
  assert.deepEqual(stats.odds.map((row) => row.expected), [75, 25])
  assert.ok(Math.abs(stats.odds[0].simulated - 75) < 5)
  // Homebrew gold rows count their gold.
  const homebrew = L.simulate(L.homebrewCell('Adventurer', 'Bronze'), 200, { key: 'Adventurer|Bronze', goldAllowed: true, tierGold: () => 0, lookup, rng })
  assert.ok(homebrew.gold > 0)
})

test('export, import and merge', () => {
  let mine = L.editCell(custom('homebrew'), 'Adventurer|Bronze', (cell) => void (cell.rolls = '3'))
  mine = { ...mine, quick: { generosity: 2 } }
  const whole = L.importFile(L.exportSystem(mine, 'system'))
  assert.equal(whole.base, 'homebrew')
  assert.equal(whole.quick.generosity, 2)
  assert.deepEqual(Object.keys(whole.cells), ['Adventurer|Bronze'])
  assert.equal(L.importFile(L.exportSystem(mine, 'overrides')).quick, null)
  assert.equal(Object.keys(L.importFile(L.exportSystem(mine, 'tiers', { tiers: ['Gold'] })).cells).length, 20)
  assert.equal(Object.keys(L.importFile(L.exportSystem(mine, 'types', { types: ['Adventurer'] })).cells).length, 6)
  assert.deepEqual(Object.keys(L.importFile(L.exportSystem(mine, 'box', { key: 'Boss|Gold' })).cells), ['Boss|Gold'])
  assert.throws(() => L.importFile('{"format":"nope"}'), /ImportBad/)
  assert.throws(() => L.importFile('not json'), /ImportBad/)
  // The first version's files still read.
  const old = L.importFile(JSON.stringify({ format: L.EXPORT_FORMAT, version: 1, base: 'default', cells: { 'Adventurer|Gold': { rolls: '1', entries: [{ kind: 'bogus' }], fixed: [] } } }))
  assert.equal(old.dropped, 1)

  const target = L.editCell(custom('default', 'c9'), 'Adventurer|Bronze', (cell) => {
    cell.rolls = '5'
    cell.entries = [item('mine')]
  })
  const incoming = { name: 'x', base: 'default', quick: { gold: false }, dropped: 0, cells: { 'Adventurer|Bronze': { rolls: '1', fixed: [], entries: [item('mine'), item('theirs')] }, 'Adventurer|Gold': { rolls: '2', fixed: [], entries: [] } } }
  const keys = Object.keys(incoming.cells)
  const skip = L.mergeImport(target, incoming, keys, 'skip', false)
  assert.deepEqual(skip.changed, ['Adventurer|Gold'])
  assert.equal(skip.system.quick.gold, undefined)
  const merge = L.mergeImport(target, incoming, keys, 'merge', true)
  assert.deepEqual(merge.system.cells['Adventurer|Bronze'].entries.map((entry) => entry.name), ['mine', 'theirs'])
  assert.equal(merge.system.cells['Adventurer|Bronze'].rolls, '5')
  assert.equal(merge.system.quick.gold, false)
  const replace = L.mergeImport(target, incoming, keys, 'replace', false)
  assert.equal(replace.system.cells['Adventurer|Bronze'].rolls, '1')
})

test('saved systems, the active system and the old settings', () => {
  const systems = L.normalizeSystems({ default: { name: 'nope' }, c1: { name: ' Mine ', base: 'homebrew', cells: { 'Bad|Key': {}, 'Adventurer|Gold': { rolls: '1' } } } })
  assert.deepEqual(Object.keys(systems), ['c1'])
  assert.equal(systems.c1.name, 'Mine')
  assert.deepEqual(Object.keys(systems.c1.cells), ['Adventurer|Gold'])
  assert.equal(L.activeSystemId('c1', true, systems), 'c1')
  assert.equal(L.activeSystemId('gone', true, systems), 'homebrew')
  assert.equal(L.activeSystemId('', false, systems), 'default')
  assert.equal(L.activeSystemId('default', true, systems), 'default')
  const legacy = L.legacyCustom({ base: 'homebrew', cells: { 'Adventurer|Gold': { rolls: '2', entries: [], fixed: [] } } })
  assert.equal(legacy.id, 'custom')
  assert.equal(legacy.name, 'Custom')
  assert.equal(L.legacyCustom({}), null)
  assert.ok(L.homebrewExtras(L.builtinSystem('homebrew')))
  assert.ok(L.homebrewExtras(custom('homebrew')))
  assert.ok(!L.homebrewExtras(custom('default')))
})
