/**
 * House rule: Item Economy in the world (rules/item-economy.ts has the rules). While it is on:
 *  - generated loot (items from loot boxes, Awards and the loot tools) arrives with a price, and a rarity from its box;
 *  - the item sheet's Suggest button prices one item and says how;
 *  - turning the rule on offers to price every unpriced item in the world and on actors (also game.crawlspace.priceItems).
 * A price someone set is never overwritten.
 */
import { asTier, factsFromData, notForSale, suggestPrice, TIER_RARITY, type PriceFacts, type PriceSuggestion, type SpellKind } from '../rules/item-economy'
import { spellKey, spellRarity } from '../crawlspace-shared/shared/lootSpells'
import { itemEconomyOn } from '../settings/item-economy'
import { ORIGIN_FLAG, PHYSICAL_TYPES } from './item-value'

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Economy.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Economy.${key}`))

/** Spells that attack or heal, by spellKey: world items now, compendium spells once their index has loaded. */
const attackSpells = new Set<string>()
/** Attack skills' damage formulas by spellKey of the name, for weapons that take their damage from their skill. */
const skillDamage = new Map<string, string>()
let spellIndex: Promise<void> | null = null
const isAttackSpell = (spell: any) => !!(spell?.system?.isAttack || String(spell?.system?.damage?.formula ?? '').trim() || String(spell?.system?.healing?.formula ?? '').trim())

function loadSpellIndex() {
  spellIndex ??= (async () => {
    const note = (entry: any) => {
      if (entry.type === 'spell' && isAttackSpell(entry)) attackSpells.add(spellKey(entry.name))
      const formula = String(entry.system?.damage?.formula ?? '').trim()
      if (entry.type === 'skill' && formula && !skillDamage.has(spellKey(entry.name))) skillDamage.set(spellKey(entry.name), formula)
    }
    for (const item of game.items ?? []) note(item)
    for (const pack of game.packs.filter((pack: any) => pack.documentName === 'Item')) {
      try {
        const index = await pack.getIndex({ fields: ['type', 'system.isAttack', 'system.damage.formula', 'system.healing.formula'] })
        for (const entry of index) note(entry)
      } catch (error) {
        console.warn('CrawlSpace | item economy spell index', pack.collection, error)
      }
    }
  })()
  return spellIndex
}

function spellKindOf(name: string): SpellKind | undefined {
  if (!name) return undefined
  if (spellRarity(name) === 'Rare') return 'rare'
  return attackSpells.has(spellKey(name)) ? 'attack' : 'utility'
}

/** Pricing facts from item data (a document or its source object), with its scroll or tome's spell kind. */
export const factsFor = (data: any): PriceFacts =>
  factsFromData(data, spellKindOf(String(data.system?.spell?.name ?? '')), (skill) => {
    const own = data.parent?.items?.find?.((item: any) => item.type === 'skill' && spellKey(item.name) === spellKey(skill))
    return String(own?.system?.damage?.formula ?? '').trim() || skillDamage.get(spellKey(skill))
  })

/** The suggestion's working, for a toast or a tooltip ("Silver gear ×1.2"). */
export function basisText(suggestion: PriceSuggestion) {
  const data = { ...suggestion.data } as Record<string, unknown>
  if (data.kind) data.kind = t(`Kind.${data.kind}`)
  return t(`Basis.${suggestion.basis}`, data)
}

export const suggestFor = (item: any) => suggestPrice(factsFor(item))

/** The sheet's Suggest button: sets the item's value to the suggestion and says how it was reached. */
export async function suggestOnSheet(item: any) {
  await loadSpellIndex()
  const suggestion = suggestFor(item)
  if (suggestion.basis === 'Unknown') return ui.notifications.warn(t('NoSuggestion', { name: item.name }))
  const update: Record<string, unknown> = { 'system.goldValue': suggestion.price }
  if (suggestion.nfs && !(item.system.tags ?? []).some((tag: string) => /^(nfs|not for sale|cursed|bound)$/i.test(String(tag)))) update['system.tags'] = [...(item.system.tags ?? []), 'nfs']
  await item.update(update)
  ui.notifications.info(suggestion.nfs ? t('SuggestedNfs', { name: item.name }) : t('Suggested', { name: item.name, price: suggestion.price.toLocaleString(), basis: basisText(suggestion) }))
}

/** Physical items in the world and on actors that have no value yet and can be priced. */
function unpricedItems() {
  const items: any[] = []
  const consider = (item: any) => {
    if (!PHYSICAL_TYPES.includes(item.type) || Math.floor(Number(item.system?.goldValue) || 0) > 0) return
    if (notForSale(factsFor(item))) return
    items.push(item)
  }
  for (const item of game.items ?? []) consider(item)
  for (const actor of game.actors ?? []) for (const item of actor.items ?? []) consider(item)
  return items
}

/** Prices every unpriced item in the world and on actors. Returns how many got a price. */
export async function priceWorldItems() {
  if (!game.user.isGM) return 0
  await loadSpellIndex()
  const byParent = new Map<any, any[]>()
  for (const item of unpricedItems()) {
    const suggestion = suggestFor(item)
    if (suggestion.basis === 'Unknown' || suggestion.price <= 0) continue
    const parent = item.parent ?? null
    byParent.set(parent, [...(byParent.get(parent) ?? []), { _id: item.id, 'system.goldValue': suggestion.price }])
  }
  let count = 0
  for (const [parent, updates] of byParent) {
    if (parent) await parent.updateEmbeddedDocuments('Item', updates, { render: false })
    else await foundry.documents.Item.updateDocuments(updates)
    count += updates.length
  }
  ui.notifications.info(t('PricedCount', { count }))
  return count
}

/** Asks the GM whether to price the world's unpriced items now (when the rule is turned on). */
export async function offerToPriceWorld() {
  if (!game.user.isGM) return
  const count = unpricedItems().length
  if (!count) return
  const yes = await foundry.applications.api.DialogV2.confirm({
    window: { title: t('PriceAllTitle') },
    content: `<p>${t('PriceAllContent', { count })}</p>`,
  })
  if (yes) await priceWorldItems()
}

export function registerItemEconomy() {
  Hooks.once('ready', () => {
    if (itemEconomyOn() && game.user.isGM) void loadSpellIndex()
  })
  // Generated loot (flagged lootItem by loot/database.ts, or lootOrigin by a box) arrives priced, its rarity from its box.
  Hooks.on('preCreateItem', (item: any) => {
    if (!itemEconomyOn() || !PHYSICAL_TYPES.includes(item.type)) return
    const flags = item.flags?.crawlspace ?? {}
    if (!flags.lootItem && !flags[ORIGIN_FLAG]) return
    if (Math.floor(Number(item.system?.goldValue) || 0) > 0) return
    const update: Record<string, unknown> = {}
    const boxTier = asTier(flags[ORIGIN_FLAG]?.tier)
    if (boxTier && !item.system?.rarity) update['system.rarity'] = TIER_RARITY[boxTier]
    const suggestion = suggestPrice({ ...factsFor(item), ...(update['system.rarity'] ? { rarity: String(update['system.rarity']) } : {}) })
    if (suggestion.price > 0) update['system.goldValue'] = suggestion.price
    if (Object.keys(update).length) item.updateSource(update)
  })
}

export const itemEconomyApi = { priceItems: priceWorldItems, suggest: (item: any) => suggestFor(item) }
