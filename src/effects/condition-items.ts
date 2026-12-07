/**
 * Condition items: custom buffs and debuffs made in the Items directory or a compendium (data/items.ts ConditionData).
 * Each has an effect that is the condition itself: the item's Rules tab edits its rules, and its name, picture,
 * description, Buff/Debuff, duration and stacks follow the item's. Dropping the item on an actor (its sheet, a token,
 * the Compendium Browser's Add) gives the actor that condition instead of the item.
 */
import { applyCondition, conditionData, mayGive, runReductions } from './use-conditions'

const isCondition = (item: any) => item?.documentName === 'Item' && item.type === 'condition'

/** The effect fields that follow the item. */
function mirrored(item: any) {
  const system = item.system ?? {}
  return {
    name: item.name,
    img: item.img,
    description: system.description ?? '',
    system: {
      conditionType: system.conditionType || 'debuff',
      durationText: system.durationText ?? '',
      stacks: Math.max(1, Math.floor(Number(system.stacks) || 1)),
      maxStacks: system.maxStacks ?? null,
    },
  }
}

/** The condition itself: the item's first effect. */
const mainEffect = (item: any) => item.effects?.contents?.[0] ?? null

/**
 * Give an actor the condition a dropped item holds. `item` may be the copy about to be created on the actor (its
 * effects came with it); the condition's origin is the item it was copied from.
 */
export async function giveConditionItem(item: any, actor: any) {
  const source = item._stats?.compendiumSource ?? item.flags?.core?.sourceId ?? (item.parent ? null : item.uuid)
  const effects = item.effects.contents.filter((effect: any) => !effect.disabled)
  const given: any[] = []
  for (const effect of effects) {
    if (await runReductions(effect, actor)) continue
    const data = conditionData(effect)
    // The first effect is the condition: it takes the item's name and fields, whatever the effect was left at.
    if (effect === effects[0]) foundry.utils.mergeObject(data, mirrored(item))
    data.origin = source
    foundry.utils.setProperty(data, 'flags.crawlspace.conditionItem', source)
    given.push(data)
  }
  if (!effects.length) given.push({ ...mirrored(item), transfer: true, origin: source, flags: { crawlspace: { conditionItem: source } } })
  if (given.length) await actor.createEmbeddedDocuments('ActiveEffect', given)
  ui.notifications.info(game.i18n.format('CRAWLSPACE.Condition.Applied', { name: item.name, targets: actor.name }))
}

export function registerConditionItems() {
  // A new condition item gets its effect, ready for rules.
  Hooks.on('createItem', (item: any, _options: any, userId: string) => {
    if (!isCondition(item) || item.parent || userId !== game.user.id || item.effects.size) return
    void item.createEmbeddedDocuments('ActiveEffect', [{ ...mirrored(item), transfer: false }])
  })

  // Its effect follows the item's name, picture and fields.
  Hooks.on('updateItem', (item: any, changes: any, _options: any, userId: string) => {
    if (!isCondition(item) || item.parent || userId !== game.user.id) return
    if (!('name' in changes) && !('img' in changes) && !('system' in changes)) return
    const effect = mainEffect(item)
    if (effect) void effect.update(mirrored(item))
  })

  // Dropped on an actor: the actor gets the condition, not the item.
  Hooks.on('preCreateItem', (item: any, _data: any, _options: any, userId: string) => {
    if (!isCondition(item) || item.parent?.documentName !== 'Actor' || userId !== game.user.id) return
    giveConditionItem(item, item.parent).catch((error: any) => ui.notifications.error(error.message))
    return false
  })

  // Dropped on a token: the same, through the GM for a token the user doesn't own.
  Hooks.on('dropCanvasData', (_canvas: any, data: any) => {
    if (data?.type !== 'Item' || !data.uuid) return
    const token = canvas.tokens.placeables
      .filter((placeable: any) => placeable.visible && placeable.bounds?.contains(data.x, data.y))
      .sort((a: any, b: any) => (b.document.sort ?? 0) - (a.document.sort ?? 0))[0]
    if (!token?.actor) return
    void (async () => {
      const item = await fromUuid(data.uuid)
      if (!isCondition(item)) return
      if (token.actor.isOwner) return giveConditionItem(item, token.actor)
      const effect = mainEffect(item)
      if (!effect || !mayGive(effect, game.user)) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.NotYours'))
      return applyCondition(effect, [token.actor])
    })().catch((error: any) => ui.notifications.error(error.message))
  })
}
