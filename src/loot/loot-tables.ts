/**
 * The loot table rulesets in Foundry (rules/loot-tables.ts has the rules; apps/loot-table-builder.ts edits them).
 *
 * Settings: `lootRuleset` (default, homebrew or custom; empty until migrated) and `lootCustomTables` (the GM's Custom
 * copy). They replace the old Homebrew `rewardTables` switch, which stays registered but hidden: a world that had it
 * on (its default) moves to the Homebrew ruleset, one that had it off to Default.
 *
 * rollBox gives a box's contents from the selected ruleset; every place that fills a box at random uses it: the
 * Awards window's Generate and Award blind, opening a box that was awarded without contents (named boxes, and boxes
 * that achievements give), and Auto-loot. Choosing contents by hand and prepared boxes are unchanged.
 */
import type { LootTier, LootType } from '../crawlspace-shared/shared/lootData'
import { generateLootEntry, goldAllowed, rollLootGold, type LootContext } from '../crawlspace-shared/shared/lootGenerator'
import { createInventoryItem } from '../crawlspace-shared/shared/contentModels'
import type { InventoryItem } from '../crawlspace-shared/shared/inventoryItems'
import {
  effectiveRuleset,
  homebrewExtras,
  normalizeCustom,
  parseCellKey,
  planCell,
  resolveCell,
  type CustomTables,
  type GeneratedKind,
  type LootCell,
  type LootEntryDef,
  type Ruleset,
} from '../rules/loot-tables'
import type { RewardRow } from '../rules/reward-tables'
import { inventoryFromFoundry } from './database'
import { rowItems } from './reward-tables'

export const lootRuleset = (): Ruleset => effectiveRuleset(game.settings.get('crawlspace', 'lootRuleset'), game.settings.get('crawlspace', 'rewardTables'))
export const customTables = (): CustomTables | null => normalizeCustom(game.settings.get('crawlspace', 'lootCustomTables'))
/** The Homebrew spell lists and random items (set at load; changing them asks for a reload). */
export const lootExtrasOn = () => homebrewExtras(lootRuleset(), customTables())

export const activeCell = (type: string, tier: string) => resolveCell(lootRuleset(), customTables(), type, tier)

const tl = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.LootTables.${key}`, data) : game.i18n.localize(`CRAWLSPACE.LootTables.${key}`))

/** "Gold Adventurer Box", for a "Type|Tier" key. */
export function cellTitle(key: string) {
  const parsed = parseCellKey(key)
  return parsed ? tl('CellTitle', { tier: parsed.tier, type: parsed.type }) : key
}

/** What an entry is called, in the builder and in roll notes. */
export function entryLabel(entry: LootEntryDef) {
  switch (entry.kind) {
    case 'generated':
      return tl(`Gen.${entry.gen ?? 'item'}`)
    case 'gold':
      return String(entry.quantity).trim().toLowerCase() === 'tier' ? tl('TierGold') : tl('Gold')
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

/** A cell's contents, rolled: gold and items for a box of this tier and type, on the context's floor. */
export async function rollCell(cell: LootCell, key: string, tier: LootTier, type: LootType, context: LootContext, options: { ruleset?: Ruleset; custom?: CustomTables | null } = {}): Promise<RolledBox> {
  const ruleset = options.ruleset ?? lootRuleset()
  const custom = options.custom === undefined ? customTables() : options.custom
  const allowed = goldAllowed(tier, context.floor, type)
  const plan = planCell(cell, {
    key,
    goldAllowed: allowed,
    tierGold: () => rollLootGold(tier, context.floor, type),
    lookup: (target) => {
      const parsed = parseCellKey(target)
      return parsed ? resolveCell(ruleset, custom, parsed.type, parsed.tier).cell : null
    },
    label: entryLabel,
  })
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
          const siblings = (cell.entries.filter((other) => other.kind === 'reward').map((other) => other.row) as RewardRow[]) ?? []
          const result = await rowItems(entry.row!, siblings, from.tier, from.type, context)
          box.gold += allowed ? result.gold : 0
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

/** A box's contents from the selected ruleset. */
export async function rollBox(tier: LootTier, type: LootType, context: LootContext): Promise<RolledBox & { isDefault: boolean }> {
  const { cell, isDefault } = activeCell(type, tier)
  return { ...(await rollCell(cell, `${type}|${tier}`, tier, type, context)), isDefault }
}

/** Settings. Called before the Homebrew extras are set up (loot/reward-tables.ts). */
export function registerLootTableSettings(menu: any) {
  game.settings.register('crawlspace', 'lootRuleset', { scope: 'world', config: false, type: String, default: '' })
  game.settings.register('crawlspace', 'lootCustomTables', { scope: 'world', config: false, type: Object, default: {} })
  game.settings.registerMenu('crawlspace', 'lootTableBuilder', {
    name: 'CRAWLSPACE.LootTables.MenuName',
    label: 'CRAWLSPACE.LootTables.MenuLabel',
    hint: 'CRAWLSPACE.LootTables.MenuHint',
    icon: 'fa-solid fa-table-list',
    type: menu,
    restricted: true,
  })
  // The old switch's value becomes the ruleset, once, by the first GM to load the world.
  Hooks.once('ready', async () => {
    if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return
    if (game.settings.get('crawlspace', 'lootRuleset')) return
    const ruleset = effectiveRuleset('', game.settings.get('crawlspace', 'rewardTables'))
    await game.settings.set('crawlspace', 'lootRuleset', ruleset)
    console.log(`CrawlSpace | loot tables: the old reward tables setting moved to the ${ruleset} ruleset`)
  })
}
