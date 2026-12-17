/**
 * Plain-language descriptions for generated loot.
 *
 * A generated item's description says what it does, in blocks under a heading 4: Benefits (a list such as
 * "+1 Damage Resistance.", "Resistant to Sonic damage."), Unique Power, On-Use Ability, Skill Description and Spell
 * Description, each "**Name:** text". A block the item doesn't have is left out. The generator's roll trace and the notes it leaves for the GM ("complete
 * this Unique power") travel beside the item as `lootNotes`; in Foundry they become `flags.crawlspace.lootNotes`,
 * shown only to the GM on the item sheet.
 *
 * Items generated before this kept everything in their text, closed by a "[Structured loot]" summary. That marker
 * is only ever written by the generator, so `cleanLegacyLootText` can recognise those items and rewrite them. Items
 * from the short-lived plain-text form (0.9.9.46 builds) carry lootNotes and no headings: `reformatLootText`.
 */
import type { EffectProperty, InventoryEntry } from './contentModels'
import { itemEffectPropertyTypes } from './contentModels'
import { uniqueResults } from './lootData'

export type LootNotes = {
  /** The generator's rolls, for the GM. */
  rolls: string[]
  /** Things the generator left for the GM to finish or track. */
  gm: string[]
}
export type LootDescribed = { lootNotes?: LootNotes }

const tiers = 'Bronze|Silver|Gold|Platinum|Legendary|Celestial'
const LEGACY_MARKER = '[Structured loot]'
const number = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}
const signed = (value: unknown) => {
  const parsed = number(value)
  if (parsed === undefined) return String(value ?? '').trim()
  return parsed < 0 ? String(parsed) : `+${parsed}`
}

/** One sentence for one item effect. `worn` is "while worn" or "while held". */
export function lootEffectSentence(effect: Partial<EffectProperty>, worn = 'while worn'): string {
  const target = String(effect.target ?? '').trim()
  const value = String(effect.value ?? '').trim()
  switch (effect.type) {
    case 'statBonus':
      return `${signed(value)} ${target}.`
    case 'statBonusPercent':
      return `${signed(value)}% of your base ${target}.`
    case 'skillRank':
      return `${target} ${signed(value)} Rank ${worn}.`
    case 'spellRank':
      return `${target} ${signed(value)} Rank ${worn}.`
    case 'evadeModifier':
      return `${signed(value)} Evade.`
    case 'moveModifier':
      return `${signed(value)} Move.`
    case 'stepModifier':
      return `${signed(value)} Step.`
    case 'manaBonus':
      return `${signed(value)} Mana.`
    case 'healthBonus': {
      const slots = (effect.slots ?? []).filter(Boolean)
      return `${signed(value)} Health${slots.length ? ` in Health slot${slots.length > 1 ? 's' : ''} ${slots.join(', ')}` : ''}.`
    }
    case 'drModifier':
      return `${signed(value)} Damage Resistance.`
    case 'damageResistance':
      return `Resistant to ${target || 'one'} damage.`
    case 'damageVulnerability':
      return `Vulnerable to ${target || 'one'} damage.`
    case 'damageImmunity':
      return `Immune to ${target || 'one'} damage.`
    case 'inherentSpell':
      return `Inherent Spell: ${target}, Rank ${value || 1}, no Mana cost${effect.cooldown ? `, cooldown ${effect.cooldown}` : ''}.`
    default: {
      const label = itemEffectPropertyTypes.find((type) => type.value === effect.type)?.label ?? String(effect.type ?? '')
      return `${[label, target, value].filter(Boolean).join(' ')}.`
    }
  }
}

/** A generated item's benefits: Armor DR, then each effect, one sentence each. */
export function lootBenefits(item: Pick<InventoryEntry, 'properties'>): string[] {
  const p = item.properties
  const worn = p.itemType === 'weapon' ? 'while held' : 'while worn'
  const armor = number(p.armorDr)
  return [armor ? `${signed(armor)} Armor DR.` : '', ...(p.effects ?? []).filter((e) => e.type).map((e) => lootEffectSentence(e, worn))].filter(Boolean)
}
/** The benefits as one line, for short previews. */
export const lootSummary = (item: Pick<InventoryEntry, 'properties'>) => lootBenefits(item).join(' ')

/** A named block entry: "**Name:** text". */
export type LootNamed = { name: string; text: string }
/** A generated item's description, block by block. Empty blocks are left out. */
export type LootSections = {
  /** The item's own text (a database consumable's description), before the blocks. */
  intro: string[]
  benefits: string[]
  unique: string[]
  onUse: LootNamed[]
  skills: LootNamed[]
  spells: LootNamed[]
}
export const emptySections = (): LootSections => ({ intro: [], benefits: [], unique: [], onUse: [], skills: [], spells: [] })
const blockTitles: [keyof LootSections, string][] = [
  ['benefits', 'Benefits'],
  ['unique', 'Unique Power'],
  ['onUse', 'On-Use Ability'],
  ['skills', 'Skill Description'],
  ['spells', 'Spell Description'],
]

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const isHtml = (text: string) => /^<\w+[\s>]/.test(text.trim())
/** Plain text → paragraphs (single line breaks kept); HTML stays as it is. */
export function textHtml(text: string) {
  const value = text.trim()
  if (!value) return ''
  if (isHtml(value)) return value
  return value
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('')
}
/** "**Name:** text", the name bolded at the start of the first paragraph. */
export function namedHtml({ name, text }: LootNamed) {
  const label = `<strong>${escapeHtml(name)}:</strong>`
  const html = textHtml(text)
  if (!html) return `<p>${label}</p>`
  return html.startsWith('<p>') ? html.replace('<p>', `<p>${label} `) : `<p>${label}</p>${html}`
}

/** The description HTML: the item's own text, then each block under a heading 4. */
export function lootDetailsHtml(sections: LootSections) {
  const unique = <T>(values: T[], key: (value: T) => string) =>
    values.filter((value, index) => values.findIndex((other) => key(other) === key(value)) === index && key(value).trim())
  const parts = unique(sections.intro, (t) => t).map(textHtml)
  for (const [key, title] of blockTitles) {
    if (key === 'benefits' || key === 'unique') {
      const lines = unique(sections[key], (t) => t)
      if (!lines.length) continue
      const body =
        key === 'benefits' ? `<ul>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : lines.map(textHtml).join('')
      parts.push(`<h4>${title}</h4>${body}`)
      continue
    }
    const named = unique(sections[key as 'onUse'], (entry) => `${entry.name}\u0000${entry.text}`)
    if (named.length) parts.push(`<h4>${title}</h4>${named.map(namedHtml).join('')}`)
  }
  return parts.join('')
}

/** Table 42's result, as the player reads it. */
export function uniqueText(unique: number) {
  if (unique === 1) return 'Chosen by the GM.'
  if (unique === 6) return 'Chosen by the player, with GM approval.'
  return `${uniqueResults[unique - 1] ?? 'Something unique'}.`
}
/** What the GM still has to do for a Table 42 result. `lost` is the property rolls it used up. */
export function uniqueGmNote(unique: number, lost: number) {
  const strength = `suggested strength ×${lost + 1}`
  const why = lost ? ` (it took the place of ${lost} other propert${lost === 1 ? 'y' : 'ies'})` : ''
  return `Complete this Unique power's mechanics${unique === 6 ? ' with the player' : ''}: ${strength}${why}.`
}
export function recoveryAbility(recovery: 'Recovery' | 'Restore'): LootNamed {
  return { name: `Buff of ${recovery}`, text: `Once per Floor, fully restore your ${recovery === 'Recovery' ? 'Health' : 'Mana'}. Use it when you choose.` }
}
export const recoveryGmNote = (recovery: 'Recovery' | 'Restore') => `Track the once-per-Floor use of its Buff of ${recovery}.`
export function skillPotionAbility(skill: string, rank: number, celestial: boolean): LootNamed {
  return {
    name: 'Drink',
    text: celestial ? `Permanently sets ${skill} to Rank 15.` : `Permanently adds ${rank} Rank${rank === 1 ? '' : 's'} to ${skill}.`,
  }
}
export const scrollAbility = (spell: string, rank: string | number): LootNamed => ({
  name: 'Read',
  text: `Cast ${spell} once at Rank ${rank}, with no Mana cost. The scroll is used up.`,
})
export const tomeAbility = (spell: string, rank: string | number): LootNamed => ({ name: 'Read', text: `Learn ${spell} at Rank ${rank}.` })
export const skillPotionGmNote = 'Apply the Ranks to the Skill\'s base Rank when it is drunk.'
export const earthPotionAbility: LootNamed = { name: 'Drink', text: 'Permanently grants the Skill benefit of an Earth hobby.' }
export const earthPotionGmNote = 'Choose the Earth hobby and complete its Skill benefit before it is drunk.'
export const bossNote =
  'Boss reward: highest value within the tier ranges; other table probabilities and property counts unchanged.'

/** Gear the generator rolled from Table 38 (not a database consumable or potion). */
export const isGeneratedGear = (notes: LootNotes | undefined) => !!notes?.rolls?.some((roll) => /^Item category/.test(roll))

export function mergeLootNotes(...notes: (LootNotes | undefined)[]): LootNotes | undefined {
  const rolls = notes.flatMap((n) => n?.rolls ?? []).filter(Boolean)
  const gm = [...new Set(notes.flatMap((n) => n?.gm ?? []).filter(Boolean))]
  return rolls.length || gm.length ? { rolls, gm } : undefined
}

// ---- Items generated before the block layout ----

type Reading = { sections: LootSections; rolls: string[]; gm: string[]; skills: Set<string>; spells: Set<string> }
/**
 * Sorts old description text into blocks. `units` are lines (old form; '' marks a paragraph break) or paragraphs
 * (plain-text form). Text that follows a Skill or Spell line belongs to it, as the old form wrote them.
 */
function readUnits(units: string[], reading: Reading, next: '\n' | '\n\n') {
  const { sections, gm } = reading
  let current: LootNamed | undefined
  let gap = false
  const open = (list: LootNamed[], name: string, text: string) => {
    current = { name, text: text.trim() }
    list.push(current)
  }
  for (const raw of units) {
    const text = raw.trim()
    if (!text) {
      gap = true
      continue
    }
    const joiner = gap ? '\n\n' : next
    gap = false
    let m: RegExpMatchArray | null
    // Old form.
    if ((m = text.match(/^Table 42 [([](\d)[)\]]: .*?\. (\d+) remaining normal rolls lost; suggested Unique power ×\d+\. GM: complete the mechanics.*$/))) {
      sections.unique.push(uniqueText(Number(m[1])))
      gm.push(uniqueGmNote(Number(m[1]), Number(m[2])))
      current = undefined
    } else if ((m = text.match(/^(?:Passive )?Skill (.+?): (?:Rank \d+|\+\d+ Rank) while held\/worn\.\s*([\s\S]*)$/))) open(sections.skills, m[1], m[2])
    else if ((m = text.match(/^Inherent Spell: (.+?); fixed Rank \d+; no Mana cost; cooldown [^.]*\.\s*([\s\S]*)$/))) open(sections.spells, m[1], m[2])
    else if ((m = text.match(/^External Buff of (Recovery|Restore): full (?:Health|Mana), once per Floor\./))) {
      sections.onUse.push(recoveryAbility(m[1] as 'Recovery'))
      gm.push(recoveryGmNote(m[1] as 'Recovery'))
      current = undefined
    } else if (/^Boss reward: highest value within the tier ranges/.test(text)) reading.rolls.push(bossNote)
    else if ((m = text.match(/^On consumption: permanently (?:add (\d+) Ranks to (.+?)|set (.+?) to Rank 15[^.]*)\. GM applies this/))) {
      sections.onUse.push(m[2] ? skillPotionAbility(m[2], Number(m[1]), false) : skillPotionAbility(m[3], 15, true))
      gm.push(skillPotionGmNote)
      current = undefined
    } else if (/^Silver Earth Box: one Earth Hobby Potion\./.test(text)) {
      sections.onUse.push(earthPotionAbility)
      gm.push(earthPotionGmNote)
      current = undefined
    } else if ((m = text.match(/^One-use (.+?), fixed Rank (\d+), no Mana cost\.$/)) || (m = text.match(/^One use of (.+?) at Rank (\d+), no Mana cost\.$/))) {
      sections.onUse.push(scrollAbility(m[1], m[2]))
      open(sections.spells, m[1], '')
    } else if ((m = text.match(/^(?:On consumption|When read): learn (.+?) at Rank (\d+)\.$/))) {
      sections.onUse.push(tomeAbility(m[1], m[2]))
      open(sections.spells, m[1], '')
    }
    // Plain-text form.
    else if ((m = text.match(/^Unique power(?:: (.+)|, (chosen .+))$/))) {
      sections.unique.push(m[1] ?? `${m[2][0].toUpperCase()}${m[2].slice(1)}`.replace(/ with GM/, ', with GM'))
      current = undefined
    } else if ((m = text.match(/^Once per Floor: fully restore your (?:Health|Mana) \(Buff of (Recovery|Restore)\)/))) {
      sections.onUse.push(recoveryAbility(m[1] as 'Recovery'))
      current = undefined
    } else if ((m = text.match(/^When drunk: permanently (?:adds (\d+) Ranks? to (.+?)|sets (.+?) to Rank 15)\.$/))) {
      sections.onUse.push(m[2] ? skillPotionAbility(m[2], Number(m[1]), false) : skillPotionAbility(m[3], 15, true))
      current = undefined
    } else if (/^When drunk: permanently grants the Skill benefit of an Earth hobby\.$/.test(text)) {
      sections.onUse.push(earthPotionAbility)
      current = undefined
    } else if ((m = text.match(/^([^:\n]+): ([\s\S]+)$/)) && (reading.skills.has(m[1]) || reading.spells.has(m[1])))
      open(reading.skills.has(m[1]) ? sections.skills : sections.spells, m[1], m[2])
    else if (current) current.text = current.text ? `${current.text}${joiner}${text}` : text
    else sections.intro.push(text)
  }
}

/** An effect from one "[Structured loot]" token ("skillRank Hide in Shadows 4", "drModifier  1"). */
function legacyEffect(token: string): Partial<EffectProperty> | undefined {
  const m = token.match(/^([a-z][A-Za-z]+) ([\s\S]*)$/)
  if (!m || !itemEffectPropertyTypes.some((type) => type.value === m[1])) return undefined
  let rest = m[2].trim()
  const slots = rest.match(/ ?\(slots ([^)]*)\)$/)
  if (slots) rest = rest.slice(0, slots.index).trim()
  const value = rest.match(/(?:^|\s)(-?\d+(?:\.\d+)?)$/)
  return {
    type: m[1] as EffectProperty['type'],
    target: value ? rest.slice(0, value.index).trim() : rest,
    value: value ? value[1] : '',
    slots: slots ? slots[1].split(',').map((s) => s.trim()).filter(Boolean) : [],
  }
}
const namesOf = (effects: Partial<EffectProperty>[], type: string) =>
  new Set(effects.filter((e) => e.type === type).map((e) => String(e.target ?? '')))

/**
 * Old generated text → the block layout (HTML) and its notes. Null when the text isn't the generator's.
 * `structured` (a box's stored item) gives the item's effects; otherwise the "[Structured loot]" summary does.
 */
export function cleanLegacyLootText(
  text: string,
  structured?: Pick<InventoryEntry, 'properties'>,
): { text: string; lootNotes?: LootNotes } | null {
  const at = text.indexOf(LEGACY_MARKER)
  if (at < 0) return null
  const summaryTokens = text.slice(at + LEGACY_MARKER.length).split(/;\s?/).map((t) => t.trim())
  const effects: Partial<EffectProperty>[] = structured?.properties.effects ?? summaryTokens.map(legacyEffect).filter((e): e is Partial<EffectProperty> => !!e)
  const reading: Reading = { sections: emptySections(), rolls: [], gm: [], skills: namesOf(effects, 'skillRank'), spells: namesOf(effects, 'inherentSpell') }
  // The roll trace is one line: "Silver Custom Box. Item category (Table 38): …; Table 40: 5 → …".
  const header = new RegExp(`^(?:(?:${tiers}) .+? Box|Generated (?:${tiers}) item)\\.(?: |$)`)
  const lines: string[] = []
  for (const line of text.slice(0, at).split('\n')) {
    const head = line.trim().match(header)?.[0]
    if (!head) lines.push(line)
    else reading.rolls.push(head.trim().replace(/\.$/, ''), ...line.trim().slice(head.length).split(/;\s?/).map((r) => r.trim()).filter(Boolean))
  }
  readUnits(lines, reading, '\n')
  if (reading.rolls.some((roll) => /^Item category/.test(roll))) {
    if (structured) reading.sections.benefits = lootBenefits(structured)
    else {
      const worn = summaryTokens[0] === 'weapon' ? 'while held' : 'while worn'
      const armor = summaryTokens.map((t) => t.match(/^Armor DR \+?(\d+)$/)?.[1]).find(Boolean)
      reading.sections.benefits = [armor ? `+${armor} Armor DR.` : '', ...effects.map((e) => lootEffectSentence(e, worn))].filter(Boolean)
    }
  }
  return {
    text: lootDetailsHtml(reading.sections),
    lootNotes: mergeLootNotes({ rolls: reading.rolls, gm: [...new Set(reading.gm)] }),
  }
}

/**
 * The plain-text form (an effects line, then paragraphs) → the block layout. Only for an item that carries
 * lootNotes, so only the generator's own text is read; null when the text already has headings.
 */
export function reformatLootText(text: string, lootNotes: LootNotes): string | null {
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  if (!paragraphs.length) return null
  const reading: Reading = { sections: emptySections(), rolls: [], gm: [], skills: new Set(), spells: new Set() }
  const benefits = paragraphs[0].split(/(?<=\.)\s+(?=[+A-Z-])/)
  const benefit = /^(?:[+-]\d|Resistant to |Vulnerable to |Immune to |Inherent Spell: )|Rank while (?:worn|held)\.$/
  if (lootNotes.rolls.some((roll) => /^Item category/.test(roll)) && benefits.every((line) => benefit.test(line))) {
    paragraphs.shift()
    reading.sections.benefits = benefits
    for (const line of benefits) {
      const skill = line.match(/^(.+?) [+-]\d+ Rank while (?:worn|held)\.$/)
      if (skill) reading.skills.add(skill[1])
      const spell = line.match(/^Inherent Spell: (.+?), Rank \d+/)
      if (spell) reading.spells.add(spell[1])
    }
  }
  readUnits(paragraphs, reading, '\n\n')
  return lootDetailsHtml(reading.sections)
}

/** Old description HTML (plain paragraphs only) → its text, or null when it has other markup a GM may have added. */
export function legacyHtmlText(html: string, needsMarker = true): string | null {
  if (needsMarker && !html.includes(LEGACY_MARKER)) return null
  if (/<(?!\/?p>|br\s*\/?>)[^>]*>/i.test(html)) return null
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/<\/?p>/gi, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim()
}

/** A box's stored item made before readable descriptions, rewritten; null when it needs nothing. */
export function cleanLegacyLootEntry<T extends InventoryEntry & LootDescribed>(item: T): T | null {
  const notes = String(item.notes ?? '')
  const details = String(item.properties?.details ?? '')
  if (!notes.includes(LEGACY_MARKER)) return null
  // The old description was details, then notes; clean them together so a trace in either is found.
  const cleaned = cleanLegacyLootText(`${details}\n\n${notes}`, item)
  if (!cleaned) return null
  return {
    ...item,
    notes: '',
    lootNotes: mergeLootNotes(item.lootNotes, cleaned.lootNotes),
    properties: { ...item.properties, details: cleaned.text },
  }
}
