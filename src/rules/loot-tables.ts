/**
 * Loot Table Builder rules (apps/loot-table-builder.ts; loot/loot-tables.ts makes the items). Pure module.
 *
 * Every loot box kind at every tier is one cell. A cell has default contents (always in the box) and a weighted loot
 * table rolled some number of times. Three rulesets fill the cells:
 * - Default: the built-in generator. Each cell's default contents are the tier's generated items, consumables and
 *   potions plus the tier's gold; its table is empty.
 * - Homebrew: the community d100 reward tables (rules/reward-tables.ts), one entry per row weighted by its d100
 *   span. Cells the sheet doesn't cover use Default's cell.
 * - Custom: the GM's own copy. It starts from Default, Homebrew or a blank template, and keeps only the cells the GM
 *   changed; the rest come from its base. Default and Homebrew are never changed: the first edit to either makes
 *   (or adds to) the Custom copy.
 */
import { lootTiers, lootTypes, tierRules, type LootTier, type LootType } from '../crawlspace-shared/shared/lootData.ts'
import { rewardTable, type RewardRow } from './reward-tables.ts'

export const RULESETS = ['default', 'homebrew', 'custom'] as const
export type Ruleset = (typeof RULESETS)[number]
export type CustomBase = 'default' | 'homebrew' | 'blank'
export const GENERATED_KINDS = ['item', 'consumable', 'potion', 'earth'] as const
export type GeneratedKind = (typeof GENERATED_KINDS)[number]
export const ENTRY_KINDS = ['item', 'generated', 'gold', 'table', 'rolltable', 'nothing', 'reward'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

/**
 * One loot table row or default item. `quantity` is a dice formula: the stack size of an item, the gold amount
 * ("tier" is the tier's gold dice), or how many times a generated item, sub-table or Roll Table is rolled.
 */
export type LootEntryDef = {
  id: string
  kind: EntryKind
  weight: number
  quantity: string
  /** An item or Roll Table (kind item, rolltable). */
  uuid?: string
  name?: string
  img?: string
  /** Kind table: the cell to roll on, "Type|Tier". */
  cell?: string
  gen?: GeneratedKind
  /** Kind reward: a Homebrew sheet row. */
  row?: RewardRow
}
export type LootCell = { rolls: string; entries: LootEntryDef[]; fixed: LootEntryDef[] }
export type CustomTables = { base: CustomBase; cells: Record<string, LootCell>; created?: number }

export const cellKey = (type: string, tier: string) => `${type}|${tier}`
export function parseCellKey(key: string): { type: LootType; tier: LootTier } | null {
  const [type, tier] = String(key ?? '').split('|')
  return (lootTypes as readonly string[]).includes(type) && (lootTiers as readonly string[]).includes(tier) ? { type: type as LootType, tier: tier as LootTier } : null
}

let counter = 0
/** A short id; tests can pass their own. */
export const newId = () => `e${Date.now().toString(36)}${(counter++).toString(36)}`

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

/** The built-in generator's cell: the tier's generated items, consumables and potions, and its gold. */
export function defaultCell(type: string, tier: string): LootCell {
  const rule = tierRules[tier as LootTier] ?? tierRules.Bronze
  const fixed: LootEntryDef[] = []
  const add = (gen: GeneratedKind, count: number) => count > 0 && fixed.push({ id: `default-${gen}`, kind: 'generated', gen, weight: 1, quantity: String(count) })
  if (type === 'Earth') add('earth', 1)
  else {
    add('item', rule.items)
    add('consumable', rule.consumables)
    add('potion', rule.potions)
    fixed.push({ id: 'default-gold', kind: 'gold', weight: 1, quantity: 'tier' })
  }
  return { rolls: '0', entries: [], fixed }
}

/** The Homebrew cell: the sheet's d100 table, one entry per row, or Default's cell where the sheet has none. */
export function homebrewCell(type: string, tier: string): LootCell {
  const rows = rewardTable(type, tier)
  if (!rows) return defaultCell(type, tier)
  return {
    rolls: '1',
    fixed: [],
    entries: rows.map((row, index) => ({ id: `homebrew-${index}`, kind: 'reward', weight: Math.max(1, row.range[1] - row.range[0] + 1), quantity: '1', name: row.label, row: clone(row) })),
  }
}

export const blankCell = (): LootCell => ({ rolls: '1', entries: [], fixed: [] })

/** True where the Homebrew ruleset has its own table (else it uses Default's cell). */
export const homebrewCovers = (type: string, tier: string) => !!rewardTable(type, tier)

export function baseCell(base: CustomBase | Ruleset, type: string, tier: string): LootCell {
  if (base === 'homebrew') return homebrewCell(type, tier)
  if (base === 'blank') return blankCell()
  return defaultCell(type, tier)
}

/** The cell a box of this type and tier uses, and whether the GM changed it (Custom only). */
export function resolveCell(ruleset: Ruleset, custom: CustomTables | null, type: string, tier: string): { cell: LootCell; edited: boolean; isDefault: boolean } {
  if (ruleset === 'custom' && custom) {
    const own = custom.cells[cellKey(type, tier)]
    if (own) return { cell: own, edited: true, isDefault: false }
    return { cell: baseCell(custom.base, type, tier), edited: false, isDefault: custom.base === 'default' || (custom.base === 'homebrew' && !homebrewCovers(type, tier)) }
  }
  if (ruleset === 'homebrew') return { cell: homebrewCell(type, tier), edited: false, isDefault: !homebrewCovers(type, tier) }
  return { cell: defaultCell(type, tier), edited: false, isDefault: true }
}

/** Each entry's chance, as a percentage rounded down to a tenth. */
export function percentages(entries: { weight: number }[]): number[] {
  const total = entries.reduce((sum, entry) => sum + Math.max(0, Number(entry.weight) || 0), 0)
  return entries.map((entry) => (total > 0 ? Math.floor((Math.max(0, Number(entry.weight) || 0) / total) * 1000) / 10 : 0))
}

/** One entry by weight, or null when no entry has weight. */
export function pickEntry<T extends { weight: number }>(entries: T[], rng = Math.random): T | null {
  const live = entries.filter((entry) => (Number(entry.weight) || 0) > 0)
  const total = live.reduce((sum, entry) => sum + Number(entry.weight), 0)
  if (total <= 0) return null
  let roll = rng() * total
  for (const entry of live) if ((roll -= Number(entry.weight)) < 0) return entry
  return live[live.length - 1]
}

/**
 * A dice formula rolled, rounded down, never below 0: "3", "2d6", "1d4+1", "2d6-1", "1d10*100", "1d6 x 1,000",
 * "d20". Anything it can't read is 0.
 */
export function rollDice(formula: string, rng = Math.random): number {
  const text = String(formula ?? '').toLowerCase().replace(/,/g, '').replace(/\s+/g, '')
  const match = /^([^*x×]+)(?:[*x×](\d+))?$/.exec(text)
  if (!match) return 0
  let total = 0
  const terms = match[1].match(/[+-]?[^+-]+/g) ?? []
  for (const term of terms) {
    const sign = term.startsWith('-') ? -1 : 1
    const body = term.replace(/^[+-]/, '')
    const dice = /^(\d*)d(\d+)$/.exec(body)
    if (dice) {
      const count = Math.min(100, Number(dice[1] || 1))
      const sides = Number(dice[2])
      for (let die = 0; die < count && sides > 0; die++) total += sign * (Math.floor(rng() * sides) + 1)
    } else if (/^\d+$/.test(body)) total += sign * Number(body)
    else return 0
  }
  return Math.max(0, Math.floor(total * Number(match[2] ?? 1)))
}

/** True for a formula rollDice reads ("tier" counts for gold). */
export const validFormula = (formula: string, gold = false) => (gold && String(formula).trim().toLowerCase() === 'tier') || /^\s*(\d*d\d+|\d+)(\s*[+-]\s*(\d*d\d+|\d+))*\s*([*x×]\s*[\d,]+)?\s*$/i.test(String(formula ?? ''))

const givesGold = (entry: LootEntryDef) => entry.kind === 'gold' || (entry.kind === 'reward' && entry.row?.kind === 'gold')

/** One thing a roll gave: an entry and how many (a stack, a gold amount, or how many times to roll it). */
export type Draw = { entry: LootEntryDef; count: number; from: string; roll?: { value: number; of: number } }
export type RollPlan = { draws: Draw[]; notes: string[] }

/**
 * What a cell gives, before any item is made: its default contents, then its table rolled `rolls` times. Sub-tables
 * are followed (a sub-table that leads back to itself stops after a few levels). With gold not allowed (the house
 * rule: Floors 2-18 only), gold rows aren't rolled, as the Homebrew tables already did.
 */
export function planCell(
  cell: LootCell,
  options: { key: string; goldAllowed: boolean; tierGold: () => number; lookup: (key: string) => LootCell | null; rng?: () => number; depth?: number; label?: (entry: LootEntryDef) => string },
): RollPlan {
  const rng = options.rng ?? Math.random
  const depth = options.depth ?? 0
  const plan: RollPlan = { draws: [], notes: [] }
  const take = (entry: LootEntryDef, from: string, roll?: Draw['roll']) => {
    if (entry.kind === 'nothing') return
    if (entry.kind === 'table') {
      const target = entry.cell ? options.lookup(entry.cell) : null
      const times = rollDice(entry.quantity || '1', rng)
      if (!target || depth >= 4) return plan.notes.push(`Sub-table ${entry.cell ?? '?'} skipped`)
      for (let time = 0; time < times; time++) {
        const inner = planCell(target, { ...options, key: entry.cell!, depth: depth + 1 })
        plan.draws.push(...inner.draws)
        plan.notes.push(...inner.notes)
      }
      return
    }
    if (entry.kind === 'gold') {
      if (!options.goldAllowed) return
      const amount = String(entry.quantity).trim().toLowerCase() === 'tier' ? options.tierGold() : rollDice(entry.quantity, rng)
      if (amount > 0) plan.draws.push({ entry, count: amount, from, roll })
      return
    }
    const count = entry.kind === 'reward' ? 1 : rollDice(entry.quantity || '1', rng)
    if (count > 0) plan.draws.push({ entry, count, from, roll })
  }
  for (const entry of cell.fixed) take(entry, options.key)
  const rolls = Math.min(50, rollDice(cell.rolls ?? '1', rng))
  const pool = options.goldAllowed ? cell.entries : cell.entries.filter((entry) => !givesGold(entry))
  const total = pool.reduce((sum, entry) => sum + Math.max(0, Number(entry.weight) || 0), 0)
  for (let roll = 0; roll < rolls; roll++) {
    const value = rng() * total
    let left = value
    const entry = pool.find((candidate) => (left -= Math.max(0, Number(candidate.weight) || 0)) < 0) ?? null
    if (!entry) continue
    const label = options.label?.(entry) ?? (entry.name || entry.kind)
    // A table whose weights add to 100 reads like the book's d100 tables.
    plan.notes.push(total === 100 ? `d100 ${Math.floor(value) + 1}: ${label}` : label)
    take(entry, options.key, { value: Math.floor(value) + 1, of: total })
  }
  return plan
}

/**
 * Change one cell (copy-on-edit). Default and Homebrew are never changed: editing either makes a Custom copy based
 * on it (or adds to the Custom copy already based on it) and switches to Custom. `replaced` is true when an
 * existing Custom copy with another base had to be replaced; callers ask first.
 */
export function editCell(
  state: { ruleset: Ruleset; custom: CustomTables | null },
  key: string,
  change: (cell: LootCell) => LootCell | void,
  now = Date.now(),
): { ruleset: 'custom'; custom: CustomTables; created: boolean; replaced: boolean } {
  const { type, tier } = parseCellKey(key) ?? { type: 'Adventurer', tier: 'Bronze' }
  let custom = state.custom ? clone(state.custom) : null
  let created = false
  let replaced = false
  if (state.ruleset !== 'custom' || !custom) {
    const base: CustomBase = state.ruleset === 'custom' ? 'blank' : state.ruleset
    if (!custom || custom.base !== base) {
      replaced = !!custom && Object.keys(custom.cells).length > 0
      custom = { base, cells: {}, created: now }
      created = true
    }
  }
  const current = clone(custom.cells[key] ?? baseCell(custom.base, type, tier))
  custom.cells[key] = normalizeCell(change(current) ?? current)
  return { ruleset: 'custom', custom, created, replaced }
}

/** Would editing in this state replace a Custom copy that has edits? (The builder asks before it does.) */
export function editWouldReplace(state: { ruleset: Ruleset; custom: CustomTables | null }) {
  if (state.ruleset === 'custom' || !state.custom) return false
  return state.custom.base !== state.ruleset && Object.keys(state.custom.cells).length > 0
}

/** Custom only: a cell back to its base. */
export function resetCell(custom: CustomTables, key: string): CustomTables {
  const next = clone(custom)
  delete next.cells[key]
  return next
}

/** A new Custom copy: blank, or a copy of Default or Homebrew. */
export const newCustom = (base: CustomBase, now = Date.now()): CustomTables => ({ base, cells: {}, created: now })

const numberOr = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) ? Number(value) : fallback)

function normalizeEntry(raw: any, index: number): LootEntryDef | null {
  if (!raw || typeof raw !== 'object' || !(ENTRY_KINDS as readonly string[]).includes(raw.kind)) return null
  const entry: LootEntryDef = { id: String(raw.id || `i${index}`), kind: raw.kind, weight: Math.max(0, Math.floor(numberOr(raw.weight, 1))), quantity: String(raw.quantity ?? '1').slice(0, 40) || '1' }
  if (raw.uuid) entry.uuid = String(raw.uuid)
  if (raw.name) entry.name = String(raw.name).slice(0, 200)
  if (raw.img) entry.img = String(raw.img)
  if (raw.kind === 'table') {
    if (!parseCellKey(raw.cell)) return null
    entry.cell = String(raw.cell)
  }
  if (raw.kind === 'generated') entry.gen = (GENERATED_KINDS as readonly string[]).includes(raw.gen) ? raw.gen : 'item'
  if (raw.kind === 'reward') {
    if (!raw.row || typeof raw.row !== 'object' || !raw.row.kind) return null
    entry.row = clone(raw.row)
  }
  if ((raw.kind === 'item' || raw.kind === 'rolltable') && !entry.uuid) return null
  return entry
}

export function normalizeCell(raw: any): LootCell {
  const list = (value: unknown) => (Array.isArray(value) ? value.map(normalizeEntry).filter((entry): entry is LootEntryDef => !!entry) : [])
  return { rolls: String(raw?.rolls ?? '1').slice(0, 40) || '1', entries: list(raw?.entries), fixed: list(raw?.fixed) }
}

/** Saved or imported Custom tables, cleaned: unknown cells and malformed entries are dropped. */
export function normalizeCustom(raw: any): CustomTables | null {
  if (!raw || typeof raw !== 'object') return null
  const base: CustomBase = ['default', 'homebrew', 'blank'].includes(raw.base) ? raw.base : 'blank'
  const cells: Record<string, LootCell> = {}
  for (const [key, cell] of Object.entries(raw.cells ?? {})) if (parseCellKey(key)) cells[key] = normalizeCell(cell)
  return { base, cells, created: numberOr(raw.created, 0) || undefined }
}

export const EXPORT_FORMAT = 'crawlspace-loot-tables'
export const exportCustom = (custom: CustomTables) => JSON.stringify({ format: EXPORT_FORMAT, version: 1, ...custom }, null, 2)
export function importCustom(text: string): CustomTables {
  let data: any
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('CRAWLSPACE.LootTables.ImportBad')
  }
  if (data?.format !== EXPORT_FORMAT) throw new Error('CRAWLSPACE.LootTables.ImportBad')
  return normalizeCustom(data)!
}

/** The ruleset a world uses: its saved choice, else what the old Homebrew "reward tables" switch said. */
export function effectiveRuleset(saved: unknown, legacyRewardTables: unknown): Ruleset {
  if ((RULESETS as readonly string[]).includes(saved as string)) return saved as Ruleset
  return legacyRewardTables === false ? 'default' : 'homebrew'
}

/** Whether the Homebrew sheet's spell lists and "100 random items" apply (they come with the Homebrew tables). */
export const homebrewExtras = (ruleset: Ruleset, custom: CustomTables | null) => ruleset === 'homebrew' || (ruleset === 'custom' && custom?.base === 'homebrew')

/** A short line for a cell in the grid. */
export function cellSummary(cell: LootCell) {
  return { rows: cell.entries.length, fixed: cell.fixed.length, rolls: cell.rolls }
}
