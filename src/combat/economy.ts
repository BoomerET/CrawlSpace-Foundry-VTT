/**
 * The combat action economy in play (rules/action-economy.ts has the rules). Each combatant's Actions used this round
 * live on the combat (`flags.crawlspace.economy[combatantId] = { round, used, adjust }`, stale rounds read as empty);
 * the distance moved this round is Foundry's own token movement history, which core clears when a round starts. The
 * active GM's client writes the flags (players go through the socket's `combatAction`). Nothing is ever blocked.
 */
import { COMBAT_PHASES } from '../config'
import {
  actionPips,
  baseActions,
  combineLimits,
  movementPattern,
  movesUsed,
  recordUse,
  remaining,
  settleSteps,
  usesMobMovement,
  type Pattern,
  type UsedAction,
} from '../rules/action-economy'
import { mobActionsPerRound } from '../rules/mob-kinds'
import { followerActions } from '../rules/pets'
import { mobCrawlerCount } from '../actors/elite'
import { combatAction } from '../socket'
import { isSurpriseRound } from './surprise'
import { surpriseActions } from '../rules/surprise'
import { combatantSide } from './combat'
import { extraActionBlock } from '../rules/ai-favor'
import { evadeIsFree } from './linked-skills'

/** `favor`: Actions bought with AI Favor this round (one at most, rules/ai-favor.ts). */
export type EconomyEntry = { round: number; used: UsedAction[]; adjust: number; favor?: number }
export type Economy = {
  total: number
  used: UsedAction[]
  adjust: number
  /** Actions bought with AI Favor this round. */
  favor: number
  pattern: Pattern
  moved: number
  left: { step: number; move: number; over: number }
  pips: ReturnType<typeof actionPips>
  mob: boolean
  step: number
  move: number
}

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.ActionEconomy.${key}`, data) : game.i18n.localize(`CRAWLSPACE.ActionEconomy.${key}`))

export const economyOn = () => game.settings.get('crawlspace', 'actionEconomy') !== false
export const economyRulerOn = () => economyOn() && game.settings.get('crawlspace', 'actionEconomyRuler') !== false

export function registerEconomySettings() {
  const refresh = () => {
    ui.combat?.render()
    Hooks.callAll('crawlspaceEconomyChanged')
  }
  game.settings.register('crawlspace', 'actionEconomy', {
    name: 'CRAWLSPACE.ActionEconomy.Settings.Tracker.Name',
    hint: 'CRAWLSPACE.ActionEconomy.Settings.Tracker.Hint',
    scope: 'world',
    config: true,
    restricted: true,
    type: Boolean,
    default: true,
    onChange: refresh,
  })
  game.settings.register('crawlspace', 'actionEconomyRuler', {
    name: 'CRAWLSPACE.ActionEconomy.Settings.Ruler.Name',
    hint: 'CRAWLSPACE.ActionEconomy.Settings.Ruler.Hint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
  })
  game.settings.register('crawlspace', 'actionEconomyWarn', {
    name: 'CRAWLSPACE.ActionEconomy.Settings.Warn.Name',
    hint: 'CRAWLSPACE.ActionEconomy.Settings.Warn.Hint',
    scope: 'world',
    config: true,
    restricted: true,
    type: Boolean,
    default: false,
  })
}

/** This round's stored entry for a combatant (empty when it belongs to an earlier round). */
export function storedEntry(combat: any, combatantId: string): EconomyEntry {
  const entry = combat?.flags?.crawlspace?.economy?.[combatantId]
  if (!entry || entry.round !== combat.round) return { round: combat?.round ?? 0, used: [], adjust: 0, favor: 0 }
  return { round: entry.round, used: Array.isArray(entry.used) ? entry.used : [], adjust: Number(entry.adjust) || 0, favor: Math.floor(Number(entry.favor) || 0) }
}

/** Feet moved this round: Foundry's movement history for the token, by movement cost (difficult terrain counts). */
export function movedThisRound(token: any) {
  const doc = token?.document ?? token
  const history = doc?.movementHistory ?? []
  if (!history.length || !doc?.measureMovementPath) return 0
  const measured = doc.measureMovementPath(history)
  return Math.floor(Number.isFinite(measured?.cost) ? measured.cost : (measured?.distance ?? 0))
}

/** The combatant's base Actions and movement, before this round's record. */
function profile(combat: any, combatant: any) {
  const actor = combatant.actor
  const system = actor?.system ?? {}
  const type = actor?.type ?? 'mob'
  const extra = Math.floor(Number(system.actions?.extra) || 0)
  const base =
    type === 'crawler'
      ? // PvP mode: one Action a round (plus the Evade Interrupt).
        game.settings.get('crawlspace', 'pvpMode') ? 1 : Number(system.actions?.total) || 2
      : baseActions({ type, followerActions: followerActions(system.kind ?? ''), mobActions: mobActionsPerRound(system, mobCrawlerCount(actor, combat)) }) + extra
  const mob = usesMobMovement(type)
  // Mobs and minions have no Step field: theirs is the usual 10 ft.
  const step = Math.floor(Number(system.step?.total ?? 10) || 0)
  const move = Math.floor(Number(system.move?.total) || 0)
  return { base, mob, step, move }
}

/** Mob attacks declared this round count as its Actions. */
function declaredActions(combat: any, combatant: any): UsedAction[] {
  return (combat.crawl?.declarations ?? [])
    .filter((entry: any) => entry.round === combat.round && entry.mobCombatantId === combatant.id)
    .map((entry: any) => ({ kind: 'action', label: entry.attack?.name ?? '' }))
}

export function isActionPhase(combat: any) {
  return COMBAT_PHASES[combat?.crawl?.phase ?? 0]?.id === 'crawlerAction'
}

/** Everything the tracker, frames, HUD and ruler show for one combatant. */
export function economyOf(combat: any, combatant: any, moved?: number): Economy | null {
  if (!combat?.started || !combatant?.actor) return null
  const { base, mob, step, move } = profile(combat, combatant)
  const entry = storedEntry(combat, combatant.id)
  const used = [...(mob ? declaredActions(combat, combatant) : []), ...entry.used]
  const actor = combatant.actor
  const limits = combineLimits(actor.statuses ?? [], { movement: actor.system?.movementLimits ?? [] })
  // Surprise Round: one Action for each crawler-side combatant, none (and no free movement) for the mobs.
  const surprised = isSurpriseRound(combat)
  const side = combatantSide(combatant)
  const input = { base: surprised ? surpriseActions(side) : base, adjust: entry.adjust + (entry.favor ?? 0), used, step, move, freeMovement: mob && !(surprised && side === 'mob'), limits }
  // Reaction Phase: until it takes an Interrupt there, a crawler may Step with the one it's about to take.
  const reaction = COMBAT_PHASES[combat.crawl?.phase ?? 0]?.id === 'crawlerReaction'
  const nextStep = reaction && !entry.used.some((use) => use.phase === 'crawlerReaction')
  const pattern = movementPattern({ ...input, actionPhase: isActionPhase(combat), nextStep })
  const distance = moved ?? movedThisRound(combatant.token)
  // What's left is shown for the whole round, as if in the Action Phase; the ruler keeps to the phase's own pattern.
  const roundPattern = movementPattern({ ...input, actionPhase: true })
  return {
    total: pattern.total,
    used,
    adjust: entry.adjust,
    favor: entry.favor ?? 0,
    pattern,
    moved: distance,
    left: remaining(roundPattern, distance),
    pips: actionPips(used, pattern.total),
    mob,
    step,
    move,
  }
}

/** The combatant for an actor (or token) in the started combat it is in. */
export function combatantFor(actor: any, combat: any = game.combat) {
  if (!combat?.started || !actor) return null
  if (actor.isToken) return combat.combatants.find((combatant: any) => combatant.tokenId === actor.token?.id) ?? null
  return combat.combatants.find((combatant: any) => combatant.actorId === actor.id) ?? null
}

const phaseId = (combat: any) => COMBAT_PHASES[combat?.crawl?.phase ?? 0]?.id ?? ''

/**
 * An Action or Interrupt was used by this actor (an action row, an attack, a defense). Any client: warns locally when
 * the warning is on and it had none left, then has the GM record it.
 */
export async function useAction(actor: any, entry: UsedAction) {
  if (!economyOn()) return
  // Dodge at Rank 15: Evade without spending an Action.
  if (entry.key === 'evade' && evadeIsFree(actor)) return
  const combat = game.combat
  const combatant = combatantFor(actor, combat)
  if (!combatant) return
  const economy = economyOf(combat, combatant)
  if (economy && game.settings.get('crawlspace', 'actionEconomyWarn') && economy.used.length >= economy.total && !(entry.key && economy.used.some((used) => used.key === entry.key)))
    ui.notifications.warn(t('OutOfActions', { name: combatant.name, used: economy.used.length, total: economy.total }))
  await combatAction(combat, 'recordEconomyUse', combatant.id, { ...entry, phase: phaseId(combat) })
}

/** May this user change the combatant's record? The GM, or the combatant's owner. */
const mayChange = (combatant: any, userId?: string) => {
  const user = game.users.get(userId ?? game.user.id)
  return !!user && (user.isGM || !!combatant?.actor?.testUserPermission(user, 'OWNER'))
}

/**
 * GM, as a phase ends: the Steps of Actions taken in it go with those Actions, so any part not walked by now is lost
 * (rules/action-economy.ts settleSteps). One combat update for everyone.
 */
export async function settlePhaseSteps(combat: any, endingPhase: string) {
  if (!game.user.isGM || !combat?.started || !economyOn()) return
  return queued(combat, () => settlePhaseStepsNow(combat, endingPhase))
}

async function settlePhaseStepsNow(combat: any, endingPhase: string) {
  const updates: Record<string, unknown> = {}
  for (const combatant of combat.combatants) {
    const economy = economyOf(combat, combatant)
    if (!economy || economy.mob) continue
    const stored = storedEntry(combat, combatant.id)
    const used = settleSteps(stored.used, economy.pattern, economy.moved, endingPhase)
    if (used) updates[`flags.crawlspace.economy.${combatant.id}`] = { round: combat.round, used, adjust: stored.adjust, favor: stored.favor ?? 0 }
  }
  if (Object.keys(updates).length) await combat.update(updates)
}

async function writeEntry(combat: any, combatantId: string, entry: EconomyEntry) {
  await combat.update({ [`flags.crawlspace.economy.${combatantId}`]: { round: combat.round, used: entry.used, adjust: entry.adjust, favor: entry.favor ?? 0 } })
}

/**
 * The GM's economy writes, one after another for each combat. Each reads this round's entry and writes it back, so two
 * at once (two attacks submitted together, an attack and a move) would otherwise keep only the last. `lane` keeps other
 * read-and-write-back work (a combat's declarations) in a queue of its own, so one can wait on the other.
 */
const queues = new Map<string, Promise<unknown>>()
export function queued<T>(combat: any, work: () => Promise<T>, lane = 'economy'): Promise<T> {
  const key = `${combat?.id ?? ''}:${lane}`
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(work)
  const settled = next.catch(() => undefined)
  queues.set(key, settled)
  settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key)
  })
  return next
}

/** Actions a mob spent moving this round (each past its free Step and Move); it has that many fewer to declare. */
export function mobMoveActions(combat: any, combatantId: string) {
  return storedEntry(combat, combatantId).used.filter((use) => use.kind === 'move').length
}

/** GM: record a use (CrawlCombat#recordEconomyUse). */
export function recordEconomyUse(combat: any, combatantId: string, entry: UsedAction, context: { userId?: string } = {}) {
  return queued(combat, () => recordEconomyUseNow(combat, combatantId, entry, context))
}

async function recordEconomyUseNow(combat: any, combatantId: string, entry: UsedAction, context: { userId?: string } = {}) {
  const combatant = combat.combatants.get(combatantId)
  if (!combatant || !mayChange(combatant, context.userId) || !['action', 'interrupt', 'move'].includes(entry?.kind)) return
  const stored = storedEntry(combat, combatantId)
  const actor = combatant.actor
  const limits = combineLimits(actor?.statuses ?? [], { movement: actor?.system?.movementLimits ?? [] })
  const clean: UsedAction = { kind: entry.kind, label: String(entry.label ?? '').slice(0, 80), phase: String(entry.phase ?? ''), ...(entry.key ? { key: String(entry.key) } : {}) }
  const used = recordUse(stored.used, clean, limits)
  if (!used) return
  await writeEntry(combat, combatantId, { ...stored, used })
}

/**
 * GM: the manual controls. `add`/`remove` change this round's Actions; `undo` drops the last use; `resetMovement`;
 * `favor` spends 1 of a crawler's AI Favor on an extra Action, once a round (rules/ai-favor.ts).
 */
export function adjustEconomy(combat: any, combatantId: string, op: string, context: { userId?: string } = {}) {
  return queued(combat, () => adjustEconomyNow(combat, combatantId, op, context))
}

async function adjustEconomyNow(combat: any, combatantId: string, op: string, context: { userId?: string } = {}) {
  const combatant = combat.combatants.get(combatantId)
  if (!combatant || !mayChange(combatant, context.userId)) return
  const stored = storedEntry(combat, combatantId)
  if (op === 'add') return writeEntry(combat, combatantId, { ...stored, adjust: stored.adjust + 1 })
  if (op === 'remove') return writeEntry(combat, combatantId, { ...stored, adjust: stored.adjust - 1 })
  if (op === 'undo') return writeEntry(combat, combatantId, { ...stored, used: stored.used.slice(0, -1) })
  if (op === 'resetMovement') return combatant.token?.clearMovementHistory?.()
  if (op === 'favor') {
    const actor = combatant.actor
    const favor = Math.floor(Number(actor?.system?.details?.aiFavor) || 0)
    const block = actor?.type === 'crawler' ? extraActionBlock({ favor, boughtThisRound: stored.favor ?? 0 }) : 'noFavor'
    if (block) return
    await actor.update({ 'system.details.aiFavor': favor - 1 })
    await writeEntry(combat, combatantId, { ...stored, favor: (stored.favor ?? 0) + 1 })
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="crawl-card ai-favor"><p>${foundry.utils.escapeHTML(t('Favor.Spent', { name: combatant.name, left: favor - 1 }))}</p></div>` })
  }
}

/** Why this crawler can't buy an extra Action with AI Favor now (a warning), or '' when it can. */
export function favorActionRefusal(combat: any, combatant: any) {
  const actor = combatant?.actor
  const favor = Math.floor(Number(actor?.system?.details?.aiFavor) || 0)
  const block = actor?.type === 'crawler' ? extraActionBlock({ favor, boughtThisRound: storedEntry(combat, combatant.id).favor ?? 0 }) : 'noFavor'
  return block ? t(`Favor.${block}`, { name: combatant?.name ?? '' }) : ''
}

/**
 * After a token's move: each unused Action's Move it went into becomes a Move Action (active GM's client). A mob's
 * free Step and Move use nothing; past them, it spends an Action it hasn't declared.
 */
async function onMoveToken(token: any, movement: any) {
  if (!game.user.isActiveGM || !economyOn() || movement?.pending?.waypoints?.length) return
  const combat = game.combats?.find((entry: any) => entry.started && entry.combatants.some((combatant: any) => combatant.tokenId === token.id)) ?? null
  const combatant = combat?.combatants.find((entry: any) => entry.tokenId === token.id)
  if (!combatant) return
  return queued(combat, () => recordMoves(combat, combatant))
}

async function recordMoves(combat: any, combatant: any) {
  const economy = economyOf(combat, combatant)
  if (!economy) return
  const moves = movesUsed(economy.pattern, economy.moved)
  if (!moves) return
  const stored = storedEntry(combat, combatant.id)
  let used = stored.used
  for (let index = 0; index < moves; index++) used = recordUse(used, { kind: 'move', label: t('Used.move'), phase: phaseId(combat) }) ?? used
  await writeEntry(combat, combatant.id, { ...stored, used })
  // A mob that moved with its last undeclared Action has nothing left to declare: it may be done now.
  if (economy.mob) combat.syncDone?.().catch?.((error: any) => console.error('CrawlSpace | action economy', error))
}

let pending = 0
/** Redraw what shows the economy (tracker, frames, HUD), once per burst of changes. */
export function refreshEconomyViews() {
  if (pending) return
  pending = window.setTimeout(() => {
    pending = 0
    if (ui.combat?.rendered) ui.combat.render()
    Hooks.callAll('crawlspaceEconomyChanged')
  }, 50)
}

export function registerEconomyHooks() {
  Hooks.on('moveToken', (token: any, movement: any) => {
    onMoveToken(token, movement).catch((error: any) => console.error('CrawlSpace | action economy', error))
    refreshEconomyViews()
  })
  // Movement history cleared (a new round, or Reset movement) arrives as a token update without a hook.
  Hooks.on('updateToken', (_token: any, changes: any) => {
    if ('_movementHistory' in (changes ?? {})) refreshEconomyViews()
  })
  Hooks.on('updateCombat', (_combat: any, changes: any) => {
    if (changes?.flags?.crawlspace || 'round' in (changes ?? {})) Hooks.callAll('crawlspaceEconomyChanged')
  })
  for (const hook of ['createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect']) Hooks.on(hook, () => refreshEconomyViews())
}

/** Template data for the pips and the Step/Move left, shared by the tracker, frames and HUD. */
export function economyView(economy: Economy | null) {
  if (!economy) return null
  const usedCount = economy.used.length
  return {
    pips: economy.pips.map((pip) => ({ ...pip, tooltip: pip.label || t(`Used.${pip.state === 'used' ? 'action' : pip.state}`) })),
    summary: t('Pips', { used: usedCount, total: economy.total }),
    left: t('Left', { step: economy.left.step, move: economy.left.move }),
    stepLeft: t('StepLeft', { feet: economy.left.step }),
    moveLeft: t('MoveLeft', { feet: economy.left.move }),
    over: economy.left.over ? t('Over', { over: economy.left.over }) : '',
    standing: economy.pattern.standing ? t('Standing') : '',
    spent: usedCount >= economy.total,
    favorBought: economy.favor > 0,
    favorTooltip: t(economy.favor > 0 ? 'Favor.Bought' : 'Favor.Buy'),
  }
}

export const ECONOMY_TEMPLATE = 'systems/crawlspace/templates/combat/economy-pips.hbs'

/** The pips and Step/Move left as HTML, with the manual controls for the GM and the combatant's owner. */
export async function renderEconomy(combat: any, combatant: any, options: { compact?: boolean } = {}) {
  if (!economyOn()) return ''
  const economy = economyView(economyOf(combat, combatant))
  if (!economy) return ''
  return foundry.applications.handlebars.renderTemplate(ECONOMY_TEMPLATE, {
    economy,
    combatantId: combatant.id,
    compact: !!options.compact,
    controls: !options.compact && mayChange(combatant),
    favorControl: !options.compact && mayChange(combatant) && combatant.actor?.type === 'crawler',
  })
}

/** A click on one of the manual controls (data-action="crawlEconomy"). */
export async function onEconomyControl(target: HTMLElement) {
  const combat = game.combat
  const { op, combatantId } = target.dataset
  if (!combat || !op || !combatantId) return
  if (op === 'favor') {
    const refusal = favorActionRefusal(combat, combat.combatants.get(combatantId))
    if (refusal) return ui.notifications.warn(refusal)
  }
  await combatAction(combat, 'adjustEconomy', combatantId, op)
}
