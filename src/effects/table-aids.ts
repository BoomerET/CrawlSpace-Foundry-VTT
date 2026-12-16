/**
 * CRB table aids that ride on the roll path (dice/rolls.ts): bonuses an ally hands over before the roll (Call a Play
 * in combat, Help outside it), the no-retry warning after a Major or Critical Fail, the travel pace, Hide in
 * Shadows' Invisible, ranged attacks in melee reach, the Rule of Three and the potion limit. Every limit warns and
 * never blocks: the GM always has the last word.
 */
import { actorAction, gmTool, registerGmTool } from '../socket'
import { useAction } from '../combat/economy'
import { attackOutcome, SUCCESS_OUTCOMES } from '../rules/core'
import { registerActionBehavior } from '../apps/action-behaviors'
import { combatantFor } from '../combat/economy'
import { edgeDistance, withinReach } from '../rules/proximity'
import { missingNamedChanges } from '../rules/debuffs'
import { EXTERNAL_BUFF_LIMIT, helpDie, isStatSources, paceMode, potionTooSoon, tooManyExternalBuffs } from '../rules/crb-rules'
import { naturalD20, penaltyModifiers, rollD20, type Modifier } from '../dice/rolls'
import { actorDieFormula } from '../rules/die-size'
import { escapeCondition } from './crb-effects'
import { isExternalBuff } from './buffs'

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Aid.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Aid.${key}`))
const esc = (text: string) => foundry.utils.escapeHTML(String(text ?? ''))

/* ------------------------------------------------------------------ */
/*  Pending bonuses: Call a Play and Help                              */
/* ------------------------------------------------------------------ */

export type PendingBonus = { id: string; kind: 'play' | 'help'; name: string; value: number; skill?: string }

export const pendingBonuses = (actor: any): PendingBonus[] => (Array.isArray(actor?.flags?.crawlspace?.pendingBonus) ? actor.flags.crawlspace.pendingBonus : [])

const inCombat = (actor: any) => !!combatantFor(actor)

/**
 * The ally bonuses waiting for this roll, as ticked dialog modifiers. A Called Play counts on any d20 roll; Help only
 * on a Skill Check outside combat with the skill it was given for (never a Stat Check or Party Check).
 */
export function pendingModifiers(actor: any, options: { kind: string; sources?: string[]; flags?: Record<string, unknown> }): Modifier[] {
  const sources = (options.sources ?? []).map((name) => String(name).toLowerCase())
  return pendingBonuses(actor)
    .filter((bonus) => {
      if (bonus.kind === 'play') return true
      if (options.kind !== 'check' || isStatSources(options.sources) || options.flags?.partyCheck || inCombat(actor)) return false
      return !bonus.skill || sources.includes(bonus.skill.toLowerCase())
    })
    .map((bonus) => ({ label: t(bonus.kind === 'play' ? 'PlayFrom' : 'HelpFrom', { name: bonus.name }), value: bonus.value, enabled: true, pendingId: bonus.id, play: bonus.kind === 'play' }))
}

/** The roller's client: the bonuses used on this roll are gone. */
export async function consumePending(actor: any, ids: string[]) {
  if (!ids.length) return
  if (actor.isOwner) return actor.setFlag('crawlspace', 'pendingBonus', pendingBonuses(actor).filter((bonus) => !ids.includes(bonus.id)))
  return actorAction(actor, 'clearPendingBonus', ids)
}

/** The ally (a targeted token) a Call a Play or Help goes to. */
function allyTarget(actor: any) {
  const allies = [...game.user.targets].map((token: any) => token.actor).filter((target: any) => target && target.uuid !== actor.uuid)
  if (allies.length !== 1) {
    ui.notifications.warn(t('TargetOneAlly'))
    return null
  }
  return allies[0]
}

/** Call a Play (an Action): 2d6 keep highest (Die Size effects change the dice), added to the ally's next Check, or to its damage when not needed. */
async function callPlay(actor: any) {
  const ally = allyTarget(actor)
  if (!ally) return null
  const roll = await Roll.create(actorDieFormula(actor, '2d6kh', ['Call a Play'])).evaluate()
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<div class="crawl-card check"><h4 class="card-title">${esc(t('PlayCard', { name: ally.name }))}</h4><p class="hint">${esc(t('PlayHint'))}</p></div>` })
  await actorAction(ally, 'addPendingBonus', { kind: 'play', name: actor.name, value: Number(roll.total) || 0 })
  return roll
}

/** Help (outside combat): 1d6 with Ranks in the skill, 1d2 without, added to the ally's next Check with it. */
async function help(actor: any) {
  const ally = allyTarget(actor)
  if (!ally) return null
  const skills = actor.items.filter((item: any) => item.type === 'skill').sort((a: any, b: any) => a.name.localeCompare(b.name))
  const options = skills.map((skill: any) => `<option value="${esc(skill.id)}">${esc(skill.name)} (${Number(skill.system.rank?.total) || 0})</option>`).join('')
  const choice = await foundry.applications.api.DialogV2.prompt({
    window: { title: t('HelpTitle', { name: ally.name }) },
    rejectClose: false,
    content: `<p class="hint">${esc(t('HelpHint'))}</p><div class="form-group"><label>${esc(t('HelpSkill'))}</label><select name="skill">${options}</select></div><div class="form-group"><label>${esc(t('HelpOther'))}</label><input type="text" name="other" placeholder="${esc(t('HelpOtherHint'))}"></div>`,
    ok: { label: t('Help'), callback: (_event: Event, button: any) => ({ skill: button.form.elements.skill?.value ?? '', other: String(button.form.elements.other?.value ?? '').trim() }) },
  })
  if (!choice) return null
  const chosen = choice.other ? null : actor.items.get(choice.skill)
  const skillName = choice.other || chosen?.name || ''
  const rank = chosen ? Number(chosen.system.rank?.total) || 0 : 0
  const roll = await Roll.create(actorDieFormula(actor, helpDie(rank), ['Help'])).evaluate()
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<div class="crawl-card check"><h4 class="card-title">${esc(t('HelpCard', { name: ally.name, skill: skillName }))}</h4></div>` })
  await actorAction(ally, 'addPendingBonus', { kind: 'help', name: actor.name, value: Number(roll.total) || 0, skill: skillName })
  return roll
}

/* ------------------------------------------------------------------ */
/*  No retry after a Major or Critical Fail                            */
/* ------------------------------------------------------------------ */

const sceneKey = () => game.combat?.started ? `combat:${game.combat.id}` : `scene:${game.scenes?.viewed?.id ?? ''}`

/** The skill a check was rolled with (its first source), unless it is a Stat Check. */
const checkSkill = (sources: string[] = []) => (isStatSources(sources) ? '' : String(sources[0] ?? ''))

/** A warning when this skill already Major or Critically Failed this scene, for the dialog and a notification. */
export function retryWarning(actor: any, kind: string, sources: string[] = []) {
  const skill = checkSkill(sources)
  const stored = actor?.flags?.crawlspace?.failedRetry
  if (kind !== 'check' || !skill || stored?.scene !== sceneKey() || !(stored.skills ?? []).includes(skill)) return ''
  return t('NoRetry', { skill })
}

/** After a check: a Major or Critical Fail marks the skill for the rest of the scene (or this combat). */
export async function noteFailedRetry(actor: any, outcome: string | null | undefined, sources: string[] = []) {
  const skill = checkSkill(sources)
  if (!skill || !actor?.isOwner || !['Major miss', 'Crit miss'].includes(String(outcome))) return
  const stored = actor.flags?.crawlspace?.failedRetry
  const skills = stored?.scene === sceneKey() ? stored.skills ?? [] : []
  if (!skills.includes(skill)) await actor.setFlag('crawlspace', 'failedRetry', { scene: sceneKey(), skills: [...skills, skill] })
}

/* ------------------------------------------------------------------ */
/*  Travel pace                                                        */
/* ------------------------------------------------------------------ */

export const travelPace = () => String(game.settings.get('crawlspace', 'travelPace') ?? 'normal')

/** The travel pace's roll mode and note for a check outside combat, and the Fast-pace Hide warning. */
export function paceEffect(actor: any, kind: string, sources: string[] = []) {
  if (kind !== 'check' || inCombat(actor)) return { mode: null, note: '' }
  const pace = travelPace()
  const mode = paceMode(pace, sources)
  if (mode) return { mode, note: t(`Pace.${pace}Note`) }
  if (pace === 'fast' && sources.some((name) => /hide|stealth/i.test(String(name)))) return { mode: null, note: t('Pace.fastHide') }
  return { mode: null, note: '' }
}

/* ------------------------------------------------------------------ */
/*  Attacks: ranged in melee reach, cover, Hide in Shadows             */
/* ------------------------------------------------------------------ */

/** The actor's token on the canvas: its own (unlinked) token, or its first. A token passes through. */
const tokenOf = (actorOrToken: any) => (actorOrToken?.center ? actorOrToken : (actorOrToken?.token?.object ?? actorOrToken?.getActiveTokens?.()[0] ?? null))

/** Are two tokens within melee reach (5 ft), edge to edge? */
export function tokensInReach(a: any, b: any) {
  if (!a || !b || !canvas?.grid) return false
  const distance = canvas.grid.measurePath([a.center, b.center]).distance
  const size = (token: any) => Math.max(token.document.width, token.document.height)
  return withinReach(edgeDistance(distance, size(a), size(b), canvas.grid.distance))
}

/** Which of these targeted tokens are within the attacker's melee reach (for the Cover rule). */
export function targetsInReach(actor: any, targets: any[]) {
  const token = tokenOf(actor)
  return token ? targets.map((target: any) => tokensInReach(token, target)) : []
}

/** A hostile token within 5 ft of the attacker's token (by token disposition). `actor` may be the token itself. */
export function hostileInReach(actor: any) {
  const token = tokenOf(actor)
  if (!token || !canvas?.grid) return null
  const side = token.document.disposition
  return (
    canvas.tokens.placeables.find((other: any) => {
      if (other === token || !other.actor || other.document.hidden) return false
      const disposition = other.document.disposition
      if (disposition === side || disposition === CONST.TOKEN_DISPOSITIONS.NEUTRAL || disposition === CONST.TOKEN_DISPOSITIONS.SECRET) return false
      if (other.actor.system?.health?.value === 0 || other.document.actor?.statuses?.has?.('dead')) return false
      return tokensInReach(token, other)
    }) ?? null
  )
}

/** The roll dialog's Cover toggle for a ranged or spell attack (Disadvantage beyond melee reach). */
export const coverModifier = (): Modifier => ({ label: t('Cover'), value: 0, enabled: false, rollMode: 'disadvantage', detail: t('CoverDetail') })

/**
 * Hide in Shadows (INT-Opposed): beating every targeted foe, or the Difficulty, gives Invisible until the crawler
 * attacks or fails another Hide check. Rolled with no targets and no Difficulty, it hides them anyway (not on a
 * Natural 1) and tells the GM to remove it if a foe spots them.
 */
export async function afterHideCheck(actor: any, sources: string[] = [], success: boolean | null, natural?: number) {
  if (!actor?.isOwner || !sources.some((name) => /^hide in shadows$/i.test(String(name)))) return
  const hidden = actor.effects.filter((effect: any) => effect.flags?.crawlspace?.hidden)
  if (success === false || (success === null && natural === 1)) {
    // A failed Hide check gives the crawler away.
    if (hidden.length) await revealOnAttack(actor)
    return
  }
  if (hidden.length) return
  if (success === null) ui.notifications.info(t('HiddenUngraded', { name: actor.name }))
  await actor.createEmbeddedDocuments('ActiveEffect', [
    {
      name: t('Invisible'),
      img: 'icons/magic/perception/shadow-stealth-eyes-purple.webp',
      system: { conditionType: 'buff', changes: missingNamedChanges('invisible'), durationText: t('InvisibleUntil') },
      flags: { crawlspace: { hidden: true } },
    },
  ])
}

/** Attacking gives the hider away. */
export async function revealOnAttack(actor: any) {
  const hidden = actor?.effects?.filter((effect: any) => effect.flags?.crawlspace?.hidden).map((effect: any) => effect.id) ?? []
  if (!hidden.length || !actor.isOwner) return
  await actor.deleteEmbeddedDocuments('ActiveEffect', hidden)
  ui.notifications.info(t('Revealed', { name: actor.name }))
}

/* ------------------------------------------------------------------ */
/*  First Aid                                                          */
/* ------------------------------------------------------------------ */

/** A First Aid check or First Aid healing (its sources, or its card's label). */
export const isFirstAid = (sources: string[] = []) => sources.some((name) => /^first aid\b/i.test(String(name ?? '').trim()))

/** Who a First Aid check treats: the user's targets, else the roller. */
export function firstAidPatients(actor: any) {
  const targets = [...(game.user?.targets ?? [])].map((token: any) => token.actor).filter(Boolean)
  return targets.length ? targets : [actor]
}

/** A successful First Aid stops Blood Trail on its patients (the GM relays for actors the user doesn't own). */
export async function cureBloodTrail(actors: any[]) {
  const bleeding = actors.filter((actor: any) => actor?.statuses?.has('blood-trail'))
  for (const actor of bleeding) await actorAction(actor, 'cureDebuff', 'blood-trail')
  if (bleeding.length) ui.notifications.info(t('BloodTrailCured', { names: bleeding.map((actor: any) => actor.name).join(', ') }))
}

/* ------------------------------------------------------------------ */
/*  Rule of Three and potions                                          */
/* ------------------------------------------------------------------ */

/** Buffs someone else put on this actor (cast on it, or from an item it doesn't carry). */
export function externalBuffs(actor: any) {
  return (actor?.effects ?? []).filter((effect: any) => {
    if (effect.disabled || effect.flags?.crawlspace?.hidden) return false
    // Tagged External Buffs (Damage Reflection, Safe Fall…: rules/buffs.ts) always count.
    if (isExternalBuff(effect)) return true
    if (effect.transfer || effect.system?.conditionType !== 'buff') return false
    const castBy = String(effect.system?.castBy ?? '')
    if (castBy) return castBy !== actor.name
    const origin = String(effect.origin ?? '')
    return !!origin && !origin.startsWith(actor.uuid)
  })
}

/** A potion drunk in combat: too soon after the last one brings Potion Sickness. Warns, never blocks. */
export async function notePotion(actor: any, item: any) {
  if (item?.system?.consumableType !== 'potion') return
  const combat = game.combat
  if (!combat?.started || !combatantFor(actor, combat)) return
  const last = actor.flags?.crawlspace?.lastPotion
  if (potionTooSoon(last, combat.id, combat.round)) {
    ui.notifications.warn(t('PotionTooSoon', { name: actor.name }))
    await actorAction(actor, 'addDebuff', 'potion-sickness')
  }
  if (actor.isOwner) await actor.setFlag('crawlspace', 'lastPotion', { combat: combat.id, round: combat.round })
}

export function registerTableAids() {
  game.settings.register('crawlspace', 'travelPace', {
    name: 'CRAWLSPACE.Aid.Pace.Name',
    hint: 'CRAWLSPACE.Aid.Pace.Hint',
    scope: 'world',
    config: false,
    type: String,
    default: 'normal',
    choices: { fast: 'CRAWLSPACE.Aid.Pace.fast', normal: 'CRAWLSPACE.Aid.Pace.normal', slow: 'CRAWLSPACE.Aid.Pace.slow' },
  })
  game.settings.register('crawlspace', 'travelLog', { scope: 'world', config: false, type: Object, default: {} })
  game.settings.register('crawlspace', 'hideDifficulty', {
    name: 'CRAWLSPACE.Aid.HideDifficulty.Name',
    hint: 'CRAWLSPACE.Aid.HideDifficulty.Hint',
    scope: 'world',
    config: true,
    restricted: true,
    type: Boolean,
    default: true,
  })
  // Switched from the CarlRPG controls' PvP button (combat/pvp.ts), not the settings window.
  game.settings.register('crawlspace', 'pvpMode', {
    name: 'CRAWLSPACE.Aid.Pvp.Name',
    hint: 'CRAWLSPACE.Aid.Pvp.Hint',
    scope: 'world',
    config: false,
    restricted: true,
    type: Boolean,
    default: false,
  })
  registerGmTool('pvpEvadeRecord', recordPvpEvade)
  registerActionBehavior('callPlay', (actor) => callPlay(actor))
  // Extinguish (Burned) and Escape (Held), offered as actions while the condition lasts (effects/crb-effects.ts).
  registerActionBehavior('escapeCondition', (actor, action: any) => {
    const effect = actor.effects.get(action?.effectId)
    return effect ? escapeCondition(actor, effect) : null
  })
  registerActionBehavior('help', (actor) => help(actor))
  // Intervene comes after the roll: point the player at the card's button.
  registerActionBehavior('intervene', () => {
    ui.notifications.info(game.i18n.localize('CRAWLSPACE.Intervene.UseCard'))
    return null
  })
  // The Rule of Three: a fourth External Buff warns the owner and the GM.
  Hooks.on('createActiveEffect', (effect: any, _options: any, userId: string) => {
    const actor = effect.parent
    if (userId !== game.user.id || actor?.documentName !== 'Actor' || actor.type !== 'crawler') return
    const count = externalBuffs(actor).length
    if (tooManyExternalBuffs(count)) ui.notifications.warn(t('RuleOfThree', { name: actor.name, count, limit: EXTERNAL_BUFF_LIMIT }))
  })
}

/* ------------------------------------------------------------------ */
/*  Playing to the cameras                                             */
/* ------------------------------------------------------------------ */

/** Rank 8 or better in the skill: the roll dialog offers to show off (Disadvantage; a success earns an award). */
export function showOffModifier(actor: any, kind: string, sources: string[] = []): Modifier[] {
  if (kind !== 'check' || actor?.type !== 'crawler') return []
  const names = sources.map((name) => String(name).toLowerCase())
  const skill = actor.items?.find((item: any) => item.type === 'skill' && names.includes(item.name.toLowerCase()))
  if (!skill || (Number(skill.system?.rank?.total) || 0) < SHOW_OFF_RANK) return []
  return [{ label: t('ShowOff'), value: 0, enabled: false, rollMode: 'disadvantage', detail: t('ShowOffDetail'), showOff: true }]
}
export const SHOW_OFF_RANK = 8

/** A successful show-off: the GM gets a card to open the Awards window for Popularity or AI Favor. */
export async function showOffAward(actor: any, label: string) {
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    whisper: ChatMessage.getWhisperRecipients('GM'),
    content: `<div class="crawl-card show-off"><p>${esc(t('ShowOffCard', { name: actor.name, check: label }))}</p><div class="card-buttons"><button type="button" data-crawl-action="open-awards" data-actor="${esc(actor.uuid)}"><i class="fa-solid fa-trophy"></i> ${esc(t('OpenAwards'))}</button></div></div>`,
  })
}

/* ------------------------------------------------------------------ */
/*  Look for Clues                                                     */
/* ------------------------------------------------------------------ */

/** Look for Clues: an Amazing Success or better finds an extra clue; with none to give, the GM hands out an edge. */
export const cluesDetails = () =>
  `<p class="hint">${esc(t('CluesExtra'))}</p><div class="card-buttons" data-gm-only><button type="button" data-crawl-action="clue-edge"><i class="fa-solid fa-magnifying-glass"></i> ${esc(t('ClueEdge'))}</button></div>`

/** GM: no clue to give, so every party crawler gets Advantage on their next Attack or Evade. */
export async function giveClueEdge(crawlers: any[]) {
  if (!game.user.isGM) return
  for (const actor of crawlers)
    await actor.createEmbeddedDocuments('ActiveEffect', [
      {
        name: t('ClueEdgeName'),
        img: 'icons/tools/scribal/magnifying-glass.webp',
        system: {
          conditionType: 'buff',
          durationText: t('ClueEdgeUntil'),
          changes: [
            { key: 'attackMode:All', type: 'crawlspace.rollMode', value: 'advantage', phase: 'initial' },
            { key: 'evadeMode:All', type: 'crawlspace.rollMode', value: 'advantage', phase: 'initial' },
          ],
        },
        flags: { crawlspace: { clueEdge: true } },
      },
    ])
  await ChatMessage.create({ speaker: { alias: game.i18n.localize('CRAWLSPACE.Combat.SystemAI') }, content: `<div class="crawl-card"><p>${esc(t('ClueEdgeGiven', { names: crawlers.map((actor) => actor.name).join(', ') }))}</p></div>` })
}

/** The clue's edge is used by the next Attack or Evade. */
export async function spendClueEdge(actor: any) {
  const ids = actor?.effects?.filter((effect: any) => effect.flags?.crawlspace?.clueEdge).map((effect: any) => effect.id) ?? []
  if (ids.length && actor.isOwner) await actor.deleteEmbeddedDocuments('ActiveEffect', ids)
}

/* ------------------------------------------------------------------ */
/*  Hidden Difficulties                                                */
/* ------------------------------------------------------------------ */

export const hideDifficulties = () => !!game.settings.get('crawlspace', 'hideDifficulty')

/** Players' cards keep the result but not the Difficulty when the GM hides them (Near Miss still shows). */
export function stripDifficulties(html: HTMLElement) {
  html.querySelectorAll('.outcome small, .target-evade, .opposed-targets .target-evade, [data-dc]').forEach((element) => element.remove())
}

/* ------------------------------------------------------------------ */
/*  PvP mode                                                           */
/* ------------------------------------------------------------------ */

/** Optional PvP rules: crawlers get one Action a round plus an Evade, and the attacker's total is the Evade's DC. */
export const pvpMode = () => !!game.settings.get('crawlspace', 'pvpMode')

/** A crawler attacked by a crawler in PvP mode answers with an Evade against the attack's total. */
export const pvpTarget = (attacker: any, target: any) => pvpMode() && attacker?.type === 'crawler' && target?.type === 'crawler'

/** The target's owner: roll Evade against the attacker's total, and have the GM mark the card. */
export async function pvpEvade(message: any, targetUuid: string) {
  const target: any = await fromUuid(targetUuid)
  const row = (message.flags?.crawlspace?.targets ?? []).find((entry: any) => entry.uuid === targetUuid)
  if (!target?.isOwner || !row?.pvpPending) return ui.notifications.warn(t('PvpNotYours'))
  const result = await rollD20(target, {
    label: t('PvpEvade', { total: row.difficulty }),
    kind: 'evade',
    modifiers: [{ label: game.i18n.localize('CRAWLSPACE.Stat.Evade'), value: Number(target.system.evade?.total) || 0 }, ...penaltyModifiers(target)],
  })
  if (!result) return
  await result.roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: target }), flavor: `<div class="crawl-card check"><h4 class="card-title">${esc(t('PvpEvade', { total: row.difficulty }))}</h4></div>` })
  await useAction(target, { kind: 'interrupt', label: game.i18n.localize('CRAWLSPACE.Combat.Evade'), key: 'evade' })
  return gmTool('pvpEvadeRecord', message.id, targetUuid, result.roll.total, naturalD20(result.roll) ?? 0)
}

/** GM: the PvP Evade's result on the attack card. Meeting the attack's total avoids it. */
async function recordPvpEvade(userId: string, messageId: string, targetUuid: string, total: number, natural: number) {
  const message = game.messages.get(messageId)
  const target: any = await fromUuid(targetUuid)
  const user = game.users.get(userId)
  if (!message || !target || !user || (!user.isGM && !target.testUserPermission(user, 'OWNER'))) return
  const targets = foundry.utils.deepClone(message.flags?.crawlspace?.targets ?? [])
  const row = targets.find((entry: any) => entry.uuid === targetUuid)
  if (!row?.pvpPending) return
  const outcome = attackOutcome(Math.floor(Number(total) || 0), row.difficulty, Math.floor(Number(natural) || 0))
  const evaded = SUCCESS_OUTCOMES.includes(outcome)
  Object.assign(row, { pvpPending: false, success: !evaded, outcome: t(evaded ? 'PvpEvaded' : 'PvpHit', { total: Math.floor(Number(total) || 0) }) })
  await message.update({ 'flags.crawlspace.targets': targets })
}
