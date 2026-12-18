/**
 * Opening sealed loot boxes (sealedLootBoxes.ts openCharacterLootBoxes): every unit of every sealed box gives its
 * gold and items. A box awarded without contents rolls them now, for its tier and type. Received items stack
 * with matching unequipped items already carried.
 */
import { addStats } from '../effects/game-stats'
import { lootTypes, tierRules, type LootTier, type LootType } from '../crawlspace-shared/shared/lootData'
import { finalizeLootItem, type InventoryItem } from '../crawlspace-shared/shared/inventoryItems'
import { boxSummary, contextFor, foundryItemData } from './database'
import { rollBox } from './loot-tables'
import { goldAllowed } from '../crawlspace-shared/shared/lootGenerator'
import { markFromBox } from '../actors/item-value'
import { isRolledQuantity, openedQuantity, openingGold, stacksFromBox, tierGoldFormula } from '../rules/box-contents'

export type BoxContents = { gold: number; items: InventoryItem[]; note?: string; goldFormula?: string }

/** Which box each received item came out of, for its History (actors/item-value.ts). */
const sourceBox = new WeakMap<object, any>()

export const isSealedBox = (item: any) => item.type === 'lootBox' && item.system.sealed && (Number(item.system.quantity) || 0) > 0

/**
 * The contents one unit of a box gives: its sealed contents (with its Gold rolled now when the box says so), or a
 * fresh roll for its tier and type on the selected loot ruleset (loot/loot-tables.ts).
 */
async function unitContents(actor: any, box: any): Promise<BoxContents> {
  const sealed = box.system.loot
  const tier = (Object.keys(tierRules).includes(box.system.tier) ? box.system.tier : 'Bronze') as LootTier
  const type = (lootTypes.find((known) => known.toLowerCase() === String(box.system.boxType).toLowerCase()) ?? 'Custom') as LootType
  const { context } = await contextFor(actor)
  // Sealed items, and Gold either sealed too or rolled now (each unit its own roll): the tier's standard Gold on the
  // opener's floor, with Foundry's dice, whatever loot ruleset the world uses.
  if (sealed && Array.isArray(sealed.items)) {
    if (!box.system.goldOnOpen) return { gold: openingGold(sealed.gold, false, () => 0), items: sealed.items }
    const formula = tierGoldFormula(tierRules[tier], goldAllowed(tier, context.floor, type))
    const rolled = formula ? (await new Roll(formula).evaluate()).total : 0
    return { gold: openingGold(sealed.gold, true, () => rolled), items: sealed.items, ...(formula ? { goldFormula: formula } : {}) }
  }
  const rolled = await rollBox(tier, type, context)
  return { gold: rolled.gold, items: rolled.items.map((entry) => entry.item), note: rolled.isDefault ? undefined : rolled.notes.join('; ') || undefined }
}

/** A sealed count's formula, rolled with Foundry's dice. */
const rollQuantity = async (formula: string) => (await new Roll(formula).evaluate()).total

/**
 * A unit's items with their counts settled: formulas ("2d6") rolled now, each unit its own roll, at least 1. What the
 * chat card shows keeps the formula beside the count.
 */
async function settleCounts(items: InventoryItem[]) {
  const given: InventoryItem[] = []
  const shown: InventoryItem[] = []
  for (const item of items) {
    const count = await openedQuantity(item.quantity, rollQuantity)
    const formula = isRolledQuantity(item.quantity) ? String(item.quantity).trim() : ''
    shown.push({ ...item, quantity: formula ? `${count} (${formula})` : String(count) })
    given.push({ ...item, quantity: String(count) })
  }
  return { given, shown }
}

/** Open the given boxes (or every sealed box) on an actor, add the loot, and report it to chat. */
export async function openLootBoxes(actor: any, boxes?: any[]) {
  const sealed = (boxes ?? [...actor.items]).filter(isSealedBox)
  if (!sealed.length) return ui.notifications.info(game.i18n.format('CRAWLSPACE.Loot.NoBoxes', { name: actor.name }))
  let gold = 0
  const received: InventoryItem[] = []
  const lines: string[] = []
  for (const box of sealed)
    for (let unit = 0; unit < Number(box.system.quantity); unit++) {
      const contents = await unitContents(actor, box)
      const counts = await settleCounts(contents.items)
      const items = counts.given.map((item) => finalizeLootItem({ ...foundry.utils.deepClone(item), id: foundry.utils.randomID(), equipped: false, expanded: false }))
      gold += contents.gold
      for (const item of items) sourceBox.set(item, box)
      received.push(...items)
      // Gold rolled at opening shows its dice, as a rolled count does: "7 Gold (1d10)".
      const summary = boxSummary({ gold: contents.gold, items: counts.shown })
      if (contents.goldFormula && contents.gold) summary[0] = `${summary[0]} (${contents.goldFormula})`
      lines.push(`<li><strong>${foundry.utils.escapeHTML(box.name)}</strong>: ${foundry.utils.escapeHTML(summary.join(', ') || game.i18n.localize('CRAWLSPACE.Loot.Empty'))}${contents.note ? ` <span class="hint">(${foundry.utils.escapeHTML(contents.note)})</span>` : ''}</li>`)
    }
  // Stack onto unequipped items of the same name and type, as addLootToInventory does.
  const creates: any[] = []
  const updates = new Map<string, number>()
  for (const entry of received) {
    const data = foundryItemData(entry)
    const box = sourceBox.get(entry)
    if (box) markFromBox(data, box)
    const stacks = stacksFromBox(data.type)
    const match = stacks && actor.items.find((item: any) => item.name === data.name && item.type === data.type && !item.system.equipped && 'quantity' in item.system)
    if (match) updates.set(match.id, (updates.get(match.id) ?? (Number(match.system.quantity) || 0)) + (Number(data.system.quantity) || 1))
    else {
      const pending = stacks && creates.find((item) => item.name === data.name && item.type === data.type)
      if (pending) pending.system.quantity = (Number(pending.system.quantity) || 1) + (Number(data.system.quantity) || 1)
      else creates.push(data)
    }
  }
  if (creates.length) await actor.createEmbeddedDocuments('Item', creates)
  if (updates.size) await actor.updateEmbeddedDocuments('Item', [...updates].map(([_id, quantity]) => ({ _id, 'system.quantity': quantity })))
  await actor.deleteEmbeddedDocuments('Item', sealed.map((box: any) => box.id))
  // Gameplay stats: every box opened (a stack of three is three). Gold gained is counted as the gold arrives.
  await addStats(actor, { lootBoxes: sealed.reduce((sum: number, box: any) => sum + Math.max(0, Math.floor(Number(box.system.quantity) || 0)), 0) })
  if (gold) await actor.update({ 'system.details.gold': (Number(actor.system.details.gold) || 0) + gold })
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="crawl-card loot-opened"><h4 class="card-title"><i class="fa-solid fa-box-open"></i> ${game.i18n.format('CRAWLSPACE.Loot.Opened', { name: foundry.utils.escapeHTML(actor.name) })}</h4><ul>${lines.join('')}</ul></div>`,
  })
}
