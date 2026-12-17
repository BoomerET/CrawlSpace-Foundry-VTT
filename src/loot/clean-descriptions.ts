/**
 * Generated loot made before readable descriptions carried its roll trace and a "[Structured loot]" summary in its
 * description. Only the generator wrote that marker, so those items are found reliably: on load the active GM rewrites
 * them in the readable form (lootDescriptions.ts), keeping the rolls and GM notes in flags.crawlspace.lootNotes.
 * A description a GM has restyled (anything beyond plain paragraphs) is left alone. Unopened boxes need nothing:
 * their items are rewritten when the box is opened (finalizeLootItem).
 */
import { cleanLegacyLootText, legacyHtmlText, mergeLootNotes } from '../crawlspace-shared/shared/lootDescriptions'
import { toHtml } from '../import/convert'

/** The update that rewrites one item, or null when it isn't old generated loot. */
export function legacyLootUpdate(item: any): Record<string, unknown> | null {
  const text = legacyHtmlText(String(item.system?.description ?? ''))
  const cleaned = text === null ? null : cleanLegacyLootText(text)
  if (!cleaned) return null
  const lootNotes = mergeLootNotes(item.flags?.crawlspace?.lootNotes, cleaned.lootNotes)
  return { _id: item.id, 'system.description': toHtml(cleaned.text), ...(lootNotes ? { 'flags.crawlspace.lootNotes': lootNotes } : {}) }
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
