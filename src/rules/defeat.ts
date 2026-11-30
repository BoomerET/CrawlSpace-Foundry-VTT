/**
 * Dying and dead follow health: a crawler is Dying on its last slot (rules/core.ts dyingAfterHealthChange),
 * and anyone at 0 health is dead (the Defeated status, and defeated in the combat tracker). Healing back above 0
 * takes "dead" away again, and healing a Dying crawler past its last slot ends Dying.
 */
import { dyingAfterHealthChange } from './core.ts'

export function statusesAfterHealth(previous: number, next: number, dying: boolean, crawler: boolean) {
  return { dying: crawler ? dyingAfterHealthChange(previous, next, dying) : dying, dead: next <= 0 }
}

type StatusActor = { statuses: Set<string>; toggleStatusEffect: (id: string, options: Record<string, unknown>) => Promise<unknown> }
type DefeatCombatant = { defeated: boolean; isOwner?: boolean; update: (data: Record<string, unknown>) => Promise<unknown> }

/** Put the actor's dead status, and its combatants' defeated marks, in step with `dead`. */
export async function syncDead(actor: StatusActor, combatants: DefeatCombatant[], dead: boolean, deadId = 'dead') {
  if (actor.statuses.has(deadId) !== dead) await actor.toggleStatusEffect(deadId, dead ? { active: true, overlay: true } : { active: false })
  for (const combatant of combatants) if (!!combatant.defeated !== dead && combatant.isOwner !== false) await combatant.update({ defeated: dead })
}

/** Put the actor's Dying status in step with `dying`. */
export async function syncDying(actor: StatusActor, dying: boolean) {
  if (actor.statuses.has('dying') !== dying) await actor.toggleStatusEffect('dying', { active: dying })
}
