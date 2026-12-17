/**
 * Pets, mounts and minions (Pets, Mounts & Minions rules): the numbers that follow from a follower's size, level and
 * floor, taming and guiding outcomes, and rank-scaled durations. Pure module, so tests import it directly.
 */

/** The largest number of Health Bar slots a pet grows to. */
export const PET_MAX_SLOTS = 10
/** Pets level twice per crawler level until this level, then once. */
export const PET_MATURE_LEVEL = 15
/** Stat points a pet gains per level. */
export const PET_STAT_POINTS = 3
/** A new pet's stats (STR 2, INT 1, CON 2, DEX 2, CHA 1), Evade +1, Move 20 and a 10ft Step. */
export const PET_START = { stats: { str: 2, int: 1, con: 2, dex: 2, cha: 1 }, evade: '1', move: 20, step: 10 } as const
/** A bought mount: Move 30 and a 10ft Step. */
export const MOUNT_START = { move: 30, step: 10 } as const

const whole = (value: unknown) => (Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0)

/** A creature's size value (1 Tiny … 8 Gargantuan); blank or unreadable counts as 4 (Medium). */
export const sizeValue = (size: unknown) => Math.min(8, Math.max(1, whole(size) || 4))

/** A pet's Health Bar slots: its size at level 1, one more each level, at most 10. */
export const petHealthSlots = (size: unknown, level: unknown) => Math.min(PET_MAX_SLOTS, sizeValue(size) + Math.max(0, whole(level) - 1))

/** A mount's Health Bar slots: its size, and that's all it gets (mounts don't level). */
export const mountHealthSlots = (size: unknown) => sizeValue(size)

/** The pet's level after its crawler levels up: two levels at a time until level 15, then one. */
export function petLevelAfterCrawlerLevel(level: unknown) {
  const current = Math.max(1, whole(level))
  return current < PET_MATURE_LEVEL ? Math.min(PET_MATURE_LEVEL, current + 2) : current + 1
}

/** The pet's level after its crawler gains several levels at once (a 1d2 from grinding, a Boss award): one step each. */
export function petLevelAfterCrawlerLevels(level: unknown, gained: unknown) {
  let current = Math.max(1, whole(level))
  for (let step = 0; step < whole(gained); step++) current = petLevelAfterCrawlerLevel(current)
  return current
}

/** Stat points waiting to be placed: 3 for each level gained since the last time they were placed. */
export const petPendingStatPoints = (level: unknown, allocatedThrough: unknown) => PET_STAT_POINTS * Math.max(0, whole(level) - Math.max(1, whole(allocatedThrough)))

/**
 * The pet sheet's stat point button: shown while points wait, and usable from Floor 3 as a crawler's are (the pet's
 * floor is its crawler's). Before then it shows the waiting points, disabled.
 */
export const petStatButton = (level: unknown, allocatedThrough: unknown, floor: unknown) => {
  const points = petPendingStatPoints(level, allocatedThrough)
  return points ? { points, ready: whole(floor) >= 3 } : null
}

/** Stats a pet's points may go into: anything but Intelligence. */
export const PET_STAT_KEYS = ['str', 'con', 'dex', 'cha'] as const

/**
 * A pet's or minion's skill and spell Rank: the floor number, even at level 1. Grinding, training and potions don't
 * raise it; a GM's override still wins.
 */
export const followerRank = (floor: unknown, override?: number | null) => (override === null || override === undefined ? whole(floor) : whole(override))

/** Does this actor's skills and spells use the floor for their Rank? Pets, mounts and minions (not raised mobs). */
export const ranksFollowFloor = (actor: { type?: string } | null | undefined) => actor?.type === 'companion' || actor?.type === 'minion'

/* Taming ------------------------------------------------------------------------------------------------------- */

export const ATTITUDES = ['hostile', 'calm', 'friendly', 'bonded'] as const
export type Attitude = (typeof ATTITUDES)[number]

/** Outcome tiers, worst to best, as rules/core.ts names them. */
const TIERS = ['criticalFail', 'majorFail', 'fail', 'success', 'amazing', 'critical'] as const
export type Tier = (typeof TIERS)[number]
const tierRank = (tier: string) => TIERS.indexOf(tier as Tier)

/** A roll's outcome (rules/core.ts attackOutcome) as a tier. */
export const tierOf = (outcome: string | null | undefined): Tier =>
  (({ 'Crit miss': 'criticalFail', 'Major miss': 'majorFail', Miss: 'fail', Hit: 'success', 'Amazing hit': 'amazing', 'Critical hit': 'critical' }) as Record<string, Tier>)[String(outcome)] ?? 'fail'

/** What it takes to move an animal one step up: Hostile→Calm and Friendly→Bonded need an Amazing Success. */
export function tameStep(attitude: string): { next: Attitude; needs: 'success' | 'amazing' } | null {
  switch (attitude) {
    case 'hostile':
      return { next: 'calm', needs: 'amazing' }
    case 'calm':
      return { next: 'friendly', needs: 'success' }
    case 'friendly':
      return { next: 'bonded', needs: 'amazing' }
    default:
      return null
  }
}

/** The Int-Opposed difficulty to tame or guide an animal: 10 + its INT modifier + the floor. */
export const animalDifficulty = (intMod: unknown, floor: unknown) => 10 + Math.floor(Number(intMod) || 0) + whole(floor)

/**
 * What a taming check does: moves the animal up a step, nothing, a week's lockout (Major Fail), or Hostile and it
 * attacks (Critical Fail, with the lockout).
 */
export function tameResult(attitude: string, tier: string): { attitude: string; outcome: 'up' | 'none' | 'lockout' | 'attacks' } {
  const step = tameStep(attitude)
  if (tier === 'criticalFail') return { attitude: 'hostile', outcome: 'attacks' }
  if (tier === 'majorFail') return { attitude, outcome: 'lockout' }
  if (step && tierRank(tier) >= tierRank(step.needs)) return { attitude: step.next, outcome: 'up' }
  return { attitude, outcome: 'none' }
}

/** Guiding a pet into a fight: it fights, you control both its Actions, it stays out, or it runs and hides. */
export function guideResult(tier: string): 'fights' | 'frothing' | 'staysOut' | 'hides' {
  const rank = tierRank(tier)
  if (rank >= tierRank('amazing')) return 'frothing'
  if (rank >= tierRank('success')) return 'fights'
  if (rank >= tierRank('fail')) return 'staysOut'
  return 'hides'
}

/** Actions per combat round: two for a pet (Evade, Move or Attack, one attack a round), one for a mount. */
export const followerActions = (kind: string) => (kind === 'pet' ? 2 : kind === 'mount' ? 1 : null)

/* Riding ------------------------------------------------------------------------------------------------------- */

/** A mount must be at least one size class larger than its rider. */
export const canCarry = (mountSize: unknown, riderSize: unknown) => sizeValue(mountSize) > sizeValue(riderSize)

/* Regeneration (a level 15 benefit) ------------------------------------------------------------------------------ */

/** After a death: back with +25% stats (each death stacks), and every fifth death it reverts to a level 1 pet. */
export function regenerationAfterDeath(deaths: unknown) {
  const count = whole(deaths) + 1
  return { deaths: count, revert: count % 5 === 0 }
}
