/**
 * A roll's dice for a tooltip on an attack card ("1d20 + 3: 7 + 3 = 10", kept dice plain and dropped ones struck
 * out with ~). Pure module: takes a roll's JSON-ish shape.
 */
export type TooltipRoll = {
  formula?: string
  total?: number
  dice?: { faces?: number; results?: { result: number; active?: boolean; discarded?: boolean }[] }[]
}

export function rollTooltip(roll: TooltipRoll | null | undefined) {
  if (!roll) return ''
  const dice = (roll.dice ?? [])
    .map((die) => `d${die.faces ?? '?'}: ${(die.results ?? []).map((result) => (result.active === false || result.discarded ? `~${result.result}~` : String(result.result))).join(', ')}`)
    .join('; ')
  const total = Number.isFinite(Number(roll.total)) ? ` = ${Math.floor(Number(roll.total))}` : ''
  return [roll.formula ?? '', dice ? `(${dice})` : ''].filter(Boolean).join(' ') + total
}
