/**
 * Scrolls: a consumable whose Spell field names a spell. Using it casts that spell at the scroll's Rank, free of
 * Mana, as a temporary copy (like an inherent spell), and uses one up. On the hotlist, an attack spell's scroll joins
 * the Attacks table and any other the Actions tables, listed under the scroll's own name.
 */
import { cachedSpellData, findSpellData } from './inherent'
import { recordUse } from './item-value'
import { speakerFor } from '../dice/rolls'

/** A scroll that doesn't say which spell it holds yet (a loot table's "Spell Scroll (Standard)"). */
export const isEmptyScroll = (item: any) =>
  item?.type === 'consumable' && (String(item.system?.consumableType ?? '').toLowerCase() === 'scroll' || !!item.system?.spell?.learn) && !String(item.system?.spell?.name ?? '').trim()

/** "Spell Scroll (Standard)" holding Fireball becomes "Scroll of Fireball"; a blank tome becomes "Tome of Fireball". */
export const scrollName = (current: string, spell: string, tome = false) =>
  /(?:scroll|tome) of /i.test(current) ? current : `${tome ? 'Tome' : 'Scroll'} of ${spell}`

/** Ask which spell a blank scroll holds, and at what Rank. Null when cancelled. */
export async function pickScrollSpell(item: any): Promise<{ name: string; rank: number } | null> {
  const { spellNames } = await import('../effects/rules')
  const esc = foundry.utils.escapeHTML
  const t = (key: string) => game.i18n.localize(`CRAWLSPACE.Scroll.${key}`)
  const id = `scroll-pick-${foundry.utils.randomID()}`
  const content = `<p>${esc(game.i18n.format('CRAWLSPACE.Scroll.PickHint', { name: item.name }))}</p>
    <label class="crawl-dialog-field"><span>${t('Spell')}</span><input type="text" name="spell" list="${id}" required autofocus></label>
    <datalist id="${id}">${spellNames().map((name) => `<option value="${esc(name)}"></option>`).join('')}</datalist>
    <label class="crawl-dialog-field"><span>${t('Rank')}</span><input type="number" name="rank" value="${Math.max(1, Number(item.system?.spell?.rank) || 1)}" min="1" step="1"></label>`
  const picked = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.format('CRAWLSPACE.Scroll.PickTitle', { name: item.name }), icon: 'fa-solid fa-scroll' },
    content,
    ok: {
      label: t('PickOk'),
      callback: (_event: Event, button: any) => ({ name: String(button.form.elements.spell.value ?? '').trim(), rank: Math.max(1, Math.floor(Number(button.form.elements.rank.value) || 1)) }),
    },
    rejectClose: false,
  })
  return picked?.name ? picked : null
}

/** A blank scroll made by this user (dropped on a sheet, imported from a compendium) asks for its spell and Rank. */
export function registerScrollPicker() {
  Hooks.on('createItem', async (item: any, options: any, userId: string) => {
    if (userId !== game.user.id || options?.crawlspaceNoPick || !isEmptyScroll(item)) return
    const picked = await pickScrollSpell(item)
    if (picked) await item.update({ name: scrollName(item.name, picked.name, !!item.system?.spell?.learn), 'system.spell.name': picked.name, 'system.spell.rank': picked.rank })
  })
}

/** A tome: a consumable that teaches its spell instead of casting it ("Teaches the spell" ticked, or named "Tome of ..."). */
export const isTome = (item: any) => item?.type === 'consumable' && (!!item.system?.spell?.learn || /^(?:magic )?tome/i.test(String(item.name ?? '')))

function consumableSpell(item: any): { name: string; rank: number } | null {
  if (item?.type !== 'consumable') return null
  const name = String(item.system?.spell?.name ?? '').trim()
  return name ? { name, rank: Math.max(1, Math.floor(Number(item.system.spell.rank) || 1)) } : null
}

/** The spell a scroll casts, or null (tomes teach theirs instead; see tomeSpell). */
export function scrollSpell(item: any): { name: string; rank: number } | null {
  return isTome(item) ? null : consumableSpell(item)
}

/** The spell a tome teaches, and at what Rank, or null. */
export function tomeSpell(item: any): { name: string; rank: number } | null {
  return isTome(item) ? consumableSpell(item) : null
}

/**
 * Read a tome: the crawler learns its spell at the tome's Rank, as a spell of their own to cast (paying Mana) and
 * advance, and one tome is used up. A crawler who already knows the spell keeps the tome.
 */
export async function learnFromTome(item: any) {
  const spell = tomeSpell(item)
  const actor = item?.actor
  if (!spell || !actor) return null
  if ((Number(item.system.quantity) || 0) <= 0) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.NoneLeft', { name: item.name }))
  const key = spell.name.toLowerCase()
  const known = actor.items.find((entry: any) => entry.type === 'spell' && entry.name.toLowerCase() === key && entry.system.usage !== 'scroll')
  if (known) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Scroll.AlreadyKnown', { actor: actor.name, spell: known.name, item: item.name }))
  const data = await findSpellData(spell.name)
  if (!data) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.SpellNotFound', { name: spell.name }))
  const copy = foundry.utils.deepClone(data)
  delete copy._id
  copy.system = { ...(copy.system ?? {}), usage: 'learned', rank: { ...(copy.system?.rank ?? {}), value: spell.rank } }
  const [learned] = await actor.createEmbeddedDocuments('Item', [copy])
  await recordUse(item)
  const name = item.name
  await item.spendOne()
  await ChatMessage.implementation.create({
    speaker: speakerFor(actor),
    content: `<p class="card-used">${foundry.utils.escapeHTML(game.i18n.format('CRAWLSPACE.Scroll.Learned', { actor: actor.name, spell: learned?.name ?? spell.name, rank: spell.rank, item: name }))}</p>`,
  })
  return learned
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
    const name = item.name
    await item.spendOne()
    const { usedLine } = await import('../documents/item')
    await ChatMessage.implementation.create({ speaker: speakerFor(actor), content: `<p class="card-used">${foundry.utils.escapeHTML(usedLine(actor, name, true))}</p>` })
  }
  return result
}
