/**
 * The Taunt and Catcher Interrupts, tied to their skills: from a mob attack's card (combat/intervene.ts) or from the
 * Interrupt Actions (apps/actions-config.ts). A crawler with the skill uses it at its Rank. One without it can still
 * try: Taunt rolls at Disadvantage, as any skill at Rank 0 does. On the tutorial floors (1 to 3) the try puts the skill on the
 * sheet at Rank 0, marked, so the upkeep can teach it (apps/upkeep.ts advanceMarked).
 */
import { STATS } from '../config'
import { penaltyModifiers, rollCheck } from '../dice/rolls'
import { markForAdvancement } from '../documents/item'
import { findSkillData } from '../effects/rank-potions'
import { catcherDr, catcherIgnoresDebuffs, dodgeFreeEvade, dodgeMarksOnEvade, tauntEvadeAdvantage, tauntFreeEvade, triesSkillOn } from '../rules/catcher'

export const TAUNT = 'Taunt'
export const CATCHER = 'Catcher'
export const DODGE = 'Dodge'

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Intervene.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Intervene.${key}`))

/** The actor's own skill of this name (any Rank), ignoring case. */
export function ownedSkill(actor: any, name: string) {
  const wanted = name.trim().toLowerCase()
  return actor?.items?.find((item: any) => item.type === 'skill' && item.name.trim().toLowerCase() === wanted) ?? null
}

/** The skill to use: the crawler's own, else (tutorial floors) a Rank 0 copy from the world or compendium. */
async function skillToTry(actor: any, name: string) {
  const owned = ownedSkill(actor, name)
  if (owned || actor?.type !== 'crawler' || !actor.isOwner || !triesSkillOn(actor.system.details?.floor)) return owned
  const data: any = await findSkillData(name)
  if (!data) return null
  delete data._id
  foundry.utils.setProperty(data, 'system.rank.value', 0)
  foundry.utils.setProperty(data, 'system.marked', false)
  const [created] = await actor.createEmbeddedDocuments('Item', [data])
  if (created) ui.notifications.info(t('TriedSkill', { name: actor.name, skill: created.name }))
  return created ?? null
}

/**
 * A Taunt check: the Taunt skill (CHA), else a CHA check at Disadvantage, against `difficulty` (the mob's INT
 * Difficulty when there is one). Marks the skill. Null when cancelled.
 */
export async function rollTaunt(actor: any, options: { label: string; difficulty?: number | null; fast?: boolean; flags?: Record<string, unknown> }) {
  const skill = await skillToTry(actor, TAUNT)
  const modifiers = skill ? skill.checkModifiers() : [{ label: STATS.cha.label, value: Number(actor.system.attributes?.cha?.mod) || 0, stat: 'cha' }, ...penaltyModifiers(actor)]
  const result: any = await rollCheck(actor, {
    label: options.label,
    kind: 'check',
    modifiers,
    sources: [skill?.name ?? TAUNT],
    difficulty: options.difficulty ?? null,
    fast: options.fast,
    ...(options.flags ? { flags: options.flags } : {}),
    // Without the skill on the sheet, Disadvantage the way a Rank 0 skill gets it (dice/rolls.ts effectRollMode).
    ...(skill ? {} : { extraModes: ['disadvantage'] }),
  } as any)
  if (result && skill) await markForAdvancement([skill])
  return result
}

/** A taunter's Taunt skill Rank (0 without it). */
export const tauntRank = (actor: any) => Number(ownedSkill(actor, TAUNT)?.system?.rank?.total) || 0

/** The Taunt's Rank upgrades on a Taunted attack, as a card line ('' below Rank 5). */
export function tauntNote(rank: number) {
  if (!tauntFreeEvade(rank)) return ''
  return t(tauntEvadeAdvantage(rank) ? 'TauntFreeEvadeAdvantage' : 'TauntFreeEvade')
}

/** A catcher's Catcher skill Rank (0 without it). */
export const catcherRank = (actor: any) => Number(ownedSkill(actor, CATCHER)?.system?.rank?.total) || 0

/** A Catch: no roll. Picks up an untried Catcher (tutorial floors) and marks it while it's at Rank 0. */
export async function useCatcher(actor: any) {
  const skill = await skillToTry(actor, CATCHER)
  if (skill && (Number(skill.system.rank?.total) || 0) <= 0) await markForAdvancement([skill])
  return skill
}

/** The Catcher's Rank upgrades on the caught attack, as a card line ('' below Rank 5). */
export function catcherNote(rank: number) {
  const dr = catcherDr(rank)
  if (!dr) return ''
  return t(catcherIgnoresDebuffs(rank) ? 'CatcherDrNoDebuffs' : 'CatcherDr', { dr })
}

/*
 * Dodge's Evade Buffs are its compendium entry's effects (system.evade.bonus), so every Evade check has them. Here:
 * the marking its Limitations ask for, and its Rank 15 free Evade.
 */

/** After a crawler's Evade check: their Dodge is marked for advancement until Rank 5. */
export async function markDodgeOnEvade(actor: any) {
  const skill = actor?.type === 'crawler' ? ownedSkill(actor, DODGE) : null
  if (skill && dodgeMarksOnEvade(skill.system.rank?.base ?? skill.system.rank?.value)) await markForAdvancement([skill])
}

/** Dodge at Rank 15: this actor's Evade uses no Action in combat. */
export const evadeIsFree = (actor: any) => dodgeFreeEvade(ownedSkill(actor, DODGE)?.system?.rank?.total)
