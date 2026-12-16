/**
 * Proximity rules for attacks (CRB Attack Modifiers). Pure module; effects/table-aids.ts measures the tokens.
 *   - A Ranged Attack, or a Ranged Spell Attack, made within an enemy's melee reach (5 ft) has Disadvantage. A melee
 *     Attack, a melee-range Spell (Melee, Touch), an area from the caster (a Cone, Line, Burst or Emanation, an aura
 *     on the caster) and a magic melee weapon don't. An area thrown at a point away (a Blast, a Fireball) does.
 *   - Cover only gives Disadvantage to Attacks made beyond melee range: against a target within reach it doesn't count.
 */

/** Melee reach in feet. */
export const MELEE_REACH = 5

/** One of a spell's areas: its shape, whether it is placed at the far end of another, and whether it is an aura. */
export type SpellAreaShape = { type?: string; atEnd?: boolean; aura?: unknown }

/** Words in a Range that mean an area starting at the caster. */
const FROM_CASTER = /\b(cone|line(?! of sight)|burst|emanation|emanates?|aura|radius around|around (?:you|the caster)|self)\b/

/**
 * Is a spell with this Range made at range? "Melee", "Touch" and "Self", a range of 5 ft or less, or none at all
 * (an Attack with no range listed is Melee range) are melee. So is an area that starts at the caster: a Range naming
 * a Cone, Line, Burst or Emanation, or a spell whose area is a cone or line (not placed at the end of another) or an
 * aura on the caster. Anything else (30 ft, Line of Sight, a 20 ft Blast) is at range.
 */
export function spellAtRange(range: unknown, areas: SpellAreaShape[] = []) {
  const text = String(range ?? '').trim().toLowerCase()
  if (!text) return false
  if (/^(melee|touch|self|adjacent)\b/.test(text)) return false
  if (FROM_CASTER.test(text) && !/\bblast\b/.test(text)) return false
  if (areas.some((area) => !area.atEnd && (area.type === 'cone' || area.type === 'ray' || (area.type === 'circle' && !!area.aura)))) return false
  // "30 ft", "5 ft": by its distance.
  const feet = text.match(/^(\d+)\s*(?:ft|feet|foot|')?\b/)
  if (feet) return Number(feet[1]) > MELEE_REACH
  return true
}

/**
 * Is this attack made at range, for the reach and Cover rules? A ranged or thrown weapon (or a bomb), or a spell whose
 * Range is beyond melee. A magic weapon swung in melee is not.
 */
export function attackAtRange(input: { ranged?: boolean; spellRange?: unknown; spell?: boolean; areas?: SpellAreaShape[] }) {
  if (input.ranged) return true
  return !!input.spell && spellAtRange(input.spellRange, input.areas)
}

/**
 * How far apart two tokens are, edge to edge: the centre-to-centre distance less each token's extra half-size beyond
 * one square (a Large token reaches from its edge).
 */
export function edgeDistance(centreDistance: number, sizeA: number, sizeB: number, gridDistance: number) {
  const grid = Number(gridDistance) || MELEE_REACH
  return centreDistance - ((Math.max(1, sizeA) - 1) * grid) / 2 - ((Math.max(1, sizeB) - 1) * grid) / 2
}

/** Within melee reach, edge to edge (with a hair of room for rounding). */
export const withinReach = (edge: number) => edge <= MELEE_REACH + 0.01

/** Does the Cover toggle apply? Only to an attack at range, and not when every target is within melee reach. */
export function coverApplies(atRange: boolean, targetsInReach: boolean[]) {
  if (!atRange) return false
  return !(targetsInReach.length > 0 && targetsInReach.every(Boolean))
}
