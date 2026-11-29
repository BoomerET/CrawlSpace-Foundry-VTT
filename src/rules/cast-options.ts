/**
 * Cast options: a spell cast for more or less Mana than usual, doing something different at each cost (Magic Missile
 * from Rank 5: 3 Mana for −4 damage, 4 Mana for −2, 6 Mana for an extra Rank die). Each option names its Mana and what
 * it changes; the usual cast (the spell's own Mana) is always one of the choices. Pure module.
 */
import { splitRankDice } from './core.ts'
import { joinFormula } from './damage-effects.ts'

export type CastOption = {
  /** What the option is called on its button ("Weak missile"); blank: its Mana cost. */
  label: string
  /** Its Mana cost, as the spell's own Mana is written ("3"); blank costs what the spell does. */
  mana: string
  /** The Rank the spell needs before the option can be chosen. */
  minRank: number
  /**
   * Its damage: blank keeps the spell's; a change that starts with + or − ("−4", "+RANK_DIE") goes on top of the
   * spell's damage at its Rank; anything else replaces it ("3d4+INT").
   */
  damage: string
  /** Damage types for this option; empty keeps the spell's at its Rank. */
  types: string[]
  /** Its healing, read like `damage`. */
  healing: string
  /** What it does, shown with the choice. */
  details: string
}

/** One choice when casting: index −1 is the spell's usual cast. `named`: its label is a name, not just its Mana. */
export type CastChoice = { index: number; label: string; named: boolean; mana: number; details: string; option: CastOption | null }

/** A Mana cost written as text ("5", "5 Mana") as a whole number; anything else is 0. */
export function manaNumber(text: unknown) {
  const cost = Number(String(text ?? '').replace(/[^\d.-]/g, ''))
  return Number.isFinite(cost) ? Math.floor(cost) : 0
}

/** The book's minus sign (−) and dashes read as a minus. */
const normalize = (text: unknown) => String(text ?? '').trim().replace(/[−–—]/g, '-')

/** A change on top of the spell's own formula, rather than a formula of its own. */
export const isAdjustment = (text: unknown) => /^[+-]/.test(normalize(text))

/** Saved options, cleaned up: a cost or a change, and a whole minimum Rank. */
export function normalizeCastOptions(value: unknown): CastOption[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry: any) => ({
      label: String(entry.label ?? '').trim(),
      mana: String(entry.mana ?? '').trim(),
      minRank: Math.max(0, Math.floor(Number(entry.minRank) || 0)),
      damage: String(entry.damage ?? '').trim(),
      types: Array.isArray(entry.types) ? entry.types.map(String).filter(Boolean) : [],
      healing: String(entry.healing ?? '').trim(),
      details: String(entry.details ?? '').trim(),
    }))
    .filter((entry) => entry.mana || entry.damage || entry.healing || entry.types.length || entry.details || entry.label)
}

/**
 * The choices a caster has at this Rank: the usual cast, then each option the Rank allows, cheapest first. A spell
 * with no option open at its Rank has only the usual cast (and is cast straight away).
 */
export function castChoices(spell: { name?: string; mana: unknown; rank: number; options: unknown }, usualLabel = 'Usual'): CastChoice[] {
  const usual = manaNumber(spell.mana)
  const open = normalizeCastOptions(spell.options)
    .map((option, index) => ({ option, index }))
    .filter(({ option }) => spell.rank >= option.minRank)
  const usualChoice: CastChoice = { index: -1, label: usualLabel, named: true, mana: usual, details: '', option: null }
  if (!open.length) return [usualChoice]
  const choices: CastChoice[] = [
    usualChoice,
    ...open.map(({ option, index }) => {
      const mana = option.mana ? manaNumber(option.mana) : usual
      return { index, label: option.label || `${mana} Mana`, named: !!option.label, mana, details: option.details, option }
    }),
  ]
  return choices.sort((a, b) => a.mana - b.mana || a.index - b.index)
}

/**
 * A damage (or healing) formula with an option's change: on top of it, or in its place. Rank dice the change adds
 * ("+RANK_DIE") go with the formula's own Rank dice, which a Critical Hit doesn't double.
 */
export function applyCastChange(base: { formula: string; rankDice?: string }, change: string, rank: number): { formula: string; rankDice: string } {
  const text = normalize(change)
  if (!text) return { formula: base.formula, rankDice: base.rankDice ?? '' }
  const split = splitRankDice(text, rank)
  const withRank = (formula: string) => formula.replace(/\bRANK\b/gi, String(rank))
  if (!isAdjustment(text)) return { formula: withRank(split.base), rankDice: split.dice }
  // "+RANK_DIE" leaves "" behind; "-4" stays "-4".
  const rest = split.base === '0' ? '' : withRank(split.base)
  return { formula: joinFormula(base.formula, rest), rankDice: joinFormula(base.rankDice, split.dice) }
}
