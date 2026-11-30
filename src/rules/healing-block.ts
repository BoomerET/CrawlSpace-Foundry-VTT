/**
 * Skills and spells have one Damage/Healing block: its formula and Rank upgrade formulas are damage, or with
 * Healing ticked the health slots they restore. Before that a heal kept its own formulas in `healing`
 * (formula, rank5, rank10, rank15); an attack that also heals its caster (Drain Life) still does.
 */
import { tierValue } from './rank-values.ts'

const filled = (value: unknown) => String(value ?? '').trim()
const HEAL_TIERS = ['formula', 'rank5', 'rank10', 'rank15'] as const
const DAMAGE_TIERS = ['rank5Damage', 'rank10Damage', 'rank15Damage'] as const

/**
 * Item source with only a healing formula: it moves into the Damage/Healing block with Healing ticked. An item
 * with damage too (an attack that heals its caster) keeps both as they are. Returns whether it moved.
 */
export function migrateHealingBlock(source: any): boolean {
  const healing = source?.healing
  if (!healing || typeof healing !== 'object' || !HEAL_TIERS.some((key) => filled(healing[key]))) return false
  const damage = source.damage ?? {}
  const upgrades = source.upgrades ?? {}
  if (filled(damage.formula) || DAMAGE_TIERS.some((key) => filled(upgrades[key]))) return false
  source.damage = { ...damage, formula: filled(healing.formula), healing: true }
  source.upgrades = { ...upgrades, rank5Damage: filled(healing.rank5), rank10Damage: filled(healing.rank10), rank15Damage: filled(healing.rank15) }
  source.healing = { formula: '', rank5: '', rank10: '', rank15: '' }
  return true
}

/** The healing formula as written for this Rank: the Damage/Healing block's when it heals, else the old healing fields. */
export function healingFormulaAtRank(system: any, rank: number): string {
  const up = system?.upgrades ?? {}
  if (system?.damage?.healing) return tierValue(rank, { base: system.damage.formula, rank5: up.rank5Damage, rank10: up.rank10Damage, rank15: up.rank15Damage })
  const heal = system?.healing ?? {}
  return tierValue(rank, { base: heal.formula, rank5: heal.rank5, rank10: heal.rank10, rank15: heal.rank15 })
}
