/**
 * Triggered rules: a rule that waits for something to happen (a roll's result, being hit, taking damage)
 * instead of always applying. Pure helpers, so tests can import them; triggers.ts does the Foundry side.
 *
 * A triggered rule is stored as one change of type `crawlspace.triggered` whose value holds the trigger, its
 * timing and the rule's own change: `{ when, timing, change: { key, type, value } }`.
 */
import type { AttackOutcome } from '../rules/core.ts'

export const TRIGGERED_TYPE = 'crawlspace.triggered'

/** Trigger ids, in the order the rules editor lists them. */
export const TRIGGERS = [
  // Your own roll (a check, or an attack against each target).
  'rollCritSuccess',
  'rollAmazing',
  'rollSuccess',
  'rollAnySuccess',
  'rollFail',
  'rollMajorFail',
  'rollCritFail',
  'rollAnyFail',
  // An attack against you.
  'targeted',
  'hitAny',
  'hit',
  'hitAmazing',
  'hitCrit',
  'missAny',
  'miss',
  'missMajor',
  'missCrit',
  // Other events.
  'damaged',
  'healed',
  'dying',
  'cleanUp',
  // You used the item the rule is on (a gear ability, a consumable, an item's Use).
  'onUse',
  // Your attack or damage dropped a foe to 0 health.
  'kill',
] as const

export type TriggerEvent = (typeof TRIGGERS)[number]
export type Timing = 'before' | 'after'

/** How often a triggered rule may fire: no limit, or once (or `uses` times) per round, combat, day or floor. */
export const TRIGGER_LIMITS = ['', 'round', 'combat', 'day', 'floor'] as const
export type TriggerLimit = (typeof TRIGGER_LIMITS)[number]

/**
 * Who the other side must be for the rule to fire, by level: anyone, a foe of at least half your level (Soul
 * Collector's killing blow), or at least your level.
 */
export const FOE_LEVELS = ['', 'halfLevel', 'level'] as const

/** Extra settings a triggered rule can carry besides its trigger and timing. */
export type TriggerOptions = { limit?: string; uses?: number; with?: string; foe?: string }

/** Does the other side's level meet the rule's foe setting? An unknown level never holds a rule back. */
export function foeLevelMet(foe: unknown, ownLevel: unknown, otherLevel: unknown) {
  if (foe !== 'halfLevel' && foe !== 'level') return true
  const own = Number(ownLevel)
  const other = Number(otherLevel)
  if (ownLevel === null || ownLevel === undefined || otherLevel === null || otherLevel === undefined || !Number.isFinite(own) || !Number.isFinite(other)) return true
  return other >= (foe === 'halfLevel' ? Math.floor(own / 2) : own)
}

/**
 * Apply Condition's "stack up to": blank (a new copy each time, as before), a number, or RANK (the Rank of the
 * skill or spell the rule is on). 0 when it doesn't stack.
 */
export function stackLimit(value: unknown, rank: unknown) {
  const text = String(value ?? '').trim()
  if (!text) return 0
  if (/^rank$/i.test(text)) return Math.max(0, Math.floor(Number(rank) || 0))
  return Math.max(0, Math.floor(Number(text) || 0))
}

/** The stacks a stacking condition has after `add` more, never above its limit (and at least 1). */
export const nextStacks = (current: unknown, add: unknown, limit: number) =>
  Math.max(1, Math.min(limit > 0 ? limit : Infinity, Math.floor(Number(current) || 0) + Math.max(1, Math.floor(Number(add) || 1))))

/** The trigger groups, for the editor's dropdown. */
export const TRIGGER_GROUPS: { id: string; triggers: TriggerEvent[] }[] = [
  { id: 'roll', triggers: ['rollCritSuccess', 'rollAmazing', 'rollSuccess', 'rollAnySuccess', 'rollFail', 'rollMajorFail', 'rollCritFail', 'rollAnyFail'] },
  { id: 'defense', triggers: ['targeted', 'hitAny', 'hit', 'hitAmazing', 'hitCrit', 'missAny', 'miss', 'missMajor', 'missCrit'] },
  { id: 'other', triggers: ['onUse', 'kill', 'damaged', 'healed', 'dying', 'cleanUp'] },
]

const SUCCESSES: AttackOutcome[] = ['Hit', 'Amazing hit', 'Critical hit']

const ROLL: Record<AttackOutcome, TriggerEvent> = {
  'Critical hit': 'rollCritSuccess',
  'Amazing hit': 'rollAmazing',
  Hit: 'rollSuccess',
  Miss: 'rollFail',
  'Major miss': 'rollMajorFail',
  'Crit miss': 'rollCritFail',
}

const DEFENSE: Record<AttackOutcome, TriggerEvent> = {
  'Critical hit': 'hitCrit',
  'Amazing hit': 'hitAmazing',
  Hit: 'hit',
  Miss: 'miss',
  'Major miss': 'missMajor',
  'Crit miss': 'missCrit',
}

/** The events a roll's outcome sets off for the one who rolled it. */
export function rollEvents(outcome: unknown): TriggerEvent[] {
  const event = ROLL[outcome as AttackOutcome]
  if (!event) return []
  return [event, SUCCESSES.includes(outcome as AttackOutcome) ? 'rollAnySuccess' : 'rollAnyFail']
}

/** The events an attack's outcome sets off for its target. */
export function defenseEvents(outcome: unknown): TriggerEvent[] {
  const event = DEFENSE[outcome as AttackOutcome]
  if (!event) return []
  return ['targeted', event, SUCCESSES.includes(outcome as AttackOutcome) ? 'hitAny' : 'missAny']
}

/** A damage card's tier stands for the attack result that rolled it. */
export const TIER_OUTCOME: Record<string, AttackOutcome> = { normal: 'Hit', amazing: 'Amazing hit', critical: 'Critical hit' }

/** Triggered rules an actor carries (collected by the change handler). */
export type TriggerEntry = {
  when: string
  timing: Timing
  change: { key: string; type: string; value: unknown }
  source: string
  effectId: string
  itemId: string
  itemName: string
  itemType: string
  index: number
  /** Fires at most `uses` times per `limit` (TRIGGER_LIMITS). */
  limit?: string
  uses?: number
  /** Only for attacks made with these skills, spells or weapons (comma-separated; "Weapon" is any weapon). */
  with?: string
  /** Only when the other side's level is high enough (FOE_LEVELS). */
  foe?: string
}

/** Item types whose rolls are their own: their roll triggers only count for rolls made with them. */
const ROLLING_ITEMS = ['weapon', 'skill', 'spell', 'consumable', 'ammunition']

/**
 * The entries that fire for these events. `afterPhase` says the event has a second moment (damage applied
 * after a hit): then "before" entries fire at the roll and "after" entries when the damage lands. Without
 * one, both fire now.
 */
export function matchTriggers(
  entries: TriggerEntry[],
  events: string[],
  context: { timing: Timing; afterPhase: boolean; sources?: string[]; levels?: { own?: number | null; other?: number | null } },
) {
  const sources = (context.sources ?? []).map((name) => String(name).trim().toLowerCase())
  return entries.filter((entry) => {
    if (!events.includes(entry.when)) return false
    if (context.afterPhase && (entry.timing || 'before') !== context.timing) return false
    // "When you kill a foe with a Pugilism attack": only attacks made with what the rule names.
    const wanted = splitNames(entry.with)
    if (wanted.length && !wanted.some((name) => sources.includes(name))) return false
    // "A foe of at least half your level": the other side's level against yours.
    if (entry.foe && !foeLevelMet(entry.foe, context.levels?.own, context.levels?.other)) return false
    // A sword's "on an Amazing Success" is about the sword's attacks, not every check its wielder makes.
    if (entry.when.startsWith('roll') && ROLLING_ITEMS.includes(entry.itemType)) return sources.includes(entry.itemName.trim().toLowerCase())
    // An item's "On use" rule is about using that item, not anything else its owner uses.
    if (entry.when === 'onUse' && entry.itemName) return sources.includes(entry.itemName.trim().toLowerCase())
    return true
  })
}

const splitNames = (value: unknown) =>
  String(value ?? '')
    .split(/[,;]/)
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)

/**
 * The period a limited rule's uses are counted in: the combat (and round), the in-game day, or the floor.
 * Null when the period does not exist now (a per-combat rule outside combat has no limit to count against).
 */
export function limitPeriod(limit: unknown, now: { combatId?: string | null; round?: number; worldTime?: number; floor?: unknown }): string | null {
  switch (limit) {
    case 'round':
      return now.combatId ? `${now.combatId}:${Math.floor(Number(now.round) || 0)}` : null
    case 'combat':
      return now.combatId ? String(now.combatId) : null
    case 'day':
      return `day:${Math.floor((Number(now.worldTime) || 0) / 86400)}`
    case 'floor':
      return `floor:${String(now.floor ?? '').trim()}`
    default:
      return null
  }
}

/** Uses left in this period, and the record to store once one is spent. `record` is `{ period, used }`. */
export function spendUse(record: { period?: string; used?: number } | undefined, period: string | null, uses: unknown = 1) {
  const allowed = Math.max(1, Math.floor(Number(uses) || 1))
  if (period === null) return { allowed: true, record }
  const used = record?.period === period ? Math.max(0, Math.floor(Number(record.used) || 0)) : 0
  if (used >= allowed) return { allowed: false, record }
  return { allowed: true, record: { period, used: used + 1 } }
}

/** Read a change as a triggered rule, or null when it always applies. */
export function unwrapTriggered(change: { type: string; value: unknown }) {
  if (change?.type !== TRIGGERED_TYPE) return null
  let data: any = {}
  try {
    data = typeof change.value === 'string' ? JSON.parse(change.value) : (change.value ?? {})
  } catch {
    data = {}
  }
  const inner = data.change && typeof data.change === 'object' ? data.change : { key: '', type: 'add', value: '' }
  return {
    when: String(data.when || 'rollAmazing'),
    timing: (data.timing === 'after' ? 'after' : 'before') as Timing,
    limit: (TRIGGER_LIMITS as readonly string[]).includes(data.limit) ? String(data.limit) : '',
    uses: Math.max(1, Math.floor(Number(data.uses) || 1)),
    with: String(data.with ?? '').trim(),
    foe: (FOE_LEVELS as readonly string[]).includes(data.foe) ? String(data.foe) : '',
    change: { key: String(inner.key ?? ''), type: String(inner.type ?? 'add'), value: inner.value ?? '' },
  }
}

/** Wrap a rule's change so it waits for a trigger, optionally limited (once per combat) or narrowed to some attacks. */
export function wrapTriggered(change: { key: string; type: string; value: unknown }, when: string, timing: Timing = 'before', options: TriggerOptions = {}) {
  const extra: Record<string, unknown> = {}
  if (options.limit && (TRIGGER_LIMITS as readonly string[]).includes(options.limit)) {
    extra.limit = options.limit
    if (Math.floor(Number(options.uses) || 1) > 1) extra.uses = Math.floor(Number(options.uses))
  }
  if (String(options.with ?? '').trim()) extra.with = String(options.with).trim()
  if (options.foe && (FOE_LEVELS as readonly string[]).includes(options.foe)) extra.foe = options.foe
  return {
    key: change.key,
    type: TRIGGERED_TYPE,
    value: JSON.stringify({ when, timing, ...extra, change: { key: change.key, type: change.type, value: change.value } }),
    phase: 'initial',
  }
}
