/**
 * The CrawlSpace import format (docs/import-format.md): races, classes, skills and spells written as plain JSON,
 * with their rules in a short form ({ "rule": "baseSkillRank", "target": "{choice}", "value": 2 }). One entry or a
 * whole batch per file. Pure (no Foundry globals), so the in-world importer (apps/homebrew-import.ts) and the game
 * content build (tools/build-content-module.mjs, its overrides' "benefitRules") compile rules the same way.
 */
import { ALWAYS_TRIGGERED, RULE_TYPES, ruleById } from '../effects/rules.ts'
import { CHOICE_KINDS, readChoice, type BenefitChoice } from '../effects/benefit-rules.ts'
import { FOE_LEVELS, TRIGGERS, TRIGGER_LIMITS, wrapTriggered } from '../effects/trigger-events.ts'
import { buildEffect, raceClassBuild, rankedSystem, stableId, toHtml } from './convert.ts'

export const FORMAT_VERSION = 1
export const ENTRY_TYPES = ['race', 'class', 'skill', 'spell'] as const
export type EntryType = (typeof ENTRY_TYPES)[number]

/** A rule in short form: its id, its fields by name, and optionally a trigger (when, timing, limit, uses, with). */
export type RuleSpec = { rule: string; when?: string; timing?: string; limit?: string; uses?: number; with?: string; foe?: string; [field: string]: unknown }

/** Rules that belong together on one effect: a benefit's, with the choice they ask for. */
export type RuleGroup = { benefit?: string; name?: string; choice?: unknown; fromRank?: number; rules: RuleSpec[] }

export class FormatError extends Error {}

const TRIGGER_KEYS = ['rule', 'when', 'timing', 'limit', 'uses', 'with', 'foe']
const ICONS: Record<EntryType, string> = { race: 'icons/svg/mystery-man.svg', class: 'icons/svg/combat.svg', skill: 'icons/svg/book.svg', spell: 'icons/svg/lightning.svg' }
const str = (value: unknown) => (value === undefined || value === null ? '' : String(value)).trim()
const int = (value: unknown) => (Number.isFinite(Number(value)) ? Math.floor(Number(value)) : 0)
const list = (value: unknown): any[] => (Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value])

/** One rule in short form → an ActiveEffect change, wrapped when it waits for a trigger. */
export function compileRule(spec: RuleSpec, where = 'rule'): Record<string, unknown> {
  if (!spec || typeof spec !== 'object' || !spec.rule) throw new FormatError(`${where}: each rule needs "rule" (one of ${RULE_TYPES.map((rule) => rule.id).join(', ')})`)
  const type = RULE_TYPES.find((rule) => rule.id === spec.rule)
  if (!type || type.id === 'special') throw new FormatError(`${where}: unknown rule "${spec.rule}"`)
  const known = new Set([...type.fields.map((field) => field.name), ...TRIGGER_KEYS])
  const unknown = Object.keys(spec).filter((key) => !known.has(key))
  if (unknown.length) throw new FormatError(`${where} (${spec.rule}): unknown field${unknown.length > 1 ? 's' : ''} ${unknown.map((key) => `"${key}"`).join(', ')}; it takes ${type.fields.map((field) => `"${field.name}"`).join(', ') || 'no fields'}`)
  const values: Record<string, unknown> = {}
  for (const field of type.fields) {
    const value = spec[field.name]
    values[field.name] = Array.isArray(value) ? value.join(', ') : value
  }
  const change = ruleById(type.id).write(values)
  const when = str(spec.when) || ALWAYS_TRIGGERED[type.id]
  if (!when || when === 'always') return change
  if (!(TRIGGERS as readonly string[]).includes(when)) throw new FormatError(`${where} (${spec.rule}): unknown trigger "${when}"`)
  if (spec.limit && !(TRIGGER_LIMITS as readonly string[]).includes(String(spec.limit))) throw new FormatError(`${where} (${spec.rule}): limit must be one of ${TRIGGER_LIMITS.filter(Boolean).join(', ')}`)
  if (spec.foe && !(FOE_LEVELS as readonly string[]).includes(String(spec.foe))) throw new FormatError(`${where} (${spec.rule}): foe must be one of ${FOE_LEVELS.filter(Boolean).join(', ')}`)
  return wrapTriggered(change, when, spec.timing === 'after' ? 'after' : 'before', { limit: str(spec.limit), uses: spec.uses, with: str(spec.with), foe: str(spec.foe) })
}

function checkChoice(value: unknown, where: string): BenefitChoice | null {
  if (value === undefined || value === null) return null
  const kind = (value as any)?.kind
  if (!(CHOICE_KINDS as readonly string[]).includes(kind)) throw new FormatError(`${where}: choice "kind" must be one of ${CHOICE_KINDS.join(', ')}`)
  const choice = readChoice(value)
  if (!choice) throw new FormatError(`${where}: a choice of kind "option" needs "options"`)
  return choice
}

/**
 * The effects for groups of rules on an item. A group with a benefit belongs to that benefit (it goes on its
 * ability when the race or class is applied); one with a choice fills `{choice}` from the crawler's pick.
 */
export function ruleEffects(itemName: string, img: string, groups: RuleGroup[], seed = itemName) {
  return groups
    .filter((group) => list(group.rules).length)
    .map((group, index) => {
      const where = `${itemName}${group.benefit ? ` / ${group.benefit}` : ''}`
      const changes = list(group.rules).map((rule, ruleIndex) => compileRule(rule, `${where}, rule ${ruleIndex + 1}`))
      const choice = checkChoice(group.choice, where)
      const usesChoice = changes.some((change) => JSON.stringify(change).includes('{choice}'))
      if (choice && !usesChoice) throw new FormatError(`${where}: it has a choice, but no rule uses {choice}`)
      if (!choice && usesChoice) throw new FormatError(`${where}: a rule uses {choice}, but there is no "choice"`)
      const crawlspace: Record<string, unknown> = {}
      if (group.benefit) crawlspace.benefit = group.benefit
      if (choice) crawlspace.choice = choice
      return {
        _id: stableId(`${seed}-rules-${index}-${group.benefit ?? ''}`),
        name: str(group.name) || str(group.benefit) || itemName,
        img,
        type: 'base',
        transfer: true,
        disabled: false,
        system: { changes, ...(Number(group.fromRank) > 0 ? { requiredRank: int(group.fromRank) } : {}) },
        flags: { crawlspace },
      }
    })
}

/** A benefit or detriment in the import format → the build entry on the item, and its rule group. */
function benefitEntry(entry: any, where: string) {
  if (typeof entry === 'string') entry = { name: entry }
  const name = str(entry?.name)
  if (!name) throw new FormatError(`${where}: each benefit and detriment needs a "name"`)
  const build = { name, tier: str(entry.tier), count: Math.max(0, int(entry.count ?? 1)) || 1, target: str(entry.target), description: str(entry.description) }
  const groups: RuleGroup[] = [{ benefit: name, choice: entry.choice, rules: list(entry.rules) }]
  // "+2 in one Force Spell and one Sonic Spell": further choices, each with the rules that use it.
  for (const [index, extra] of list(entry.choices).entries()) groups.push({ benefit: name, name: `${name} (${index + 2})`, choice: extra?.choice ?? extra, rules: list(extra?.rules) })
  return { build, groups }
}

const ranks = (value: unknown, where: string) =>
  list(value).map((entry: any) => {
    if (typeof entry === 'string') return { name: entry, ranks: 1 }
    if (!str(entry?.name)) throw new FormatError(`${where}: each skill and spell needs a "name"`)
    return { name: str(entry.name), ranks: Math.max(0, int(entry.ranks ?? entry.rank ?? 1)), training: str(entry.training) || 'standard', notes: str(entry.notes) }
  })

/** A race or class in the import format → Foundry item data: its build, its Build effect, and its rule effects. */
function raceOrClass(entry: any, type: 'race' | 'class', book: string) {
  const name = str(entry.name)
  const img = str(entry.img) || ICONS[type]
  const benefits = list(entry.benefits).map((benefit, index) => benefitEntry(benefit, `${name}, benefit ${index + 1}`))
  const detriments = list(entry.detriments).map((detriment, index) => benefitEntry(detriment, `${name}, detriment ${index + 1}`))
  const stats = entry.stats ?? {}
  for (const key of Object.keys(stats)) if (!['str', 'int', 'con', 'dex', 'cha'].includes(key.toLowerCase())) throw new FormatError(`${name}: unknown stat "${key}" (use str, int, con, dex, cha)`)
  const lowered = Object.fromEntries(Object.entries(stats).map(([key, value]) => [key.toLowerCase(), int(value)]))
  const build = raceClassBuild({
    statBonuses: lowered,
    drBonus: int(entry.dr),
    skillBonuses: ranks(entry.skills, name),
    spellBonuses: ranks(entry.spells, name),
    benefits: benefits.map((benefit) => benefit.build),
    detriments: detriments.map((detriment) => detriment.build),
  })
  const system: Record<string, any> = {
    description: toHtml(entry.description),
    notes: str(entry.notes),
    source: { database: 'homebrew', id: null, book: str(entry.source) || book, pages: str(entry.pages) },
    ...build,
    tags: str(entry.tags),
  }
  if (type === 'race') Object.assign(system, { origin: str(entry.origin) || 'Earth', size: str(entry.size), hobbySkill: str(entry.hobbySkill), popularity: str(entry.popularity) })
  else Object.assign(system, { earthClass: !!entry.earthClass, classTypes: str(entry.classTypes), prerequisites: str(entry.prerequisites) })
  const effect = buildEffect(name, img, system)
  const groups = [...benefits, ...detriments].flatMap((benefit) => benefit.groups)
  if (list(entry.rules).length) groups.push({ name: `${name}: rules`, rules: list(entry.rules), choice: entry.choice })
  // Choices the race or class makes as a whole ("+2 to your choice of two of these Skills").
  for (const [index, group] of list(entry.choices).entries()) groups.push({ name: str(group?.name) || `${name}: choice ${index + 1}`, choice: group?.choice, rules: list(group?.rules) })
  const effects = [...(effect ? [{ _id: stableId(`${name}-effect-0-${effect.name}`), ...effect }] : []), ...ruleEffects(name, img, groups)]
  // "pickOne": benefits of which the crawler takes one (a race's subraces), grouped by its label.
  const pickOne: Record<string, string[]> = {}
  for (const benefit of [...list(entry.benefits), ...list(entry.detriments)]) if (str(benefit?.pickOne)) (pickOne[str(benefit.pickOne)] ??= []).push(str(benefit.name))
  for (const [group, names] of Object.entries(pickOne)) if (names.length < 2) throw new FormatError(`${name}: "pickOne": "${group}" needs at least two benefits to pick from`)
  return { name, type, img, system, effects, flags: Object.keys(pickOne).length ? { crawlspace: { pickOne } } : {} }
}

/** A skill or spell in the import format → Foundry item data. Rules can wait for a Rank ("fromRank"). */
function skillOrSpell(entry: any, type: 'skill' | 'spell', book: string) {
  const name = str(entry.name)
  const img = str(entry.img) || ICONS[type]
  const tiers = (key: string) => (entry[key] && typeof entry[key] === 'object' ? entry[key] : {})
  const data = {
    details: entry.description,
    notes: entry.notes,
    stat: str(entry.stat).toUpperCase(),
    checkType: str(entry.check),
    cooldown: str(entry.cooldown),
    isAttackSkill: !!entry.attack,
    isAttackSpell: !!entry.attack,
    isUnarmed: !!entry.unarmed,
    damageFormula: str(entry.damage),
    damageTypes: list(entry.damageTypes),
    armorPiercing: !!entry.armorPiercing,
    isHealing: !!str(entry.healing),
    healingFormula: str(entry.healing),
    rank5: str(entry.rank5 ?? tiers('upgrades')[5]),
    rank10: str(entry.rank10 ?? tiers('upgrades')[10]),
    rank15: str(entry.rank15 ?? tiers('upgrades')[15]),
    rank5DamageFormula: str(tiers('damageAtRank')[5]),
    rank10DamageFormula: str(tiers('damageAtRank')[10]),
    rank15DamageFormula: str(tiers('damageAtRank')[15]),
    rank5HealingFormula: str(tiers('healingAtRank')[5]),
    rank10HealingFormula: str(tiers('healingAtRank')[10]),
    rank15HealingFormula: str(tiers('healingAtRank')[15]),
  }
  const system: Record<string, any> = { ...rankedSystem(data, type), source: { database: 'homebrew', id: null, book: str(entry.source) || book, pages: str(entry.pages) } }
  if (type === 'spell') Object.assign(system, { mana: str(entry.mana), range: str(entry.range), duration: str(entry.duration), usage: 'learned' })
  const groups: RuleGroup[] = [{ name, rules: list(entry.rules) }]
  for (const [rank, rules] of Object.entries(tiers('rulesAtRank'))) groups.push({ name: `${name} (Rank ${rank})`, fromRank: int(rank), rules: list(rules) })
  return { name, type, img, system, effects: ruleEffects(name, img, groups) }
}

/** One entry of an import file → Foundry item data. Throws a FormatError that names the entry and what is wrong. */
export function convertEntry(entry: any, book = '') {
  const type = str(entry?.type).toLowerCase() as EntryType
  if (!(ENTRY_TYPES as readonly string[]).includes(type)) throw new FormatError(`"${str(entry?.name) || 'entry'}": "type" must be one of ${ENTRY_TYPES.join(', ')}`)
  if (!str(entry.name)) throw new FormatError(`a ${type} needs a "name"`)
  const data = type === 'race' || type === 'class' ? raceOrClass(entry, type, book) : skillOrSpell(entry, type, book)
  const flags: any = (data as any).flags ?? {}
  return { ...data, flags: { ...flags, crawlspace: { ...flags.crawlspace, homebrewImport: FORMAT_VERSION } } }
}

/**
 * A whole import file: `{ "crawlspaceImport": 1, "source": "…", "entries": [ … ] }`, a bare list of entries, or one
 * entry. Every entry is converted; the ones that fail are reported by name and the rest still import.
 */
export function readImport(json: unknown) {
  const file: any = json
  const entries: any[] = Array.isArray(file) ? file : Array.isArray(file?.entries) ? file.entries : file && typeof file === 'object' ? [file] : []
  if (file?.crawlspaceImport !== undefined && Number(file.crawlspaceImport) > FORMAT_VERSION)
    return { items: [], errors: [`This file is format version ${file.crawlspaceImport}; this CrawlSpace reads up to ${FORMAT_VERSION}.`] }
  const items: ReturnType<typeof convertEntry>[] = []
  const errors: string[] = []
  for (const [index, entry] of entries.entries()) {
    try {
      items.push(convertEntry(entry, str(file?.source)))
    } catch (error: any) {
      errors.push(error instanceof FormatError ? error.message : `entry ${index + 1}: ${error?.message ?? error}`)
    }
  }
  if (!entries.length) errors.push('No entries found: write { "entries": [ … ] }, a list of entries, or one entry.')
  return { items, errors }
}

/**
 * The game content build's overrides: `"benefitRules": { "<benefit name>": { "choice": …, "rules": [ … ] } }` on a
 * race or class. The key "" holds rules for the race or class as a whole.
 */
export function overrideRuleEffects(doc: { name: string; img?: string }, benefitRules: Record<string, any>) {
  const groups: RuleGroup[] = Object.entries(benefitRules ?? {}).flatMap(([benefit, value]: [string, any]): RuleGroup[] => {
    // The race or class as a whole ("") can have several groups, each with its own choice.
    if (!benefit && Array.isArray(value)) return value.map((group: any, index: number) => ({ name: str(group?.name) || `${doc.name}: rules ${index + 1}`, choice: group?.choice, rules: list(group?.rules) }))
    const first: RuleGroup = { benefit: benefit || undefined, name: benefit || `${doc.name}: rules`, choice: value?.choice, rules: list(value?.rules) }
    const extra = list(value?.choices).map((more: any, index: number) => ({ benefit: benefit || undefined, name: `${benefit} (${index + 2})`, choice: more?.choice ?? more, rules: list(more?.rules) }))
    return [first, ...extra]
  })
  return ruleEffects(doc.name, doc.img ?? ICONS.class, groups, `override-${doc.name}`)
}
