import { learnsUntrainedOn } from './upkeep.ts'
/**
 * The Catcher skill's Rank upgrades on a caught attack: +5 DR at Rank 5, another +5 at Rank 10 and at Rank 15, and
 * from Rank 15 the attack's Debuffs don't land on the catcher.
 */
export function catcherDr(rank: unknown) {
  const whole = Math.max(0, Math.floor(Number(rank) || 0))
  return Math.min(15, Math.floor(whole / 5) * 5)
}

export const catcherIgnoresDebuffs = (rank: unknown) => Math.floor(Number(rank) || 0) >= 15

/**
 * A crawler trying Taunt or Catcher without the skill gets it at Rank 0, marked, on the tutorial floors, where any
 * untrained skill can be learned at upkeep (rules/upkeep.ts).
 */
export const triesSkillOn = (floor: unknown) => learnsUntrainedOn(floor)

/** The Taunt check's grade: a Success takes one attack, an Amazing two, a Critical three (0 on a fail). */
export function tauntedAttackCount(outcome: unknown) {
  return ({ Hit: 1, 'Amazing hit': 2, 'Critical hit': 3 } as Record<string, number>)[String(outcome)] ?? 0
}

/** Taunt at Rank 5: a free Evade against each Taunted attack (a failed one may be Evaded again with the Action). */
export const tauntFreeEvade = (rank: unknown) => Math.floor(Number(rank) || 0) >= 5

/** Taunt at Rank 15: those free Evades roll with Advantage. */
export const tauntEvadeAdvantage = (rank: unknown) => Math.floor(Number(rank) || 0) >= 15

/** How far Taunt reaches: 30 feet, 60 from Rank 10. */
export const tauntRangeFeet = (rank: unknown) => (Math.floor(Number(rank) || 0) >= 10 ? 60 : 30)

/** Dodge is marked for advancement on each Evade until its Rank 5 (after that it rises only by magic or training). */
export const dodgeMarksOnEvade = (baseRank: unknown) => Math.floor(Number(baseRank) || 0) < 5

/** Dodge at Rank 15: Evade in combat without spending an Action. */
export const dodgeFreeEvade = (rank: unknown) => Math.floor(Number(rank) || 0) >= 15
