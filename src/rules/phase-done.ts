/**
 * Which combatants have finished their part of a phase, worked out from the round's declarations, so the marks
 * follow play even when it runs out of order (a crawler Evades, or damage is rolled, before every mob has declared):
 *   - Mob Action Declaration: a mob has declared all its Actions (bosses and Elites: one per crawler).
 *   - Crawler Reaction: a crawler has answered every attack declared against it this round.
 *   - Mob Actions Resolution: a mob has declared all its Actions and each is resolved: damage rolled, or every target
 *     Evaded or Blocked it so there is no damage to roll.
 * Pure module (combat/combat.ts applies it when a phase starts and after each declaration, answer and damage roll).
 */
export type DoneDeclaration = {
  round: number
  mobCombatantId: string
  damageRolled?: boolean
  targets: { combatantId: string; response?: { hit?: boolean } | null }[]
}

/** An attack is resolved once its damage is rolled, or when every target answered it without being hit (nothing to roll). */
export const resolved = (entry: DoneDeclaration) =>
  !!entry.damageRolled || (entry.targets.length > 0 && entry.targets.every((target) => !!target.response && target.response.hit === false))

/** `actions`: the mob's Actions this round (null for one). `moved`: those it spent moving, so it has none to declare. */
export function autoDone(phaseId: string, combatantId: string, declarations: DoneDeclaration[], round: number, actions: number | null = null, moved = 0) {
  const current = declarations.filter((entry) => entry.round === round)
  if (phaseId === 'mobDeclaration' || phaseId === 'mobResolution') {
    const own = current.filter((entry) => entry.mobCombatantId === combatantId)
    const toDeclare = Math.max(1, Math.floor(Number(actions) || 1)) - Math.max(0, Math.floor(Number(moved) || 0))
    if (toDeclare <= 0) return phaseId === 'mobDeclaration' || own.every(resolved)
    if (!own.length || own.length < toDeclare) return false
    return phaseId === 'mobDeclaration' || own.every(resolved)
  }
  if (phaseId === 'crawlerReaction') {
    const targeted = current.flatMap((entry) => entry.targets.filter((target) => target.combatantId === combatantId))
    return targeted.length > 0 && targeted.every((target) => !!target.response)
  }
  return false
}

/**
 * End Turn on the combat tracker, for a player: which of their combatants acting in this phase it marks done, Actions
 * left or not. The ones they have selected, else their own character's, else all of theirs not yet done.
 */
export function endTurnTargets(active: string[], done: string[], owned: string[], selected: string[] = [], character: string[] = []) {
  const open = active.filter((id) => owned.includes(id) && !done.includes(id))
  for (const preferred of [selected, character]) {
    const picked = open.filter((id) => preferred.includes(id))
    if (picked.length) return picked
  }
  return open
}
