/**
 * The marks beside a crawler's name: a white skull per crawler killed, a gold skull per leaderboard crawler
 * killed, a star per boss killed, coloured by the boss's tier (neighborhood bronze up to floor celestial), and a
 * red dagger, tip down, per hunter or tourist killed. Pure module.
 */
export type MarkIcon = 'star' | 'skull' | 'dagger'
export type MarkTier = 'white' | 'bronze' | 'silver' | 'gold' | 'platinum' | 'legendary' | 'celestial' | 'red'
export type KillKey = 'floor' | 'country' | 'province' | 'city' | 'borough' | 'neighborhood' | 'leaderboard' | 'crawlers' | 'hunters'

/** Every kind of kill, most important first: the order the frames and the Kills window list them. */
export const KILL_KINDS: readonly { key: KillKey; icon: MarkIcon; tier: MarkTier }[] = [
  { key: 'floor', icon: 'star', tier: 'celestial' },
  { key: 'country', icon: 'star', tier: 'legendary' },
  { key: 'province', icon: 'star', tier: 'platinum' },
  { key: 'city', icon: 'star', tier: 'gold' },
  { key: 'borough', icon: 'star', tier: 'silver' },
  { key: 'neighborhood', icon: 'star', tier: 'bronze' },
  { key: 'leaderboard', icon: 'skull', tier: 'gold' },
  { key: 'crawlers', icon: 'skull', tier: 'white' },
  { key: 'hunters', icon: 'dagger', tier: 'red' },
]

export type Kills = Partial<Record<KillKey, unknown>>

const count = (value: unknown) => Math.max(0, Math.floor(Number(value)) || 0)

/** The kinds a crawler has earned, most important first, each with its count. */
export function crawlerMarks(kills: Kills | undefined | null) {
  return KILL_KINDS.map((kind) => ({ ...kind, count: count(kills?.[kind.key]) })).filter((mark) => mark.count > 0)
}

/** A count after pressing + (1) or - (-1). */
export const stepKill = (current: unknown, delta: number) => Math.max(0, count(current) + Math.floor(delta))

/** The victim as the kill count sees it: its actor type, a mob's kind, boss tier and flags, and the leaderboard. */
export type KillVictim = {
  type?: string
  system?: { kind?: string; bossTier?: string; crawler?: boolean; outsider?: boolean; master?: string }
  onLeaderboard?: boolean
}

/**
 * Which count a kill adds to: a boss its tier's star, a crawler (or a GM-run crawler on a mob sheet) a skull,
 * gold when it is on the leaderboard, and a hunter or tourist (a mob marked as not a dungeon resident, nobody's
 * pet) a dagger. Anything else counts for nothing.
 */
export function killKindOf(victim: KillVictim | null | undefined): KillKey | null {
  if (!victim) return null
  const system = victim.system ?? {}
  if (victim.type === 'mob' && system.kind === 'boss') {
    const tier = String(system.bossTier ?? '').toLowerCase()
    return KILL_KINDS.some((kind) => kind.key === tier && kind.icon === 'star') ? (tier as KillKey) : 'neighborhood'
  }
  if (victim.type === 'crawler' || (victim.type === 'mob' && system.crawler)) return victim.onLeaderboard ? 'leaderboard' : 'crawlers'
  if (victim.type === 'mob' && system.outsider && !system.master) return 'hunters'
  return null
}

/** A leaderboard row names this crawler: linked to its actor, or by the same name. */
export function onLeaderboard(rows: { name?: string; actorUuid?: string }[] | undefined, victim: { uuid?: string; name?: string }) {
  const name = String(victim.name ?? '').trim().toLowerCase()
  return (rows ?? []).some((row) => (!!row.actorUuid && row.actorUuid === victim.uuid) || (!!name && String(row.name ?? '').trim().toLowerCase() === name))
}

/**
 * Whether a death adds to the killer's count: someone dealt the blow (damage the GM applied by hand credits
 * nobody), it isn't the victim itself, and this victim hasn't already been counted (healed and killed again).
 */
export const creditsKill = (killerUuid: string | null | undefined, victimUuid: string, counted: boolean) => !!killerUuid && killerUuid !== victimUuid && !counted

/**
 * Who a kill is counted for, by actor id: a boss's star goes to the killer and every other crawler in the killer's
 * party (a Solo crawler's party is just themself), each once; a skull or dagger goes to the killer alone.
 */
export function creditedFor(key: KillKey, killerId: string, partyIds: readonly string[] = []) {
  const star = KILL_KINDS.some((kind) => kind.key === key && kind.icon === 'star')
  return star ? [...new Set([killerId, ...partyIds])] : [killerId]
}

/**
 * A crawler on its last slot (Dying) dies later, at Clean Up when its countdown runs out or when the GM sets its
 * health to 0, so the hit that put it there (or the last one while Dying) is remembered on it. Damage with no
 * attacker keeps the one remembered; healing it off its last slot forgets it.
 */
export const lastBlow = (attackerUuid: string | undefined, lastSlot: boolean): Record<string, string> =>
  attackerUuid && lastSlot ? { 'flags.crawlspace.lastBlow': attackerUuid } : {}

/** Kills from before boss tiers: the one boss count becomes neighborhood bosses unless those are already set. */
export function migrateKills<T extends Record<string, unknown>>(kills: T) {
  if (!kills || typeof kills !== 'object' || !('bosses' in kills)) return kills
  const { bosses, ...rest } = kills as Record<string, unknown>
  return (rest.neighborhood === undefined && count(bosses) > 0 ? { ...rest, neighborhood: count(bosses) } : rest) as Omit<T, 'bosses'>
}

/** The players named beside a crawler in its frame, or nothing when that is turned off. */
export const framePlayers = (names: string[], shown: boolean) => (shown ? names.join(', ') : '')
