/** Pure rules for the Mana Recovery house rule (settings/mana.ts). */
import type { AttackOutcome } from './core.ts'

/** Percent of max mana, rounded down. Integer maths, so float drift (0.1 * 30) can't drop a point. */
const pctOf = (max: number, pct: number) => Math.floor((Math.max(0, Number(max) || 0) * pct) / 100)

/** Calm Hour: 20% of max mana, rounded down, minimum 5. */
export const calmHourMana = (max: number) => Math.max(5, pctOf(max, 20))

/** Combat Recovery at Clean Up, for a crawler who cast no spell this round: half the floor number, rounded up. */
export const combatRecoveryMana = (floor: number) => Math.ceil(Math.max(0, Number(floor) || 0) / 2)

export type MeditationTier = 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure'
const MEDITATION_PCT: Record<MeditationTier, number> = { criticalSuccess: 20, success: 10, failure: 5, criticalFailure: 0 }

/** The house rule names four results: Amazing Success counts as a Success and Major Fail as a Failure. */
export function meditationTier(outcome: AttackOutcome): MeditationTier {
  if (outcome === 'Critical hit') return 'criticalSuccess'
  if (outcome === 'Hit' || outcome === 'Amazing hit') return 'success'
  if (outcome === 'Crit miss') return 'criticalFailure'
  return 'failure'
}

/** Mana a Meditation result recovers, before capping at max mana. */
export const meditationMana = (tier: MeditationTier, max: number) => pctOf(max, MEDITATION_PCT[tier])

/** Meditation takes 10 minutes. */
export const MEDITATION_SECONDS = 600

/** A crawler may benefit from Meditation once per hour. */
export const canMeditate = (meditations: number[], now: number) => !meditations.some((time) => now - time < 3600)

/**
 * Calm Hours in an hourly recovery that ended at `now`: the hours spent, less one for each Meditation not yet counted
 * whose 10 minutes overlap them. Meditation times are when it began, so one that moved the clock on (ending where the
 * recovery starts), one that didn't (beginning there) and one at `now` in a recovery that skips time all count.
 */
export function calmHours(hours: number, meditations: number[], now: number) {
  const start = now - hours * 3600
  const used = meditations.filter((time) => time + MEDITATION_SECONDS >= start && time <= now).length
  return Math.max(0, hours - used)
}

/** Meditation times worth keeping on the actor: the last day's. */
export const recentMeditations = (meditations: number[], now: number) => meditations.filter((time) => now - time < 86400)
