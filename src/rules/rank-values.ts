/**
 * Values set per Rank tier, the way an item's Rank upgrades work: the base value, replaced from Rank 5, 10 and 15 by
 * that row's value when it has one. A value can use RANK (or @rank) as a damage formula does: "RANK", "RANK*2".
 * Pure, so tests can import it.
 */

export type RankTiers = { base?: unknown; rank5?: unknown; rank10?: unknown; rank15?: unknown }

const filled = (value: unknown) => String(value ?? '').trim()

/** The value for this Rank: the highest Rank upgrade reached that has one, else the base. */
export function tierValue(rank: number, tiers: RankTiers): string {
  return (rank >= 15 && filled(tiers.rank15)) || (rank >= 10 && filled(tiers.rank10)) || (rank >= 5 && filled(tiers.rank5)) || filled(tiers.base)
}

/** A whole number from a value at this Rank (rounded down), or `fallback` when it is blank or not plain arithmetic. */
export function rankNumber(text: unknown, rank: number, fallback = 0): number {
  const expression = filled(text)
    .replace(/@rank\b/gi, String(rank))
    .replace(/\bRANK\b/gi, String(rank))
    .replace(/[×x]/gi, '*')
    .replace(/%/g, '')
    .trim()
  // Plain arithmetic only: numbers, + - * / and parentheses.
  if (!expression || !/^[\d\s+\-*/().]+$/.test(expression)) return fallback
  try {
    const value = Number(Function(`"use strict"; return (${expression})`)())
    return Number.isFinite(value) ? Math.floor(value) : fallback
  } catch {
    return fallback
  }
}

/**
 * Step text from 0.9.8.43 ("1: 10, 5: 20, 10: 40") as Rank tiers, for migrating it; null when the text isn't steps.
 * A step below Rank 5 is the base; a step at another Rank goes to the tier it falls in.
 */
export function stepsToTiers(text: unknown): { base: string; rank5: string; rank10: string; rank15: string } | null {
  const source = filled(text)
  if (!/^\d+\s*:/.test(source)) return null
  const tiers = { base: '', rank5: '', rank10: '', rank15: '' }
  for (const part of source.split(/[,;\n]+/)) {
    const step = /^\s*(\d+)\s*:\s*(.+?)\s*$/.exec(part)
    if (!step) return null
    const rank = Number(step[1])
    tiers[rank >= 15 ? 'rank15' : rank >= 10 ? 'rank10' : rank >= 5 ? 'rank5' : 'base'] = step[2]
  }
  return tiers
}

/** The damage types for a Rank: a Rank 15, 10 or 5 upgrade's (the highest reached that lists any), else the base ones. */
export function damageTypesAtRank(base: readonly string[], upgrades: Record<string, any>, rank: number): string[] {
  for (const [at, key] of [[15, 'rank15DamageTypes'], [10, 'rank10DamageTypes'], [5, 'rank5DamageTypes']] as const) {
    const types = upgrades?.[key]
    if (rank >= at && Array.isArray(types) && types.length) return [...types]
  }
  return [...(base ?? [])]
}

/**
 * A skill's or spell's Rank-gated effect: on from Rank `from` (Required Rank) and until Rank `until` (Until Rank), so
 * Noggin Nocker's Health Bar slot cost stops at Rank 5. Blank (null) leaves that end open.
 */
export function inRankWindow(rank: number, from: number | null | undefined, until: number | null | undefined) {
  if (from !== null && from !== undefined && rank < from) return false
  if (until !== null && until !== undefined && rank >= until) return false
  return true
}

/**
 * A skill's or spell's range with `feet` more (a Range rule): "60 ft" becomes "90 ft", "60 ft / 120 ft" "90 ft / 120 ft".
 * Only a range that starts with a distance grows: Melee, Touch, Self, Sight and blank stay as they are. Never below 0.
 */
export function extendRange(range: unknown, feet: number): string {
  const text = filled(range)
  const add = Math.floor(Number(feet) || 0)
  if (!add) return text
  return text.replace(/^(\d+)(?=\s*(?:ft\b|ft\.|feet\b|foot\b|'|$))/i, (distance) => String(Math.max(0, Number(distance) + add)))
}

/** The feet a Range rule adds to this skill or spell: its own name's, plus All's. */
export function rangeBonus(bonuses: Record<string, number> | undefined, name: unknown): number {
  const key = filled(name).toLowerCase()
  return Math.floor((Number(bonuses?.[key]) || 0) + (key === 'all' ? 0 : Number(bonuses?.all) || 0))
}

/** A skill's or spell's range at this Rank: its Rank upgrades' (else its own), lengthened by the Range rules for it. */
export function rangeAt(system: any, rank: number, bonuses: Record<string, number> | undefined, name: unknown): string {
  const up = system?.upgrades ?? {}
  return extendRange(tierValue(rank, { base: system?.range, rank5: up.rank5Range, rank10: up.rank10Range, rank15: up.rank15Range }), rangeBonus(bonuses, name))
}
