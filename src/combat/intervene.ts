/**
 * Intervene (CRB Crawler Reaction Phase): an ally spends an Interrupt to roll 1d6 and add it to another crawler's d20
 * Check after the result is announced (never a Stat Check, never a Natural 1). Combat only; outside combat crawlers
 * Help before the roll instead. Works on check and attack cards and on a declaration's failed Evade.
 */
import { attackOutcome, outcomeLabel, SUCCESS_OUTCOMES } from '../rules/core'
import { canIntervene, dieReach, isNearMiss, isStatSources } from '../rules/crb-rules'
import { naturalD20, opposedDifficultyOf, speakerFor } from '../dice/rolls'
import { rollStatCheck } from '../effects/crb-effects'
import { actorDieFormula } from '../rules/die-size'
import { combatAction } from '../socket'
import { useAction } from './economy'
import { addStats } from '../effects/game-stats'

export type InterveneEntry = { name: string; value: number }

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Intervene.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Intervene.${key}`))

/** "Near Miss" for a Fail by 1–2, else the usual label. */
export function degreeText(outcome: any, total: number, difficulty: number | null | undefined, natural: number | undefined, check = true) {
  if (isNearMiss(total, difficulty, natural)) return game.i18n.localize('CRAWLSPACE.Roll.NearMiss')
  return outcomeLabel(outcome, check)
}

/** The crawler intervening: the user's selected token's actor, else their character. */
function helperActor() {
  const controlled = (canvas?.tokens?.controlled ?? []).map((token: any) => token.actor).find((actor: any) => actor?.isOwner)
  return controlled ?? game.user.character ?? null
}

/** The most this user's helper can add with Intervene (1d6, or a bigger die from Die Size effects). */
export const interveneReach = () => dieReach(actorDieFormula(helperActor(), '1d6', ['Intervene']))

/** Roll the Intervene die for a helper, spend their Interrupt, and post the die. Null when no helper or cancelled. */
async function rollIntervene(rollerUuid: string, forName: string) {
  const helper = helperActor()
  if (!helper) {
    ui.notifications.warn(t('NoHelper'))
    return null
  }
  if (helper.uuid === rollerUuid) {
    ui.notifications.warn(t('NotYourself'))
    return null
  }
  // Die Size effects on Intervene (rules/die-size.ts): the Utility Belt of the Cheerful Contractor rolls a d8.
  const roll = await Roll.create(actorDieFormula(helper, '1d6', ['Intervene'])).evaluate()
  await roll.toMessage({ speaker: speakerFor(helper), flavor: `<div class="crawl-card check"><h4 class="card-title">${foundry.utils.escapeHTML(t('Roll', { name: forName }))}</h4></div>` })
  await useAction(helper, { kind: 'interrupt', label: t('Label') })
  await addStats(helper, { 'answers.intervene': 1 })
  return { helper, value: Number(roll.total) || 0 }
}

/* ------------------------------------------------------------------ */
/*  Check and attack cards                                             */
/* ------------------------------------------------------------------ */

const cardTotal = (message: any) => (Number(message.rolls?.[0]?.total) || 0) + (message.flags?.crawlspace?.intervene ?? []).reduce((sum: number, entry: InterveneEntry) => sum + entry.value, 0)

/** May this card still be helped: in combat, a failed non-Stat check or attack, not a Natural 1. */
export function cardIntervenable(message: any) {
  const flags = message.flags?.crawlspace ?? {}
  if (!game.combat?.started || !['check', 'attack'].includes(flags.kind)) return false
  const natural = naturalD20(message.rolls?.[0])
  const statCheck = !!flags.statCheck || isStatSources(flags.sources ?? [])
  // Only while the helper's die could still turn the Fail into a Success.
  const total = cardTotal(message)
  const reach = interveneReach()
  const missBy = (difficulty: unknown) => (difficulty == null || difficulty === '' || !Number.isFinite(Number(difficulty)) ? null : Number(difficulty) - total)
  const targets = flags.targets ?? []
  if (flags.kind === 'attack') return targets.some((target: any) => canIntervene({ success: target.success, natural, statCheck, missBy: missBy(target.difficulty), reach }))
  const outcome = flags.outcome
  if (!outcome && !targets.length) return false
  if (outcome) return canIntervene({ success: SUCCESS_OUTCOMES.includes(outcome), natural, statCheck, missBy: missBy(flags.difficulty), reach })
  return targets.some((target: any) => canIntervene({ success: target.success, natural, statCheck, missBy: missBy(target.difficulty), reach }))
}

/** The bar under a card: who intervened, the new total and result, and the Intervene button. */
export function interveneBar(message: any) {
  const flags = message.flags?.crawlspace ?? {}
  const entries: InterveneEntry[] = flags.intervene ?? []
  const esc = foundry.utils.escapeHTML
  const lines = entries.map((entry) => `<li>${esc(t('Added', { name: entry.name, value: entry.value }))}</li>`)
  if (entries.length) {
    const total = cardTotal(message)
    const result = flags.kind === 'check' && flags.outcome ? ` · ${esc(degreeText(flags.outcome, total, flags.difficulty, naturalD20(message.rolls?.[0])))}` : ''
    lines.push(`<li><b>${esc(t('NewTotal', { total }))}</b>${result}</li>`)
  }
  const button = cardIntervenable(message)
    ? `<button type="button" data-crawl-action="intervene" data-tooltip="${esc(t('Hint'))}"><i class="fa-solid fa-hand-holding-hand"></i> ${esc(t('Label'))} (${esc(actorDieFormula(helperActor(), '1d6', ['Intervene']))})</button>`
    : ''
  if (!lines.length && !button) return ''
  return `<div class="crawl-card intervene-bar">${lines.length ? `<ul>${lines.join('')}</ul>` : ''}${button ? `<div class="card-buttons">${button}</div>` : ''}</div>`
}

/** Any client: the Intervene button on a check or attack card. */
export async function interveneOnCard(message: any) {
  const roller = ChatMessage.getSpeakerActor(message.speaker)
  const rolled = await rollIntervene(roller?.uuid ?? '', roller?.name ?? '')
  if (!rolled || !game.combat) return
  return combatAction(game.combat, 'interveneCard', message.id, rolled.helper.name, rolled.value)
}

/** GM: add an Intervene die to a card and grade it again. */
export async function applyCardIntervene(messageId: string, name: string, value: number) {
  const message = game.messages.get(messageId)
  if (!message) return
  const flags = foundry.utils.deepClone(message.flags?.crawlspace ?? {})
  flags.intervene = [...(flags.intervene ?? []), { name: String(name), value: Math.max(0, Math.floor(Number(value) || 0)) }]
  const total = (Number(message.rolls?.[0]?.total) || 0) + flags.intervene.reduce((sum: number, entry: InterveneEntry) => sum + entry.value, 0)
  const natural = naturalD20(message.rolls?.[0])
  const grade = (difficulty: number) => attackOutcome(total, difficulty, natural)
  if (flags.kind === 'attack')
    flags.targets = (flags.targets ?? []).map((target: any) => {
      const outcome = grade(target.difficulty)
      return { ...target, outcome, success: SUCCESS_OUTCOMES.includes(outcome) }
    })
  else {
    if (flags.difficulty != null) flags.outcome = grade(flags.difficulty)
    if (flags.targets?.length)
      flags.targets = flags.targets.map((target: any) => {
        const outcome = grade(target.difficulty)
        return { ...target, outcome: outcomeLabel(outcome, true), success: SUCCESS_OUTCOMES.includes(outcome) }
      })
  }
  await message.update({ 'flags.crawlspace': flags })
}

/* ------------------------------------------------------------------ */
/*  A declaration's failed Evade                                       */
/* ------------------------------------------------------------------ */

/** Any client: Intervene on a target's failed Evade on a mob's declaration card. */
export async function interveneOnDefense(message: any, combatantId: string, declarationId?: string) {
  const flags = message.flags?.crawlspace ?? {}
  const combat = game.combats.get(flags.combatId)
  const id = declarationId ?? flags.declarationId
  const target = combat?.crawl.declarations.find((entry: any) => entry.id === id)?.targets.find((entry: any) => entry.combatantId === combatantId)
  if (!combat || !target) return
  const rolled = await rollIntervene(target.actorUuid, target.name)
  if (!rolled) return
  return combatAction(combat, 'interveneDefense', id, combatantId, rolled.helper.name, rolled.value)
}

/* ------------------------------------------------------------------ */
/*  Taunt and Catch: another crawler takes the attack                  */
/* ------------------------------------------------------------------ */

/** The helper's combatant in this combat, on the crawlers' side, other than the attack's target. */
function helperCombatant(combat: any, targetCombatantId: string) {
  const helper = helperActor()
  if (!helper) {
    ui.notifications.warn(t('NoHelper'))
    return null
  }
  // The selected token's combatant, or the crawler's, whether its token is linked or not (an unlinked token's actor is
  // its own copy, so the user's character matches it by the actor it was made from).
  const tokenIds = new Set((canvas?.tokens?.controlled ?? []).filter((token: any) => token.actor === helper).map((token: any) => token.document.id))
  const baseId = helper.token?.actorId ?? helper.id
  const combatant =
    combat.combatants.find((entry: any) => tokenIds.has(entry.tokenId)) ??
    combat.combatants.find((entry: any) => entry.actor === helper || entry.actor?.uuid === helper.uuid) ??
    combat.combatants.find((entry: any) => entry.actorId === baseId && entry.actor?.type === 'crawler')
  if (!combatant) {
    ui.notifications.warn(t('NotInCombat', { name: helper.name }))
    return null
  }
  if (combatant.id === targetCombatantId) {
    ui.notifications.warn(t('NotYourself'))
    return null
  }
  return combatant
}

/**
 * Catch (an Interrupt): the catcher takes the hit in the target's place and Tanks it, no roll. Taunt (an Interrupt):
 * an INT check against the mob's INT Difficulty; on a success the attack turns on the taunter, who may still Evade.
 */
export async function redirectOnDefense(message: any, combatantId: string, how: 'catch' | 'taunt', declarationId?: string) {
  const flags = message.flags?.crawlspace ?? {}
  const combat = game.combats.get(flags.combatId)
  const id = declarationId ?? flags.declarationId
  const declaration = combat?.crawl.declarations.find((entry: any) => entry.id === id)
  if (!combat || !declaration) return
  const helper = helperCombatant(combat, combatantId)
  if (!helper) return
  let success = true
  if (how === 'taunt') {
    const mob = await fromUuid(declaration.mobActorUuid)
    const result = await rollStatCheck(helper.actor, 'int', { difficulty: opposedDifficultyOf(mob, 'int', helper.actor), label: t('TauntLabel', { mob: declaration.mobName }), fast: false })
    if (!result) return
    success = result.success
  }
  await useAction(helper.actor, { kind: 'interrupt', label: t(how === 'catch' ? 'Catch' : 'Taunt') })
  // Gameplay stats: the Catch or Taunt tried, whether or not a Taunt's check takes the attack.
  await addStats(helper.actor, { [`answers.${how}`]: 1 })
  if (success) return combatAction(combat, 'redirectDeclaration', id, combatantId, helper.id, how)
}
