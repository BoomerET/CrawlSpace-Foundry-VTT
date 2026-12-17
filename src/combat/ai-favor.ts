/**
 * AI Favor in play (rules/ai-favor.ts has the rules):
 * - Skills and spells with an AI Favor rating, used in combat, are recorded on the combat by round
 *   (`flags.crawlspace.aiFavorUses[combatantId]`); when the combat ends, the active GM gives each crawler what they
 *   earned and posts a card saying why.
 * - A chosen Human gains 1 AI Favor a level, however the level goes up.
 * - "Spend AI Favor to reroll" on a d20 roll's chat context menu: the message's roll is replaced and its outcomes
 *   scored again (attacks, checks, defenses). The extra Action a round is in combat/economy.ts.
 */
import { attackOutcome, outcomeLabel, SUCCESS_OUTCOMES } from '../rules/core'
import { addFavorUse, combatFavorAward, isChosenHuman, levelUpFavor, rerollBlock, usageCounts, type FavorUses } from '../rules/ai-favor'
import { naturalD20 } from '../dice/rolls'
import { combatAction } from '../socket'
import { combatantFor } from './economy'
import { attackRollOutcome, checkOutcome } from '../rules/game-stats'
import { countReroll } from '../effects/game-stats'

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.AiFavor.${key}`, data) : game.i18n.localize(`CRAWLSPACE.AiFavor.${key}`))
const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))
const favorOf = (actor: any) => Math.floor(Number(actor?.system?.details?.aiFavor) || 0)

/* ------------------------------------------------------------------ */
/*  Uses in combat                                                     */
/* ------------------------------------------------------------------ */

/**
 * A crawler used these skills or spells (an attack's skill and weapon, a cast…). Those with an AI Favor rating count
 * for this round, unless a Damage Effect spoils one that needs none. Any client; the GM records it.
 */
export async function noteFavorUse(actor: any, items: any[], options: { damageEffectUsed?: boolean } = {}) {
  if (actor?.type !== 'crawler') return
  const combat = game.combat
  const combatant = combatantFor(actor, combat)
  if (!combatant) return
  const seen = new Set<string>()
  for (const item of items) {
    if (!item || !['skill', 'spell'].includes(item.type) || seen.has(item.name)) continue
    seen.add(item.name)
    if (!usageCounts(item.system?.aiFavor, !!options.damageEffectUsed)) continue
    await combatAction(combat, 'recordAiFavorUse', combatant.id, { key: favorKey(item), name: item.name, favor: Math.floor(Number(item.system.aiFavor.value) || 0) })
  }
}

/** Uses are kept by type and name, so a skill re-added mid-fight still counts as the same one. */
const favorKey = (item: any) => `${item.type}:${String(item.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

/** GM: record a use this round (CrawlCombat#recordAiFavorUse). */
export async function recordAiFavorUse(combat: any, combatantId: string, use: { key: string; name: string; favor: number }, context: { userId?: string } = {}) {
  const combatant = combat.combatants.get(combatantId)
  const user = game.users.get(context.userId ?? game.user.id)
  if (!combatant || !combat.started || !user || !(user.isGM || combatant.actor?.testUserPermission(user, 'OWNER'))) return
  const key = String(use?.key ?? '').replace(/[.]/g, '-')
  if (!key || !(Number(use?.favor) > 0)) return
  const current: FavorUses = combat.flags?.crawlspace?.aiFavorUses?.[combatantId] ?? {}
  const next = addFavorUse(current, key, { name: String(use.name ?? '').slice(0, 80), favor: Math.floor(Number(use.favor)) }, combat.round)
  if (JSON.stringify(next) === JSON.stringify(current)) return
  await combat.update({ [`flags.crawlspace.aiFavorUses.${combatantId}`]: next })
}

/** Active GM, as a combat ends: each crawler's earned AI Favor, and one card listing who got what and why. */
async function awardCombatFavor(combat: any) {
  if (!game.user.isActiveGM || !combat?.started) return
  const uses = combat.flags?.crawlspace?.aiFavorUses ?? {}
  const rounds = Math.floor(Number(combat.round) || 0)
  const lines: string[] = []
  for (const combatant of combat.combatants) {
    const actor = combatant.actor
    if (actor?.type !== 'crawler' || !uses[combatant.id]) continue
    const award = combatFavorAward(uses[combatant.id], rounds)
    if (!award) continue
    await actor.update({ 'system.details.aiFavor': favorOf(actor) + award.favor })
    lines.push(`<li>${esc(t('Award.Line', { name: combatant.name, favor: award.favor, item: award.name, used: award.roundsUsed, rounds: award.rounds }))}</li>`)
  }
  if (!lines.length) return
  await ChatMessage.create({
    content: `<div class="crawl-card ai-favor"><h4 class="card-title"><i class="fa-solid fa-star"></i> ${esc(t('Award.Title'))}</h4><ul>${lines.join('')}</ul></div>`,
    flags: { crawlspace: { kind: 'aiFavorAward' } },
  })
}

/* ------------------------------------------------------------------ */
/*  Human level-ups                                                    */
/* ------------------------------------------------------------------ */

/** A level gained by a chosen Human brings its AI Favor with it, in the same update. */
function onPreUpdateActor(actor: any, changes: any) {
  if (actor.type !== 'crawler') return
  const level = foundry.utils.getProperty(changes, 'system.details.level')
  if (level === undefined || foundry.utils.hasProperty(changes, 'system.details.aiFavor')) return
  const gained = levelUpFavor(actor.system.details.level, level)
  if (!gained) return
  const floor = foundry.utils.getProperty(changes, 'system.details.floor') ?? actor.system.details.floor
  const race = foundry.utils.getProperty(changes, 'system.details.race') ?? actor.system.details.race
  const raceItems = actor.items.filter((item: any) => item.type === 'race').map((item: any) => item.name)
  if (!isChosenHuman({ raceItems, race, floor })) return
  foundry.utils.setProperty(changes, 'system.details.aiFavor', favorOf(actor) + gained)
  ui.notifications.info(t('HumanLevel', { name: actor.name, favor: gained }))
}

/* ------------------------------------------------------------------ */
/*  Rerolls                                                            */
/* ------------------------------------------------------------------ */

const rerollableKinds = ['attack', 'check', 'defense']

/** The roll AI Favor would reroll: the message's d20 roll (attacks, checks, defenses, any other d20 roll). */
function d20Roll(message: any) {
  const kind = message?.flags?.crawlspace?.kind
  if (kind && !rerollableKinds.includes(kind)) return null
  return (message?.rolls ?? []).find((roll: any) => roll?.dice?.some((die: any) => die.faces === 20)) ?? null
}

/** Why this user can't reroll the message with AI Favor (a warning), or '' when they can. */
export function rerollRefusal(message: any) {
  const roll = d20Roll(message)
  const actor = ChatMessage.getSpeakerActor(message?.speaker)
  if (!roll || actor?.type !== 'crawler' || !actor.isOwner) return t('Reroll.noD20')
  if (!message.isOwner && !game.user.isGM) return t('Reroll.notYours')
  const block = rerollBlock({ natural: naturalD20(roll), favor: favorOf(actor), rerolled: !!message.flags?.crawlspace?.aiFavorReroll })
  return block ? t(`Reroll.${block}`, { name: actor.name }) : ''
}

/** Spend 1 AI Favor and reroll the message's d20 roll, scoring its outcomes again. */
export async function rerollWithFavor(message: any) {
  const refusal = rerollRefusal(message)
  if (refusal) return ui.notifications.warn(refusal)
  const actor = ChatMessage.getSpeakerActor(message.speaker)
  const rolls = [...message.rolls]
  const index = rolls.findIndex((roll: any) => roll?.dice?.some((die: any) => die.faces === 20))
  const old = rolls[index]
  const roll = await old.reroll()
  rolls[index] = roll
  const flags = message.flags?.crawlspace ?? {}
  const natural = naturalD20(roll)
  const update: Record<string, unknown> = {
    rolls: rolls.map((entry: any) => entry.toJSON()),
    'flags.crawlspace.aiFavorReroll': { from: old.total, userId: game.user.id },
  }
  if (flags.kind === 'attack')
    update['flags.crawlspace.targets'] = (flags.targets ?? []).map((target: any) => {
      const outcome = attackOutcome(roll.total, Number(target.difficulty) || 0, natural)
      return { ...target, outcome, success: SUCCESS_OUTCOMES.includes(outcome) }
    })
  if (flags.kind === 'check') Object.assign(update, rescoreCheck(message, roll, natural))
  await actor.update({ 'system.details.aiFavor': favorOf(actor) - 1 })
  await game.dice3d?.showForRoll?.(roll, game.user, true)
  await message.update(update)
  // Gameplay stats: the roll counts once, at its new result (a defense is swapped by the GM in rerollDefense).
  if (flags.kind === 'check' || flags.kind === 'attack') {
    const grades = (targets: any[] | undefined, total: number, nat: number | undefined) => (targets ?? []).map((target: any) => attackOutcome(total, Number(target.difficulty) || 0, nat))
    const was = naturalD20(old)
    if (flags.kind === 'attack') {
      const before = attackRollOutcome({ natural: was, outcomes: (flags.targets ?? []).map((target: any) => target.outcome) })
      const after = attackRollOutcome({ natural, outcomes: grades(flags.targets, roll.total, natural) })
      await countReroll(actor, 'attacks', before, after)
    } else {
      const opposed = flags.opposed ? flags.targets : []
      const before = checkOutcome({ outcome: flags.outcome, natural: was, grades: grades(opposed, old.total, was) })
      const after = checkOutcome({ outcome: update['flags.crawlspace.outcome'] ?? (flags.outcome ? attackOutcome(roll.total, Number(flags.difficulty) || 0, natural) : null), natural, grades: grades(opposed, roll.total, natural) })
      await countReroll(actor, 'checks', before, after)
    }
  }
  if (flags.kind === 'defense') {
    const combat = game.combats.get(flags.combatId)
    if (combat) await combatAction(combat, 'rerollDefense', flags.declarationId, flags.combatantId, roll.total, natural ?? 0)
  }
}

/** A check's card scored again: its outcome against its Difficulty, and each Stat-Opposed target's. */
function rescoreCheck(message: any, roll: any, natural: number | undefined) {
  const flags = message.flags.crawlspace
  const holder = document.createElement('div')
  holder.innerHTML = message.flavor ?? ''
  const update: Record<string, unknown> = {}
  const difficulty = flags.difficulty ?? Number(/\(DC (\d+)\)/.exec(holder.querySelector('.crawl-card.check > .outcome')?.textContent ?? '')?.[1] ?? NaN)
  const main = holder.querySelector<HTMLElement>('.crawl-card.check > .outcome')
  if (main && Number.isFinite(difficulty)) {
    const outcome = attackOutcome(roll.total, difficulty, natural)
    const success = SUCCESS_OUTCOMES.includes(outcome)
    main.classList.toggle('success', success)
    main.classList.toggle('failure', !success)
    main.firstChild!.textContent = `${outcomeLabel(outcome, true)}${main.querySelector('small') ? ' ' : ''}`
    update['flags.crawlspace.outcome'] = outcome
  }
  if (Array.isArray(flags.targets) && flags.opposed) {
    const items = holder.querySelectorAll<HTMLElement>('.opposed-targets li')
    update['flags.crawlspace.targets'] = flags.targets.map((target: any, at: number) => {
      const outcome = attackOutcome(roll.total, Number(target.difficulty) || 0, natural)
      const success = SUCCESS_OUTCOMES.includes(outcome)
      const item = items[at]
      if (item) {
        item.className = success ? 'success' : 'failure'
        const label = item.querySelector('.outcome')
        if (label) label.textContent = outcomeLabel(outcome, true)
      }
      return { ...target, outcome: outcomeLabel(outcome, true), success }
    })
  }
  update.flavor = holder.innerHTML
  return update
}

/* ------------------------------------------------------------------ */

export function registerAiFavorHooks() {
  Hooks.on('deleteCombat', (combat: any) => {
    awardCombatFavor(combat).catch((error: any) => console.error('CrawlSpace | AI Favor award', error))
  })
  Hooks.on('preUpdateActor', (actor: any, changes: any) => onPreUpdateActor(actor, changes))
  Hooks.on('getChatMessageContextOptions', (_app: any, options: any[]) => {
    options.push({
      label: 'CRAWLSPACE.AiFavor.Reroll.Menu',
      icon: '<i class="fa-solid fa-star"></i>',
      // Not on a Natural 1, a roll already rerolled, or for a crawler with no AI Favor left.
      visible: (li: HTMLElement) => {
        const message = game.messages.get(li.dataset.messageId)
        return !!message && !rerollRefusal(message)
      },
      onClick: (_event: Event, li: HTMLElement) => {
        const message = game.messages.get(li.dataset.messageId)
        if (message) rerollWithFavor(message).catch((error: any) => ui.notifications.error(error.message))
      },
    })
  })
  // A rerolled card says so, and what it was before.
  Hooks.on('renderChatMessageHTML', (message: any, html: HTMLElement) => {
    const reroll = message.flags?.crawlspace?.aiFavorReroll
    if (!reroll || html.querySelector('.ai-favor-reroll')) return
    const note = document.createElement('p')
    note.className = 'ai-favor-reroll hint'
    note.innerHTML = `<i class="fa-solid fa-star"></i> ${esc(t('Reroll.Note', { from: reroll.from }))}`
    html.querySelector('.message-content')?.prepend(note)
  })
}
