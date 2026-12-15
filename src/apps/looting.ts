/**
 * Looting the dead (rules/looting.ts). A dead actor's token (a mob, an NPC, a crawler, or anything the GM marked
 * dead) opens its loot window on a double-click for a player with a crawler who doesn't own it: its whole inventory,
 * equipped or not, and its gold. A mob also rolls its gold (unless the GM set it) and 1d6 Misc. Junk when it dies
 * (rules/mob-loot.ts). Each Take goes through the active GM (socket.ts gmTool), who checks whose
 * turn it is and moves the items. With the first-to-loot setting on, the killer's crawler loots first: opening the
 * window as the killer holds the body for them until they close it, and if they don't open it within the wait,
 * everyone may loot.
 */
import { ActorPopup } from './actions-config'
import { gmTool, registerGmTool } from '../socket'
import { killerCrawlerOf } from '../effects/kill-marks'
import { buyersFor, defaultBuyer } from './shop'
import { planStacking, type StackItem } from '../rules/item-stacking'
import { mobDeathLoot } from '../rules/mob-loot'
import { DEFAULT_LOOT_SECONDS, cleanLootState, isLootType, lootClosed, lootCombatEnded, lootOpened, lootSeconds, lootTurn, mayLoot, newLootState, takeCount, type LootRule } from '../rules/looting'

const FLAG = 'loot'
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Looting.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Looting.${key}`))
const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))

export const lootRule = (): LootRule => ({
  firstPick: !!game.settings.get('crawlspace', 'lootFirstPick'),
  seconds: lootSeconds(game.settings.get('crawlspace', 'lootFirstPickSeconds')),
})

const deadId = () => CONFIG.specialStatusEffects?.DEFEATED ?? 'dead'
export const isDead = (actor: any) => !!actor?.statuses?.has?.(deadId())
/** The body's loot state. One still waiting on a combat that is gone (ended while no GM was here) has waited long enough. */
function stateOf(actor: any) {
  const state = cleanLootState(actor?.getFlag?.('crawlspace', FLAG))
  if (!state?.combat || game.combats?.get(state.combat)) return state
  const { combat: _combat, ...rest } = state
  return { ...rest, diedAt: 0 }
}

/** The started combat this actor fights in, if any: a body that dies in it waits for it to end. */
const combatOf = (actor: any) =>
  (game.combats ?? []).find((combat: any) => combat.started && combat.combatants.some((combatant: any) => combatant.actor?.uuid === actor.uuid)) ?? null
const lootItems = (actor: any): any[] => actor.items.filter((item: any) => isLootType(item.type))
/** Where an actor's gold is kept: a crawler's purse, or the gold a mob carries. */
const goldPath = (actor: any) => (actor?.type === 'crawler' ? 'system.details.gold' : actor?.type === 'mob' ? 'system.gold' : '')
const goldOf = (actor: any) => (goldPath(actor) ? Math.max(0, Math.floor(Number(foundry.utils.getProperty(actor, goldPath(actor))) || 0)) : 0)
const quantityOf = (item: any) => Math.max(1, Math.floor(Number(item.system?.quantity) || 1))
/** A crawler's world actor UUID: the killer is stored this way, and the looters are world actors. */
const baseUuid = (actor: any) => (actor?.isToken ? (actor.baseActor ?? actor) : actor)?.uuid ?? ''

/** A player with a crawler may loot a dead body they don't own (their own opens its sheet as usual). */
export const lootsOnDoubleClick = (actor: any, user: any) => isDead(actor) && !user.isGM && !actor.isOwner && buyersFor(user).length > 0

export class LootWindow extends ActorPopup {
  static DEFAULT_OPTIONS: any = {
    classes: ['crawlspace', 'crawl-loot'],
    position: { width: 440, height: 'auto' },
    window: { icon: 'fa-solid fa-sack-dollar' },
    actions: { take: LootWindow.#onTake, takeAll: LootWindow.#onTakeAll, takeGold: LootWindow.#onTakeGold },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/loot.hbs', scrollable: ['.crawl-loot-list'] } }

  static open(actor: any) {
    const id = `crawl-loot-${actor.uuid.replace(/\./g, '-')}`
    const app = (foundry.applications.instances.get(id) as LootWindow | undefined) ?? new LootWindow(actor, { id })
    return app.render({ force: true })
  }

  looterId = ''
  #timer: number | null = null
  /** This window told the GM it holds the body for the killer. */
  #holding = false

  get title() {
    return t('Title', { name: this.actor.name })
  }

  get looter() {
    const looters = buyersFor(game.user)
    if (!looters.some((actor: any) => actor.id === this.looterId)) {
      // The killer's player loots as the killer.
      const killer = stateOf(this.actor)?.killer
      this.looterId = looters.find((actor: any) => actor.uuid === killer)?.id ?? defaultBuyer(game.user)
    }
    return game.actors.get(this.looterId) ?? null
  }

  async _prepareContext() {
    const looter = this.looter
    const state = stateOf(this.actor)
    const turn = lootTurn(state, lootRule(), Date.now())
    const may = !!looter && mayLoot(state, lootRule(), Date.now(), looter.uuid, game.user.isGM)
    const killer: any = turn.open === 'killer' ? fromUuidSync(turn.killer) : null
    const status =
      turn.open === 'all'
        ? ''
        : may
          ? t('YouFirst')
          : turn.afterCombat
            ? t('WaitCombat', { killer: killer?.name ?? '?', seconds: lootRule().seconds })
            : turn.secondsLeft === null
            ? t('WaitOpen', { killer: killer?.name ?? '?' })
            : t('Wait', { killer: killer?.name ?? '?', seconds: turn.secondsLeft })
    const items = lootItems(this.actor).map((item: any) => ({
      id: item.id,
      name: item.name,
      img: item.img,
      quantity: quantityOf(item),
      stack: quantityOf(item) > 1,
      equipped: !!item.system?.equipped,
    }))
    return {
      portrait: this.actor.img,
      name: this.actor.name,
      items,
      gold: goldOf(this.actor),
      may,
      status,
      waiting: !may && turn.open === 'killer',
      looters: buyersFor(game.user).map((actor: any) => ({ id: actor.id, name: actor.name, selected: actor.id === looter?.id })),
      manyLooters: buyersFor(game.user).length > 1,
      empty: !items.length && !goldOf(this.actor),
    }
  }

  async _onFirstRender(context: any, options: any) {
    await super._onFirstRender(context, options)
    ;(this.element as HTMLElement).addEventListener('change', (event) => {
      const target = event.target as HTMLSelectElement
      if (!target.matches?.('select[data-looter]')) return
      this.looterId = target.value
      this.#hold()
      void this.render()
    })
    this.#hold()
  }

  async _onRender(context: any, options: any) {
    await super._onRender(context, options)
    // While waiting out the killer's turn, the countdown ticks (and the buttons wake when it ends).
    const turn = lootTurn(stateOf(this.actor), lootRule(), Date.now())
    const ticking = context.waiting && turn.open === 'killer' && turn.secondsLeft !== null
    if (ticking && this.#timer === null) this.#timer = window.setInterval(() => void this.render(), 1000)
    else if (!ticking) this.#stopTimer()
  }

  _onClose(options: any) {
    super._onClose(options)
    this.#stopTimer()
    if (this.#holding) void gmTool('lootClose', this.actor.uuid)
    this.#holding = false
  }

  #stopTimer() {
    if (this.#timer !== null) window.clearInterval(this.#timer)
    this.#timer = null
  }

  /** Opened as the killer during their turn: the GM holds the body for them until this window closes. */
  #hold() {
    const looter = this.looter
    if (this.#holding || !looter) return
    const state = stateOf(this.actor)
    if (!lootOpened(state, lootRule(), Date.now(), looter.uuid, game.user.id)) return
    this.#holding = true
    void gmTool('lootOpen', this.actor.uuid, looter.uuid)
  }

  #take(itemIds: string[], quantity?: number, gold = 0) {
    const looter = this.looter
    if (!looter) return ui.notifications.warn(t('NoLooter'))
    if (!mayLoot(stateOf(this.actor), lootRule(), Date.now(), looter.uuid, game.user.isGM)) return ui.notifications.warn(t('NotYet'))
    return gmTool('lootTake', this.actor.uuid, looter.uuid, itemIds, quantity ?? null, gold)
  }

  static #onTake(this: LootWindow, _event: Event, target: HTMLElement) {
    const row = target.closest<HTMLElement>('[data-id]')
    const input = row?.querySelector<HTMLInputElement>('input[data-qty]')
    if (row?.dataset.id) return this.#take([row.dataset.id], input ? Number(input.value) : undefined)
  }

  static #onTakeAll(this: LootWindow) {
    return this.#take(lootItems(this.actor).map((item: any) => item.id), undefined, goldOf(this.actor))
  }

  static #onTakeGold(this: LootWindow) {
    return this.#take([], undefined, goldOf(this.actor))
  }
}

/** The stacking view of an Item: what rules/item-stacking.ts compares. */
const stackItemOf = (item: any): StackItem => ({ type: item.type, name: item.name, system: item.system, source: item._stats?.compendiumSource || undefined })

/** GM side: the looter's user may act for this crawler, and the body is dead. */
async function lootParties(userId: string, bodyUuid: string, looterUuid?: string) {
  const user = game.users.get(userId)
  const body: any = await fromUuid(bodyUuid).catch(() => null)
  if (!user || body?.documentName !== 'Actor' || !isDead(body)) return null
  if (looterUuid === undefined) return { user, body, looter: null }
  const looter: any = await fromUuid(looterUuid).catch(() => null)
  if (looter?.documentName !== 'Actor' || looter.type !== 'crawler' || looter.uuid === body.uuid) return null
  if (!user.isGM && !looter.testUserPermission(user, 'OWNER')) return null
  return { user, body, looter }
}

async function openLoot(userId: string, bodyUuid: string, looterUuid: string) {
  const found = await lootParties(userId, bodyUuid, looterUuid)
  if (!found) return
  const next = lootOpened(stateOf(found.body), lootRule(), Date.now(), found.looter.uuid, userId)
  if (next) await found.body.setFlag('crawlspace', FLAG, next)
}

async function closeLoot(userId: string, bodyUuid: string) {
  const body: any = await fromUuid(bodyUuid).catch(() => null)
  // The flag merges, so the window's holder is taken off by name.
  if (lootClosed(stateOf(body), userId)) await body.update({ [`flags.crawlspace.${FLAG}.done`]: true, [`flags.crawlspace.${FLAG}.-=openedBy`]: null })
}

/** Moves items (and gold) from the body to the looter, stacking what stacks, and says so in chat. */
async function takeLoot(userId: string, bodyUuid: string, looterUuid: string, itemIds: unknown, quantity: unknown, gold: unknown) {
  const found = await lootParties(userId, bodyUuid, looterUuid)
  if (!found) return
  const { user, body, looter } = found
  if (!mayLoot(stateOf(body), lootRule(), Date.now(), looter.uuid, user.isGM)) return
  const ids = Array.isArray(itemIds) ? itemIds.map(String) : []
  const items = ids.map((id) => body.items.get(id)).filter((item: any) => item && isLootType(item.type))
  const counts = items.map((item: any) => (ids.length === 1 ? takeCount(quantity, quantityOf(item)) : quantityOf(item)))
  const coins = Math.min(goldOf(body), Math.max(0, Math.floor(Number(gold) || 0)))
  if (!items.length && !coins) return

  // Onto the looter: stackables join matching stacks, the rest come in unequipped and out of hand.
  const incoming = items.map((item: any, index: number) => {
    const data = item.toObject()
    delete data._id
    data.system = { ...data.system, equipped: false, ...('hand' in (data.system ?? {}) ? { hand: '' } : {}), ...('quantity' in (data.system ?? {}) ? { quantity: counts[index] } : {}) }
    return data
  })
  const owned = looter.items.contents
  const plan = planStacking(owned.map(stackItemOf), incoming.map(stackItemOf))
  if (plan.updates.length) await looter.updateEmbeddedDocuments('Item', plan.updates.map(({ index, quantity: total }) => ({ _id: owned[index].id, 'system.quantity': total })))
  const creates = plan.creates.map(({ index, quantity: total }) => {
    const data = incoming[index]
    if ('quantity' in data.system && total > 0) data.system.quantity = total
    return data
  })
  if (creates.length) await looter.createEmbeddedDocuments('Item', creates)
  if (coins) await looter.update({ 'system.details.gold': goldOf(looter) + coins })

  // Off the body: part of a stack leaves the rest.
  const updates = items.map((item: any, index: number) => ({ item, left: quantityOf(item) - counts[index] })).filter((entry) => entry.left > 0)
  const deletes = items.filter((_item: any, index: number) => quantityOf(_item) - counts[index] <= 0).map((item: any) => item.id)
  if (updates.length) await body.updateEmbeddedDocuments('Item', updates.map(({ item, left }) => ({ _id: item.id, 'system.quantity': left })))
  if (deletes.length) await body.deleteEmbeddedDocuments('Item', deletes)
  if (coins) await body.update({ [goldPath(body)]: goldOf(body) - coins })

  const names = [
    ...items.map((item: any, index: number) => (counts[index] > 1 ? `${esc(item.name)} ×${counts[index]}` : esc(item.name))),
    ...(coins ? [t('Gold', { gold: coins.toLocaleString() })] : []),
  ]
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: looter }),
    content: `<p class="crawl-loot-card"><i class="fa-solid fa-sack-dollar"></i> ${t('Took', { looter: esc(looter.name), items: names.join(', '), name: esc(body.name) })}</p>`,
  })
}

/** The homebrew compendium's Misc. Junk, loaded once; a plain material of that name when the pack is missing. */
const JUNK_UUID = 'Compendium.crawlspace.homebrew-items.Item.X12H54rt3or8NRii'
let junkSource: any = null
async function junkData() {
  if (!junkSource) {
    const item: any = await fromUuid(JUNK_UUID).catch(() => null)
    junkSource = item ? game.items.fromCompendium(item, { clearFolder: true }) : { name: game.i18n.localize('CRAWLSPACE.Rewards.Junk'), type: 'material', img: 'icons/environment/settlement/rubble-scrap-refuse-wood-metal.webp', system: {} }
  }
  return foundry.utils.deepClone(junkSource)
}

/** Misc. Junk onto a body: onto the stack it already has, or a new one. */
async function addJunk(actor: any, quantity: number) {
  const data = await junkData()
  const stack = actor.items.find((item: any) => item.type === data.type && item.name === data.name && !item.system?.equipped)
  if (stack) return stack.update({ 'system.quantity': quantityOf(stack) + quantity })
  data.system = { ...data.system, quantity }
  return actor.createEmbeddedDocuments('Item', [data])
}

/** Every body on the scenes, world actors and tokens alike. */
function bodies(): any[] {
  const tokens = (game.scenes?.contents ?? []).flatMap((scene: any) => scene.tokens.contents.filter((token: any) => !token.actorLink).map((token: any) => token.actor))
  return [...(game.actors ?? []), ...tokens].filter(Boolean)
}

export function registerLooting() {
  game.settings.register('crawlspace', 'lootFirstPick', {
    name: 'CRAWLSPACE.Looting.FirstPick',
    hint: 'CRAWLSPACE.Looting.FirstPickHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
  })
  game.settings.register('crawlspace', 'lootFirstPickSeconds', {
    name: 'CRAWLSPACE.Looting.Seconds',
    hint: 'CRAWLSPACE.Looting.SecondsHint',
    scope: 'world',
    config: true,
    type: new foundry.data.fields.NumberField({ required: true, nullable: false, integer: true, min: 0, max: 3600, initial: DEFAULT_LOOT_SECONDS }),
    default: DEFAULT_LOOT_SECONDS,
  })

  // The junk is ready before the first death, so the roll lands inside the damage card's Undo.
  Hooks.once('ready', () => void (game.user.isGM && junkData().catch(() => null)))
  registerGmTool('lootOpen', openLoot)
  registerGmTool('lootClose', closeLoot)
  registerGmTool('lootTake', takeLoot)

  // Death starts the killer's turn: the crawler whose blow (or pet's or minion's) it was. A body the GM marks dead
  // with nobody's blow on it is open to everyone. Coming back to life forgets it.
  Hooks.on('createActiveEffect', (effect: any) => {
    const actor = effect.parent
    if (!game.user.isActiveGM || actor?.documentName !== 'Actor' || !effect.statuses?.has?.(deadId())) return
    void (async () => {
      const killer = await killerCrawlerOf(actor.getFlag('crawlspace', 'lastBlow'))
      const uuid = killer && baseUuid(killer) !== baseUuid(actor) ? baseUuid(killer) : ''
      // A mob (not someone's pet or minion) rolls what it carries, once: written here, inside the damage card's
      // action, so its Undo takes the gold and junk back too.
      const rolled = actor.type === 'mob' && !actor.system?.master ? mobDeathLoot({ floor: actor.system?.floor, gold: actor._source?.system?.gold, rolled: !!actor.getFlag('crawlspace', 'lootRolled') }) : null
      await actor.update({
        [`flags.crawlspace.${FLAG}`]: newLootState(uuid, Date.now(), combatOf(actor)?.id),
        ...(rolled ? { 'flags.crawlspace.lootRolled': true, 'system.gold': rolled.gold } : {}),
      })
      if (rolled?.junk) await addJunk(actor, rolled.junk)
    })().catch((error) => console.error('CrawlSpace | loot', error))
  })
  Hooks.on('deleteActiveEffect', (effect: any) => {
    const actor = effect.parent
    if (!game.user.isActiveGM || actor?.documentName !== 'Actor' || !effect.statuses?.has?.(deadId()) || isDead(actor)) return
    if (actor.getFlag('crawlspace', FLAG) !== undefined) void actor.unsetFlag('crawlspace', FLAG).catch((error: any) => console.error('CrawlSpace | loot', error))
  })
  // The fight is over: the bodies that fell in it start their wait now.
  Hooks.on('deleteCombat', (combat: any) => {
    if (!game.user.isActiveGM) return
    for (const body of bodies()) {
      const next = lootCombatEnded(cleanLootState(body.getFlag('crawlspace', FLAG)), combat.id, Date.now())
      if (next) void body.update({ [`flags.crawlspace.${FLAG}.diedAt`]: next.diedAt, [`flags.crawlspace.${FLAG}.-=combat`]: null }).catch((error: any) => console.error('CrawlSpace | loot', error))
    }
  })
  // The killer's player left (or reloaded) with the window open: their turn is over.
  Hooks.on('userConnected', (user: any, connected: boolean) => {
    if (connected || !game.user.isActiveGM) return
    for (const body of bodies()) if (stateOf(body)?.openedBy === user.id) void closeLoot(user.id, body.uuid)
  })
}
