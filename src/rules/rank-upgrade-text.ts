/**
 * A skill's or spell's Rank upgrades written out as a "Rank upgrades" section of its description, so they can be read
 * without opening the editor. Build tools add it to pack documents (tools/rank-upgrade-text.mjs); a roll card leaves it
 * out, since the card already shows the upgrades the user has reached (effects/use-conditions.ts).
 *
 * The section is a heading and a list, which survive editing the description. Writing it again replaces the old one.
 */
import { damageModeOf } from './damage-effects.ts'

export const RANK_UPGRADES_HEADING = 'Rank upgrades'
const TIERS = [5, 10, 15] as const

/** The written section: a "Rank upgrades" heading of any level and the list right after it. */
const SECTION = /\s*<h[1-6][^>]*>\s*Rank upgrades\s*<\/h[1-6]>\s*<ul[^>]*>[\s\S]*?<\/ul>/gi

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const filled = (value: unknown) => String(value ?? '').trim()
const sentence = (text: string) => (/[.!?…)"”’]$/.test(text) ? text : `${text}.`)

/** "2d4+RANK_DIE+INT" → "2d4 + Rank die + INT"; "2*RANK_DIE" → "2 × Rank die". */
export function readableFormula(formula: string): string {
  return filled(formula)
    .replace(/\bRANK_DIE\b/gi, 'Rank die')
    .replace(/\bRANK\b/gi, 'Rank')
    .replace(/\s*\*\s*/g, ' × ')
    .replace(/\s*([+−-])\s*/g, ' $1 ')
    .replace(/^ ([+−-]) /, '$1')
    .trim()
}

/** The description without its written Rank upgrades. */
export function stripRankUpgradeText(description: unknown): string {
  return String(description ?? '').replace(SECTION, '').trim()
}

/** One line per Rank tier that changes something: the upgrade's text, then its numbers. */
export function rankUpgradeLines(system: any): { rank: number; text: string }[] {
  const up = system?.upgrades ?? {}
  const heal = system?.healing ?? {}
  const effect = system?.damageEffect ?? {}
  const multiplies = !!effect.enabled && damageModeOf(effect.damageMode) !== 'add'
  const dice = damageModeOf(effect.damageMode) === 'multiplyDice'
  const trigger = !!effect.enabled && !!filled(effect.condition?.type)
  const lines: { rank: number; text: string }[] = []
  for (const rank of TIERS) {
    const parts: string[] = []
    const text = filled(up[`rank${rank}`])
    // Numbers the upgrade's own text already states ("The cooldown is 10 hours") aren't repeated.
    const said = (...values: string[]) => values.every((value) => text.toLowerCase().replace(/\s+/g, '').includes(value.toLowerCase().replace(/\s+/g, '')))
    if (text) parts.push(sentence(text))
    const damage = filled(up[`rank${rank}Damage`])
    if (damage) {
      if (multiplies) {
        if (!said(`×${damage}`) && !said(`x${damage}`)) parts.push(`${dice ? 'Damage dice' : 'Total damage'} ×${readableFormula(damage)}.`)
      } else if (system?.damage?.healing) parts.push(`Heals ${readableFormula(damage)}.`)
      else parts.push(`Damage ${readableFormula(damage)}.`)
    }
    const types = (up[`rank${rank}DamageTypes`] ?? []).map(filled).filter(Boolean)
    if (types.length && !multiplies && !system?.damage?.healing && !said(...types)) parts.push(`Damage type ${types.join(' and ')}.`)
    const healing = filled(heal[`rank${rank}`])
    if (healing) parts.push(`Heals ${readableFormula(healing)}.`)
    const threshold = trigger ? filled(effect.condition?.[`rank${rank}`]) : ''
    if (threshold && !said(`${threshold}%`)) parts.push(`Works on a target at ${threshold}% health or less.`)
    const cooldown = filled(up[`rank${rank}Cooldown`])
    if (cooldown && !said(cooldown)) parts.push(`Cooldown ${cooldown}.`)
    if (parts.length) lines.push({ rank, text: parts.join(' ') })
  }
  return lines
}

/** The section's HTML, or '' when no Rank tier changes anything. */
export function rankUpgradeHtml(system: any): string {
  const lines = rankUpgradeLines(system)
  if (!lines.length) return ''
  // An upgrade written over several lines (Magic Missile's Mana costs) keeps them.
  const items = lines.map(({ rank, text }) => `<li><strong>Rank ${rank}:</strong> ${esc(text).replace(/\s*\n\s*/g, '<br>')}</li>`).join('')
  return `<h3 class="rank-upgrades">${RANK_UPGRADES_HEADING}</h3><ul class="rank-upgrades">${items}</ul>`
}

/** The description with its Rank upgrades section written from the item's data (replacing any earlier one). */
export function withRankUpgradeText(system: any): string {
  const base = stripRankUpgradeText(system?.description)
  return `${base}${rankUpgradeHtml(system)}`
}
