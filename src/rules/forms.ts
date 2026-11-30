/**
 * Adopted forms: a rule (the `adoptForm` special) that lets its holder take on another race's or class's abilities
 * for a while. A Changeling shapeshifts into a race from the "library" of races it has touched; a Character Actor
 * picks a new class each floor from a random few. What comes along (stat bonuses, skill ranks, each benefit) and how
 * long it lasts are the rule's settings, so homebrew can use it for anything alike.
 */

export type FormKind = 'race' | 'class'
/** Where the choices come from: the holder's library of learned forms, a random few, or any. */
export type FormPool = 'library' | 'random' | 'any'
/** Whether a part comes along: always, never, or on a roll (like each benefit). */
export type FormPart = 'yes' | 'no' | 'roll'

export type FormConfig = {
  kind: FormKind
  pool: FormPool
  /** How many random choices are offered (pool "random"). */
  offer: number
  /** From this Rank of the item holding the rule, any form may be chosen (0: never). */
  anyFromRank: number
  stats: FormPart
  skills: FormPart
  /** Benefits and detriments: all, none, or each on a roll. */
  abilities: FormPart
  /** The die rolled for each part on a roll ("1d2"), and the result it needs (2). */
  roll: string
  need: number
  /** Until the holder reaches another floor, or until they change back. */
  lasts: 'floor' | 'revert'
  /** From this Rank, skills the form gave that were ranked up stay when it ends (0: never). */
  keepRanksFromRank: number
}

const PARTS: FormPart[] = ['yes', 'no', 'roll']
const part = (value: unknown, fallback: FormPart): FormPart => (PARTS.includes(value as FormPart) ? (value as FormPart) : fallback)
const whole = (value: unknown, fallback = 0) => {
  const number = Math.floor(Number(value))
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

/** The rule's settings, with defaults for anything missing. */
export function formConfig(data: Record<string, any> = {}): FormConfig {
  return {
    kind: data.kind === 'class' ? 'class' : 'race',
    pool: ['library', 'random', 'any'].includes(data.pool) ? data.pool : 'library',
    offer: Math.max(1, whole(data.offer, 3) || 3),
    anyFromRank: whole(data.anyFromRank),
    stats: part(data.stats, 'yes'),
    skills: part(data.skills, 'yes'),
    abilities: part(data.abilities, 'yes'),
    roll: String(data.roll ?? '').trim() || '1d2',
    need: Math.max(1, whole(data.need, 2) || 2),
    lasts: data.lasts === 'floor' ? 'floor' : 'revert',
    keepRanksFromRank: whole(data.keepRanksFromRank),
  }
}

/** The pool at the holder's Rank: "any" once the Rank reaches `anyFromRank`. */
export const poolAt = (config: FormConfig, rank: number): FormPool => (config.anyFromRank > 0 && rank >= config.anyFromRank ? 'any' : config.pool)

/** Whether skills the form gave and the holder ranked up stay when it ends. */
export const keepsRanks = (config: FormConfig, rank: number) => config.keepRanksFromRank > 0 && rank >= config.keepRanksFromRank

const STAT_PATH = /^system\.attributes\.(str|int|con|dex|cha)\./
const SKILL_TYPES = ['crawlspace.skillRank', 'crawlspace.baseSkillRank', 'crawlspace.spellRank', 'crawlspace.baseSpellRank']
const STAT_TYPES = ['crawlspace.statPercent']

export const isStatChange = (change: { key?: string; type?: string }) => STAT_PATH.test(String(change.key ?? '')) || STAT_TYPES.includes(String(change.type))
export const isSkillChange = (change: { type?: string }) => SKILL_TYPES.includes(String(change.type))

/** A race's or class's effect changes, without the stat bonuses or skill ranks the form leaves behind. */
export function formChanges<T extends { key?: string; type?: string }>(changes: T[], keep: { stats: boolean; skills: boolean }): T[] {
  return changes.filter((change) => (keep.stats || !isStatChange(change)) && (keep.skills || !isSkillChange(change)))
}

/** Up to `count` entries picked at random without repeats; `random` returns [0, 1). */
export function pickRandom<T>(entries: T[], count: number, random: () => number = Math.random): T[] {
  const pool = [...entries]
  const picked: T[] = []
  while (pool.length && picked.length < count) picked.push(pool.splice(Math.floor(random() * pool.length), 1)[0])
  return picked
}

/** Whether a part comes along: "roll" parts need their roll to reach `need`. */
export const partKept = (setting: FormPart, rolled: number | null, need: number) => setting === 'yes' || (setting === 'roll' && rolled !== null && rolled >= need)

/** The key a holder's forms are filed under: the item and effect the rule sits on. */
export const formKey = (itemId: string, effectId: string) => `${itemId || 'actor'}-${effectId}`

const words = (text: string) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replace(/s$/, ''))

/**
 * The race (or class) a name most likely belongs to: the entry whose words all appear in it, the longest such
 * ("City Elf" is an Elf; "High Elf Mage" a High Elf over an Elf), or null.
 */
export function suggestForm<T extends { name: string }>(name: string, entries: T[]): T | null {
  const have = new Set(words(name))
  let best: T | null = null
  let bestWords = 0
  for (const entry of entries) {
    const need = words(entry.name)
    if (need.length && need.every((word) => have.has(word)) && need.length > bestWords) {
      best = entry
      bestWords = need.length
    }
  }
  return best
}
