/**
 * Loot Box Manager rules (apps/loot-box-manager.ts; loot/loot-tables.ts makes the items). Pure module.
 *
 * Every loot box kind at every tier is one cell. A cell has guaranteed rewards (always in the box), random rewards (a
 * weighted table rolled some number of times) and optional settings that override its system's Quick Settings.
 *
 * A loot system fills all 120 cells. Two are built in and never change:
 * - Default: the built-in generator. Each cell's guaranteed rewards are the tier's generated items, consumables and
 *   potions plus the tier's gold; it has no random rewards.
 * - Homebrew: the community d100 reward tables (rules/reward-tables.ts), one random reward per row weighted by its d100
 *   span. Cells the sheet doesn't cover use Default's cell.
 * Custom systems are the GM's, any number of them, each named. One starts from Default, Homebrew, a copy of another
 * Custom system, or scratch (blank cells), and stores only what the GM changed: cells and Quick Settings it doesn't
 * override come from its base. Editing a built-in system makes a new Custom copy of it. Nothing here switches which
 * system is active; the GM does that.
 */
import { lootTiers, lootTypes, tierRules, type LootTier, type LootType } from '../crawlspace-shared/shared/lootData.ts'
import { rewardTable, rollCount, type RewardRow } from './reward-tables.ts'

export const BUILTIN = ['default', 'homebrew'] as const
export type BuiltinId = (typeof BUILTIN)[number]
export type BaseId = BuiltinId | 'blank'
export const GENERATED_KINDS = ['item', 'consumable', 'potion', 'earth'] as const
export type GeneratedKind = (typeof GENERATED_KINDS)[number]
export const ENTRY_KINDS = ['item', 'generated', 'gold', 'table', 'rolltable', 'nothing', 'reward'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

/** Frequency presets for random rewards: each is twice as likely as the next. Exact weights are the advanced option. */
export const FREQUENCIES = [
  ['veryCommon', 16],
  ['common', 8],
  ['uncommon', 4],
  ['rare', 2],
  ['veryRare', 1],
] as const
export type Frequency = (typeof FREQUENCIES)[number][0]
export const frequencyOf = (weight: number): Frequency | null => FREQUENCIES.find(([, value]) => value === Number(weight))?.[0] ?? null
export const frequencyWeight = (frequency: string) => FREQUENCIES.find(([id]) => id === frequency)?.[1] ?? 8

/**
 * One reward. `quantity` is a dice formula: the stack size of an item, the gold amount ("tier" is the tier's gold
 * dice, and "tier*2" doubles it), or how many times a generated item, sub-table or Roll Table is rolled.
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
/** A box's own settings; anything left out follows its system's Quick Settings. */
export type CellSettings = { generosity?: number; bonus?: number; gold?: boolean; unique?: boolean }
export type LootCell = { rolls: string; entries: LootEntryDef[]; fixed: LootEntryDef[]; settings?: CellSettings }

/** Quick Settings: generosity multiplies random rolls and gold; bonus adds rewards per tier; gold turns gold off. */
export type QuickSettings = { generosity: number; bonus: Record<LootTier, number>; gold: boolean }
export type QuickOverrides = { generosity?: number; bonus?: Partial<Record<LootTier, number>>; gold?: boolean }
export const QUICK_DEFAULTS: QuickSettings = { generosity: 1, bonus: { Bronze: 0, Silver: 0, Gold: 0, Platinum: 0, Legendary: 0, Celestial: 0 }, gold: true }

export type LootSystem = {
  id: string
  name: string
  base: BaseId
  cells: Record<string, LootCell>
  quick: QuickOverrides
  created?: number
  updated?: number
  /** When each cell was last changed, for "recently edited". */
  edited?: Record<string, number>
}

export const cellKey = (type: string, tier: string) => `${type}|${tier}`
export function parseCellKey(key: string): { type: LootType; tier: LootTier } | null {
  const [type, tier] = String(key ?? '').split('|')
  return (lootTypes as readonly string[]).includes(type) && (lootTiers as readonly string[]).includes(tier) ? { type: type as LootType, tier: tier as LootTier } : null
}
export const ALL_KEYS = lootTypes.flatMap((type) => lootTiers.map((tier) => cellKey(type, tier)))

let counter = 0
/** A short id; tests can pass their own. */
export const newId = (prefix = 'e') => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
export const isBuiltin = (id: string): id is BuiltinId => (BUILTIN as readonly string[]).includes(id)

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

/** True where the Homebrew system has its own table (else it uses Default's cell). */
export const homebrewCovers = (type: string, tier: string) => !!rewardTable(type, tier)

export function baseCell(base: BaseId, type: string, tier: string): LootCell {
  if (base === 'homebrew') return homebrewCell(type, tier)
  if (base === 'blank') return blankCell()
  return defaultCell(type, tier)
}

/** Default or Homebrew as a system: no cells or settings of its own. */
export const builtinSystem = (id: BuiltinId): LootSystem => ({ id, name: id, base: id, cells: {}, quick: {} })

/** The cell a box of this type and tier uses in a system, and where it comes from. */
export function resolveCell(system: LootSystem, type: string, tier: string): { cell: LootCell; edited: boolean; isDefault: boolean; inherited: boolean } {
  const own = system.cells[cellKey(type, tier)]
  if (own) return { cell: own, edited: true, isDefault: false, inherited: false }
  const isDefault = system.base === 'default' || (system.base === 'homebrew' && !homebrewCovers(type, tier))
  return { cell: baseCell(system.base, type, tier), edited: false, isDefault, inherited: !isBuiltin(system.id) }
}

/** A system's Quick Settings: its own values over the originals. Default and Homebrew always use the originals. */
export function quickSettings(system: LootSystem): QuickSettings {
  const quick = system.quick ?? {}
  return {
    generosity: quick.generosity ?? QUICK_DEFAULTS.generosity,
    bonus: { ...QUICK_DEFAULTS.bonus, ...(quick.bonus ?? {}) },
    gold: quick.gold ?? QUICK_DEFAULTS.gold,
  }
}

export type BoxSettings = { generosity: number; bonus: number; gold: boolean; unique: boolean }
/** The settings a box rolls with: its own over its system's Quick Settings for its tier. */
export function boxSettings(system: LootSystem, cell: LootCell, tier: string): BoxSettings {
  const quick = quickSettings(system)
  const own = cell.settings ?? {}
  return {
    generosity: own.generosity ?? quick.generosity,
    bonus: own.bonus ?? quick.bonus[tier as LootTier] ?? 0,
    gold: own.gold ?? quick.gold,
    unique: own.unique ?? false,
  }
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

const MULTIPLIER = /^(.*?)[*x×]([\d.]+)$/

/**
 * A dice formula rolled, rounded down, never below 0: "3", "2d6", "1d4+1", "2d6-1", "1d10*100", "1d6 x 1,000",
 * "d20", "2d6*1.5". Anything it can't read is 0.
 */
export function rollDice(formula: string, rng = Math.random): number {
  const text = String(formula ?? '').toLowerCase().replace(/,/g, '').replace(/\s+/g, '')
  const multiplied = MULTIPLIER.exec(text)
  const body = multiplied ? multiplied[1] : text
  const factor = multiplied ? Number(multiplied[2]) : 1
  if (!body || !Number.isFinite(factor)) return 0
  let total = 0
  const terms = body.match(/[+-]?[^+-]+/g) ?? []
  if (terms.join('') !== body) return 0
  for (const term of terms) {
    const sign = term.startsWith('-') ? -1 : 1
    const part = term.replace(/^[+-]/, '')
    const dice = /^(\d*)d(\d+)$/.exec(part)
    if (dice) {
      const count = Math.min(100, Number(dice[1] || 1))
      const sides = Number(dice[2])
      for (let die = 0; die < count && sides > 0; die++) total += sign * (Math.floor(rng() * sides) + 1)
    } else if (/^\d+$/.test(part)) total += sign * Number(part)
    else return 0
  }
  return Math.max(0, Math.floor(total * factor))
}

const TIER_GOLD = /^\s*tier\s*(?:[*x×]\s*([\d.]+))?\s*$/i
/** True for a formula rollDice reads ("tier", or "tier*2", counts for gold). */
export const validFormula = (formula: string, gold = false) =>
  (gold && TIER_GOLD.test(String(formula))) || /^\s*(\d*d\d+|\d+)(\s*[+-]\s*(\d*d\d+|\d+))*\s*([*x×]\s*[\d,.]+)?\s*$/i.test(String(formula ?? ''))

/** A gold quantity rolled: "tier" (times a multiplier) is the tier's gold, anything else is dice. */
export function goldAmount(quantity: string, tierGold: () => number, rng = Math.random) {
  const tier = TIER_GOLD.exec(String(quantity))
  if (tier) return Math.max(0, Math.floor(tierGold() * Number(tier[1] ?? 1)))
  return rollDice(quantity, rng)
}

/** A formula times a factor: "tier" → "tier*2", "2d6*100" → "2d6*200", "3" → "6", "1d4" → "1d4*2". */
export function scaleFormula(formula: string, factor: number) {
  const text = String(formula ?? '').trim()
  if (factor === 1) return text
  const tier = TIER_GOLD.exec(text)
  const round = (value: number) => Math.round(value * 100) / 100
  if (tier) {
    const next = round(Number(tier[1] ?? 1) * factor)
    return next === 1 ? 'tier' : `tier*${next}`
  }
  if (/^\d+$/.test(text)) return String(Math.max(0, Math.floor(Number(text) * factor)))
  const multiplied = MULTIPLIER.exec(text.replace(/\s+/g, ''))
  if (multiplied) return `${multiplied[1]}*${round(Number(multiplied[2]) * factor)}`
  return `${text}*${round(factor)}`
}

/** A formula plus a number: "2" + 1 → "3", "1d4" + 1 → "1d4+1", "1d4+1" - 1 → "1d4". */
export function addToFormula(formula: string, delta: number) {
  const text = String(formula ?? '').trim() || '0'
  if (!delta) return text
  if (/^\d+$/.test(text)) return String(Math.max(0, Number(text) + delta))
  const tail = /^(.*?)([+-]\d+)$/.exec(text.replace(/\s+/g, ''))
  if (tail && !/[*x×]/.test(tail[1]) && /d/i.test(tail[1])) {
    const next = Number(tail[2]) + delta
    return next === 0 ? tail[1] : `${tail[1]}${next > 0 ? '+' : ''}${next}`
  }
  return `${text}${delta > 0 ? '+' : ''}${delta}`
}

const givesGold = (entry: LootEntryDef) => entry.kind === 'gold' || (entry.kind === 'reward' && entry.row?.kind === 'gold')

/** One thing a roll gave: an entry and how many (a stack, a gold amount, or how many times to roll it). */
export type Draw = { entry: LootEntryDef; count: number; from: string; random: boolean; roll?: { value: number; of: number } }
export type RollPlan = { draws: Draw[]; notes: string[]; picks: string[] }
export type PlanOptions = {
  key: string
  goldAllowed: boolean
  tierGold: () => number
  lookup: (key: string) => LootCell | null
  settings?: Partial<BoxSettings>
  rng?: () => number
  depth?: number
  label?: (entry: LootEntryDef) => string
}

/**
 * What a cell gives, before any item is made: its guaranteed rewards, then its random rewards rolled `rolls` times.
 * The box's settings apply: generosity multiplies the number of random rolls (or, in a box with no random rewards,
 * of its first generated reward) and its gold; the tier bonus adds to that count; gold can be turned off; "unique"
 * never picks the same random reward twice. Results round down. Sub-tables are followed (one that leads back to
 * itself stops after a few levels). With gold not allowed (the house rule: Floors 2-18 only), gold isn't rolled.
 */
export function planCell(cell: LootCell, options: PlanOptions): RollPlan {
  const rng = options.rng ?? Math.random
  const depth = options.depth ?? 0
  const settings: BoxSettings = { generosity: 1, bonus: 0, gold: true, unique: false, ...(options.settings ?? {}) }
  const goldAllowed = options.goldAllowed && settings.gold
  const plan: RollPlan = { draws: [], notes: [], picks: [] }
  const scale = (count: number) => Math.max(0, Math.floor(count * settings.generosity))
  // In a box with no random rewards, the bonus and generosity go to its first generated reward (Default's items).
  const boosted = cell.entries.length ? null : cell.fixed.find((entry) => entry.kind === 'generated')
  const take = (entry: LootEntryDef, from: string, random: boolean, roll?: Draw['roll']) => {
    if (entry.kind === 'nothing') return
    if (entry.kind === 'table') {
      const target = entry.cell ? options.lookup(entry.cell) : null
      const times = rollDice(entry.quantity || '1', rng)
      if (!target || depth >= 4) return plan.notes.push(`Sub-table ${entry.cell ?? '?'} skipped`)
      for (let time = 0; time < times; time++) {
        const inner = planCell(target, { ...options, key: entry.cell!, depth: depth + 1, settings: { ...settings, unique: false } })
        plan.draws.push(...inner.draws.map((draw) => ({ ...draw, random })))
        plan.notes.push(...inner.notes)
      }
      return
    }
    if (entry.kind === 'gold') {
      if (!goldAllowed) return
      const amount = scale(goldAmount(entry.quantity, options.tierGold, rng))
      if (amount > 0) plan.draws.push({ entry, count: amount, from, random, roll })
      return
    }
    if (entry.kind === 'reward') {
      if (givesGold(entry) && !goldAllowed) return
      return void plan.draws.push({ entry, count: 1, from, random, roll })
    }
    let count = rollDice(entry.quantity || '1', rng)
    if (entry === boosted) count = Math.max(0, scale(count) + settings.bonus)
    if (count > 0) plan.draws.push({ entry, count, from, random, roll })
  }
  for (const entry of cell.fixed) take(entry, options.key, false)
  const base = rollDice(cell.rolls ?? '1', rng)
  const rolls = cell.entries.length ? Math.min(50, Math.max(0, scale(base) + settings.bonus)) : 0
  let pool = goldAllowed ? cell.entries : cell.entries.filter((entry) => !givesGold(entry))
  for (let roll = 0; roll < rolls; roll++) {
    const total = pool.reduce((sum, entry) => sum + Math.max(0, Number(entry.weight) || 0), 0)
    if (total <= 0) break
    const value = rng() * total
    let left = value
    const entry = pool.find((candidate) => (left -= Math.max(0, Number(candidate.weight) || 0)) < 0) ?? null
    if (!entry) continue
    if (settings.unique) pool = pool.filter((other) => other !== entry)
    plan.picks.push(entry.id)
    const label = options.label?.(entry) ?? (entry.name || entry.kind)
    // A table whose weights add to 100 reads like the book's d100 tables.
    plan.notes.push(total === 100 ? `d100 ${Math.floor(value) + 1}: ${label}` : label)
    take(entry, options.key, true, { value: Math.floor(value) + 1, of: total })
  }
  return plan
}

/* ---------- Systems ---------- */

/** A new Custom system: from Default, Homebrew, scratch, or a copy of another Custom system. */
export function newSystem(name: string, from: BaseId | LootSystem, now = Date.now(), id = newId('c')): LootSystem {
  if (typeof from === 'object') return { ...clone(from), id, name, created: now, updated: now }
  return { id, name, base: from, cells: {}, quick: {}, created: now, updated: now, edited: {} }
}

/**
 * Change one cell of a Custom system (a copy; the system passed in is not changed). Built-in systems never change:
 * callers copy them first (newSystem).
 */
export function editCell(system: LootSystem, key: string, change: (cell: LootCell) => LootCell | void, now = Date.now()): LootSystem {
  const { type, tier } = parseCellKey(key) ?? { type: 'Adventurer', tier: 'Bronze' }
  const next = clone(system)
  const current = clone(next.cells[key] ?? resolveCell(next, type, tier).cell)
  next.cells[key] = normalizeCell(change(current) ?? current)
  next.edited = { ...(next.edited ?? {}), [key]: now }
  next.updated = now
  return next
}

/** A cell back to what its system's base has. */
export function resetCell(system: LootSystem, key: string, now = Date.now()): LootSystem {
  const next = clone(system)
  delete next.cells[key]
  if (next.edited) delete next.edited[key]
  next.updated = now
  return next
}

/** The keys a system has changed, most recently edited first. */
export const recentKeys = (system: LootSystem) => Object.keys(system.cells).sort((a, b) => (system.edited?.[b] ?? 0) - (system.edited?.[a] ?? 0))

/* ---------- Templates ---------- */

export const TEMPLATES = ['generated', 'curated', 'hybrid', 'guaranteed', 'copy', 'blank'] as const
export type Template = (typeof TEMPLATES)[number]
/** A new table from a template ("copy" is done by the caller, with the box to copy). */
export function templateCell(template: Template, type: string, tier: string): LootCell {
  switch (template) {
    case 'generated':
      return defaultCell(type, tier)
    case 'curated':
      return { rolls: '1', fixed: [], entries: [] }
    case 'hybrid':
      // The generator's items and gold, plus one roll on a list for the GM to fill.
      return { rolls: '1', fixed: defaultCell(type, tier).fixed, entries: [] }
    default:
      return { rolls: '0', fixed: [], entries: [] }
  }
}

/** What a cell holds: generated rewards, curated ones (items, Roll Tables, Homebrew rows), or both. */
export function cellKinds(cell: LootCell) {
  const all = [...cell.fixed, ...cell.entries]
  return {
    generated: all.some((entry) => entry.kind === 'generated'),
    curated: all.some((entry) => entry.kind === 'item' || entry.kind === 'rolltable' || entry.kind === 'reward'),
  }
}

/* ---------- Copying and bulk changes ---------- */

/** What makes two rewards "the same" reward (for copying probabilities, merging and bulk matching). */
export function entrySig(entry: LootEntryDef) {
  switch (entry.kind) {
    case 'item':
    case 'rolltable':
      return `${entry.kind}:${entry.uuid}`
    case 'generated':
      return `generated:${entry.gen ?? 'item'}`
    case 'table':
      return `table:${entry.cell}`
    case 'reward':
      return `reward:${entry.row?.label ?? entry.name}`
    default:
      return entry.kind
  }
}

export const COPY_PARTS = ['fixed', 'entries', 'weights', 'settings'] as const
export type CopyPart = (typeof COPY_PARTS)[number] | 'all'
/**
 * Parts of one cell copied onto another: guaranteed rewards, random rewards (with their weights and roll count),
 * probabilities only (the weights of rewards both have), or settings. Copied rewards get new ids; a sub-table that
 * would point the destination at itself is dropped.
 */
export function copyCell(source: LootCell, target: LootCell, parts: CopyPart[], targetKey: string): LootCell {
  const all = parts.includes('all')
  const fresh = (entry: LootEntryDef) => ({ ...clone(entry), id: newId() })
  const next = clone(target)
  if (all || parts.includes('fixed')) next.fixed = source.fixed.filter((entry) => entry.cell !== targetKey).map(fresh)
  if (all || parts.includes('entries')) {
    next.entries = source.entries.filter((entry) => entry.cell !== targetKey).map(fresh)
    next.rolls = source.rolls
  } else if (parts.includes('weights')) {
    const weights = new Map(source.entries.map((entry) => [entrySig(entry), entry.weight]))
    for (const entry of next.entries) if (weights.has(entrySig(entry))) entry.weight = weights.get(entrySig(entry))!
  }
  if (all || parts.includes('settings')) {
    if (source.settings && Object.keys(source.settings).length) next.settings = clone(source.settings)
    else delete next.settings
  }
  return next
}

export type BulkOp =
  | { op: 'setRolls'; value: string }
  | { op: 'addRolls'; delta: number }
  | { op: 'addFixed'; entry: LootEntryDef }
  | { op: 'addRandom'; entry: LootEntryDef }
  | { op: 'removeFixed'; match: string }
  | { op: 'removeRandom'; match: string }
  | { op: 'replace'; match: string; entry: LootEntryDef }
  | { op: 'scaleWeights'; factor: number; match?: string }
  | { op: 'equalize' }
  | { op: 'scaleGold'; factor: number }
  | { op: 'scaleGenerated'; factor: number }
  | { op: 'replaceGen'; from: GeneratedKind; to: GeneratedKind }
  | { op: 'resetSettings' }
  | { op: 'resetTable' }
export const BULK_OPS = ['setRolls', 'addRolls', 'addFixed', 'removeFixed', 'addRandom', 'removeRandom', 'replace', 'scaleWeights', 'equalize', 'scaleGold', 'scaleGenerated', 'replaceGen', 'resetSettings', 'resetTable'] as const

/** One bulk change to one cell: the new cell, or null for "back to inherited" (resetTable). */
export function bulkCell(cell: LootCell, change: BulkOp): LootCell | null {
  if (change.op === 'resetTable') return null
  const next = clone(cell)
  const fresh = (entry: LootEntryDef) => ({ ...clone(entry), id: newId() })
  switch (change.op) {
    case 'setRolls':
      next.rolls = change.value
      break
    case 'addRolls':
      next.rolls = addToFormula(next.rolls, change.delta)
      break
    case 'addFixed':
      next.fixed.push(fresh(change.entry))
      break
    case 'addRandom':
      next.entries.push(fresh(change.entry))
      if (rollDice(next.rolls, () => 0.99) === 0) next.rolls = '1'
      break
    case 'removeFixed':
      next.fixed = next.fixed.filter((entry) => entrySig(entry) !== change.match)
      break
    case 'removeRandom':
      next.entries = next.entries.filter((entry) => entrySig(entry) !== change.match)
      break
    case 'replace':
      for (const list of [next.fixed, next.entries])
        list.forEach((entry, index) => {
          if (entrySig(entry) === change.match) list[index] = { ...fresh(change.entry), weight: entry.weight, quantity: change.entry.kind === entry.kind ? entry.quantity : change.entry.quantity }
        })
      break
    case 'scaleWeights':
      for (const entry of next.entries) if (!change.match || entrySig(entry) === change.match) entry.weight = Math.max(0, Math.floor(entry.weight * change.factor))
      break
    case 'equalize':
      for (const entry of next.entries) entry.weight = frequencyWeight('common')
      break
    case 'scaleGold':
      for (const entry of [...next.fixed, ...next.entries]) if (entry.kind === 'gold') entry.quantity = scaleFormula(entry.quantity, change.factor)
      break
    case 'scaleGenerated':
      for (const entry of [...next.fixed, ...next.entries]) if (entry.kind === 'generated') entry.quantity = scaleFormula(entry.quantity, change.factor)
      break
    case 'replaceGen':
      for (const entry of [...next.fixed, ...next.entries]) if (entry.kind === 'generated' && (entry.gen ?? 'item') === change.from) entry.gen = change.to
      break
    case 'resetSettings':
      delete next.settings
      break
  }
  return next
}

export const BULK_FILTERS = ['all', 'customized', 'inherited', 'generated', 'curated'] as const
export type BulkFilter = (typeof BULK_FILTERS)[number]
/** Does a cell pass a filter? */
export function passesFilter(system: LootSystem, key: string, filter: BulkFilter) {
  const parsed = parseCellKey(key)
  if (!parsed) return false
  const { cell, edited } = resolveCell(system, parsed.type, parsed.tier)
  const kinds = cellKinds(cell)
  if (filter === 'customized') return edited
  if (filter === 'inherited') return !edited
  if (filter === 'generated') return kinds.generated
  if (filter === 'curated') return kinds.curated
  return true
}
/** The cells a bulk change reaches: these kinds at these tiers, narrowed by a filter. */
export const bulkTargets = (system: LootSystem, types: string[], tiers: string[], filter: BulkFilter = 'all') =>
  types.flatMap((type) => tiers.map((tier) => cellKey(type, tier))).filter((key) => passesFilter(system, key, filter))

/** A bulk change across a system: the new system and which cells actually changed. */
export function applyBulk(system: LootSystem, keys: string[], change: BulkOp, now = Date.now()) {
  let next = clone(system)
  const changed: string[] = []
  for (const key of keys) {
    const parsed = parseCellKey(key)
    if (!parsed) continue
    const { cell, edited } = resolveCell(next, parsed.type, parsed.tier)
    const result = bulkCell(cell, change)
    if (result === null) {
      if (!edited) continue
      next = resetCell(next, key, now)
      changed.push(key)
      continue
    }
    if (JSON.stringify(normalizeCell(result)) === JSON.stringify(normalizeCell(cell))) continue
    next = editCell(next, key, () => result, now)
    changed.push(key)
  }
  return { system: next, changed }
}

/* ---------- Checking and simulating ---------- */

export type Issue = { code: 'emptyTable' | 'badRolls' | 'badQuantity' | 'zeroWeight' | 'missingTable' | 'selfTable' | 'nothingAtAll' | 'allZero' | 'missingItem'; name?: string }
/** Problems in a cell: an empty table that is rolled, formulas that can't be read, rewards that can never come up. */
export function cellIssues(cell: LootCell, key: string, lookup: (key: string) => LootCell | null, label: (entry: LootEntryDef) => string = (entry) => entry.name || entry.kind): Issue[] {
  const issues: Issue[] = []
  const rollsValid = validFormula(cell.rolls)
  if (!rollsValid) issues.push({ code: 'badRolls' })
  const rolled = rollsValid && rollDice(cell.rolls, () => 0.99) > 0
  if (rolled && !cell.entries.length) issues.push({ code: 'emptyTable' })
  if (!cell.fixed.length && (!rolled || !cell.entries.length)) issues.push({ code: 'nothingAtAll' })
  if (cell.entries.length && cell.entries.every((entry) => !(Number(entry.weight) > 0))) issues.push({ code: 'allZero' })
  else for (const entry of cell.entries) if (!(Number(entry.weight) > 0)) issues.push({ code: 'zeroWeight', name: label(entry) })
  for (const entry of [...cell.fixed, ...cell.entries]) {
    if (entry.kind !== 'reward' && entry.kind !== 'nothing' && !validFormula(entry.quantity, entry.kind === 'gold')) issues.push({ code: 'badQuantity', name: label(entry) })
    if (entry.kind === 'table') {
      if (entry.cell === key) issues.push({ code: 'selfTable', name: label(entry) })
      else if (!entry.cell || !lookup(entry.cell)) issues.push({ code: 'missingTable', name: label(entry) })
    }
  }
  return issues
}

export type SimStats = {
  boxes: number
  rewards: number
  gold: number
  guaranteed: number
  random: number
  empty: number
  /** Each reward: how many boxes had it and how many in all. */
  items: { sig: string; label: string; boxes: number; total: number; random: boolean }[]
  /** Each random reward: its chance per roll and how often it was picked. */
  odds: { id: string; label: string; expected: number; picked: number; simulated: number }[]
  generated: Record<string, number>
  picks: number
}
/**
 * Rolls a box many times without making anything: which rewards come up and how often, its gold, generated kinds,
 * and each random reward's expected chance next to how often it came up. Homebrew gold rows count their gold.
 */
export function simulate(cell: LootCell, count: number, options: PlanOptions): SimStats {
  const rng = options.rng ?? Math.random
  const label = options.label ?? ((entry: LootEntryDef) => entry.name || entry.kind)
  const stats: SimStats = { boxes: count, rewards: 0, gold: 0, guaranteed: 0, random: 0, empty: 0, items: [], odds: [], generated: {}, picks: 0 }
  const items = new Map<string, SimStats['items'][number]>()
  const picked = new Map<string, number>()
  for (let box = 0; box < count; box++) {
    const plan = planCell(cell, { ...options, rng })
    const seen = new Set<string>()
    let any = false
    for (const draw of plan.draws) {
      const { entry } = draw
      let gold = entry.kind === 'gold' ? draw.count : 0
      if (entry.kind === 'reward' && entry.row?.kind === 'gold') gold = Math.floor(rollCount(entry.row.count, rng) * entry.row.times * (options.settings?.generosity ?? 1))
      any = true
      if (gold) {
        stats.gold += gold
        continue
      }
      const units = entry.kind === 'item' || entry.kind === 'generated' ? draw.count : 1
      stats.rewards += units
      if (draw.random) stats.random += units
      else stats.guaranteed += units
      if (entry.kind === 'generated') stats.generated[entry.gen ?? 'item'] = (stats.generated[entry.gen ?? 'item'] ?? 0) + units
      const sig = entrySig(entry)
      const row = items.get(sig) ?? { sig, label: label(entry), boxes: 0, total: 0, random: draw.random }
      row.total += units
      if (!seen.has(sig)) row.boxes++
      seen.add(sig)
      items.set(sig, row)
    }
    if (!any) stats.empty++
    for (const id of plan.picks) picked.set(id, (picked.get(id) ?? 0) + 1)
    stats.picks += plan.picks.length
  }
  stats.items = [...items.values()].sort((a, b) => b.total - a.total)
  const chances = percentages(cell.entries)
  stats.odds = cell.entries.map((entry, index) => {
    const times = picked.get(entry.id) ?? 0
    return { id: entry.id, label: label(entry), expected: chances[index], picked: times, simulated: stats.picks ? Math.floor((times / stats.picks) * 1000) / 10 : 0 }
  })
  return stats
}

/** A number shown to a tenth, rounded down. */
export const tenth = (value: number) => Math.floor(value * 10) / 10

/* ---------- Saving, export and import ---------- */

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

const clampNumber = (raw: unknown, min: number, max: number, whole = false) => {
  if (raw == null || raw === '' || !Number.isFinite(Number(raw))) return undefined
  const value = Math.max(min, Math.min(max, Number(raw)))
  return whole ? Math.floor(value) : value
}

function normalizeCellSettings(raw: any): CellSettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const settings: CellSettings = {}
  const generosity = clampNumber(raw.generosity, 0, 10)
  const bonus = clampNumber(raw.bonus, -20, 20, true)
  if (generosity !== undefined) settings.generosity = generosity
  if (bonus !== undefined) settings.bonus = bonus
  if (typeof raw.gold === 'boolean') settings.gold = raw.gold
  if (typeof raw.unique === 'boolean') settings.unique = raw.unique
  return Object.keys(settings).length ? settings : undefined
}

export function normalizeCell(raw: any): LootCell {
  const list = (value: unknown) => (Array.isArray(value) ? value.map(normalizeEntry).filter((entry): entry is LootEntryDef => !!entry) : [])
  const cell: LootCell = { rolls: String(raw?.rolls ?? '1').slice(0, 40) || '1', entries: list(raw?.entries), fixed: list(raw?.fixed) }
  const settings = normalizeCellSettings(raw?.settings)
  if (settings) cell.settings = settings
  return cell
}

export function normalizeQuick(raw: any): QuickOverrides {
  const quick: QuickOverrides = {}
  if (!raw || typeof raw !== 'object') return quick
  const generosity = clampNumber(raw.generosity, 0, 10)
  if (generosity !== undefined) quick.generosity = generosity
  if (typeof raw.gold === 'boolean') quick.gold = raw.gold
  if (raw.bonus && typeof raw.bonus === 'object') {
    const bonus: Partial<Record<LootTier, number>> = {}
    for (const tier of lootTiers) {
      const value = clampNumber(raw.bonus[tier], -20, 20, true)
      if (value !== undefined) bonus[tier] = value
    }
    if (Object.keys(bonus).length) quick.bonus = bonus
  }
  return quick
}

const BASES: BaseId[] = ['default', 'homebrew', 'blank']
/** A saved or imported system, cleaned: unknown cells and malformed entries are dropped. */
export function normalizeSystem(raw: any, id?: string): LootSystem | null {
  if (!raw || typeof raw !== 'object') return null
  const cells: Record<string, LootCell> = {}
  for (const [key, cell] of Object.entries(raw.cells ?? {})) if (parseCellKey(key)) cells[key] = normalizeCell(cell)
  const edited: Record<string, number> = {}
  for (const [key, at] of Object.entries(raw.edited ?? {})) if (cells[key] && Number.isFinite(Number(at))) edited[key] = Number(at)
  return {
    id: String(id ?? raw.id ?? newId('c')),
    name: String(raw.name ?? '').trim().slice(0, 80) || 'Custom',
    base: BASES.includes(raw.base) ? raw.base : 'blank',
    cells,
    quick: normalizeQuick(raw.quick),
    created: numberOr(raw.created, 0) || undefined,
    updated: numberOr(raw.updated, 0) || undefined,
    edited,
  }
}

/** Every saved Custom system, cleaned. The ids of Default and Homebrew can't be used. */
export function normalizeSystems(raw: any): Record<string, LootSystem> {
  const systems: Record<string, LootSystem> = {}
  for (const [id, system] of Object.entries(raw ?? {})) {
    if (isBuiltin(id)) continue
    const clean = normalizeSystem(system, id)
    if (clean) systems[id] = clean
  }
  return systems
}

/**
 * The system a world uses: its saved choice if that still exists, else what the old Homebrew switch said. The first
 * version's "custom" is the system migrated from its single Custom table (legacyCustom).
 */
export function activeSystemId(saved: unknown, legacyRewardTables: unknown, systems: Record<string, LootSystem>): string {
  const id = String(saved ?? '')
  if (isBuiltin(id) || systems[id]) return id
  return legacyRewardTables === false ? 'default' : 'homebrew'
}

/** The first version's single Custom table (setting lootCustomTables) as a named system, or null when there was none. */
export function legacyCustom(raw: any): LootSystem | null {
  if (!raw || typeof raw !== 'object' || !raw.base) return null
  return normalizeSystem({ ...raw, name: 'Custom' }, 'custom')
}

/** Whether the Homebrew sheet's spell lists and "100 random items" apply (they come with the Homebrew tables). */
export const homebrewExtras = (system: LootSystem) => system.id === 'homebrew' || system.base === 'homebrew'

export const EXPORT_FORMAT = 'crawlspace-loot-tables'
export const EXPORT_SCOPES = ['system', 'overrides', 'types', 'tiers', 'box', 'quick'] as const
export type ExportScope = (typeof EXPORT_SCOPES)[number]

/**
 * A system (or part of it) as a file. "system" is the whole thing (base, Quick Settings and every change);
 * "overrides" only the boxes it changed; "types", "tiers" and "box" the chosen boxes as they are now (changed or
 * not); "quick" only the Quick Settings.
 */
export function exportSystem(system: LootSystem, scope: ExportScope, pick: { types?: string[]; tiers?: string[]; key?: string } = {}) {
  const data: any = { format: EXPORT_FORMAT, version: 2, name: system.name, base: system.base, scope }
  const resolved = (keys: string[]) =>
    Object.fromEntries(
      keys.map((key) => {
        const parsed = parseCellKey(key)!
        return [key, resolveCell(system, parsed.type, parsed.tier).cell]
      }),
    )
  if (scope === 'system' || scope === 'quick') data.quick = clone(system.quick)
  if (scope === 'system' || scope === 'overrides') data.cells = clone(system.cells)
  if (scope === 'types') data.cells = resolved(ALL_KEYS.filter((key) => pick.types?.includes(parseCellKey(key)!.type)))
  if (scope === 'tiers') data.cells = resolved(ALL_KEYS.filter((key) => pick.tiers?.includes(parseCellKey(key)!.tier)))
  if (scope === 'box' && pick.key && parseCellKey(pick.key)) data.cells = resolved([pick.key])
  data.cells ??= {}
  return JSON.stringify(data, null, 2)
}

export type Imported = { name: string; base: BaseId; quick: QuickOverrides | null; cells: Record<string, LootCell>; dropped: number }
/** A loot tables file read and cleaned (this version's files, and the first version's single Custom table). */
export function importFile(text: string): Imported {
  let data: any
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('CRAWLSPACE.LootTables.ImportBad')
  }
  if (data?.format !== EXPORT_FORMAT) throw new Error('CRAWLSPACE.LootTables.ImportBad')
  const system = normalizeSystem(data, 'import')!
  let raw = 0
  let kept = 0
  for (const [key, cell] of Object.entries<any>(data.cells ?? {})) {
    raw += 1 + (cell?.entries?.length ?? 0) + (cell?.fixed?.length ?? 0)
    if (system.cells[key]) kept += 1 + system.cells[key].entries.length + system.cells[key].fixed.length
  }
  return { name: system.name, base: system.base, quick: data.quick ? system.quick : null, cells: system.cells, dropped: raw - kept }
}

export const IMPORT_MODES = ['skip', 'replace', 'merge', 'new'] as const
export type ImportMode = (typeof IMPORT_MODES)[number]
/**
 * Imported boxes put into a Custom system: skip boxes it already changed, replace them, or merge (keep its rewards
 * and add the imported ones it doesn't have; its roll count and settings stay). Boxes it hasn't changed take the
 * imported box in every mode. Quick Settings, when chosen, are merged in. ("new" is a new system: the caller makes
 * one from the import.)
 */
export function mergeImport(system: LootSystem, imported: Imported, keys: string[], mode: Exclude<ImportMode, 'new'>, quick: boolean, now = Date.now()) {
  let next = clone(system)
  const changed: string[] = []
  for (const key of keys) {
    const incoming = imported.cells[key]
    if (!incoming) continue
    const exists = !!next.cells[key]
    if (exists && mode === 'skip') continue
    next = editCell(
      next,
      key,
      (cell) => {
        if (!exists || mode === 'replace') return clone(incoming)
        const have = new Set([...cell.fixed, ...cell.entries].map(entrySig))
        cell.fixed.push(...incoming.fixed.filter((entry) => !have.has(entrySig(entry))).map((entry) => ({ ...entry, id: newId() })))
        cell.entries.push(...incoming.entries.filter((entry) => !have.has(entrySig(entry))).map((entry) => ({ ...entry, id: newId() })))
      },
      now,
    )
    changed.push(key)
  }
  if (quick && imported.quick) {
    const bonus = { ...(next.quick.bonus ?? {}), ...(imported.quick.bonus ?? {}) }
    next.quick = { ...next.quick, ...clone(imported.quick), bonus }
    if (!Object.keys(bonus).length) delete next.quick.bonus
  }
  return { system: next, changed }
}
