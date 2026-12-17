/**
 * Declaration cards that hold several attacks (combat/combat.ts). Pure module.
 *   - Attacks declared together (Declare selected mobs) share one card.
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

/**
 * The answers a crawler can give every attack on a card at once. Taunt and Catch stay per attack, and so does Blade
 * Clap: it is used once per Action and doesn't cover every attack.
 */
export const GROUP_ANSWERS = ['evade', 'block', 'tank'] as const
export type GroupAnswer = (typeof GROUP_ANSWERS)[number]

/**
 * Evade all, Block all, Tank all: for one crawler on a card, each answer with the attacks it would answer: those
 * still unanswered by that crawler, not yet rolled for damage, that allow it (`allows`: Shield Block depends on the
 * attack). Answers no attack allows are left out.
 */
export function groupAnswers(
  declarations: GroupedDeclaration[],
  combatantId: string,
  allows: (declaration: GroupedDeclaration, kind: GroupAnswer) => boolean = () => true,
): { kind: GroupAnswer; ids: string[] }[] {
  const open = declarations.filter((entry) => !entry.damageRolled && entry.targets.some((target) => target.combatantId === combatantId && !target.response))
  return GROUP_ANSWERS.map((kind) => ({ kind, ids: open.filter((entry) => allows(entry, kind)).map((entry) => entry.id) })).filter((answer) => answer.ids.length > 0)
}

/**
 * Who pops a declaration card out on their screen (chat/declaration-popout.ts). `mode`: the client setting, `owned`
 * (a player, for attacks on crawlers they own), `all` (the GM too, for every card) or `off`. Only while an attack on
 * the card still waits for an answer or its damage.
 */
/**
 * Catch and Taunt take an attack meant for someone else: a player sees them only on attacks against crawlers they
 * don't own. The GM always sees them.
 */
export const showsRedirect = (isGM: boolean, ownsTarget: boolean) => isGM || !ownsTarget

export function shouldPopout(mode: string, isGM: boolean, ownsTarget: boolean, pending: boolean) {
  if (!pending || mode === 'off') return false
  if (isGM) return mode === 'all'
  return ownsTarget
}
