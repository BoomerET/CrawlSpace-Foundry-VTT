/**
 * The potion limit: over their crawl a crawler may drink at most two skill potions and two stat potions. Earth Hobby
 * Potions never count. A consumable's "Counts toward potion limit" field says which it is; left on Auto, the name
 * decides (effects/potion-limit.ts asks the GM before a third). Pure module.
 */
export const POTION_LIMIT = 2
export const POTION_LIMIT_CHOICES = ['auto', 'none', 'skill', 'stat'] as const
export type PotionLimitChoice = (typeof POTION_LIMIT_CHOICES)[number]
export type PotionLimitKind = 'skill' | 'stat'

const EARTH_HOBBY = /earth\s*hobby/i
const STAT_WORDS = /\b(?:strength|intelligence|constitution|dexterity|charisma|str|int|con|dex|cha)\b/i
const SKILL_NAMES = [
  // "+1 Skill Potion", "Skill Rank Potion +2", "Skill Rank Potion Max", "Max Skill Potion", "Potion of +3 Skill"
  /\bskill\s+(?:rank\s+)?potion\b/i,
  /\bpotion\s+of\s+(?:\+\d+\s+)?(?:maximum\s+)?skill\b/i,
  /\bmaximum\s+skill\s+potion\b/i,
]
// The loot generator's own potions name the skill: "Potion of +2 Lockpicking", "Potion of Maximum Lockpicking".
const NAMED_RANK_POTION = /^potion\s+of\s+(?:\+\d+|maximum)\s+(.+)$/i

/** What the name alone says: a skill or stat potion, or neither. */
export function potionKindFromName(name: string): PotionLimitKind | null {
  const text = String(name ?? '').trim()
  if (!text || EARTH_HOBBY.test(text)) return null
  if (SKILL_NAMES.some((pattern) => pattern.test(text))) return 'skill'
  const named = NAMED_RANK_POTION.exec(text)
  if (named) return STAT_WORDS.test(named[1]!) ? 'stat' : 'skill'
  // "Strength Potion", "Potion of +1 DEX", "Elixir of Charisma".
  if (/\b(?:potion|elixir)\b/i.test(text) && STAT_WORDS.test(text)) return 'stat'
  return null
}

/** Which limit a consumable counts toward: its field when set, else its name. Earth Hobby Potions never count. */
export function potionLimitKind(item: { type?: string; name?: string; system?: { potionLimit?: string } }): PotionLimitKind | null {
  if (item?.type !== 'consumable' || EARTH_HOBBY.test(String(item.name ?? ''))) return null
  const choice = item.system?.potionLimit ?? 'auto'
  if (choice === 'skill' || choice === 'stat') return choice
  if (choice === 'none') return null
  return potionKindFromName(String(item.name ?? ''))
}

export type PotionCounts = Record<PotionLimitKind, number>

/** The counts kept on the crawler (flags.crawlspace.potionsDrunk), whole and never negative. */
export function potionCounts(stored: unknown): PotionCounts {
  const value = (stored ?? {}) as Partial<Record<PotionLimitKind, unknown>>
  const count = (n: unknown) => Math.max(0, Math.floor(Number(n) || 0))
  return { skill: count(value.skill), stat: count(value.stat) }
}

/** Drinking one more of this kind goes past the limit: the GM approves or refuses. */
export const overPotionLimit = (counts: PotionCounts, kind: PotionLimitKind) => counts[kind] >= POTION_LIMIT
