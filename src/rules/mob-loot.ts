/**
 * What a dead mob carries besides its inventory: gold by floor and 1d6 Misc. Junk, rolled once when it dies (not
 * again after a heal and a second death). A gold amount the GM set on the sheet stands instead of the gold roll.
 * Each body rolls its own, since each is looted on its own. Pure module.
 */

/** Gold dice per floor: none on Floor 1, then more and bigger dice every floor. Past 18 stays at 18's. */
export const MOB_GOLD_DICE: Readonly<Record<number, string>> = {
  1: '',
  2: '1d6',
  3: '2d4',
  4: '2d6',
  5: '2d8',
  6: '2d10',
  7: '2d12',
  8: '3d10',
  9: '3d12',
  10: '4d10',
  11: '4d12',
  12: '5d10',
  13: '5d12',
  14: '6d10',
  15: '6d12',
  16: '7d12',
  17: '8d12',
  18: '9d12',
}

export const MOB_JUNK_DICE = '1d6'

/** The gold dice for a floor ('' for none). */
export function mobGoldDice(floor: unknown) {
  const value = Math.floor(Number(floor) || 0)
  if (value < 1) return ''
  return MOB_GOLD_DICE[Math.min(18, value)] ?? ''
}

/** Rolls `NdS` with `random` (0 ≤ r < 1); '' or anything else rolls 0. */
export function rollDice(formula: string, random: () => number = Math.random) {
  const match = /^(\d+)d(\d+)$/.exec(String(formula ?? '').trim())
  if (!match) return 0
  const [count, sides] = [Number(match[1]), Number(match[2])]
  let total = 0
  for (let index = 0; index < count; index++) total += Math.min(sides, Math.floor(random() * sides) + 1)
  return total
}

/** The average of `NdS`, rounded down: for the table's escalation check and the wiki. */
export function averageDice(formula: string) {
  const match = /^(\d+)d(\d+)$/.exec(String(formula ?? '').trim())
  return match ? Math.floor((Number(match[1]) * (Number(match[2]) + 1)) / 2) : 0
}

/** The gold the GM set on the sheet, or null when left blank (roll it). */
export const setGold = (value: unknown): number | null =>
  value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Math.max(0, Math.floor(Number(value)))

/** What a mob rolls on its death: nothing if it already rolled; else junk, and gold unless the GM set it. */
export function mobDeathLoot(input: { floor: unknown; gold: unknown; rolled: boolean }, random: () => number = Math.random) {
  if (input.rolled) return null
  const fixed = setGold(input.gold)
  return { gold: fixed ?? rollDice(mobGoldDice(input.floor), random), goldRolled: fixed === null, junk: rollDice(MOB_JUNK_DICE, random) }
}
