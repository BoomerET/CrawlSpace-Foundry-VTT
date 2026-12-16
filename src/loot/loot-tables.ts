/**
 * Loot systems in Foundry (rules/loot-tables.ts has the rules; apps/loot-box-manager.ts edits them).
 *
 * Settings: `lootRuleset` (the active system's id: default, homebrew or a Custom system's id; empty until migrated),
 * `lootSystems` (the GM's Custom systems, by id) and the client's `lootManagerPrefs` (favorite box kinds). They replace
 * the old Homebrew `rewardTables` switch and the first version's single `lootCustomTables`, which stay registered but
 * hidden: a world that had the switch on (its default) moves to Homebrew, one that had it off to Default, and the old
 * Custom table becomes a Custom system named "Custom".
 *
 * rollBox gives a box's contents from the active system; every place that fills a box at random uses it: the Awards
 * window's Generate and Award blind, opening a box that was awarded without contents (named boxes, and boxes that
 * achievements give), and Auto-loot. Choosing contents by hand and prepared boxes are unchanged.
 */
import type { LootTier, LootType } from '../crawlspace-shared/shared/lootData'
import { generateLootEntry, goldAllowed, rollLootGold, type LootContext } from '../crawlspace-shared/shared/lootGenerator'
import { createInventoryItem } from '../crawlspace-shared/shared/contentModels'
import type { InventoryItem } from '../crawlspace-shared/shared/inventoryItems'
import {
  activeSystemId,
  boxSettings,
  builtinSystem,
  homebrewExtras,
  isBuiltin,
  legacyCustom,
  normalizeSystems,
  parseCellKey,
  planCell,
  resolveCell,
  simulate,
  type GeneratedKind,
  type LootCell,
  type LootEntryDef,
  type LootSystem,
} from '../rules/loot-tables'
import type { RewardRow } from '../rules/reward-tables'
import { inventoryFromFoundry } from './database'
import { rowItems } from './reward-tables'
import { planGold } from '../rules/box-contents'

const tl = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.LootTables.${key}`, data) : game.i18n.localize(`CRAWLSPACE.LootTables.${key}`))

/** The GM's Custom systems (the first version's single Custom table included, until a GM saves it over). */
export function customSystems(): Record<string, LootSystem> {
  const systems = normalizeSystems(game.settings.get('crawlspace', 'lootSystems'))
  if (!systems.custom) {
    const legacy = legacyCustom(game.settings.get('crawlspace', 'lootCustomTables'))
    if (legacy) systems.custom = legacy
  }
  return systems
}

/** A system by id: Default, Homebrew, or a Custom one (Default when it's gone). */
export function getSystem(id: string, systems = customSystems()): LootSystem {
  if (isBuiltin(id)) return builtinSystem(id)
  return systems[id] ?? builtinSystem('default')
}

export const lootRuleset = (): string => activeSystemId(game.settings.get('crawlspace', 'lootRuleset'), game.settings.get('crawlspace', 'rewardTables'), customSystems())
export const activeSystem = () => getSystem(lootRuleset())
/** A system's name, for people. */
export const systemName = (id: string, systems = customSystems()) => (isBuiltin(id) ? tl(`Ruleset.${id}`) : (systems[id]?.name ?? tl('Ruleset.default')))
/** The Homebrew spell lists and random items (set at load; changing them asks for a reload). */
export const lootExtrasOn = () => homebrewExtras(activeSystem())

export const activeCell = (type: string, tier: string) => resolveCell(activeSystem(), type, tier)
/**
 * True when a box of this type and tier rolls exactly as the built-in generator does (its Default cell, with no Quick
 * Settings or box settings changing it), so the Awards window can keep its generator controls.
 */
export function usesGenerator(type: string, tier: string, system = activeSystem()) {
  const { cell, isDefault } = resolveCell(system, type, tier)
  return isDefault && !Object.keys(system.quick ?? {}).length && !cell.settings
}

/** Saves a Custom system (Default and Homebrew can't be saved). */
export async function saveSystem(system: LootSystem) {
  if (isBuiltin(system.id)) return
  const systems = customSystems()
  systems[system.id] = system
  await game.settings.set('crawlspace', 'lootSystems', systems)
}

export async function deleteSystem(id: string) {
  const systems = customSystems()
  delete systems[id]
  await game.settings.set('crawlspace', 'lootSystems', systems)
  if (id === 'custom') await game.settings.set('crawlspace', 'lootCustomTables', {})
  if (lootRuleset() === id || game.settings.get('crawlspace', 'lootRuleset') === id) await setActiveSystem('default')
}

/** Makes a system the one loot boxes use. The Homebrew spell lists and random items need a reload to change. */
export async function setActiveSystem(id: string) {
  const before = lootExtrasOn()
  await game.settings.set('crawlspace', 'lootRuleset', id)
  if (before !== lootExtrasOn()) await foundry.applications.settings.SettingsConfig.reloadConfirm({ world: true })
}

/** "Gold Adventurer Box", for a "Type|Tier" key. */
export function cellTitle(key: string) {
  const parsed = parseCellKey(key)
  return parsed ? tl('CellTitle', { tier: parsed.tier, type: parsed.type }) : key
}

/** What an entry is called, in the manager and in roll notes. */
export function entryLabel(entry: LootEntryDef) {
  switch (entry.kind) {
    case 'generated':
      return tl(`Gen.${entry.gen ?? 'item'}`)
    case 'gold': {
      const tier = /^\s*tier\s*(?:[*x×]\s*([\d.]+))?\s*$/i.exec(String(entry.quantity))
      return tier ? (tier[1] ? tl('TierGoldTimes', { factor: tier[1] }) : tl('TierGold')) : tl('Gold')
    }
    case 'table':
      return tl('RollOn', { cell: cellTitle(entry.cell ?? '') })
    case 'nothing':
      return tl('Nothing')
    default:
      return entry.name || entry.uuid || '?'
  }
}

/** One received item, and which generator kind made it (so the Awards window can reroll it). */
export type RolledItem = { item: InventoryItem; gen?: GeneratedKind }
export type RolledBox = { gold: number; items: RolledItem[]; notes: string[] }

function plainItem(name: string, quantity: number, data: Record<string, any> = {}): InventoryItem {
  return { ...createInventoryItem(), id: foundry.utils.randomID(), name, quantity: String(quantity), expanded: false, foundry: { name, img: 'icons/svg/item-bag.svg', type: 'loot', system: {}, ...data } } as any
}

/** A Roll Table's results: items stay items, text results become simple loot. */
async function rollTableItems(uuid: string, times: number): Promise<InventoryItem[]> {
  const table: any = await fromUuid(uuid)
  if (table?.documentName !== 'RollTable') return []
  const items: InventoryItem[] = []
  for (let time = 0; time < times; time++) {
    const { results } = await table.roll()
    for (const result of results ?? []) {
      const linked = result.documentUuid ? await fromUuid(result.documentUuid) : null
      if (linked?.documentName === 'Item') items.push(inventoryFromFoundry(linked))
      else {
        const name = String(result.name || result.description || result.text || '').replace(/<[^>]*>/g, '').trim()
        if (name) items.push(plainItem(name, 1, { img: result.img || 'icons/svg/item-bag.svg' }))
      }
    }
  }
  return items
}

/** How a cell is rolled in a system: its settings, gold rule and sub-table lookup. */
function planOptions(system: LootSystem, cell: LootCell, key: string, tier: LootTier, type: LootType, floor: number) {
  return {
    key,
    goldAllowed: goldAllowed(tier, floor, type),
    tierGold: () => rollLootGold(tier, floor, type),
    lookup: (target: string) => {
      const parsed = parseCellKey(target)
      return parsed ? resolveCell(system, parsed.type, parsed.tier).cell : null
    },
    settings: boxSettings(system, cell, tier),
    label: entryLabel,
  }
}

/** A cell's contents, rolled: gold and items for a box of this tier and type, on the context's floor. */
export async function rollCell(cell: LootCell, key: string, tier: LootTier, type: LootType, context: LootContext, system: LootSystem = activeSystem()): Promise<RolledBox> {
  const options = planOptions(system, cell, key, tier, type, context.floor)
  const plan = planCell(cell, options)
  const box: RolledBox = { gold: 0, items: [], notes: plan.notes }
  // Generated items keep an index per kind, as generateLoot gives them, so a reroll picks the same slot.
  const index: Record<string, number> = {}
  for (const draw of plan.draws) {
    const { entry } = draw
    const from = parseCellKey(draw.from) ?? { tier, type }
    try {
      switch (entry.kind) {
        case 'gold':
          box.gold += draw.count
          break
        case 'item': {
          const source: any = entry.uuid ? await fromUuid(entry.uuid) : null
          if (source?.documentName === 'Item') box.items.push({ item: { ...inventoryFromFoundry(source), quantity: String(draw.count) } })
          else box.notes.push(game.i18n.format('CRAWLSPACE.LootTables.Missing', { name: entry.name || entry.uuid || '?' }))
          break
        }
        case 'generated': {
          const gen = entry.gen ?? 'item'
          for (let count = 0; count < draw.count; count++) {
            const slot = (index[gen] = (index[gen] ?? -1) + 1)
            const settings = { tier: from.tier, type: from.type, mode: 'Random' as const, items: 1, consumables: 1, potions: 1, choices: [] }
            try {
              box.items.push({ item: generateLootEntry(settings, context, gen, slot).item, gen })
            } catch {
              /* The catalog has nothing for this slot: the box goes without it, as Auto-loot does. */
            }
          }
          break
        }
        case 'reward': {
          const siblings = cell.entries.filter((other) => other.kind === 'reward').map((other) => other.row) as RewardRow[]
          const result = await rowItems(entry.row!, siblings, from.tier, from.type, context)
          box.gold += options.goldAllowed && options.settings.gold ? Math.floor(result.gold * options.settings.generosity) : 0
          box.items.push(...result.items.map((item) => ({ item })))
          break
        }
        case 'rolltable':
          box.items.push(...(await rollTableItems(entry.uuid!, draw.count)).map((item) => ({ item })))
          break
      }
    } catch (error) {
      console.error('CrawlSpace | loot table entry', entry, error)
    }
  }
  box.gold = Math.max(0, Math.floor(box.gold))
  return box
}

/** A box's contents from the active system. */
export async function rollBox(tier: LootTier, type: LootType, context: LootContext): Promise<RolledBox & { isDefault: boolean }> {
  const system = activeSystem()
  const { cell } = resolveCell(system, type, tier)
  return { ...(await rollCell(cell, `${type}|${tier}`, tier, type, context, system)), isDefault: usesGenerator(type, tier, system) }
}

/**
 * Only a box's Gold, rolled on the active system for its tier and type on the opener's floor: for a box whose items
 * are sealed but whose Gold rolls when it is opened. Its gold rewards and Homebrew gold rows count, as rollCell counts
 * them; nothing else is rolled, so no Roll Table is drawn from and no item is made.
 */
export async function rollBoxGold(tier: LootTier, type: LootType, context: LootContext, system: LootSystem = activeSystem()) {
  const { cell } = resolveCell(system, type, tier)
  const options = planOptions(system, cell, `${type}|${tier}`, tier, type, context.floor)
  const plan = planCell(cell, options)
  let gold = planGold(plan)
  const siblings = cell.entries.filter((other) => other.kind === 'reward').map((other) => other.row) as RewardRow[]
  for (const draw of plan.draws) {
    const row = draw.entry.kind === 'reward' ? draw.entry.row : undefined
    if (row?.kind !== 'gold' || !options.goldAllowed || !options.settings.gold) continue
    const from = parseCellKey(draw.from) ?? { tier, type }
    gold += Math.floor((await rowItems(row, siblings, from.tier, from.type, context)).gold * options.settings.generosity)
  }
  return Math.max(0, Math.floor(gold))
}

/** Many boxes of one kind and tier rolled without making anything (the Loot Simulator). */
export function simulateBox(system: LootSystem, key: string, floor: number, count: number) {
  const parsed = parseCellKey(key)!
  const { cell } = resolveCell(system, parsed.type, parsed.tier)
  return { cell, stats: simulate(cell, count, planOptions(system, cell, key, parsed.tier, parsed.type, floor)) }
}

/** Items and Roll Tables a system's changed boxes point at that can't be found. */
export async function missingRefs(cells: Record<string, LootCell>) {
  const missing: { key: string; name: string }[] = []
  for (const [key, cell] of Object.entries(cells))
    for (const entry of [...cell.fixed, ...cell.entries]) {
      if (!entry.uuid) continue
      const found = await fromUuid(entry.uuid).catch(() => null)
      if (!found) missing.push({ key, name: entry.name || entry.uuid })
    }
  return missing
}

export const managerPrefs = (): { favorites: string[] } => {
  const raw: any = game.settings.get('crawlspace', 'lootManagerPrefs') ?? {}
  return { favorites: Array.isArray(raw.favorites) ? raw.favorites.map(String) : [] }
}
export const setManagerPrefs = (prefs: { favorites: string[] }) => game.settings.set('crawlspace', 'lootManagerPrefs', prefs)

/** Settings. Called before the Homebrew extras are set up (loot/reward-tables.ts). */
export function registerLootTableSettings(menu: any) {
  game.settings.register('crawlspace', 'lootRuleset', { scope: 'world', config: false, type: String, default: '' })
  game.settings.register('crawlspace', 'lootSystems', { scope: 'world', config: false, type: Object, default: {} })
  // The first version's single Custom table; read once into lootSystems.
  game.settings.register('crawlspace', 'lootCustomTables', { scope: 'world', config: false, type: Object, default: {} })
  game.settings.register('crawlspace', 'lootManagerPrefs', { scope: 'client', config: false, type: Object, default: {} })
  game.settings.registerMenu('crawlspace', 'lootTableBuilder', {
    name: 'CRAWLSPACE.LootTables.MenuName',
    label: 'CRAWLSPACE.LootTables.MenuLabel',
    hint: 'CRAWLSPACE.LootTables.MenuHint',
    icon: 'fa-solid fa-boxes-stacked',
    type: menu,
    restricted: true,
  })
  // Old settings move over once, by the first GM to load the world.
  Hooks.once('ready', async () => {
    if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return
    const saved = normalizeSystems(game.settings.get('crawlspace', 'lootSystems'))
    const legacy = legacyCustom(game.settings.get('crawlspace', 'lootCustomTables'))
    if (legacy && !saved.custom) {
      await game.settings.set('crawlspace', 'lootSystems', { ...saved, custom: legacy })
      await game.settings.set('crawlspace', 'lootCustomTables', {})
      console.log('CrawlSpace | loot tables: the Custom table is now the Custom loot system "Custom"')
    }
    if (game.settings.get('crawlspace', 'lootRuleset')) return
    const ruleset = activeSystemId('', game.settings.get('crawlspace', 'rewardTables'), {})
    await game.settings.set('crawlspace', 'lootRuleset', ruleset)
    console.log(`CrawlSpace | loot tables: the old reward tables setting moved to the ${ruleset} loot system`)
  })
}
