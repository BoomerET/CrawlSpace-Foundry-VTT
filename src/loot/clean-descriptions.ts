/**
 * Generated loot made before readable descriptions carried its roll trace and a "[Structured loot]" summary in its
 * description. Only the generator wrote that marker, so those items are found reliably: on load the active GM rewrites
 * them in the block layout (lootDescriptions.ts), as it does items from the plain-text form that came between,
 * keeping the rolls and GM notes in flags.crawlspace.lootNotes. Generated gear still wearing the old automatic icon
 * (any icon from its slot's folder) gets one that shows its object.
 * A description a GM has restyled (anything beyond plain paragraphs) is left alone. Unopened boxes need nothing:
 * their items are rewritten when the box is opened (finalizeLootItem).
 */
import { cleanLegacyLootText, isGeneratedGear, legacyHtmlText, mergeLootNotes, reformatLootText, type LootNotes } from '../crawlspace-shared/shared/lootDescriptions'
import { iconFor, lootIconFor } from '../import/icons'

/** The update that rewrites one item, or null when it isn't old generated loot. */
export function legacyLootUpdate(item: any): Record<string, unknown> | null {
  const update = descriptionUpdate(item)
  // Generated gear whose icon is still the old automatic pick gets the icon of the object it is.
  const notes = (update?.['flags.crawlspace.lootNotes'] as LootNotes | undefined) ?? item.flags?.crawlspace?.lootNotes
  const icon = isGeneratedGear(notes) && item.img === iconFor(item.type, item.name, item.system ?? {}) ? lootIconFor(item.name) : null
  if (!icon || icon === item.img) return update
  return { ...(update ?? { _id: item.id }), img: icon }
}

function descriptionUpdate(item: any): Record<string, unknown> | null {
  const html = String(item.system?.description ?? '')
  // The plain-text form (no headings yet) of an item that carries the generator's notes.
  const notes = item.flags?.crawlspace?.lootNotes
  const plain = notes && !html.includes('[Structured loot]') ? legacyHtmlText(html, false) : null
  if (plain) {
    const reformatted = reformatLootText(plain, notes)
    return reformatted && reformatted !== html ? { _id: item.id, 'system.description': reformatted } : null
  }
  const text = legacyHtmlText(html)
  const cleaned = text === null ? null : cleanLegacyLootText(text)
  if (!cleaned) return null
  const lootNotes = mergeLootNotes(item.flags?.crawlspace?.lootNotes, cleaned.lootNotes)
  return { _id: item.id, 'system.description': cleaned.text, ...(lootNotes ? { 'flags.crawlspace.lootNotes': lootNotes } : {}) }
}

/** Every world item, actor item and unlinked token's item. Returns how many were rewritten. */
export async function cleanLootDescriptions() {
  let count = 0
  const fix = async (items: any, parent: any) => {
    const updates = [...(items ?? [])].map(legacyLootUpdate).filter((update): update is Record<string, unknown> => !!update)
    if (!updates.length) return
    if (parent) await parent.updateEmbeddedDocuments('Item', updates)
    else await Item.implementation.updateDocuments(updates)
    count += updates.length
  }
  await fix(game.items, null)
  for (const actor of game.actors) await fix(actor.items, actor)
  for (const scene of game.scenes) for (const token of scene.tokens) if (!token.actorLink && token.actor) await fix(token.actor.items, token.actor)
  if (count) ui.notifications.info(game.i18n.format('CRAWLSPACE.Generator.Cleaned', { count }))
  return count
}
