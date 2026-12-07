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
const {
  baseCell,
  cellKey,
  defaultCell,
  editCell,
  editWouldReplace,
  effectiveRuleset,
  exportCustom,
  homebrewCell,
  homebrewExtras,
  importCustom,
  newCustom,
  normalizeCustom,
  parseCellKey,
  percentages,
  pickEntry,
  planCell,
  resetCell,
  resolveCell,
  rollDice,
  validFormula,
} = await import(pathToFileURL(outfile).href)
rmSync(dir, { recursive: true, force: true })

/** A fixed sequence of rng() values. */
const seq = (...values) => {
  let at = 0
  return () => values[at++ % values.length]
}
const plan = (cell, extra = {}) => planCell(cell, { key: 'Adventurer|Gold', goldAllowed: true, tierGold: () => 1000, lookup: () => null, rng: seq(0), ...extra })

test('cell keys round-trip and reject unknown kinds and tiers', () => {
  assert.deepEqual(parseCellKey(cellKey('Weapon', 'Gold')), { type: 'Weapon', tier: 'Gold' })
  assert.equal(parseCellKey('Nope|Gold'), null)
  assert.equal(parseCellKey('Weapon|Mythic'), null)
})

test("Default cells are the generator's counts and the tier's gold; Earth is one Earth item", () => {
  const gold = defaultCell('Adventurer', 'Legendary')
  assert.equal(gold.rolls, '0')
  assert.deepEqual(
    gold.fixed.map((entry) => [entry.kind, entry.gen ?? entry.quantity, entry.quantity]),
    [
      ['generated', 'item', '2'],
      ['generated', 'consumable', '2'],
      ['generated', 'potion', '1'],
      ['gold', 'tier', 'tier'],
    ],
  )
  assert.deepEqual(defaultCell('Earth', 'Silver').fixed.map((entry) => entry.gen), ['earth'])
  // Bronze has no potions, so no potion entry.
  assert.ok(!defaultCell('Weapon', 'Bronze').fixed.some((entry) => entry.gen === 'potion'))
})

test("Homebrew cells are the sheet's d100 rows weighted by span, and fall back to Default", () => {
  const cell = homebrewCell('Adventurer', 'Gold')
  const rows = rewardTable('Adventurer', 'Gold')
  assert.equal(cell.entries.length, rows.length)
  assert.equal(cell.entries.reduce((sum, entry) => sum + entry.weight, 0), 100)
  assert.ok(cell.entries.every((entry) => entry.kind === 'reward' && entry.row))
  assert.deepEqual(homebrewCell('Boss', 'Gold'), defaultCell('Boss', 'Gold'))
  assert.equal(resolveCell('homebrew', null, 'Boss', 'Gold').isDefault, true)
  assert.equal(resolveCell('homebrew', null, 'Adventurer', 'Gold').isDefault, false)
})

test('percentages are each weight over the total, rounded down to a tenth', () => {
  assert.deepEqual(percentages([{ weight: 1 }, { weight: 2 }]), [33.3, 66.6])
  assert.deepEqual(percentages([{ weight: 0 }, { weight: 0 }]), [0, 0])
  assert.deepEqual(percentages([{ weight: 3 }, { weight: -1 }]), [100, 0])
})

test('pickEntry picks by weight and skips weightless entries', () => {
  const entries = [{ weight: 1, id: 'a' }, { weight: 0, id: 'b' }, { weight: 3, id: 'c' }]
  assert.equal(pickEntry(entries, () => 0).id, 'a')
  assert.equal(pickEntry(entries, () => 0.24).id, 'a')
  assert.equal(pickEntry(entries, () => 0.26).id, 'c')
  assert.equal(pickEntry([{ weight: 0 }], () => 0.5), null)
})

test('rollDice reads numbers, dice, modifiers and multipliers, rounding down and never below 0', () => {
  assert.equal(rollDice('7'), 7)
  assert.equal(rollDice('2d6', () => 0.999), 12)
  assert.equal(rollDice('1d4+1', () => 0), 2)
  assert.equal(rollDice('d20', () => 0.5), 11)
  assert.equal(rollDice('1d10*100', () => 0), 100)
  assert.equal(rollDice('1d6 x 1,000', () => 0.999), 6000)
  assert.equal(rollDice('1d4-10', () => 0), 0)
  assert.equal(rollDice('banana'), 0)
  assert.ok(validFormula('2d6*100'))
  assert.ok(validFormula('tier', true))
  assert.ok(!validFormula('tier'))
  assert.ok(!validFormula('2d'))
})

test('a cell gives its default contents, then rolls its table the given number of times', () => {
  const cell = {
    rolls: '2',
    fixed: [{ id: 'f', kind: 'item', weight: 1, quantity: '3', uuid: 'Item.x' }],
    entries: [
      { id: 'a', kind: 'item', weight: 1, quantity: '1', uuid: 'Item.a', name: 'A' },
      { id: 'b', kind: 'item', weight: 1, quantity: '1', uuid: 'Item.b', name: 'B' },
    ],
  }
  const result = planCell(cell, { key: 'Weapon|Gold', goldAllowed: true, tierGold: () => 0, lookup: () => null, rng: seq(0.1, 0.9) })
  assert.deepEqual(result.draws.map((draw) => [draw.entry.id, draw.count]), [['f', 3], ['a', 1], ['b', 1]])
})

test('Nothing gives nothing; gold rows are skipped where gold is not allowed', () => {
  const cell = {
    rolls: '1',
    fixed: [{ id: 'g', kind: 'gold', weight: 1, quantity: 'tier' }],
    entries: [
      { id: 'gold', kind: 'gold', weight: 99, quantity: '50' },
      { id: 'none', kind: 'nothing', weight: 1, quantity: '1' },
    ],
  }
  assert.deepEqual(plan(cell).draws.map((draw) => [draw.entry.id, draw.count]), [['g', 1000], ['gold', 50]])
  const noGold = plan(cell, { goldAllowed: false })
  assert.deepEqual(noGold.draws, [])
  // Homebrew gold rows count as gold too.
  const reward = { rolls: '1', fixed: [], entries: [{ id: 'r', kind: 'reward', weight: 1, quantity: '1', row: { kind: 'gold', count: '1', times: 1, range: [1, 100], label: 'Gold' } }] }
  assert.deepEqual(plan(reward, { goldAllowed: false }).draws, [])
})

test('sub-tables roll the other cell, and a loop stops', () => {
  const inner = { rolls: '1', fixed: [], entries: [{ id: 'in', kind: 'item', weight: 1, quantity: '1', uuid: 'Item.in' }] }
  const outer = { rolls: '1', fixed: [], entries: [{ id: 'sub', kind: 'table', weight: 1, quantity: '2', cell: 'Weapon|Bronze' }] }
  const result = plan(outer, { lookup: (key) => (key === 'Weapon|Bronze' ? inner : null) })
  assert.deepEqual(result.draws.map((draw) => draw.entry.id), ['in', 'in'])
  const loop = { rolls: '1', fixed: [], entries: [{ id: 'self', kind: 'table', weight: 1, quantity: '1', cell: 'Weapon|Bronze' }] }
  const looped = plan(loop, { lookup: () => loop })
  assert.deepEqual(looped.draws, [])
  assert.ok(looped.notes.some((note) => /skipped/.test(note)))
})

test('a table whose weights add to 100 notes its d100 roll', () => {
  const cell = homebrewCell('Adventurer', 'Gold')
  const result = plan(cell, { rng: seq(0.5) })
  assert.match(result.notes[0], /^d100 51: /)
})

test('editing Default makes a Custom copy based on it, and Default stays the same', () => {
  const before = JSON.stringify(defaultCell('Weapon', 'Gold'))
  const key = cellKey('Weapon', 'Gold')
  const result = editCell({ ruleset: 'default', custom: null }, key, (cell) => {
    cell.fixed.push({ id: 'n', kind: 'item', weight: 1, quantity: '1', uuid: 'Item.sword', name: 'Sword' })
  }, 123)
  assert.equal(result.ruleset, 'custom')
  assert.equal(result.created, true)
  assert.equal(result.replaced, false)
  assert.equal(result.custom.base, 'default')
  assert.equal(result.custom.created, 123)
  assert.deepEqual(Object.keys(result.custom.cells), [key])
  assert.equal(result.custom.cells[key].fixed.at(-1).name, 'Sword')
  assert.equal(JSON.stringify(defaultCell('Weapon', 'Gold')), before)
  assert.equal(JSON.stringify(resolveCell('default', result.custom, 'Weapon', 'Gold').cell), before)
  // The copy: the changed cell is its own, every other cell follows Default.
  assert.equal(resolveCell('custom', result.custom, 'Weapon', 'Gold').edited, true)
  assert.deepEqual(resolveCell('custom', result.custom, 'Weapon', 'Silver').cell, defaultCell('Weapon', 'Silver'))
})

test('editing Homebrew copies it; Homebrew never changes and the edit keeps the sheet rows', () => {
  const key = cellKey('Adventurer', 'Gold')
  const result = editCell({ ruleset: 'homebrew', custom: null }, key, (cell) => {
    cell.entries[0].weight = 50
  })
  assert.equal(result.custom.base, 'homebrew')
  assert.equal(result.custom.cells[key].entries[0].weight, 50)
  assert.notEqual(homebrewCell('Adventurer', 'Gold').entries[0].weight, 50)
  assert.equal(result.custom.cells[key].entries.length, rewardTable('Adventurer', 'Gold').length)
  assert.ok(homebrewExtras('custom', result.custom))
  assert.ok(!homebrewExtras('custom', newCustom('default')))
})

test('a second edit of the same base adds to the Custom copy; a different base replaces it', () => {
  const first = editCell({ ruleset: 'default', custom: null }, 'Weapon|Gold', (cell) => void (cell.rolls = '2'))
  const second = editCell({ ruleset: 'default', custom: first.custom }, 'Weapon|Silver', (cell) => void (cell.rolls = '3'))
  assert.equal(second.created, false)
  assert.deepEqual(Object.keys(second.custom.cells).sort(), ['Weapon|Gold', 'Weapon|Silver'])
  assert.equal(editWouldReplace({ ruleset: 'homebrew', custom: second.custom }), true)
  assert.equal(editWouldReplace({ ruleset: 'default', custom: second.custom }), false)
  const third = editCell({ ruleset: 'homebrew', custom: second.custom }, 'Weapon|Gold', (cell) => void (cell.rolls = '4'))
  assert.equal(third.replaced, true)
  assert.equal(third.custom.base, 'homebrew')
  assert.deepEqual(Object.keys(third.custom.cells), ['Weapon|Gold'])
  // The state passed in is left as it was.
  assert.equal(second.custom.cells['Weapon|Silver'].rolls, '3')
})

test('Custom from a blank template is empty until edited; reset puts a cell back to its base', () => {
  const blank = newCustom('blank')
  assert.deepEqual(resolveCell('custom', blank, 'Weapon', 'Gold').cell, { rolls: '1', entries: [], fixed: [] })
  const edited = editCell({ ruleset: 'custom', custom: blank }, 'Weapon|Gold', (cell) => void cell.entries.push({ id: 'x', kind: 'nothing', weight: 1, quantity: '1' }))
  assert.equal(edited.created, false)
  assert.equal(edited.custom.cells['Weapon|Gold'].entries.length, 1)
  const reset = resetCell(edited.custom, 'Weapon|Gold')
  assert.deepEqual(reset.cells, {})
  assert.deepEqual(baseCell('blank', 'Weapon', 'Gold'), { rolls: '1', entries: [], fixed: [] })
})

test('export and import round-trip; malformed data is cleaned or refused', () => {
  const custom = editCell({ ruleset: 'homebrew', custom: null }, 'Goblin|Bronze', (cell) => void (cell.rolls = '2')).custom
  assert.deepEqual(importCustom(exportCustom(custom)), normalizeCustom(custom))
  assert.throws(() => importCustom('{nope'), /ImportBad/)
  assert.throws(() => importCustom('{"format":"other"}'), /ImportBad/)
  const cleaned = normalizeCustom({
    base: 'weird',
    cells: {
      'Bad|Cell': { rolls: '1' },
      'Weapon|Gold': { rolls: '1', entries: [{ kind: 'item' }, { kind: 'nothing', weight: '3' }, { kind: 'table', cell: 'x' }, { kind: 'bogus' }] },
    },
  })
  assert.equal(cleaned.base, 'blank')
  assert.deepEqual(Object.keys(cleaned.cells), ['Weapon|Gold'])
  assert.deepEqual(cleaned.cells['Weapon|Gold'].entries.map((entry) => [entry.kind, entry.weight]), [['nothing', 3]])
})

test('the old reward tables switch picks the ruleset until one is saved', () => {
  assert.equal(effectiveRuleset('', true), 'homebrew')
  assert.equal(effectiveRuleset('', undefined), 'homebrew')
  assert.equal(effectiveRuleset('', false), 'default')
  assert.equal(effectiveRuleset('custom', false), 'custom')
  assert.equal(effectiveRuleset('default', true), 'default')
})
