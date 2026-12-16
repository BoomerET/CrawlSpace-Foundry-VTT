/**
 * Scrolls: a consumable whose Spell field names a spell. Using it casts that spell at the scroll's Rank, free of
 * Mana, as a temporary copy (like an inherent spell), and uses one up. On the hotlist, an attack spell's scroll joins
 * the Attacks table and any other the Actions tables, listed under the scroll's own name.
 */
import { tomeRank } from '../rules/crb-rules'
import { cachedSpellData, findSpellData } from './inherent'
import { recordUse } from './item-value'
import { speakerFor } from '../dice/rolls'
import { spellNames } from '../effects/rules'
import { usedLine } from '../chat/used-line'
import { isEmptyScroll, isTome, pickedSpellUpdate, scrollName, spellFromName } from './scroll-rules'

export { isEmptyScroll, isTome, pickedSpellUpdate, scrollName, spellFromName }

/** Ask which spell a blank scroll holds, and at what Rank. Null when cancelled. */
export async function pickScrollSpell(item: any): Promise<{ name: string; rank: number } | null> {
  const esc = foundry.utils.escapeHTML
  const t = (key: string) => game.i18n.localize(`CRAWLSPACE.Scroll.${key}`)
  const id = `scroll-pick-${foundry.utils.randomID()}`
  const content = `<p>${esc(game.i18n.format('CRAWLSPACE.Scroll.PickHint', { name: item.name }))}</p>
    <label class="crawl-dialog-field"><span>${t('Spell')}</span><input type="text" name="spell" list="${id}" value="${esc(spellFromName(item.name))}" required autofocus></label>
    <datalist id="${id}">${spellNames().map((name) => `<option value="${esc(name)}"></option>`).join('')}</datalist>
    <label class="crawl-dialog-field"><span>${t('Rank')}</span><input type="number" name="rank" value="${Math.max(1, Number(item.system?.spell?.rank) || 1)}" min="1" step="1"></label>
    ${isTome(item) ? `<label><input type="checkbox" name="rollRank"> ${esc(t('RollRank'))}</label>` : ''}`
  const picked = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.format('CRAWLSPACE.Scroll.PickTitle', { name: item.name }), icon: isTome(item) ? 'fa-solid fa-book' : 'fa-solid fa-scroll' },
    content,
    ok: {
      label: t('PickOk'),
      callback: (_event: Event, button: any) => ({ name: String(button.form.elements.spell.value ?? '').trim(), rank: Math.max(1, Math.floor(Number(button.form.elements.rank.value) || 1)), rollRank: !!button.form.elements.rollRank?.checked }),
    },
    rejectClose: false,
  })
  if (!picked?.name) return null
  // A tome of unknown Rank: 1d6 − 1, at least 1, rolled in the open.
  if (picked.rollRank) {
    const roll = await Roll.create('1d6').evaluate()
    picked.rank = tomeRank(Number(roll.total) || 1)
    await roll.toMessage({ flavor: esc(game.i18n.format('CRAWLSPACE.Scroll.RankRolled', { name: item.name, rank: picked.rank })) })
  }
  return { name: picked.name, rank: picked.rank }
}

/** Give a blank scroll or tome its spell: from a tome's title when it names a known spell, else by asking. */
async function fillBlankScroll(item: any) {
  const named = isTome(item) ? spellFromName(item.name).toLowerCase() : ''
  if (named) {
    const known = spellNames().find((spell: string) => spell.toLowerCase() === named)
    if (known) return item.update(pickedSpellUpdate(item, { name: known, rank: Math.max(1, Math.floor(Number(item.system?.spell?.rank) || 1)) }))
  }
  const picked = await pickScrollSpell(item)
  if (picked) await item.update(pickedSpellUpdate(item, picked))
}

/**
 * A blank scroll or tome made by this user (dropped on a sheet, made from a compendium, or arriving with an imported
 * crawler, whose items Foundry creates without a createItem of their own) asks for its spell and Rank, one at a time.
 * A tome whose title already names a known spell ("Tome of Fireball") takes it without asking.
 */
export function registerScrollPicker() {
  Hooks.on('createItem', async (item: any, options: any, userId: string) => {
    if (userId !== game.user.id || options?.crawlspaceNoPick || !isEmptyScroll(item)) return
    await fillBlankScroll(item)
  })
  Hooks.on('createActor', async (actor: any, options: any, userId: string) => {
    if (userId !== game.user.id || options?.crawlspaceNoPick) return
    for (const item of actor.items.filter(isEmptyScroll)) await fillBlankScroll(item)
  })
}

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
  // The scroll is the Action used, not its spell as well.
  const result = await spellCopy(actor, data, spell.rank).use({ ...options, noAction: true })
  if (result) {
    await recordUse(item)
    const name = item.name
    await item.spendOne()
    await ChatMessage.implementation.create({ speaker: speakerFor(actor), content: `<p class="card-used">${foundry.utils.escapeHTML(usedLine(actor, name, true))}</p>` })
  }
  return result
}
