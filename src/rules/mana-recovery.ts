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
 * Calm Hours in an Hourly Recovery someone pressed, ending at `end`: the hours spent, less one for each Meditation in
 * them or less than an hour before they began. A Meditation is that hour's mana, however soon after it the recovery
 * is pressed and whether or not the GM skipped its 10 minutes. Meditations before `countedThrough` were already
 * counted by an earlier recovery. Each recovery covers its time up to, not including, its end: a Meditation at that
 * very moment comes after it.
 */
export function pressedCalmHours(hours: number, meditations: number[], end: number, countedThrough = -Infinity) {
  const start = end - hours * 3600
  const used = meditations.filter((time) => time >= countedThrough && time > start - 3600 && time < end).length
  return Math.max(0, hours - used)
}

/**
 * Calm Hours in calm hours the clock ran through (apps/calm-hours.ts): `due` whole hours from `start`, of which the
 * GM allowed `allowed`. Each Meditation in them takes an hour's mana; the GM's denied hours go to those first.
 */
export function clockCalmHours(due: number, allowed: number, meditations: number[], start: number, countedThrough = -Infinity) {
  const end = start + due * 3600
  const used = meditations.filter((time) => time >= countedThrough && time >= start && time < end).length
  return Math.max(0, Math.min(allowed, due - used))
}

/** Whole calm hours since `since`, the last time the clock started counting calm time for a crawler. */
export const calmHoursDue = (since: number, now: number) => (now > since ? Math.floor((now - since) / 3600) : 0)

/** Meditation times worth keeping on the actor: the last day's. */
export const recentMeditations = (meditations: number[], now: number) => meditations.filter((time) => now - time < 86400)
