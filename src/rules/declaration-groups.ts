/**
 * Declaration cards that hold several attacks (combat/combat.ts). Pure module.
 *   - Attacks declared together (Declare for all mobs) share one card.
 *   - A new attack aimed at the same crawlers as a card this round joins that card, so each crawler's incoming attacks
 *     stay together, unless every attack on it is already resolved.
 */
import { resolved, type DoneDeclaration } from './phase-done.ts'

export type GroupedDeclaration = DoneDeclaration & { id: string; messageId?: string }

/** The crawlers an attack is aimed at, as one key (order doesn't matter). */
export const targetKey = (targetIds: string[]) => [...new Set(targetIds)].sort().join(',')

/**
 * The card a new attack on these targets joins: the latest one this round aimed at exactly the same crawlers with an
 * attack still unresolved. Null when it should get a card of its own.
 */
export function cardToJoin(declarations: GroupedDeclaration[], round: number, targetIds: string[]): string | null {
  const key = targetKey(targetIds)
  if (!key) return null
  const cards = new Map<string, GroupedDeclaration[]>()
  for (const entry of declarations) {
    if (entry.round !== round || !entry.messageId) continue
    cards.set(entry.messageId, [...(cards.get(entry.messageId) ?? []), entry])
  }
  let found: string | null = null
  for (const [messageId, entries] of cards) {
    const sameTargets = entries.every((entry) => targetKey(entry.targets.map((target) => target.combatantId)) === key)
    if (sameTargets && !entries.every(resolved)) found = messageId
  }
  return found
}

/** How many attacks a mob still has to declare this round: its Actions less those declared and those spent moving. */
export function actionsLeft(total: number | null | undefined, declared: number, moved = 0) {
  return Math.max(0, Math.max(1, Math.floor(Number(total) || 1)) - Math.max(0, declared) - Math.max(0, moved))
}
