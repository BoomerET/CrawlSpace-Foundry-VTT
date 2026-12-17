/**
 * Race and class benefits with rules. A benefit's rules are ordinary ActiveEffects on the race or class item,
 * marked with the benefit they belong to (`flags.crawlspace.benefit`). Applying the race or class moves each one
 * onto that benefit's ability, so the ability carries its own rules. A benefit that says "of your choice" also
 * has a choice (`flags.crawlspace.choice`): the crawler picks when the race or class is applied, and the pick
 * fills `{choice}` wherever the effect's rules use it.
 *
 * Also the pure parts of the Roll Check and Reward rules (triggers.ts carries them out). No Foundry globals here,
 * so tests can import it directly.
 */
import { resolveFormulaTokens, safeArithmetic, type AttackOutcome } from '../rules/core.ts'

/** What a choice picks from. */
export const CHOICE_KINDS = ['skill', 'spell', 'stat', 'damageType', 'option'] as const
export type ChoiceKind = (typeof CHOICE_KINDS)[number]

/**
 * Narrow a skill choice: `weapon` (attack skills), `melee`/`ranged` (attack skills of that kind), `crafting`
 * (the crafting table skills) or a stat (`cha`: the skills that use it); blank is any skill. Spells take `heal`,
 * `passive` or a damage type; blank is any spell.
 */
export type BenefitChoice = {
  kind: ChoiceKind
  filter?: string
  /** A fixed list to pick from instead of (or narrowing) the kind's own list. */
  options?: string[]
  /** How many different picks; each pick repeats the rules that use `{choice}`. */
  count?: number
  /** What the dialog asks. Blank: the benefit's own description. */
  prompt?: string
}

export const CHOICE_TOKEN = '{choice}'

const clean = (value: unknown) => String(value ?? '').trim()

/** A stored choice, made safe: an unknown kind is a plain option list. */
export function readChoice(value: unknown): BenefitChoice | null {
  if (!value || typeof value !== 'object') return null
  const data = value as Record<string, unknown>
  const kind = (CHOICE_KINDS as readonly string[]).includes(String(data.kind)) ? (data.kind as ChoiceKind) : 'option'
  const options = Array.isArray(data.options) ? data.options.map(clean).filter(Boolean) : []
  if (kind === 'option' && !options.length) return null
  return {
    kind,
    filter: clean(data.filter),
    options,
    count: Math.max(1, Math.floor(Number(data.count) || 1)),
    prompt: clean(data.prompt),
  }
}

const mentions = (change: { key?: unknown; value?: unknown }) => `${change.key ?? ''}${typeof change.value === 'string' ? change.value : JSON.stringify(change.value ?? '')}`.includes(CHOICE_TOKEN)

/** Put a pick in a change: in its key, and in its value (plain or JSON text, or nested triggered data). */
function fill(change: Record<string, any>, pick: string) {
  const swap = (text: string) => text.split(CHOICE_TOKEN).join(pick)
  // Inside JSON text the pick must be escaped as a JSON string.
  const json = JSON.stringify(pick).slice(1, -1)
  const value = typeof change.value === 'string' ? (/^\s*[{[]/.test(change.value) ? change.value.split(CHOICE_TOKEN).join(json) : swap(change.value)) : change.value
  // A stat rule's path takes the stat's key: system.attributes.{choice}.value with "CHA" → system.attributes.cha.value.
  const key = String(change.key ?? '').replace(`system.attributes.${CHOICE_TOKEN}.`, `system.attributes.${pick.toLowerCase()}.`)
  return { ...change, key: swap(key), value }
}

/**
 * The effect's changes with the picks filled in: a change that uses `{choice}` is repeated once per pick, the
 * others are kept as they are. No picks leaves the changes unchanged.
 */
export function applyChoice<T extends Record<string, any>>(changes: T[], picks: string[]): T[] {
  const chosen = picks.map(clean).filter(Boolean)
  if (!chosen.length) return changes
  return changes.flatMap((change) => (mentions(change) ? chosen.map((pick) => fill(change, pick) as unknown as T) : [change]))
}

/** The skills a choice offers, from the skills known (name and whether it is an attack, and if ranged). */
export function skillChoices(choice: BenefitChoice, skills: { name: string; isAttack?: boolean; ranged?: boolean; crafting?: boolean; stat?: string }[]) {
  const filter = clean(choice.filter).toLowerCase()
  const wanted = (skill: (typeof skills)[number]) => {
    // A stat ("cha"): the skills that use it ("two Charisma-based Skills").
    if (['str', 'int', 'con', 'dex', 'cha'].includes(filter)) return clean(skill.stat).toLowerCase() === filter
    switch (filter) {
      case 'weapon':
        return !!skill.isAttack
      case 'melee':
        return !!skill.isAttack && !skill.ranged
      case 'ranged':
        return !!skill.isAttack && !!skill.ranged
      case 'crafting':
        return !!skill.crafting
      default:
        return true
    }
  }
  const names = [...new Map(skills.filter(wanted).map((skill) => [skill.name.toLowerCase(), skill.name])).values()]
  return narrow(choice, names)
}

/** A fixed option list narrows (or, with nothing else known, replaces) the kind's own list. */
export function narrow(choice: BenefitChoice, names: string[]) {
  const sorted = [...names].sort((a, b) => a.localeCompare(b))
  if (!choice.options?.length) return sorted
  const lowered = new Map(sorted.map((name) => [name.toLowerCase(), name]))
  return choice.options.map((option) => lowered.get(option.toLowerCase()) ?? option)
}

/** Roll Check: the least result that earns the reward. */
/**
 * "Pick one" groups (a race's subraces): benefits of which the crawler takes just one when the race or class is
 * applied. Stored on the item as `flags.crawlspace.pickOne = { "<group>": ["<benefit name>", …] }`.
 */
export type PickOneGroup = { group: string; benefits: string[] }

export function readPickOne(value: unknown): PickOneGroup[] {
  if (!value || typeof value !== 'object') return []
  return Object.entries(value as Record<string, unknown>)
    .map(([group, benefits]) => ({ group: clean(group), benefits: (Array.isArray(benefits) ? benefits : []).map(clean).filter(Boolean) }))
    .filter((entry) => entry.group && entry.benefits.length > 1)
}

/** The picks' key for a group's pick. */
export const pickOneKey = (group: string) => `pickOne:${group}`

/** Benefit names (lower-cased) left out: each group's members except the one picked. */
export function unpickedBenefits(groups: PickOneGroup[], picks: Record<string, string[]>) {
  const out = new Set<string>()
  for (const { group, benefits } of groups) {
    const picked = clean(picks[pickOneKey(group)]?.[0]).toLowerCase()
    for (const name of benefits) if (name.toLowerCase() !== picked) out.add(name.toLowerCase())
  }
  return out
}

export const CHECK_TIERS = ['success', 'amazing', 'critical'] as const
const ORDER: AttackOutcome[] = ['Crit miss', 'Major miss', 'Miss', 'Hit', 'Amazing hit', 'Critical hit']
const LEAST: Record<string, AttackOutcome> = { success: 'Hit', amazing: 'Amazing hit', critical: 'Critical hit' }

export function meetsTier(outcome: unknown, atLeast: unknown) {
  const reached = ORDER.indexOf(outcome as AttackOutcome)
  return reached >= 0 && reached >= ORDER.indexOf(LEAST[String(atLeast)] ?? 'Hit')
}

/**
 * What a Reward gives. Heal is in Health Bar slots. Lose slots is a cost instead: Health Bar slots lost past DR and
 * shields (Noggin Nocker's, on a successful attack, until Rank 5).
 */
export const REWARD_KINDS = ['popularity', 'gold', 'aiFavor', 'heal', 'loseSlots'] as const
export type RewardKind = (typeof REWARD_KINDS)[number]

/** A reward's amount: a whole number, or arithmetic with F (the floor), rounded down. Never below 0. */
export function rewardAmount(formula: unknown, floor: number) {
  const value = safeArithmetic(resolveFormulaTokens(String(formula ?? '1'), { floor }))
  return Math.max(0, value ?? 0)
}

/** The actor path each reward adds to (heal and lose slots go through applyHealing and loseHealthSlots instead). */
export const REWARD_PATHS: Record<Exclude<RewardKind, 'heal' | 'loseSlots'>, string> = {
  popularity: 'system.details.popularity',
  gold: 'system.details.gold',
  aiFavor: 'system.details.aiFavor',
}

