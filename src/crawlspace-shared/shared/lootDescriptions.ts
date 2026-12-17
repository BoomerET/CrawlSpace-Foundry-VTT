/**
 * Plain-language descriptions for generated loot.
 *
 * A generated item's description says what it does ("+1 Damage Resistance.", "Resistant to Sonic damage.") and
 * then any granted Skill or Spell text. The generator's roll trace and the notes it leaves for the GM ("complete
 * this Unique power") travel beside the item as `lootNotes`; in Foundry they become `flags.crawlspace.lootNotes`,
 * shown only to the GM on the item sheet.
 *
 * Items generated before this kept everything in their text, closed by a "[Structured loot]" summary. That marker
 * is only ever written by the generator, so `cleanLegacyLootText` can recognise those items and rewrite them.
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

/** The effects line of a generated item: Armor DR, then each effect, as short sentences. */
export function lootSummary(item: Pick<InventoryEntry, 'properties'>): string {
  const p = item.properties
  const worn = p.itemType === 'weapon' ? 'while held' : 'while worn'
  const armor = number(p.armorDr)
  return [armor ? `${signed(armor)} Armor DR.` : '', ...(p.effects ?? []).filter((e) => e.type).map((e) => lootEffectSentence(e, worn))]
    .filter(Boolean)
    .join(' ')
}

/** Table 42's result, as the player reads it. */
export function uniqueText(unique: number) {
  if (unique === 1) return 'Unique power, chosen by the GM.'
  if (unique === 6) return 'Unique power, chosen by the player with GM approval.'
  return `Unique power: ${uniqueResults[unique - 1] ?? 'something unique'}.`
}
/** What the GM still has to do for a Table 42 result. `lost` is the property rolls it used up. */
export function uniqueGmNote(unique: number, lost: number) {
  const strength = `suggested strength ×${lost + 1}`
  const why = lost ? ` (it took the place of ${lost} other propert${lost === 1 ? 'y' : 'ies'})` : ''
  return `Complete this Unique power's mechanics${unique === 6 ? ' with the player' : ''}: ${strength}${why}.`
}
export function recoveryText(recovery: 'Recovery' | 'Restore') {
  return `Once per Floor: fully restore your ${recovery === 'Recovery' ? 'Health' : 'Mana'} (Buff of ${recovery}). Use it when you choose.`
}
export const recoveryGmNote = (recovery: 'Recovery' | 'Restore') => `Track the once-per-Floor use of its Buff of ${recovery}.`
export function skillPotionText(skill: string, rank: number, celestial: boolean) {
  return celestial ? `When drunk: permanently sets ${skill} to Rank 15.` : `When drunk: permanently adds ${rank} Rank${rank === 1 ? '' : 's'} to ${skill}.`
}
export const skillPotionGmNote = 'Apply the Ranks to the Skill\'s base Rank when it is drunk.'
export const earthPotionText = 'When drunk: permanently grants the Skill benefit of an Earth hobby.'
export const earthPotionGmNote = 'Choose the Earth hobby and complete its Skill benefit before it is drunk.'
export const bossNote =
  'Boss reward: highest value within the tier ranges; other table probabilities and property counts unchanged.'

/** A generated item's description: the effects line, then each paragraph of granted text. */
export function composeLootDetails(summary: string, paragraphs: string[]) {
  return [summary, ...paragraphs]
    .map((text) => text.trim())
    .filter(Boolean)
    .filter((text, index, all) => all.indexOf(text) === index)
    .join('\n\n')
}

export function mergeLootNotes(...notes: (LootNotes | undefined)[]): LootNotes | undefined {
  const rolls = notes.flatMap((n) => n?.rolls ?? []).filter(Boolean)
  const gm = [...new Set(notes.flatMap((n) => n?.gm ?? []).filter(Boolean))]
  return rolls.length || gm.length ? { rolls, gm } : undefined
}

// ---- Items generated before readable descriptions ----

/** A line of old generated prose, rewritten. Returns the new line (or '' to drop it) and anything for the GM. */
function cleanLegacyLine(line: string): { text: string; gm?: string; roll?: string } {
  const text = line.trim()
  let m = text.match(
    /^Table 42 [([](\d)[)\]]: .*?\. (\d+) remaining normal rolls lost; suggested Unique power ×\d+\. GM: complete the mechanics.*$/,
  )
  if (m) return { text: uniqueText(Number(m[1])), gm: uniqueGmNote(Number(m[1]), Number(m[2])) }
  m = text.match(/^(?:Passive )?Skill (.+?): (?:Rank \d+|\+\d+ Rank) while held\/worn\.\s*([\s\S]*)$/)
  if (m) return { text: m[2] ? `${m[1]}: ${m[2]}` : '' }
  m = text.match(/^Inherent Spell: (.+?); fixed Rank \d+; no Mana cost; cooldown [^.]*\.\s*([\s\S]*)$/)
  if (m) return { text: m[2] ? `${m[1]}: ${m[2]}` : '' }
  m = text.match(/^External Buff of (Recovery|Restore): full (?:Health|Mana), once per Floor\..*$/)
  if (m) return { text: recoveryText(m[1] as 'Recovery'), gm: recoveryGmNote(m[1] as 'Recovery') }
  if (/^Boss reward: highest value within the tier ranges/.test(text)) return { text: '', roll: bossNote }
  m = text.match(/^On consumption: permanently (?:add (\d+) Ranks to (.+?)|set (.+?) to Rank 15[^.]*)\. GM applies this/)
  if (m) return { text: m[2] ? skillPotionText(m[2], Number(m[1]), false) : skillPotionText(m[3], 15, true), gm: skillPotionGmNote }
  if (/^Silver Earth Box: one Earth Hobby Potion\./.test(text)) return { text: earthPotionText, gm: earthPotionGmNote }
  return { text }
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

/**
 * Old generated text → readable text and its notes. Null when the text isn't the generator's.
 * `structured` (a box's stored item) gives the item's effects; otherwise the "[Structured loot]" summary does.
 */
export function cleanLegacyLootText(
  text: string,
  structured?: Pick<InventoryEntry, 'properties'>,
): { text: string; lootNotes?: LootNotes } | null {
  const at = text.indexOf(LEGACY_MARKER)
  if (at < 0) return null
  const summaryTokens = text.slice(at + LEGACY_MARKER.length).split(/;\s?/).map((t) => t.trim())
  const lines = text.slice(0, at).split('\n')
  const rolls: string[] = []
  const gm: string[] = []
  // The roll trace is one line: "Silver Custom Box. Item category (Table 38): …; Table 40: 5 → …".
  const header = new RegExp(`^(?:(?:${tiers}) .+? Box|Generated (?:${tiers}) item)\\.(?: |$)`)
  const kept: string[] = []
  for (const line of lines) {
    if (header.test(line.trim())) {
      const head = line.trim().match(header)![0].trim().replace(/\.$/, '')
      rolls.push(head, ...line.trim().slice(head.length + 1).split(/;\s?/).map((r) => r.trim()).filter(Boolean))
      continue
    }
    const cleaned = cleanLegacyLine(line)
    if (cleaned.gm) gm.push(cleaned.gm)
    if (cleaned.roll) rolls.push(cleaned.roll)
    kept.push(cleaned.text)
  }
  const generatedGear = rolls.some((roll) => /^Item category/.test(roll))
  let summary = ''
  if (generatedGear) {
    if (structured) summary = lootSummary(structured)
    else {
      const worn = summaryTokens[0] === 'weapon' ? 'while held' : 'while worn'
      const armor = summaryTokens.map((t) => t.match(/^Armor DR \+?(\d+)$/)?.[1]).find(Boolean)
      const effects = summaryTokens.map(legacyEffect).filter((e): e is Partial<EffectProperty> => !!e)
      summary = [armor ? `+${armor} Armor DR.` : '', ...effects.map((e) => lootEffectSentence(e, worn))].filter(Boolean).join(' ')
    }
  }
  const paragraphs = kept
    .join('\n')
    .split(/\n{2,}/)
    .map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean).join('\n'))
  return { text: composeLootDetails(summary, paragraphs), lootNotes: mergeLootNotes({ rolls, gm: [...new Set(gm)] }) }
}

/** Old description HTML (plain paragraphs only) → its text, or null when it has other markup a GM may have added. */
export function legacyHtmlText(html: string): string | null {
  if (!html.includes(LEGACY_MARKER)) return null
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
