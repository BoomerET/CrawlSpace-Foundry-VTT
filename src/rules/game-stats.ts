/**
 * Gameplay stats: numbers kept quietly on each crawler, pet, mount and minion (`flags.crawlspace.stats`), shown on
 * the sheet's Stats tab and read by macros through `game.crawlspace.stats`. Pure module: the counting rules. The
 * writes (one debounced update per actor, through the active GM) are in effects/game-stats.ts.
 *
 * Every count is a whole number at a dot path under the stats flag (`checks.amazing`, `kills.blows`, `uses.<item id>`),
 * so a change is a delta of paths to amounts, and undoing one is the opposite delta.
 */
import type { AttackOutcome } from './core.ts'

/** Actor types that keep stats: crawlers and their followers (pets, mounts, minions). Mobs and NPCs don't. */
export const STAT_ACTOR_TYPES = ['crawler', 'companion', 'minion'] as const

export const tracksStats = (type: unknown) => (STAT_ACTOR_TYPES as readonly unknown[]).includes(type)

/** Outcome tiers, worst first, as the system grades checks, attacks and defenses (rules/core.ts attackOutcome). */
export const TIERS = ['critFail', 'majorFail', 'fail', 'success', 'amazing', 'crit'] as const
export type Tier = (typeof TIERS)[number]

const TIER_OF: Record<AttackOutcome, Tier> = {
  'Crit miss': 'critFail',
  'Major miss': 'majorFail',
  Miss: 'fail',
  Hit: 'success',
  'Amazing hit': 'amazing',
  'Critical hit': 'crit',
}

/** A graded outcome's tier, or null for anything else (no Difficulty, a PvP roll still waiting). */
export const tierOf = (outcome: unknown): Tier | null => (typeof outcome === 'string' && outcome in TIER_OF ? TIER_OF[outcome as AttackOutcome] : null)

/** Rolls graded by tier: checks (skills, spells, stats), attacks, and defenses (Evade, Shield Block, Blade Clap). */
export const ROLL_GROUPS = ['checks', 'attacks', 'defenses'] as const
export type RollGroup = (typeof ROLL_GROUPS)[number]

/** Answers to a declared attack, and the ways to take one for someone else. */
export const ANSWERS = ['evade', 'block', 'clap', 'tank', 'catch', 'taunt', 'intervene'] as const

/** The plain counters, in the order the Stats tab lists them. */
export const COUNTERS = [
  'encounters',
  'kills.mobs',
  'kills.blows',
  'damage.dealt',
  'damage.taken',
  'healing.done',
  'healing.received',
  'downed',
  'deaths',
  'potions',
  'scrolls',
  'lootBoxes',
  'gold',
] as const

export type StatsDelta = Record<string, number>
export type Stats = Record<string, any>

const whole = (value: unknown) => Math.floor(Number(value)) || 0

/** A key that is safe as one path segment (item ids already are; anything else loses its dots). */
export const statKey = (value: unknown) => String(value ?? '').replace(/[.\s]/g, '-')

/** Two deltas added together, dropping paths that cancel out. */
export function addDelta(a: StatsDelta = {}, b: StatsDelta = {}): StatsDelta {
  const sum: StatsDelta = { ...a }
  for (const [path, amount] of Object.entries(b)) {
    const next = whole(sum[path]) + whole(amount)
    if (next) sum[path] = next
    else delete sum[path]
  }
  return sum
}

export const emptyDelta = (delta: StatsDelta | null | undefined) => !delta || !Object.values(delta).some((amount) => whole(amount))

const valueAt = (stats: Stats | undefined, path: string) => path.split('.').reduce<any>((node, key) => (node && typeof node === 'object' ? node[key] : undefined), stats)

/**
 * The actor update that adds a delta to the stats it has now: each changed count, never below 0, and any text to set
 * beside them (an item's name by its use count).
 */
export function statsUpdate(current: Stats | undefined, delta: StatsDelta | Stats = {}, set: Record<string, string> = {}, root = 'flags.crawlspace.stats') {
  const update: Record<string, unknown> = {}
  // Flattened first: a delta saved in a document (a card's Undo) comes back nested.
  for (const [path, amount] of Object.entries(flatCounts(delta))) {
    if (!whole(amount)) continue
    update[`${root}.${path}`] = Math.max(0, whole(valueAt(current, path)) + whole(amount))
  }
  for (const [path, text] of Object.entries(set)) if (valueAt(current, path) !== text) update[`${root}.${path}`] = String(text)
  return update
}

/** Every count in a stats object, by dot path (text such as item names is left out). */
export function flatCounts(stats: Stats | undefined, prefix = '', out: StatsDelta = {}): StatsDelta {
  for (const [key, value] of Object.entries(stats ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) flatCounts(value, path, out)
    else if (typeof value === 'number' && Number.isFinite(value)) out[path] = value
  }
  return out
}

/** What changed between two stats objects, as a delta (after − before). Undo adds the opposite. */
export function statsDiff(before: Stats | undefined, after: Stats | undefined): StatsDelta {
  const a = flatCounts(before)
  const b = flatCounts(after)
  const delta: StatsDelta = {}
  for (const path of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const change = whole(b[path]) - whole(a[path])
    if (change) delta[path] = change
  }
  return delta
}

export const negate = (delta: StatsDelta): StatsDelta => Object.fromEntries(Object.entries(delta).map(([path, amount]) => [path, -whole(amount)]))

/* ------------------------------------------------------------------ */
/*  Rolls                                                              */
/* ------------------------------------------------------------------ */

const ORDER: AttackOutcome[] = ['Crit miss', 'Major miss', 'Miss', 'Hit', 'Amazing hit', 'Critical hit']
const known = (outcomes: unknown[]) => outcomes.filter((outcome): outcome is AttackOutcome => ORDER.includes(outcome as AttackOutcome))

/**
 * A check's one result: its own outcome against a Difficulty, else (a Stat-Opposed check) a natural 1's Critical Fail
 * or the worst of its targets' results, as the check card grades it. Null when nothing graded it.
 */
export function checkOutcome(check: { outcome?: unknown; natural?: number; grades?: unknown[] }): AttackOutcome | null {
  if (ORDER.includes(check.outcome as AttackOutcome)) return check.outcome as AttackOutcome
  if (check.natural === 1) return 'Crit miss'
  const grades = known(check.grades ?? [])
  return grades.length ? grades.reduce((worst, outcome) => (ORDER.indexOf(outcome) < ORDER.indexOf(worst) ? outcome : worst)) : null
}

/**
 * An attack's one result, however many targets it rolled against: a natural 1 or 20 is the Critical Fail or Hit,
 * otherwise the best result among its targets. Null with no target to grade it.
 */
export function attackRollOutcome(attack: { natural?: number; outcomes?: unknown[] }): AttackOutcome | null {
  if (attack.natural === 1) return 'Crit miss'
  if (attack.natural === 20) return 'Critical hit'
  const outcomes = known(attack.outcomes ?? [])
  return outcomes.length ? outcomes.reduce((best, outcome) => (ORDER.indexOf(outcome) > ORDER.indexOf(best) ? outcome : best)) : null
}

/** One graded roll in a group: +1 to its tier. */
export function rollDelta(group: RollGroup, outcome: unknown): StatsDelta {
  const tier = tierOf(outcome)
  return tier ? { [`${group}.${tier}`]: 1 } : {}
}

/** An AI Favor reroll: the first result is taken back and the new one counts, so the roll counts once. */
export const rerollDelta = (group: RollGroup, before: unknown, after: unknown): StatsDelta => addDelta(negate(rollDelta(group, before)), rollDelta(group, after))

/* ------------------------------------------------------------------ */
/*  Kills                                                              */
/* ------------------------------------------------------------------ */

/**
 * A killing blow: +1 for the crawler credited with the kill (the attacker, or the master of an attacking pet, mount
 * or minion), and +1 for that follower too when it struck the blow. By actor UUID.
 */
export function killingBlowCredit(killerUuid: string | null | undefined, attacker: { uuid?: string; type?: string } | null | undefined): string[] {
  if (!killerUuid) return []
  const uuids = [killerUuid]
  if (attacker?.uuid && attacker.uuid !== killerUuid && tracksStats(attacker.type)) uuids.push(attacker.uuid)
  return uuids
}

export type EncounterEntry = { side: 'crawler' | 'mob'; uuid?: string; type?: string; dead: boolean }

/**
 * The end of an encounter: every crawler (and pet, mount or minion) that fought in it gets one encounter and a mob
 * kill for every mob that died in it, whoever killed it. Each actor counts once, however many combatants it has.
 */
export function encounterCredit(entries: EncounterEntry[]): Record<string, StatsDelta> {
  const mobs = entries.filter((entry) => entry.side === 'mob' && entry.dead).length
  const credit: Record<string, StatsDelta> = {}
  for (const entry of entries) {
    if (entry.side !== 'crawler' || !entry.uuid || !tracksStats(entry.type) || credit[entry.uuid]) continue
    credit[entry.uuid] = mobs ? { encounters: 1, 'kills.mobs': mobs } : { encounters: 1 }
  }
  return credit
}

/* ------------------------------------------------------------------ */
/*  Health, gold and floors (counted inside the actor's own update)     */
/* ------------------------------------------------------------------ */

/**
 * A crawler's health changing: Dying when it drops onto its last slot from above (rules/core.ts dyingAfterHealthChange),
 * dead when it reaches 0 from above it. Health is in points, 10 a slot.
 */
export function crawlerHealthDelta(previous: number, next: number): StatsDelta {
  const delta: StatsDelta = {}
  if (previous > 10 && next === 10) delta.downed = 1
  if (previous > 0 && next <= 0) delta.deaths = 1
  return delta
}

/** A pet's, mount's or minion's slots lost changing: dead when its health (slots left) reaches 0 from above it. */
export function followerHealthDelta(healthBefore: number, lostBefore: number, lostAfter: number): StatsDelta {
  const after = healthBefore - (lostAfter - lostBefore)
  return healthBefore > 0 && after <= 0 ? { deaths: 1 } : {}
}

/** Gold gained: any rise in the crawler's gold (loot, boxes, sales, gifts). Spending doesn't take it back. */
export const goldDelta = (before: unknown, after: unknown): StatsDelta => {
  const gained = whole(after) - whole(before)
  return gained > 0 ? { gold: gained } : {}
}

/** The deepest floor reached: the highest the crawler's floor has been since stats began, or its floor now. */
export const deepestFloor = (stats: Stats | undefined, floor: unknown) => Math.max(whole(stats?.deepestFloor), whole(floor))

/* ------------------------------------------------------------------ */
/*  The Stats tab                                                      */
/* ------------------------------------------------------------------ */

export type UseRow = { id: string; name: string; type: string; count: number; owned: boolean }

/** Skill and spell uses, most used first, then by name. Items no longer owned keep the name they were last used by. */
export function useRows(stats: Stats | undefined, items: { id: string; name: string; type: string }[] = []): UseRow[] {
  const owned = new Map(items.map((item) => [item.id, item]))
  return Object.entries(stats?.uses ?? {})
    .map(([id, count]) => {
      const item = owned.get(id)
      return { id, name: item?.name ?? String(stats?.names?.[id] ?? id), type: item?.type ?? String(stats?.types?.[id] ?? ''), count: whole(count), owned: !!item }
    })
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/** A count to show, 0 when it hasn't happened yet. */
export const statCount = (stats: Stats | undefined, path: string) => Math.max(0, whole(valueAt(stats, path)))

/** The numbers a macro reads (`game.crawlspace.stats.get`): every count filled in, uses by name. */
export function statsSummary(stats: Stats | undefined, items: { id: string; name: string; type: string }[] = [], floor?: unknown) {
  const count = (path: string) => statCount(stats, path)
  const tiers = (group: RollGroup) => Object.fromEntries(TIERS.map((tier) => [tier, count(`${group}.${tier}`)])) as Record<Tier, number>
  return {
    encounters: count('encounters'),
    kills: { mobs: count('kills.mobs'), blows: count('kills.blows') },
    damage: { dealt: count('damage.dealt'), taken: count('damage.taken') },
    healing: { done: count('healing.done'), received: count('healing.received') },
    downed: count('downed'),
    deaths: count('deaths'),
    potions: count('potions'),
    scrolls: count('scrolls'),
    lootBoxes: count('lootBoxes'),
    gold: count('gold'),
    deepestFloor: deepestFloor(stats, floor),
    checks: tiers('checks'),
    attacks: tiers('attacks'),
    defenses: tiers('defenses'),
    answers: Object.fromEntries(ANSWERS.map((answer) => [answer, count(`answers.${answer}`)])) as Record<(typeof ANSWERS)[number], number>,
    uses: useRows(stats, items).map(({ name, type, count }) => ({ name, type, count })),
  }
}
