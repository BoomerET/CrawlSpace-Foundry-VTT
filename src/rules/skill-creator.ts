import { CONDITION_TYPES, damageModeOf, type ConditionType, type DamageMode } from './damage-effects.ts'
/**
 * The Skill Creator (homebrew, the `skillCreator` world setting): a homebrew skill built the way the "Homebrew Skill
 * Flow Chart" by diffendice & Dungeon Anarchists walks it. Attack or utility; for an attack its range, weapon or
 * unarmed, DEX or STR, damage type, passive, damage die and whether a stat adds; for utility its stat, passive, range
 * and targets; then optional limitations and a cooldown, a balance check, and rank upgrades at 5, 10 and 15. Skills are
 * grouped by what they are for ("what do you want to do?") so a GM can compare, and maybe reflavor an existing skill
 * instead. It makes spells too: a spell is a skill that costs Mana, created as a spell item, whose attack can use any
 * stat (INT by default). Pure module: apps/skill-creator.ts is the window.
 */

export const CREDIT_URL = 'https://youtu.be/YBPPANDlgYw'

/** "What do you want to do?": the chart's groups and the core skills in each (names only). */
export const INTENTS: { id: string; skills: string[] }[] = [
  { id: 'fight', skills: [] },
  { id: 'explode', skills: ['Bomb Surgeon', 'Explosives Handling', 'Goblin Explosives', 'Incendiary Device Handling'] },
  { id: 'craft', skills: ['Alchemy', 'Backfire', 'Calligraphy', 'Cooking', 'Engineering', 'Fabricate', 'Gear Head', 'Infusion', 'Repair', 'Salvage', 'Scutelliphily', 'Tattoo Artistry', 'Trap Engineer'] },
  { id: 'avoid', skills: ['Balance', 'Cat-Like Reflexes', 'Dodge'] },
  { id: 'find', skills: ['Acute Ears', 'Cartography', 'Detect Trap', 'Dumpster Diving', 'Find Crawler', 'Find Trap', 'Investigation', 'Pathfinder', 'Streetwise', 'Tracking'] },
  { id: 'confuse', skills: ['Deception', 'Intimidate', 'Taunt'] },
  { id: 'please', skills: ['Animal Handling', 'Diplomacy', 'Good First Impression', 'Leadership', 'Negotiation', 'Performance', 'Persuasion'] },
  { id: 'heal', skills: ['First Aid', 'Regeneration'] },
  { id: 'move', skills: ['Chopper Pilot', 'Climbing', 'Driving', 'Jumping', 'Light on Your Feet', 'Riding', 'Running', 'Swimming', 'Throwing'] },
  { id: 'sneak', skills: ['Ambush', 'Hide in Shadows', 'Lockpicking', 'Sleight of Hand', 'Stealth'] },
  { id: 'think', skills: ['Arcane', 'Basic Science', 'Detect Lies', 'Determine Value', 'Escape Plan', 'Investigation', 'Lore', 'Religion', 'Tactics'] },
  { id: 'survive', skills: ['Catcher', 'Cockroach', 'Endurance', 'Iron Stomach', 'Regeneration', 'Shield Block', 'Survival'] },
  { id: 'other', skills: ['Aiming', 'Attack of Opportunity', 'Cesta Punta', 'Character Actor', 'Double Tap', 'Ropework', 'Zone of Control'] },
]

export const DAMAGE_TYPES = ['Acid', 'Bludgeoning', 'Electric', 'Fire', 'Force', 'Holy', 'Ice', 'Necrotic', 'Piercing', 'Poison', 'Psychic', 'Slashing', 'Sonic']
export const DICE = [4, 6, 8, 10, 12] as const
export const STATS = ['STR', 'INT', 'CON', 'DEX', 'CHA'] as const
export const TARGETS = ['self', 'allies', 'enemies', 'pets', 'npcs', 'hud'] as const
export const COOLDOWNS = ['none', 'round', 'scene', 'hours', 'day', 'days', 'floor'] as const
export type Cooldown = (typeof COOLDOWNS)[number]

export type SkillAnswers = {
  name: string
  intent: string
  /** A spell (a spell item that costs `mana`) instead of a skill. */
  spell: boolean
  mana: string
  kind: 'attack' | 'utility'
  /** Attack: melee or ranged. Utility: whether it works at range. */
  ranged: boolean
  unarmed: boolean
  stat: string
  damageType: string
  passive: boolean
  die: number
  addStat: boolean
  targets: string[]
  limitations: string
  cooldown: Cooldown
  cooldownAmount: number
  description: string
  rank5: string
  rank10: string
  rank15: string
  /** A hobby skill (from the hobby tables) remembers its hobby. */
  hobby?: string
  /**
   * A damage effect skill (rules/damage-effects.ts): it changes attacks made with `effectSkills` (comma list), adding
   * its damage or multiplying the base dice or the total by `effectMultiplier` (a number, or RANK), ticked by hand or
   * when its condition (the target's health at or below `effectThreshold`%) is met. Only a utility skill multiplies:
   * the multiplier is its damage formula. The item sheet's Rank upgrades can change both from Rank 5, 10 and 15.
   */
  effect: boolean
  effectSkills: string
  effectMode: DamageMode
  effectMultiplier: string
  effectCondition: '' | ConditionType
  effectThreshold: string
}

export function defaultAnswers(): SkillAnswers {
  return {
    name: '', intent: 'other', spell: false, mana: '3', kind: 'utility', ranged: false, unarmed: false, stat: 'DEX', damageType: 'Bludgeoning', passive: false, die: 6, addStat: true, targets: ['self'], limitations: '', cooldown: 'none', cooldownAmount: 1, description: '', rank5: '', rank10: '', rank15: '',
    effect: false, effectSkills: '', effectMode: 'add', effectMultiplier: '', effectCondition: '', effectThreshold: '',
  }
}

/** The damage effect settings of a skill from the Creator (data/items.ts damageEffect); an attack skill only adds. */
export function damageEffectData(answers: Pick<SkillAnswers, 'kind' | 'effect' | 'effectSkills' | 'effectMode' | 'effectCondition' | 'effectThreshold'>) {
  const mode = answers.kind === 'attack' ? 'add' : damageModeOf(answers.effectMode)
  const condition = CONDITION_TYPES.includes(answers.effectCondition as ConditionType) ? answers.effectCondition : ''
  return {
    enabled: !!answers.effect,
    skills: String(answers.effectSkills ?? '').split(',').map((name) => name.trim()).filter(Boolean),
    addRank: null,
    mode: '',
    damageMode: mode === 'add' ? '' : mode,
    condition: { type: condition, value: condition ? String(answers.effectThreshold ?? '').trim() : '' },
  }
}

const clampDie = (die: unknown) => (DICE.includes(Number(die) as any) ? Number(die) : 6)
const whole = (value: unknown) => Math.max(1, Math.floor(Number(value)) || 1)

/** The cooldown as duration text the system reads (rules/time.ts): times count down, the rest end on an event. */
export function cooldownText(cooldown: Cooldown, amount = 1): string {
  const n = whole(amount)
  switch (cooldown) {
    case 'round':
      return n === 1 ? '1 round' : `${n} rounds`
    case 'scene':
      return 'Until end of combat'
    case 'hours':
      return n === 1 ? '1 hour' : `${n} hours`
    case 'day':
      return '1 day'
    case 'days':
      return n === 1 ? '1 day' : `${n} days`
    case 'floor':
      return 'Until you leave this floor'
    default:
      return ''
  }
}

/** An attack's stat: STR or DEX for a skill, any stat (INT by default) for a spell. */
export const attackStat = (answers: Pick<SkillAnswers, 'stat'> & { spell?: boolean }) =>
  answers.spell ? (STATS.includes(answers.stat as any) ? answers.stat : 'INT') : answers.stat === 'STR' ? 'STR' : 'DEX'

/** An attack's damage at Rank 1 and after each upgrade: one more die at Rank 5, 10 and 15 (like the core weapon skills). */
export function damageFormulas(answers: Pick<SkillAnswers, 'die' | 'addStat' | 'stat'> & { spell?: boolean }) {
  const die = clampDie(answers.die)
  const stat = answers.addStat ? `+${attackStat(answers)}` : ''
  return [1, 2, 3, 4].map((count) => `${count}d${die}${stat}`)
}

/** The check a skill rolls: an attack, a passive, opposed against enemies, else unopposed. */
export function checkTypeFor(answers: Pick<SkillAnswers, 'kind' | 'passive' | 'targets'>) {
  if (answers.kind === 'attack') return 'Attack'
  if (answers.passive) return 'Passive'
  return answers.targets.includes('enemies') ? 'Opposed' : 'Unopposed'
}

/** Soft warnings from the chart's "consider balance" steps (lang keys under CRAWLSPACE.SkillCreator.Balance). */
export function balanceHints(answers: SkillAnswers): string[] {
  const hints: string[] = []
  if (!answers.name.trim()) hints.push('NoName')
  if (answers.spell && !(Number(String(answers.mana ?? '').replace(/[^\d.-]/g, '')) > 0)) hints.push('NoMana')
  if (answers.kind === 'attack') {
    if (clampDie(answers.die) >= 10 && answers.cooldown === 'none') hints.push('BigDie')
    if (answers.passive) hints.push('PassiveAttack')
    if (answers.unarmed && answers.ranged) hints.push('UnarmedRanged')
  } else if (!answers.targets.length) hints.push('NoTarget')
  if (!answers.rank5.trim() || !answers.rank10.trim() || !answers.rank15.trim()) hints.push('Upgrades')
  if (answers.cooldown === 'none' && !answers.limitations.trim() && answers.kind === 'utility' && !answers.passive && answers.targets.includes('enemies')) hints.push('Unlimited')
  if (answers.effect && !answers.effectSkills.trim()) hints.push('EffectNoSkills')
  if (answers.effect && answers.effectMode !== 'add' && answers.kind === 'attack') hints.push('EffectAttack')
  else if (answers.effect && answers.effectMode !== 'add' && !answers.effectCondition && answers.cooldown === 'none') hints.push('EffectUnlimited')
  return hints
}

const esc = (text: string) => text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const paragraphs = (text: string) => text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean).map((part) => `<p>${esc(part).replace(/\n/g, '<br>')}</p>`)

/** Item data for the skill (or spell). `labels` gives the words for range and targets (localized by the caller). */
export function skillItemData(input: SkillAnswers, labels: { range: string; targets: string; limitations: string; note: string }) {
  const answers = { ...defaultAnswers(), ...input }
  const attack = answers.kind === 'attack'
  const [base, r5, r10, r15] = damageFormulas(answers)
  const die = clampDie(answers.die)
  const upgrade = (text: string) => text.trim() || (attack ? `Add 1d${die} base damage.` : '')
  const multiplies = !attack && answers.effect && damageModeOf(answers.effectMode) !== 'add'
  const details = [
    ...paragraphs(answers.description),
    `<p><strong>${esc(labels.range)}</strong></p>`,
    ...(attack ? [] : [`<p>${esc(labels.targets)}</p>`]),
    ...(answers.limitations.trim() ? [`<p><strong>${esc(labels.limitations)}</strong> ${esc(answers.limitations.trim())}</p>`] : []),
  ]
  const spell = !!answers.spell
  return {
    name: answers.name.trim() || (spell ? 'New Spell' : 'New Skill'),
    type: spell ? 'spell' : 'skill',
    img: spell ? (attack ? 'icons/magic/fire/projectile-fireball-orange.webp' : 'icons/magic/symbols/runes-star-blue.webp') : attack ? (answers.unarmed ? 'icons/skills/melee/unarmed-punch-fist.webp' : answers.ranged ? 'icons/weapons/bows/shortbow-recurve.webp' : 'icons/skills/melee/blade-tip-orange.webp') : 'icons/sundries/books/book-red-exclamation.webp',
    system: {
      description: details.join(''),
      notes: labels.note,
      stat: attack ? attackStat(answers) : STATS.includes(answers.stat as any) ? answers.stat : 'INT',
      checkType: checkTypeFor(answers),
      cooldown: cooldownText(answers.cooldown, answers.cooldownAmount),
      isAttack: attack,
      isUnarmed: attack && !spell && answers.unarmed,
      ...(spell ? { mana: String(answers.mana ?? '').trim(), range: labels.range, usage: 'learned' } : {}),
      // A multiplying damage effect's multiplier is its damage formula.
      damage: { formula: attack ? base : multiplies ? String(answers.effectMultiplier ?? '').trim() || '2' : '', types: attack ? [answers.damageType] : [], armorPiercing: false, magic: spell && attack, area: false },
      upgrades: { rank5: upgrade(answers.rank5), rank10: upgrade(answers.rank10), rank15: upgrade(answers.rank15), rank5Damage: attack ? r5 : '', rank10Damage: attack ? r10 : '', rank15Damage: attack ? r15 : '' },
      ...(answers.effect ? { damageEffect: damageEffectData(answers) } : {}),
      source: { database: 'homebrew', id: null, book: '', pages: '' },
    },
    flags: { crawlspace: { skillCreator: true, intent: answers.intent, ...(answers.hobby ? { hobby: answers.hobby } : {}) } },
  }
}

/** The intent a skill name belongs to on the chart, if it is a core skill there. */
export const intentOf = (name: string) => INTENTS.find((intent) => intent.skills.some((skill) => skill.toLowerCase() === name.trim().toLowerCase()))?.id ?? null

export type CompareSkill = { name: string; uuid: string; intent?: string | null; type?: 'skill' | 'spell' }

/**
 * The Skill Creator's compare box: every skill and spell once by name and type (a world copy over a compendium one),
 * the ones for this purpose first (the chart's core skills, or ones the Creator tagged with it), then the kind being
 * made (spells when making a spell, else skills), then the rest by name.
 */
export function compareChoices(skills: CompareSkill[], intent: string, spell = false): CompareSkill[] {
  const byName = new Map<string, CompareSkill>()
  for (const skill of skills) {
    const name = skill.name.trim().toLowerCase()
    const key = name && `${skill.type ?? 'skill'}:${name}`
    const had = byName.get(key)
    if (!key || (had && (had.uuid.startsWith('Item.') || !skill.uuid.startsWith('Item.')))) continue
    byName.set(key, { ...skill, intent: had?.intent ?? skill.intent })
  }
  const core = new Set((INTENTS.find((entry) => entry.id === intent)?.skills ?? []).map((name) => name.toLowerCase()))
  const first = (skill: CompareSkill) => (core.has(skill.name.trim().toLowerCase()) || skill.intent === intent ? 0 : 1)
  const kind = (skill: CompareSkill) => ((skill.type === 'spell') === spell ? 0 : 1)
  return [...byName.values()].sort((a, b) => first(a) - first(b) || kind(a) - kind(b) || a.name.localeCompare(b.name))
}

/** A hobby's skill: a utility skill named for the hobby, described by its table line. */
export function hobbyAnswers(hobby: string, description = ''): SkillAnswers {
  return { ...defaultAnswers(), name: hobby, intent: 'other', kind: 'utility', stat: 'INT', targets: ['self'], description, hobby }
}
