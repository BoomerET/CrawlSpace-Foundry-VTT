/**
 * Scrolls: a consumable whose Spell field names a spell. Using it casts that spell at the scroll's Rank, free of
 * Mana, as a temporary copy (like an inherent spell), and uses one up. On the hotlist, an attack spell's scroll joins
 * the Attacks table and any other the Actions tables, listed under the scroll's own name.
 */
import { cachedSpellData, findSpellData } from './inherent'
import { recordUse } from './item-value'

/** The spell a consumable casts, or null. */
export function scrollSpell(item: any): { name: string; rank: number } | null {
  if (item?.type !== 'consumable') return null
  const name = String(item.system?.spell?.name ?? '').trim()
  return name ? { name, rank: Math.max(1, Math.floor(Number(item.system.spell.rank) || 1)) } : null
}

function spellCopy(actor: any, data: any, rank: number) {
  const copy = foundry.utils.mergeObject(foundry.utils.deepClone(data), {
    _id: foundry.utils.randomID(),
    system: { usage: 'scroll', cooldown: '', mana: '0', rank: { value: rank, override: rank } },
  })
  return new CONFIG.Item.documentClass(copy, { parent: actor })
}

/** The scroll's spell as a temporary item, if it has been looked up; else null for now (it is fetched). */
export function scrollSpellItem(actor: any, item: any) {
  const spell = scrollSpell(item)
  if (!spell || !actor) return null
  const data = cachedSpellData(spell.name)
  return data ? spellCopy(actor, data, spell.rank) : null
}

/** Cast the scroll's spell, then use one scroll up. */
export async function castScroll(item: any, options: { fast?: boolean } = {}) {
  const spell = scrollSpell(item)
  const actor = item?.actor
  if (!spell || !actor) return null
  if ((Number(item.system.quantity) || 0) <= 0) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.NoneLeft', { name: item.name }))
  const data = await findSpellData(spell.name)
  if (!data) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.SpellNotFound', { name: spell.name }))
  const result = await spellCopy(actor, data, spell.rank).use(options)
  if (result) {
    await recordUse(item)
    await item.spendOne()
  }
  return result
}
