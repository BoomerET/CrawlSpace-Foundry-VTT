/**
 * Opposed checks. A skill that is "Cha-Opposed" or "Int-Opposed" rolls against its target's Difficulty in that stat:
 * 10 + the target's stat modifier + its floor. The stat opposed needn't be the one the skill rolls with (Taunt rolls
 * CHA against INT). Pure: no Foundry globals.
 */
export type StatKey = 'str' | 'int' | 'con' | 'dex' | 'cha'
const NAMES: Record<string, StatKey> = { str: 'str', int: 'int', con: 'con', dex: 'dex', cha: 'cha' }
const label = (stat: StatKey) => stat.charAt(0).toUpperCase() + stat.slice(1)

/** The opposed check types, as the check type menus list them (config.ts CHECK_TYPES). */
export const OPPOSED_CHECK_TYPES = (Object.keys(NAMES) as StatKey[]).map((stat) => `${label(stat)}-Opposed`)

const STAT = String.raw`(str|int|con|dex|cha)(?:ength|elligence|stitution|terity|risma)?\.?`
/** "Str-Opposed", "STR Opposed", "Strength-Opposed". */
const STAT_OPPOSED = new RegExp(String.raw`\b${STAT}[\s-]*opposed\b`, 'i')
/** "Opposed by INT", "opposed by the target's Charisma". */
const OPPOSED_BY = new RegExp(String.raw`\bopposed by (?:the target's |its |their )?${STAT}\b`, 'i')
/** "Make a single Int-Opposed Spell Check". */
const OPPOSED_CHECK = new RegExp(String.raw`\b${STAT}[\s-]*opposed (?:skill |spell )?check\b`, 'i')

/** Plain text: no tags, and the book's non-breaking hyphens and dashes as plain hyphens. */
const plainText = (text: unknown) =>
  String(text ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[‐-―]/g, '-')

/** The stat a check type opposes, or null (Unopposed, Attack, a plain Opposed check). */
export function opposedStat(checkType: unknown): StatKey | null {
  const match = plainText(checkType).match(STAT_OPPOSED)
  return match ? NAMES[match[1].toLowerCase()] : null
}

/** Every stat a text calls Opposed against, in order, without repeats: "a Cha-Opposed Skill Check", "Opposed by INT". */
export function opposedStatsIn(text: unknown): StatKey[] {
  const found: StatKey[] = []
  const either = new RegExp(`${STAT_OPPOSED.source}|${OPPOSED_BY.source}`, 'gi')
  for (const match of plainText(text).matchAll(either)) {
    const stat = NAMES[(match[1] ?? match[2]).toLowerCase()]
    if (!found.includes(stat)) found.push(stat)
  }
  return found
}

/** The Stat-Opposed Skill or Spell Check a text asks for ("Make a single Int-Opposed Spell Check"), or null. */
export function opposedCheckIn(text: unknown): StatKey | null {
  const match = plainText(text).match(OPPOSED_CHECK)
  return match ? NAMES[match[1].toLowerCase()] : null
}

/**
 * A skill's or spell's check type, with its opposed stat spelled out: "Opposed" (or an "INT-Opposed" in any spelling)
 * becomes "Int-Opposed" when the stat is named, in the type or else the description's first opposed stat.
 * Anything else is left as it is.
 */
export function normalizeCheckType(checkType: unknown, description: unknown = ''): string {
  const type = String(checkType ?? '').trim()
  const stat = opposedStat(type) ?? (/^opposed$/i.test(type) ? (opposedStatsIn(description)[0] ?? null) : null)
  return stat ? `${label(stat)}-Opposed` : type
}

/**
 * The game database files some opposed spells as Attacks for their "Attack" keyword (Turn Undead, Panty Dropper): one
 * with no damage whose text asks for a Stat-Opposed Spell or Skill Check is that opposed check.
 */
export function opposedInsteadOfAttack(checkType: unknown, damageFormula: unknown, description: unknown): string | null {
  if (!/^attack$/i.test(String(checkType ?? '').trim()) || String(damageFormula ?? '').trim()) return null
  const stat = opposedCheckIn(description)
  return stat ? `${label(stat)}-Opposed` : null
}

/** Is this an opposed check of any kind (a stat named or not)? */
export const isOpposed = (checkType: unknown) => /(^|[\s-])opposed$/i.test(String(checkType ?? '').trim())

/** A target's Difficulty against an opposed check: 10 + its stat modifier + its floor. */
export const opposedDifficulty = (statMod: unknown, floor: unknown) => 10 + Math.floor(Number(statMod) || 0) + Math.max(0, Math.floor(Number(floor) || 0))
