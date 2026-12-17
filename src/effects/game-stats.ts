/**
 * Gameplay stats, kept silently (rules/game-stats.ts has the counting rules): no cards, notifications or prompts.
 *
 * Writes go through the active GM, who adds each actor's counts up and writes them once things go quiet (one update
 * per actor, without redrawing its sheet). Counts that an Undo must be able to take back (damage, healing, killing
 * blows) are written straight away, inside the damage card's action, by whoever runs it. Dying, deaths, gold gained
 * and the deepest floor ride along in the actor's own update (preUpdateActor), so they cost nothing extra.
 */
import { gmTool, registerGmTool } from '../socket'
import {
  addDelta,
  crawlerHealthDelta,
  deepestFloor,
  emptyDelta,
  followerHealthDelta,
  goldDelta,
  rerollDelta,
  rollDelta,
  statKey,
  statsSummary,
  statsUpdate,
  tracksStats,
  type RollGroup,
  type StatsDelta,
} from '../rules/game-stats'

/** How long the GM waits for quiet before writing what has been counted. */
const FLUSH_MS = 1500

type Pending = { delta: StatsDelta; set: Record<string, string> }
const pending = new Map<string, Pending>()
let timer: ReturnType<typeof setTimeout> | null = null
let holds = 0

export const tracked = (actor: any) => actor?.documentName === 'Actor' && tracksStats(actor.type)

/** May this client write the actor's stats itself? A player never writes a raised minion (actors/minions.ts locks it). */
const writesDirect = (actor: any) => game.user.isGM || (actor.isOwner && actor.type !== 'minion')

async function write(actor: any, delta: StatsDelta, set: Record<string, string> = {}, render = true) {
  const update = statsUpdate(actor.flags?.crawlspace?.stats, delta, set)
  if (Object.keys(update).length) await actor.update(update, { render, crawlspaceStats: true })
}

function schedule() {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void flushStats(), FLUSH_MS)
}

/** Write every count waiting here (one update per actor). Held while a damage card's action runs (documents/undo.ts). */
export async function flushStats() {
  if (timer) clearTimeout(timer)
  timer = null
  if (holds > 0) return schedule()
  const entries = [...pending]
  pending.clear()
  for (const [uuid, entry] of entries) {
    const actor: any = fromUuidSync(uuid)
    if (!tracked(actor) || !writesDirect(actor)) continue
    await write(actor, entry.delta, entry.set, false).catch((error: any) => console.error('CrawlSpace | stats', error))
  }
}

/**
 * Run a damage card's action with this client's waiting counts written first and none written during it, so its Undo
 * takes back only what the action itself counted.
 */
export async function holdingStats<T>(run: () => Promise<T>): Promise<T> {
  if (pending.size) await flushStats()
  holds++
  try {
    return await run()
  } finally {
    holds--
  }
}

function queue(uuid: string, delta: StatsDelta, set: Record<string, string> = {}) {
  const entry = pending.get(uuid) ?? { delta: {}, set: {} }
  pending.set(uuid, { delta: addDelta(entry.delta, delta), set: { ...entry.set, ...set } })
  schedule()
}

/**
 * Count something for an actor. `now` writes it at once (inside a damage card's action, so its Undo puts it back);
 * otherwise the active GM adds it up and writes it shortly. Actors that don't keep stats are ignored, and with no GM
 * here a player's count for an actor they don't own is dropped, quietly.
 */
export async function addStats(actor: any, delta: StatsDelta, options: { now?: boolean; set?: Record<string, string> } = {}) {
  if (!tracked(actor) || (emptyDelta(delta) && !Object.keys(options.set ?? {}).length)) return
  const set = options.set ?? {}
  if (options.now && writesDirect(actor)) return write(actor, delta, set)
  if (game.user.isActiveGM) return options.now ? write(actor, delta, set) : queue(actor.uuid, delta, set)
  if (game.users.activeGM) return void gmTool('gameStats', actor.uuid, delta, set, !!options.now)
  if (writesDirect(actor)) return options.now ? write(actor, delta, set) : queue(actor.uuid, delta, set)
}

/** GM: a player's count, checked (they own the actor, the counts are whole numbers) and added. */
async function gmStats(userId: string, uuid: unknown, delta: unknown, set: unknown, now: unknown) {
  const user = game.users.get(userId)
  const actor: any = typeof uuid === 'string' ? fromUuidSync(uuid) : null
  if (!user || !tracked(actor) || !actor.testUserPermission(user, 'OWNER')) return
  const clean: StatsDelta = {}
  for (const [path, amount] of Object.entries(delta && typeof delta === 'object' ? delta : {})) if (/^[\w-]+(\.[\w-]+)*$/.test(path) && Number.isFinite(Number(amount))) clean[path] = Math.floor(Number(amount))
  const text: Record<string, string> = {}
  for (const [path, value] of Object.entries(set && typeof set === 'object' ? set : {})) if (/^(names|types)\.[\w-]+$/.test(path)) text[path] = String(value).slice(0, 120)
  if (now) await write(actor, clean, text)
  else queue(actor.uuid, clean, text)
}

/* ------------------------------------------------------------------ */
/*  What gets counted                                                  */
/* ------------------------------------------------------------------ */

/** A skill or spell used (Item#use, an Attacks row): one more use by its item id, so a rename keeps the count. */
export function countUse(actor: any, items: any[]) {
  const delta: StatsDelta = {}
  const set: Record<string, string> = {}
  for (const item of new Set(items)) {
    if (!item?.id || !['skill', 'spell'].includes(item.type)) continue
    const key = statKey(item.id)
    delta[`uses.${key}`] = 1
    set[`names.${key}`] = String(item.name ?? '')
    set[`types.${key}`] = item.type
  }
  return addStats(actor, delta, { set })
}

/** A consumable used up: potions drunk and scrolls read. */
export function countConsumable(actor: any, item: any, kind: 'potion' | 'scroll' | null) {
  if (kind === 'potion') return addStats(actor, { potions: 1 })
  if (kind === 'scroll') return addStats(actor, { scrolls: 1 })
}

/** A graded roll by tier. */
export const countRoll = (actor: any, group: RollGroup, outcome: unknown) => addStats(actor, rollDelta(group, outcome))

/** An AI Favor reroll: the old result comes off and the new one counts. */
export const countReroll = (actor: any, group: RollGroup, before: unknown, after: unknown) => addStats(actor, rerollDelta(group, before, after))

/** Read-only numbers for a macro: `game.crawlspace.stats.get(actor)`. */
export function statsOf(actor: any) {
  if (!tracked(actor)) return null
  const items = [...(actor.items ?? [])].map((item: any) => ({ id: item.id, name: item.name, type: item.type }))
  return statsSummary(actor.flags?.crawlspace?.stats, items, actor.system?.details?.floor)
}

/** GM: start an actor's stats over. */
export async function resetStats(actor: any) {
  if (!game.user.isGM || !tracked(actor)) return
  pending.delete(actor.uuid)
  await actor.update({ 'flags.crawlspace.-=stats': null }, { crawlspaceStats: true })
}

/** Dying, deaths, gold gained and the deepest floor, added to the actor's own update. */
function onPreUpdateActor(actor: any, changes: any, options: any, userId: string) {
  if (!tracked(actor) || options?.crawlspaceStats || options?.crawlspaceUndo) return
  // A player's update to a raised minion may only touch what play changes (actors/minions.ts).
  if (actor.type === 'minion' && !game.users.get(userId)?.isGM) return
  const get = (path: string) => foundry.utils.getProperty(changes, path)
  let delta: StatsDelta = {}
  if (actor.type === 'crawler') {
    const health = get('system.health.value')
    if (health !== undefined) delta = addDelta(delta, crawlerHealthDelta(Number(actor.system.health?.value) || 0, Number(health) || 0))
    const gold = get('system.details.gold')
    if (gold !== undefined) delta = addDelta(delta, goldDelta(actor.system.details?.gold, gold))
  } else {
    const lost = get('system.slotsLost')
    if (lost !== undefined) delta = addDelta(delta, followerHealthDelta(Number(actor.system.health?.value) || 0, Number(actor.system.slotsLost) || 0, Number(lost) || 0))
  }
  const stats = actor.flags?.crawlspace?.stats
  const update = statsUpdate(stats, delta)
  const floor = actor.type === 'crawler' ? get('system.details.floor') : undefined
  // The floor it leaves counts too: stats that began mid-crawl still remember the deepest floor seen.
  const deepest = floor === undefined ? 0 : Math.max(deepestFloor(stats, actor.system.details?.floor), Math.floor(Number(floor)) || 0)
  if (deepest > (Math.floor(Number(stats?.deepestFloor)) || 0)) update['flags.crawlspace.stats.deepestFloor'] = deepest
  for (const [path, value] of Object.entries(update)) foundry.utils.setProperty(changes, path, value)
}

export function registerGameStats() {
  registerGmTool('gameStats', gmStats)
  Hooks.on('preUpdateActor', onPreUpdateActor)
}

/* ------------------------------------------------------------------ */
/*  The sheet's Stats tab                                               */
/* ------------------------------------------------------------------ */

const label = (key: string) => game.i18n.localize(`CRAWLSPACE.GameStats.${key}`)

/** What the Stats tab (templates/actor/game-stats.hbs) shows: counts, rolls by tier, answers and uses. */
export function statsContext(actor: any) {
  const stats = statsOf(actor)
  if (!stats) return null
  const crawler = actor.type === 'crawler'
  const counters: [string, number, boolean][] = [
    ['Encounters', stats.encounters, true],
    ['MobsKilled', stats.kills.mobs, true],
    ['KillingBlows', stats.kills.blows, true],
    ['DamageDealt', stats.damage.dealt, true],
    ['DamageTaken', stats.damage.taken, true],
    ['HealingDone', stats.healing.done, true],
    ['HealingReceived', stats.healing.received, true],
    ['Downed', stats.downed, crawler],
    ['Deaths', stats.deaths, true],
    ['Potions', stats.potions, crawler],
    ['Scrolls', stats.scrolls, crawler],
    ['LootBoxes', stats.lootBoxes, crawler],
    ['Gold', stats.gold, crawler],
    ['DeepestFloor', stats.deepestFloor, crawler],
  ]
  return {
    counters: counters.filter(([, , shown]) => shown).map(([key, value]) => ({ label: label(key), hint: label(`${key}Hint`), value })),
    tiers: (['critFail', 'majorFail', 'fail', 'success', 'amazing', 'crit'] as const).map((tier) => ({ tier, label: label(`Tier.${tier}`) })),
    rolls: (['checks', 'attacks', 'defenses'] as const).map((group) => ({ label: label(`Group.${group}`), values: Object.values(stats[group]) })),
    answers: Object.entries(stats.answers).map(([key, value]) => ({ label: label(`Answer.${key}`), value })),
    uses: stats.uses.map((use) => ({ ...use, typeLabel: label(use.type === 'spell' ? 'Type.spell' : 'Type.skill') })),
    canReset: game.user.isGM,
  }
}

/** The GM's Reset button, after asking. */
export async function confirmResetStats(actor: any) {
  if (!game.user.isGM || !tracked(actor)) return
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: label('ResetTitle') },
    content: `<p>${foundry.utils.escapeHTML(game.i18n.format('CRAWLSPACE.GameStats.ResetAsk', { name: actor.name }))}</p>`,
  })
  if (ok) await resetStats(actor)
}
