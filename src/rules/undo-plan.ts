/**
 * Undoing a damage or healing card: what the action changed on each actor it touched (health, conditions and
 * effects, dying and dead, killing-blow counters, combat-tracker defeat), worked out from plain snapshots taken
 * before and after it, so the card's Undo puts back exactly that and leaves later changes alone.
 */

type Doc = Record<string, any>

/** Kept out of the comparison: bookkeeping, and embedded collections (compared as documents of their own). */
const SKIP = new Set(['_stats', 'items', 'effects'])

const isPlainObject = (value: unknown): value is Doc => !!value && typeof value === 'object' && !Array.isArray(value)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The update that turns `after` back into `before`: changed paths get their old value, paths the action added are
 * deleted (`-=key`). Arrays count as one value.
 */
export function revertUpdate(before: Doc = {}, after: Doc = {}, prefix = '', update: Doc = {}): Doc {
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!prefix && (SKIP.has(key) || key === '_id')) continue
    const path = prefix ? `${prefix}.${key}` : key
    const had = Object.prototype.hasOwnProperty.call(before, key)
    const has = Object.prototype.hasOwnProperty.call(after, key)
    if (!had) {
      update[prefix ? `${prefix}.-=${key}` : `-=${key}`] = null
    } else if (!has) {
      update[path] = before[key]
    } else if (isPlainObject(before[key]) && isPlainObject(after[key])) {
      revertUpdate(before[key], after[key], path, update)
    } else if (!same(before[key], after[key])) {
      update[path] = before[key]
    }
  }
  return update
}

export type CollectionUndo = {
  /** Documents the action removed: created again with their old ids. */
  create: Doc[]
  /** Ids of documents the action added. */
  delete: string[]
  /** Documents the action changed: `_id` plus the paths to put back. */
  update: Doc[]
}

/** Effects or items: what to create, delete and update to undo the action. */
export function collectionUndo(before: Doc[] = [], after: Doc[] = []): CollectionUndo {
  const afterById = new Map(after.map((doc) => [doc._id, doc]))
  const beforeIds = new Set(before.map((doc) => doc._id))
  const undo: CollectionUndo = { create: [], delete: [], update: [] }
  for (const doc of before) {
    const now = afterById.get(doc._id)
    if (!now) undo.create.push(doc)
    else {
      const update = revertUpdate(doc, now)
      if (Object.keys(update).length) undo.update.push({ _id: doc._id, ...update })
    }
  }
  for (const doc of after) if (!beforeIds.has(doc._id)) undo.delete.push(doc._id)
  return undo
}

/** One actor as the undo sees it: its source data and its combatants' defeated marks. */
export type ActorSnapshot = { uuid: string; data: Doc; combatants: { uuid: string; defeated: boolean }[] }

export type ActorUndo = {
  uuid: string
  actor: Doc
  effects: CollectionUndo
  items: CollectionUndo
  combatants: { uuid: string; defeated: boolean }[]
}

const emptyCollection = (undo: CollectionUndo) => !undo.create.length && !undo.delete.length && !undo.update.length

/** Every actor's undo, leaving out actors the action didn't change. */
export function undoPlan(before: ActorSnapshot[], after: ActorSnapshot[]): ActorUndo[] {
  const plans: ActorUndo[] = []
  for (const old of before) {
    const now = after.find((entry) => entry.uuid === old.uuid)
    if (!now) continue
    const plan: ActorUndo = {
      uuid: old.uuid,
      actor: revertUpdate(old.data, now.data),
      effects: collectionUndo(old.data.effects, now.data.effects),
      items: collectionUndo(
        (old.data.items ?? []).map(({ effects, ...item }: Doc) => item),
        (now.data.items ?? []).map(({ effects, ...item }: Doc) => item),
      ),
      combatants: old.combatants.filter((entry) => {
        const current = now.combatants.find((other) => other.uuid === entry.uuid)
        return current && current.defeated !== entry.defeated
      }),
    }
    if (Object.keys(plan.actor).length || !emptyCollection(plan.effects) || !emptyCollection(plan.items) || plan.combatants.length) plans.push(plan)
  }
  return plans
}

/**
 * The undo for the documents as they are now: documents already gone aren't deleted or updated again, and
 * documents already back aren't created twice.
 */
export function pendingUndo(undo: CollectionUndo, existing: Set<string>): CollectionUndo {
  return {
    create: undo.create.filter((doc) => !existing.has(doc._id)),
    delete: undo.delete.filter((id) => existing.has(id)),
    update: undo.update.filter((doc) => existing.has(doc._id)),
  }
}
