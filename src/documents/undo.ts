/**
 * A damage or healing card's Undo: snapshots of every actor the action may touch (the target, the attacker
 * and the spell credited with a killing blow), taken before it and once its follow-on writes settle, and the
 * changes between them put back on Undo (rules/undo-plan.ts).
 */
import { pendingUndo, undoPlan, type ActorSnapshot, type ActorUndo } from '../rules/undo-plan'
import { statsUpdate } from '../rules/game-stats'
import { holdingStats } from '../effects/game-stats'

/** Combatants standing for this actor, in any combat. */
export function combatantsOf(actor: any): any[] {
  const list: any[] = []
  for (const combat of game.combats ?? []) for (const combatant of combat.combatants) if (combatant.actor?.uuid === actor.uuid) list.push(combatant)
  return list
}

export function snapshotActor(actor: any): ActorSnapshot {
  return {
    uuid: actor.uuid,
    data: actor.toObject(),
    combatants: combatantsOf(actor).map((combatant) => ({ uuid: combatant.uuid, defeated: !!combatant.defeated })),
  }
}

const WATCHED = ['Actor', 'ActiveEffect', 'Item', 'Combatant']
const HOOKS = WATCHED.flatMap((name) => ['create', 'update', 'delete'].map((action) => `${action}${name}`))

/**
 * Wait until documents stop changing: hooks that react to the action (a death ending "until you die"
 * conditions, a triggered rule the GM carries out) write after it returns.
 */
export function settle(quietMs = 150, maxMs = 2000): Promise<void> {
  return new Promise((resolve) => {
    let timer: any
    const ids: [string, number][] = []
    const done = () => {
      clearTimeout(timer)
      clearTimeout(limit)
      for (const [hook, id] of ids) Hooks.off(hook, id)
      resolve()
    }
    const bump = () => {
      clearTimeout(timer)
      timer = setTimeout(done, quietMs)
    }
    for (const hook of HOOKS) ids.push([hook, Hooks.on(hook, bump)])
    const limit = setTimeout(done, maxMs)
    bump()
  })
}

/** The actors an action may change, by UUID: the target, the attacker, and the actor of the killing-blow spell. */
export async function involvedActors(target: any, uuids: (string | undefined)[]) {
  const actors = new Map<string, any>([[target.uuid, target]])
  for (const uuid of uuids) {
    if (!uuid) continue
    const doc: any = await fromUuid(uuid).catch(() => null)
    const actor = doc?.documentName === 'Actor' ? doc : doc?.actor
    if (actor?.documentName === 'Actor') actors.set(actor.uuid, actor)
  }
  return [...actors.values()]
}

/** Run an action and return what undoes it. */
export async function recordUndo<T>(actors: any[], action: () => Promise<T>): Promise<{ result: T; undo: ActorUndo[] }> {
  // Gameplay stats waiting to be written go first and wait until after, so Undo takes back only this action's counts.
  return holdingStats(async () => {
    const before = actors.map(snapshotActor)
    const result = await action()
    await settle()
    return { result, undo: undoPlan(before, actors.map(snapshotActor)) }
  })
}

/** Put back what an action changed. Actors the user may not write are skipped (the GM relay calls this). */
export async function applyUndo(plans: ActorUndo[], user: any = game.user) {
  for (const plan of plans ?? []) {
    const actor: any = await fromUuid(plan.uuid).catch(() => null)
    if (actor?.documentName !== 'Actor' || !actor.testUserPermission(user, 'OWNER')) continue
    const effects = pendingUndo(plan.effects, new Set(actor.effects.map((effect: any) => effect.id)))
    const items = pendingUndo(plan.items, new Set(actor.items.map((item: any) => item.id)))
    // Effects the action added go first, so a status it put on doesn't block the one it took off coming back.
    if (effects.delete.length) await actor.deleteEmbeddedDocuments('ActiveEffect', effects.delete)
    if (items.delete.length) await actor.deleteEmbeddedDocuments('Item', items.delete)
    // Stats counted by the action come off what the actor has now (rules/game-stats.ts), with the rest of its undo.
    const update = { ...(plan.actor ?? {}), ...(plan.stats ? statsUpdate(actor.flags?.crawlspace?.stats, plan.stats) : {}) }
    if (Object.keys(update).length) await actor.update(update, { crawlspaceUndo: true })
    if (items.create.length) await actor.createEmbeddedDocuments('Item', items.create, { keepId: true })
    if (items.update.length) await actor.updateEmbeddedDocuments('Item', items.update)
    if (effects.create.length) await actor.createEmbeddedDocuments('ActiveEffect', effects.create, { keepId: true })
    if (effects.update.length) await actor.updateEmbeddedDocuments('ActiveEffect', effects.update)
    for (const entry of plan.combatants ?? []) {
      const combatant: any = await fromUuid(entry.uuid).catch(() => null)
      if (combatant && combatant.defeated !== entry.defeated) await combatant.update({ defeated: entry.defeated })
    }
  }
}
