/**
 * What a skill or stat potion raises (effects/rank-potions.ts). A skill potion's target is set when it's made: one
 * skill, a list to choose from when drunk, any skill chosen when drunk, a random skill from all skills, or a random
 * skill from those the crawler has. A stat potion names its stat when made. Pure module.
 */
export const SKILL_POTION_MODES = ['listed', 'atUse', 'random', 'randomOwn'] as const
export type SkillPotionMode = (typeof SKILL_POTION_MODES)[number]
/** A skill's highest Rank: "Skill Rank Potion Max" raises one to it. */
export const MAX_SKILL_RANK = 15
export const STAT_KEYS = ['str', 'int', 'con', 'dex', 'cha'] as const

export type PotionTarget = { mode?: string; skills?: string[]; stat?: string; amount?: number | null }

/** Ranks or points it gives: the item's own amount, else "+N" in its name, else 1; "max" for a Max skill potion. */
export function potionAmount(name: string, amount?: number | null): number | 'max' {
  if (amount !== null && amount !== undefined && Number(amount) > 0) return Math.floor(Number(amount))
  const text = String(name ?? '')
  if (/\bmax(?:imum)?\b/i.test(text)) return 'max'
  const plus = /\+\s*(\d+)/.exec(text)
  return plus ? Math.max(1, Math.floor(Number(plus[1]))) : 1
}

/** A skill's new Rank after the potion. */
export function raisedRank(current: number, amount: number | 'max') {
  const rank = Math.max(0, Math.floor(Number(current) || 0))
  return amount === 'max' ? Math.max(rank, MAX_SKILL_RANK) : Math.min(MAX_SKILL_RANK, rank + amount)
}

/** The skill names a potion's listed skills give, tidied (blank and repeated names dropped). */
export function listedSkills(skills: unknown): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  // The item sheet saves its comma-separated text as one entry.
  for (const raw of (Array.isArray(skills) ? skills : [skills]).flatMap((entry) => String(entry ?? '').split(','))) {
    const name = String(raw ?? '').trim()
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase())
      out.push(name)
    }
  }
  return out
}

export type SkillPick = { skill: string } | { choose: string[] } | { none: true }

/**
 * Which skill a skill potion raises when drunk, or the names to choose from. `all` is every skill in the game,
 * `own` the crawler's; `random` gives a number in [0, 1).
 */
export function pickPotionSkill(target: PotionTarget, all: string[], own: string[], random: () => number): SkillPick {
  const pickFrom = (names: string[]): SkillPick => (names.length ? { skill: names[Math.min(names.length - 1, Math.floor(random() * names.length))]! } : { none: true })
  const listed = listedSkills(target.skills)
  switch (target.mode) {
    case 'listed':
      if (listed.length === 1) return { skill: listed[0]! }
      if (listed.length > 1) return { choose: listed }
      return all.length ? { choose: all } : { none: true }
    case 'random':
      return pickFrom(all)
    case 'randomOwn':
      return pickFrom(own)
    default:
      // At use, or never set: any skill, chosen now.
      return all.length ? { choose: all } : { none: true }
  }
}

/** A skill potion whose target hasn't been set yet (it asks when made). */
export const skillTargetUnset = (target: PotionTarget | undefined) => !target?.mode
/** A stat potion whose stat hasn't been set yet. */
export const statTargetUnset = (target: PotionTarget | undefined) => !STAT_KEYS.includes(String(target?.stat ?? '') as any)

/** The skill a generated potion's name gives ("Potion of +2 Lockpicking", "Potion of Maximum Cooking"), if any. */
export function namedPotionSkill(name: string): string | null {
  const match = /^potion\s+of\s+(?:\+\d+|maximum)\s+(.+)$/i.exec(String(name ?? '').trim())
  const skill = match?.[1]?.trim()
  return skill && !/^skills?$/i.test(skill) && !statFromName(skill) ? skill : null
}

/** A stat potion's stat when its name already names one ("Strength Potion", "Potion of +1 DEX"). */
export function statFromName(name: string): (typeof STAT_KEYS)[number] | null {
  const words: Record<string, (typeof STAT_KEYS)[number]> = { strength: 'str', str: 'str', intelligence: 'int', int: 'int', constitution: 'con', con: 'con', dexterity: 'dex', dex: 'dex', charisma: 'cha', cha: 'cha' }
  const match = /\b(strength|intelligence|constitution|dexterity|charisma|str|int|con|dex|cha)\b/i.exec(String(name ?? ''))
  return match ? words[match[1]!.toLowerCase()]! : null
}

/** The one skill a skill potion raises, when it's set to a single skill (not a choice or a random one). */
export function singleSkill(target: PotionTarget | undefined): string | null {
  const listed = listedSkills(target?.skills)
  return target?.mode === 'listed' && listed.length === 1 ? listed[0]! : null
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A potion's name naming what it raises: "+2 Skill Potion" set to Lockpicking is "+2 Skill Potion of Lockpicking".
 * `before` is what the name may already end with ("of Cooking", from an earlier setting), swapped or dropped; a name
 * that already names it is kept.
 */
export function potionNameFor(name: string, before: string | null, after: string | null): string {
  const text = String(name ?? '').trim()
  const suffix = before ? new RegExp(`\\s+of\\s+${escapeRegExp(before)}$`, 'i') : null
  const base = suffix && suffix.test(text) ? text.replace(suffix, '') : text
  if (!after) return base
  if (new RegExp(`\\b${escapeRegExp(after)}\\b`, 'i').test(base)) return base
  // The loot generator's "Potion of +2 Lockpicking": the skill goes where the old one was.
  const generated = /^(potion\s+of\s+(?:\+\d+|maximum)\s+)(.+)$/i.exec(base)
  if (generated && !/^skills?$/i.test(generated[2]!)) return `${generated[1]}${after}`
  return `${base} of ${after}`
}
