/**
 * Clockwork Triplicate: a condition with the Copies rule (rules.ts clockworkCopies) splits the pet or minion it lands
 * on into three. The active GM places the copies beside its token, each with its full complement of abilities (an
 * unlinked token of the same actor), adds them to the fight it is in, and takes them away when the condition ends:
 * its time runs out on the game clock, it is removed or turned off.
 */
import { CLOCKWORK_DETONATION } from '../tokens/animation-defaults'

const copiesRule = (effect: any) =>
  (effect?.system?.changes ?? effect?.changes ?? []).find((change: any) => change.type === 'crawlspace.special' && change.key === 'clockworkCopies')

/** How many copies this condition makes (0 when it makes none). */
export function clockworkCopies(effect: any) {
  const rule = copiesRule(effect)
  if (!rule) return 0
  let value: unknown = 2
  try {
    value = JSON.parse(rule.value).value
  } catch {
    value = rule.value
  }
  return Math.max(1, Math.floor(Number(value) || 2))
}

/** Pets and minions (hired or raised) can be copied; nothing else. */
export const copyable = (actor: any) =>
  (actor?.type === 'companion' && actor.system?.kind === 'pet') || actor?.type === 'minion' || !!actor?.system?.minion?.temporary

/** Is this token one of the copies? */
const isCopy = (token: any) => !!token?.flags?.crawlspace?.clockwork?.copy

/** The tokens showing this actor on the viewed scene: its own if unlinked, else its linked tokens. */
function tokensOf(actor: any): any[] {
  if (actor.isToken) return [actor.token].filter(Boolean)
  const scene = canvas?.scene
  return scene ? scene.tokens.filter((token: any) => token.actorLink && token.actorId === actor.id && !isCopy(token)) : []
}

/** Copies made for this condition, on every scene. */
const copiesFor = (effectUuid: string) =>
  game.scenes.contents.flatMap((scene: any) => scene.tokens.filter((token: any) => token.flags?.crawlspace?.clockwork?.effectUuid === effectUuid))

const card = (actor: any, text: string) =>
  ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content: `<div class="crawl-card"><p>${text}</p></div>` })

/** Free squares around a token, nearest first: right, left, below, above, then the corners. */
function spotsAround(token: any, count: number) {
  const size = canvas.grid?.size ?? 100
  const w = (Number(token.width) || 1) * size
  const h = (Number(token.height) || 1) * size
  const offsets = [
    [w, 0],
    [-w, 0],
    [0, h],
    [0, -h],
    [w, h],
    [-w, h],
    [w, -h],
    [-w, -h],
  ]
  return offsets.slice(0, count).map(([x, y]) => ({ x: token.x + x, y: token.y + y }))
}

async function makeCopies(effect: any) {
  const actor = effect.parent
  const count = clockworkCopies(effect)
  const t = (key: string, data: Record<string, unknown> = {}) => game.i18n.format(`CRAWLSPACE.Clockwork.${key}`, { name: foundry.utils.escapeHTML(actor.name), ...data })
  if (!copyable(actor)) {
    await card(actor, t('NotPet'))
    return effect.delete()
  }
  const [token] = tokensOf(actor)
  if (!token) return card(actor, t('NoToken'))
  // The caster's Rank: from 15, commanding the original commands the copies too (pets.ts).
  const origin = effect.origin ? fromUuidSync(effect.origin) : null
  const rank = Math.floor(Number(origin?.system?.rank?.total) || 0)
  await effect.update({ 'flags.crawlspace.clockwork': { rank } })
  const source = token.toObject()
  const datas = spotsAround(token, count).map((spot, index) => {
    const data: any = foundry.utils.deepClone(source)
    delete data._id
    Object.assign(data, spot)
    data.actorLink = false
    // A token name is plain text: the actor's name as it is, not escaped for chat.
    data.name = game.i18n.format('CRAWLSPACE.Clockwork.CopyName', { name: token.name, number: index + 1 })
    // A copy of an unlinked token carries its changes, but not the condition that made it.
    if (data.delta?.effects) data.delta.effects = data.delta.effects.filter((entry: any) => !clockworkCopies(entry))
    // A copy of a linked actor would inherit the condition from it (and Foundry would try to expire it there too): a
    // tombstone leaves it out.
    if (!actor.isToken) data.delta = { ...data.delta, effects: [...(data.delta?.effects ?? []), { _id: effect.id, _tombstone: true }] }
    foundry.utils.setProperty(data, 'flags.crawlspace.clockwork', { copy: true, effectUuid: effect.uuid, actorUuid: actor.uuid, sourceToken: token.id })
    return data
  })
  const created = await token.parent.createEmbeddedDocuments('Token', datas)
  // In a fight, the copies join it beside the original.
  for (const combat of game.combats.contents) {
    const original = combat.combatants.find((entry: any) => entry.tokenId === token.id && entry.sceneId === token.parent.id)
    if (!original) continue
    await combat.createEmbeddedDocuments(
      'Combatant',
      created.map((copy: any) => ({ tokenId: copy.id, sceneId: copy.parent.id, actorId: copy.actorId, initiative: original.initiative, hidden: original.hidden })),
    )
  }
  const minutes = Math.floor((Number(effect.duration?.value) || 0) / 60)
  return card(actor, t('Split', { count: created.length, minutes }))
}

/** How long the copies stay on the board once their explosion starts, so they vanish in the blast. */
const DETONATION_MS = 600

/**
 * The copies explode: Automated Animations' Clockwork Detonation entry (animation-defaults.ts, editable in its menu)
 * played on each copy on the viewed scene. Returns whether anything played.
 */
function detonate(copies: any[]): boolean {
  const api = (globalThis as any).AutomatedAnimations
  if (!api?.playAnimation || !game.modules.get('autoanimations')?.active || !canvas?.ready) return false
  const tokens = copies.filter((copy) => copy.parent === canvas.scene).map((copy) => copy.object).filter(Boolean)
  if (!tokens.length) return false
  const item = new Item.implementation({ name: CLOCKWORK_DETONATION, type: 'ability' })
  for (const token of tokens) {
    Promise.resolve(api.playAnimation(token, item, { targets: [] })).catch((error: unknown) => console.warn('CrawlSpace | Clockwork Detonation', error))
  }
  return true
}

/** Copies on their way out (exploding), so a copy dropping to 0 as the spell ends isn't removed twice. */
const leaving = new Set<string>()

/** Blow these copies up and take them off the board and out of any fight. Returns those it removed. */
async function explodeCopies(copies: any[]) {
  copies = copies.filter((copy) => !leaving.has(copy.uuid))
  if (!copies.length) return []
  for (const copy of copies) leaving.add(copy.uuid)
  try {
    if (detonate(copies)) await new Promise((resolve) => setTimeout(resolve, DETONATION_MS))
    for (const combat of game.combats.contents) {
      const ids = combat.combatants.filter((entry: any) => copies.some((copy: any) => copy.id === entry.tokenId)).map((entry: any) => entry.id)
      if (ids.length) await combat.deleteEmbeddedDocuments('Combatant', ids)
    }
    const byScene = new Map<any, string[]>()
    for (const copy of copies) byScene.set(copy.parent, [...(byScene.get(copy.parent) ?? []), copy.id])
    for (const [scene, ids] of byScene) await scene.deleteEmbeddedDocuments('Token', ids.filter((id) => scene.tokens.has(id)))
  } finally {
    for (const copy of copies) leaving.delete(copy.uuid)
  }
  return copies
}

/** The condition ended: every copy it made explodes. */
async function removeCopies(effect: any) {
  const removed = await explodeCopies(copiesFor(effect.uuid))
  const actor = effect.parent
  if (removed.length && actor) await card(actor, game.i18n.format('CRAWLSPACE.Clockwork.Ended', { name: foundry.utils.escapeHTML(actor.name) }))
}

/** A copy at 0 Health loses the condition: it alone explodes; the original and the other copy carry on. */
async function copyDown(token: any) {
  const [removed] = await explodeCopies([token])
  const original = fromUuidSync(token.flags?.crawlspace?.clockwork?.actorUuid ?? '') ?? token.actor
  if (removed && original) await card(original, game.i18n.format('CRAWLSPACE.Clockwork.CopyDown', { name: foundry.utils.escapeHTML(token.name) }))
}

const ended = (effect: any) => effect.disabled || effect.duration?.expired

export function registerClockwork() {
  Hooks.on('createActiveEffect', (effect: any) => {
    const actor = effect.parent
    if (!game.user.isActiveGM || actor?.documentName !== 'Actor' || !clockworkCopies(effect) || ended(effect)) return
    // A copy doesn't split again.
    if (actor.isToken && isCopy(actor.token)) return
    makeCopies(effect).catch((error: any) => console.error('CrawlSpace | Clockwork Triplicate', error))
  })
  Hooks.on('updateActiveEffect', (effect: any) => {
    if (!game.user.isActiveGM || !clockworkCopies(effect) || !ended(effect)) return
    removeCopies(effect).catch((error: any) => console.error('CrawlSpace | Clockwork Triplicate', error))
  })
  Hooks.on('updateActor', (actor: any, changes: any) => {
    if (!game.user.isActiveGM || !actor.isToken || !isCopy(actor.token) || changes.system?.slotsLost === undefined) return
    if (Number(actor.system?.health?.value) > 0) return
    copyDown(actor.token).catch((error: any) => console.error('CrawlSpace | Clockwork Triplicate', error))
  })
  Hooks.on('deleteActiveEffect', (effect: any) => {
    if (!game.user.isActiveGM || !clockworkCopies(effect)) return
    removeCopies(effect).catch((error: any) => console.error('CrawlSpace | Clockwork Triplicate', error))
  })
}
