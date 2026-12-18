import { comparePartyOrder } from '../actors/companions'
import { bladeClapAllowed, bladeClapSkill } from '../rules/blade-clap'
import { expireActorEvent, expireCombatConditions, settleTime } from '../time'
import { COMBAT_PHASES } from '../config'
import { attackOutcome, outcomeLabel, resolveFormulaTokens, SUCCESS_OUTCOMES, type AttackOutcome } from '../rules/core'
import { debuffById } from '../rules/debuffs'
import { mobModes, naturalD20, penaltyModifiers, rollD20, rollDamage, sizeFor, withSizeDamage, type RollModeName } from '../dice/rolls'
import { canEvadeAgain, mobDifficulty, netMode, targetDifficulty, type Mode } from '../rules/mob-advantage'
import { combatAction } from '../socket'
import type { AttackDamage } from '../actors/attacks'
import { shieldBlockAllowed, shieldBlockFor, shieldBlockSkill } from '../rules/shield-block'
import { wearShields } from '../rules/repair'
import { endConditionsOn } from '../effects/end-triggers'
import { mobActionsPerRound } from '../rules/mob-kinds'
import { mobCrawlerCount } from '../actors/elite'
import { manaRecoveryHouseRuleOn } from '../settings/mana'
import { combatRecoveryMana } from '../rules/mana-recovery'
import { adjustEconomy, mobMoveActions, queued, recordEconomyUse, settlePhaseSteps, storedEntry } from './economy'
import { cardDamageReady, cardToJoin, groupAnswers } from '../rules/declaration-groups'
import { autoDone, endTurnTargets, resolved } from '../rules/phase-done'
import { isSurpriseRound, roundText, startSurpriseRound } from './surprise'
import { CRAWLER_ACTION_PHASE, pvpSkipsMobPhases, rollPvpInitiative, roundStartPhase } from './pvp'
import { recordAiFavorUse } from './ai-favor'
import type { UsedAction } from '../rules/action-economy'
import { canIntervene, comparePvpInitiative, evadeEarnsEdge, evadeFailDamage, evadeFailTier, mobPenalized, type EvadeFailTier } from '../rules/crb-rules'
import { applyInjuriesOwed, clearEvadeEdges, setEvadeEdge } from '../effects/crb-effects'
import { applyCardIntervene, degreeText, interveneReach, type InterveneEntry } from './intervene'
import { catcherNote, catcherRank, evadeIsFree, tauntNote, tauntRank } from './linked-skills'
import { catcherDr, catcherIgnoresDebuffs, tauntEvadeAdvantage, tauntFreeEvade } from '../rules/catcher'
import { killerCrawler } from '../effects/kill-marks'
import { addStats } from '../effects/game-stats'
import { encounterCredit, rollDelta, rerollDelta, addDelta } from '../rules/game-stats'
import { hostileInReach, spendClueEdge } from '../effects/table-aids'
import { mobAttackAnimationItem, playItemAnimation } from '../tokens/animations'
import { animationHitIds, attackAvoided } from '../tokens/mob-attack-animation'
import { chatAutoScroll, rollsOnCard } from '../chat/declaration-popout'

export type DefenseKind = 'evade' | 'tank' | 'block' | 'clap'
const DEFENSE_LABELS: Record<string, string> = { evade: 'CRAWLSPACE.Combat.Evade', block: 'CRAWLSPACE.Combat.Block', clap: 'CRAWLSPACE.Combat.Clap' }
export type DeclarationTarget = {
  combatantId: string
  actorUuid: string
  name: string
  /** This target's Difficulty and mode when its own conditions (Held, Confusing Fog) change the attack's. */
  toHit?: number | null
  mode?: RollModeName
  /** The Size rule's line for this target, and the melee damage it adds on a hit (rules/size.ts). */
  sizeNote?: string
  sizeDamage?: number
  /** `blocked`: a successful Shield Block, which halves the damage when it is applied. */
  response?: {
    kind: DefenseKind; total?: number; natural?: number; outcome?: string; hit: boolean; half: boolean; blocked?: boolean; again?: boolean
    /** A Major (+Floor damage, Minor Injury) or Critical (×2 damage, Major Injury) failed Evade. */
    failTier?: EvadeFailTier | null
    /** An Amazing or Critical Evade: Advantage on the next Attack against this mob. */
    edge?: boolean
    /** Allies who Intervened on this Evade, and what they added. */
    intervened?: InterveneEntry[]
    /** The defense roll's own chat message (hidden from the log when rolls show only on the card). */
    rollMessageId?: string
  }
  /** Who this target took the attack from (Catch or Taunt), for the card. */
  redirected?: { from: string; how: 'catch' | 'taunt'; catcherRank?: number; tauntRank?: number; check?: TauntCheck | null }
  /** The card this target's row and answers are on, when not the attack's own (a Taunted attack: the taunter's card). */
  cardId?: string
}
export type Declaration = {
  id: string
  round: number
  mobCombatantId: string
  mobActorUuid: string
  mobName: string
  /** `toHit` is the Difficulty after the Mob's Advantage or Disadvantage (`mode`); `baseToHit` is the attack's own. */
  /** `reachNote`: why a Ranged Attack has Disadvantage (a crawler within the mob's melee reach). */
  attack: { id: string; name: string; toHit: number | null; baseToHit?: number | null; mode?: RollModeName; damage: string; damageTypes: string[]; isArea: boolean; armorPiercing: boolean; magic: boolean; ranged?: boolean; failedDebuff: string; notes: string; reachNote?: string }
  targets: DeclarationTarget[]
  messageId?: string
  damageRolled?: boolean
  /** The damage card its damage was rolled on: the declaration card shows its total and apply buttons. */
  damage?: { messageId: string; total: number; formula: string; secret?: boolean }
  /** Its Automated Animations animation has played (once, when the attack resolved). */
  animated?: boolean
  /** Targets Taunted off it: a line on the card they were on (`messageId`) saying where the attack went. */
  tauntedAway?: { messageId: string; from: string; to: string }[]
  /** Taunts that failed against it: a line on the card the target is answering it on. */
  tauntFailed?: { messageId: string; name: string; helperId?: string; fromId?: string; check?: TauntCheck | null; intervened?: InterveneEntry[] }[]
}

/** A Taunt check's result, shown on the card (its roll stays off the chat log with Attack card rolls only on the card). */
export type TauntCheck = { total: number; outcome: string; messageId: string | null; difficulty?: number | null; natural?: number | null }

/** A defense roll's card header, like other checks. */
const defenseFlavor = (label: string, mode: string) =>
  foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/chat/check.hbs', {
    label,
    mode: mode === 'normal' ? '' : game.i18n.localize(`CRAWLSPACE.Roll.Mode.${mode}`),
  })

type CrawlFlags = { phase: number; done: string[]; declarations: Declaration[] }

/** Which side a combatant fights on: crawlers (and their allies) or mobs. */
export function combatantSide(combatant: any): 'crawler' | 'mob' {
  const forced = combatant.flags?.crawlspace?.side
  if (forced === 'crawler' || forced === 'mob') return forced
  // Minions (hired or raised) and companions fight for the crawlers' side.
  const actor = combatant.actor
  return ['crawler', 'minion', 'companion'].includes(actor?.type) || actor?.system?.minion?.temporary ? 'crawler' : 'mob'
}

/**
 * CrawlSpace's five-phase round: Mob Action Declaration → Crawler Reaction → Mob Actions Resolution →
 * Crawler Action → Clean Up. Core's turn order still sorts combatants, but "next turn" moves through phases,
 * and a phase ends when every combatant on its side has finished.
 */
export class CrawlCombat extends Combat {
  /**
   * No initiative in CrawlSpace: sides act by phase. The tracker lists each crawler with its followers indented
   * under it, then the mobs. (Core calls this unbound, so it can't use `this`.)
   */
  _sortCombatants(a: any, b: any) {
    // PvP mode (combat/pvp.ts): crawlers by this round's initiative, highest first, then everyone else.
    const pvp = game.settings?.get?.('crawlspace', 'pvpMode') ? comparePvpInitiative(a.initiative, b.initiative) : 0
    if (pvp) return pvp
    return comparePartyOrder(a.actor ?? { name: a.name }, b.actor ?? { name: b.name }, a.name, b.name) || (a.id > b.id ? 1 : -1)
  }

  async rollInitiative() {
    return this
  }

  async rollAll() {
    return this
  }

  async rollNPC() {
    return this
  }

  /** Ending an encounter also clears conditions with an earlier-of-combat-or-time duration. */
  async _preDelete(options: any, user: any) {
    if ((await super._preDelete(options, user)) === false) return false
    const actors = [...this.combatants].map((combatant: any) => combatant.actor).filter(Boolean)
    const ended = this.started ? await expireCombatConditions(actors) : []
    // The fight's failed Evades leave their injuries once the adrenaline wears off; Evade edges end with it. One
    // card wraps the fight up: injuries, who loots which body first, and the conditions that just ended.
    if (this.started && game.user.isGM) {
      await this.#countEncounter()
      const injuries = await applyInjuriesOwed(this.crawl.declarations)
      await clearEvadeEdges(actors)
      const esc = foundry.utils.escapeHTML
      const loot = this.combatants
        .filter((combatant: any) => combatantSide(combatant) === 'mob' && combatant.actor?.flags?.crawlspace?.lastBlow)
        .map((combatant: any) => {
          const attacker: any = fromUuidSync(combatant.actor.flags.crawlspace.lastBlow)
          const killer = killerCrawler(attacker?.documentName === 'Actor' ? attacker : attacker?.actor)
          return killer ? game.i18n.format('CRAWLSPACE.Combat.Wrap.LootFirst', { killer: killer.name, name: combatant.name }) : ''
        })
        .filter(Boolean)
      const section = (key: string, lines: string[]) => (lines.length ? `<h4>${esc(game.i18n.localize(`CRAWLSPACE.Combat.Wrap.${key}`))}</h4><ul>${lines.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>` : '')
      const body = [
        section('Injuries', injuries),
        section('Loot', loot),
        section('Ended', ended.map((entry) => `${entry.name}: ${entry.conditions.join(', ')}`)),
      ].join('')
      if (body)
        await ChatMessage.create({
          content: `<div class="crawl-card combat-wrap"><h3 class="card-title">${esc(game.i18n.localize('CRAWLSPACE.Combat.Wrap.Title'))}</h3>${body}</div>`,
          speaker: { alias: game.i18n.localize('CRAWLSPACE.Combat.SystemAI') },
        })
    }
  }

  /**
   * Gameplay stats as the fight ends (rules/game-stats.ts encounterCredit): each crawler, pet, mount and minion that
   * fought gets the encounter and every mob that died in it. Killing blows were counted as they landed.
   */
  async #countEncounter() {
    const credit = encounterCredit(
      this.combatants.map((combatant: any) => ({
        side: combatantSide(combatant),
        uuid: combatant.actor?.uuid,
        type: combatant.actor?.type,
        dead: !!combatant.defeated || (combatant.actor?.type === 'mob' && Number(combatant.actor.system?.health?.value) <= 0),
      })),
    )
    for (const [uuid, delta] of Object.entries(credit)) await addStats(fromUuidSync(uuid), delta)
  }

  get crawl(): CrawlFlags {
    const flags = this.flags?.crawlspace ?? {}
    return { phase: Number(flags.phase) || 0, done: flags.done ?? [], declarations: flags.declarations ?? [] }
  }

  get phase() {
    return COMBAT_PHASES[this.crawl.phase] ?? COMBAT_PHASES[0]
  }

  /** Combatants who act in the current phase. */
  get activeCombatants() {
    const side = this.phase.side
    if (!side) return []
    return this.combatants.filter((combatant: any) => !combatant.defeated && combatantSide(combatant) === side)
  }

  isDone(combatantId: string) {
    return this.crawl.done.includes(combatantId)
  }

  async startCombat() {
    // A PvP fight with no mobs starts at the Crawler Action Phase (combat/pvp.ts).
    await this.setFlag('crawlspace', 'phase', roundStartPhase(this))
    await this.update({ 'flags.crawlspace.done': [], 'flags.crawlspace.declarations': [] })
    const started = await super.startCombat()
    if (!pvpSkipsMobPhases(this)) await this.#offerSurprise()
    await rollPvpInitiative(this)
    return started
  }

  /**
   * Surprise (CRB): crawlers who catch the mobs unaware get a Surprise Round before round 1 (combat/surprise.ts): one
   * Action each, straight to the Crawler Action Phase. The GM says so when the fight starts, and a card says why.
   */
  async #offerSurprise() {
    if (!game.user.isGM) return
    const crawlers = this.combatants.filter((combatant: any) => combatantSide(combatant) === 'crawler')
    if (!crawlers.length) return
    const surprised = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize('CRAWLSPACE.Combat.Surprise.Title') },
      content: `<p>${foundry.utils.escapeHTML(game.i18n.localize('CRAWLSPACE.Combat.Surprise.Ask'))}</p>`,
      rejectClose: false,
      no: { default: true },
    })
    if (!surprised) return
    await startSurpriseRound(this)
    await ChatMessage.create({
      speaker: { alias: game.i18n.localize('CRAWLSPACE.Combat.SystemAI') },
      content: `<div class="crawl-card surprise"><h4 class="card-title"><i class="fa-solid fa-bolt"></i> ${foundry.utils.escapeHTML(game.i18n.localize('CRAWLSPACE.Combat.Surprise.Title'))}</h4><p>${foundry.utils.escapeHTML(game.i18n.localize('CRAWLSPACE.Combat.Surprise.Card'))}</p></div>`,
    })
  }

  async setPhase(phase: number) {
    // Steps that came with Actions taken in the phase now ending are lost unless they were walked in it.
    await settlePhaseSteps(this, this.phase.id)
    await this.update({ 'flags.crawlspace.phase': phase, 'flags.crawlspace.done': [] })
    await this.#announcePhase()
    if (COMBAT_PHASES[phase]?.id === 'cleanUp') await this.runCleanUp()
    // Whatever was already settled out of order (answers, damage rolled early) marks its combatants done at once.
    else await this.syncDone()
  }

  async nextTurn() {
    // A player's End Turn marks their crawler done for this phase, Actions left or not (rules/phase-done.ts).
    if (!game.user.isGM) {
      const owned = this.combatants.filter((combatant: any) => combatant.isOwner).map((combatant: any) => combatant.id)
      const selected = (canvas?.tokens?.controlled ?? []).map((token: any) => this.combatants.find((combatant: any) => combatant.tokenId === token.id)?.id).filter(Boolean)
      const character = this.combatants.filter((combatant: any) => game.user.character && combatant.actorId === game.user.character.id).map((combatant: any) => combatant.id)
      const ids = endTurnTargets(this.activeCombatants.map((combatant: any) => combatant.id), this.crawl.done, owned, selected, character)
      if (ids.length) await combatAction(this, 'endTurn', ids)
      return this
    }
    const phase = this.crawl.phase
    if (phase >= COMBAT_PHASES.length - 1) return this.nextRound()
    return this.setPhase(phase + 1)
  }

  async previousTurn() {
    if (!game.user.isGM) return
    const phase = this.crawl.phase
    if (phase <= 0) return this.previousRound()
    // The Surprise Round starts at the Crawler Action Phase: there is nothing before it to go back to.
    if (isSurpriseRound(this) && COMBAT_PHASES[phase]?.id === 'crawlerAction') return
    // A mob-free PvP round starts there too: back from it is the previous round.
    if (pvpSkipsMobPhases(this) && phase <= CRAWLER_ACTION_PHASE) return this.previousRound()
    return this.update({ 'flags.crawlspace.phase': phase - 1, 'flags.crawlspace.done': [] })
  }

  async nextRound() {
    if (!game.user.isGM) return
    await this.update({ 'flags.crawlspace.phase': roundStartPhase(this), 'flags.crawlspace.done': [] }, { render: false })
    const result = await super.nextRound()
    await settleTime()
    // PvP mode: every crawler rolls initiative again each round.
    await rollPvpInitiative(this)
    await this.#announcePhase()
    return result
  }

  async previousRound() {
    if (!game.user.isGM) return
    await this.update({ 'flags.crawlspace.phase': COMBAT_PHASES.length - 1, 'flags.crawlspace.done': [] }, { render: false })
    return super.previousRound()
  }

  /** A combatant finished its part of the phase. When the whole side is done, the GM's client advances. */
  async markDone(combatantId: string, context: { userId?: string } = {}) {
    const combatant = this.combatants.get(combatantId)
    if (!combatant) return
    const user = game.users.get(context.userId ?? game.user.id)
    if (!user?.isGM && !combatant.actor?.testUserPermission(user, 'OWNER')) return
    const done = new Set(this.crawl.done)
    if (done.has(combatantId)) done.delete(combatantId)
    else done.add(combatantId)
    await this.update({ 'flags.crawlspace.done': [...done] })
    await this.#advanceIfDone()
  }

  /** End Turn: these combatants are done for this phase (never undone, unlike the tracker's Done toggle). */
  async endTurn(combatantIds: string[], context: { userId?: string } = {}) {
    const user = game.users.get(context.userId ?? game.user.id)
    const done = new Set(this.crawl.done)
    for (const id of Array.isArray(combatantIds) ? combatantIds : []) {
      const combatant = this.combatants.get(id)
      if (combatant && (user?.isGM || combatant.actor?.testUserPermission(user, 'OWNER'))) done.add(id)
    }
    if (done.size === this.crawl.done.length) return
    await this.update({ 'flags.crawlspace.done': [...done] })
    await this.#advanceIfDone()
  }

  /** When everyone acting in this phase is done, the GM's client moves on (if Auto-advance is on). */
  async #advanceIfDone() {
    const active = this.activeCombatants
    const done = new Set(this.crawl.done)
    if (active.length && active.every((entry: any) => done.has(entry.id)) && game.settings.get('crawlspace', 'autoAdvancePhase'))
      await this.nextTurn()
  }

  /**
   * GM: mark done whoever the round's declarations show has finished this phase (rules/phase-done.ts): a mob that has
   * declared all its Actions, a crawler that has answered every attack on it, a mob whose damage is all rolled.
   * `reopen`: crawlers a new declaration targets, unmarked again in the Crawler Reaction Phase.
   */
  async syncDone(reopen: string[] = []) {
    if (!game.user.isGM || !this.started) return
    const phaseId = this.phase.id
    const done = new Set(this.crawl.done)
    const before = done.size
    let reopened = false
    if (phaseId === 'crawlerReaction')
      for (const id of reopen) reopened = done.delete(id) || reopened
    for (const combatant of this.activeCombatants) {
      const mob = combatantSide(combatant) === 'mob'
      const actions = mob ? mobActionsPerRound(combatant.actor?.system, mobCrawlerCount(combatant.actor, this)) : null
      // A mob that spent Actions moving has that many fewer to declare.
      if (autoDone(phaseId, combatant.id, this.crawl.declarations, this.round, actions, mob ? mobMoveActions(this, combatant.id) : 0)) done.add(combatant.id)
    }
    if (done.size === before && !reopened) return this.#advanceIfDone()
    await this.update({ 'flags.crawlspace.done': [...done] })
    await this.#advanceIfDone()
  }

  async #announcePhase() {
    if (!game.user.isGM || !this.started) return
    const content = `<div class="crawlspace chat-card phase-card${isSurpriseRound(this) ? ' surprise' : ''}"><h3>${game.i18n.format('CRAWLSPACE.Combat.RoundPhase', {
      round: roundText(this),
      phase: this.phase.label,
    })}</h3></div>`
    await ChatMessage.create({ content, speaker: { alias: game.i18n.localize('CRAWLSPACE.Combat.SystemAI') }, whisper: [] })
  }

  /* ------------------------------------------------------------------ */
  /*  Declarations                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * GM: a mob declares one of its attacks against one or more crawler combatants. Its Advantage or Disadvantage
   * (from its effects, or `mode` when the GM picks one) moves the attack's Difficulty 5 up or down.
   */
  async declareAttack(mobCombatantId: string, attackId: string, targetCombatantIds: string[], mode?: RollModeName) {
    return this.declareAttacks([{ mobCombatantId, attackId }], targetCombatantIds, mode)
  }

  /**
   * GM: several mob attacks at once (Declare selected mobs, combat/declare-selected.ts), all against the same crawlers, on one card. Attacks on
   * the same crawlers as a card this round with an attack still unresolved join that card instead, reposted at the
   * bottom of the chat so each crawler's incoming attacks stay together (rules/declaration-groups.ts).
   */
  async declareAttacks(picks: { mobCombatantId: string; attackId: string }[], targetCombatantIds: string[], mode?: RollModeName) {
    return queued(this, () => this.#declareAttacks(picks, targetCombatantIds, mode), 'declarations')
  }

  async #declareAttacks(picks: { mobCombatantId: string; attackId: string }[], targetCombatantIds: string[], mode?: RollModeName) {
    const fresh = picks.map((pick) => this.#buildDeclaration(pick.mobCombatantId, pick.attackId, targetCombatantIds, mode)).filter(Boolean) as Declaration[]
    if (!fresh.length) return
    const all = [...this.crawl.declarations]
    const joined = cardToJoin(cardEntries(all, this.round), this.round, fresh[0].targets.map((target) => target.combatantId))
    // With chat scrolling off, the joined card takes the new attacks where it is rather than moving to the bottom.
    const kept = joined && !chatAutoScroll() ? game.messages.get(joined) : null
    const messageId = kept ? kept.id : foundry.utils.randomID()
    for (const entry of fresh) entry.messageId = messageId
    const declarations = [...(joined ? all.map((entry) => movedToCard(entry, joined, messageId)) : all), ...fresh]
    const cardDeclarations = cardView(declarations, messageId).live
    const mobs = [...new Set(cardDeclarations.map((entry) => entry.mobCombatantId))]
    const speakerMob = mobs.length === 1 ? this.combatants.get(mobs[0])?.actor : null
    const data = {
      content: await this.#renderCard(messageId, declarations),
      speaker: speakerMob ? ChatMessage.getSpeaker({ actor: speakerMob }) : { alias: game.i18n.localize('CRAWLSPACE.Combat.SystemAI') },
      // The crawlers it targets and whether anything on it is still to do, for their owners' pop-outs (chat/declaration-popout.ts).
      flags: { crawlspace: { kind: 'declaration', combatId: this.id, declarationId: cardDeclarations[0].id, declarationIds: cardDeclarations.map((entry) => entry.id), ...cardFlags(cardDeclarations) } },
    }
    if (kept) await kept.update(data)
    else await ChatMessage.create({ ...data, _id: messageId }, { keepId: true })
    await this.update({ 'flags.crawlspace.declarations': declarations })
    // The joined card moved to the bottom of the chat as this one.
    if (joined && !kept) await game.messages.get(joined)?.delete()
    for (const actor of new Set(fresh.map((entry) => this.combatants.get(entry.mobCombatantId)?.actor).filter(Boolean))) {
      // Mobs don't roll: declaring the attack is their check and action, so conditions lasting until then end here.
      await endConditionsOn(actor, 'check')
      await endConditionsOn(actor, 'action')
    }
    // A mob is done declaring once all its Actions are declared; its targets have new attacks to answer.
    await this.syncDone([...new Set(fresh.flatMap((entry) => entry.targets.map((target) => target.combatantId)))])
  }

  /** One mob attack against these crawlers, its Difficulty for each worked out, not yet posted or stored. */
  #buildDeclaration(mobCombatantId: string, attackId: string, targetCombatantIds: string[], mode?: RollModeName): Declaration | null {
    const mob = this.combatants.get(mobCombatantId)
    const attack = mob?.actor?.system?.attacks?.find((entry: any) => entry.id === attackId)
    if (!mob || !attack) return null
    const floor = Number(mob.actor.system.floor) || 0
    const sources = attackSources(attack)
    // Debuffs' check penalties lower the Mob's to-hit as they would a crawler's roll (Minor Injury −2…).
    const baseToHit = mobPenalized(attack.toHit ?? null, mob.actor.system.checkPenalty)
    // A Ranged Attack with a crawler within the mob's melee reach has Disadvantage, as a crawler's does (rules/proximity.ts).
    const reach = attack.ranged ? hostileInReach(mob.token?.object ?? mob.actor) : null
    // The GM's pick replaces the Mob's own reasons; each target's conditions still count against them.
    const own: string[] = mode ? (mode === 'normal' ? [] : [mode]) : [...mobModes(mob.actor, 'attackMode', sources), ...(reach ? ['disadvantage'] : [])]
    const attackMode = netMode(own) as Mode
    // The Size rule is the target's own reason, like its conditions: the Difficulty moves 5, and a crawler facing
    // a Disadvantaged attack gets the free Evade. A Disadvantaged melee hit adds the mob's size to the damage.
    const melee = !attack.ranged && !attack.magic
    const forTarget = (combatant: any) => {
      const size = sizeFor(mob.actor, combatant.actor, melee, 'Combat')
      const incoming = [...mobModes(combatant.actor, 'incomingAttackMode', sources), ...(size.mode === 'normal' ? [] : [size.mode])]
      const faced = targetDifficulty(baseToHit, own, incoming)
      const sized = {
        ...(size.note ? { sizeNote: size.note } : {}),
        ...(size.damage && faced.mode === 'disadvantage' ? { sizeDamage: size.damage } : {}),
      }
      return faced.mode === attackMode ? sized : { toHit: faced.toHit, mode: faced.mode, ...sized }
    }
    const declaration: Declaration = {
      id: foundry.utils.randomID(),
      round: this.round,
      mobCombatantId,
      mobActorUuid: mob.actor.uuid,
      mobName: mob.name,
      attack: {
        id: attack.id,
        name: attack.name,
        toHit: mobDifficulty(baseToHit, attackMode),
        baseToHit: attack.toHit ?? null,
        mode: attackMode,
        damage: resolveFormulaTokens(attack.damage, { floor }),
        damageTypes: attack.damageTypes ?? [],
        isArea: !!attack.aoeType,
        armorPiercing: !!attack.armorPiercing,
        magic: !!attack.magic,
        ranged: !!attack.ranged,
        failedDebuff: attack.failedDebuff ?? '',
        notes: attack.notes ?? '',
        ...(reach && !mode ? { reachNote: game.i18n.format('CRAWLSPACE.Aid.InReach', { name: reach.name }) } : {}),
      },
      targets: targetCombatantIds
        .map((id) => this.combatants.get(id))
        .filter(Boolean)
        .map((combatant: any) => ({ combatantId: combatant.id, actorUuid: combatant.actor?.uuid ?? '', name: combatant.name, ...forTarget(combatant) })),
    }
    return declaration
  }

  /** Player side: roll the defense locally (so the roller sees their dice), then hand the result to the GM. */
  async defendDeclaration(declarationId: string, combatantId: string, kind: DefenseKind, actor: any, options: { fast?: boolean } = {}) {
    const declaration = this.crawl.declarations.find((entry) => entry.id === declarationId)
    const target = declaration?.targets.find((entry) => entry.combatantId === combatantId)
    if (!declaration) return
    const toHit = target ? targetToHit(declaration, target) : declaration.attack.toHit
    let total: number | undefined
    let natural: number | undefined
    let rollMessage: any = null
    if (kind === 'evade') {
      const result = await rollD20(actor, {
        label: game.i18n.format('CRAWLSPACE.Combat.EvadeAgainst', { attack: declaration.attack.name }),
        kind: 'evade',
        modifiers: [{ label: game.i18n.localize('CRAWLSPACE.Stat.Evade'), value: Number(actor.system.evade?.total) || 0 }, ...penaltyModifiers(actor)],
        // Effects aimed at Spells or Ranged attacks (Dodge at Rank 10: Evade them with Advantage).
        sources: [...(declaration.attack.magic ? ['Spells'] : []), ...(declaration.attack.ranged ? ['Ranged'] : [])],
        // Taunt at Rank 15: the free Evade against a Taunted attack has Advantage.
        ...(target && !target.response && target.redirected?.how === 'taunt' && tauntEvadeAdvantage(target.redirected.tauntRank) ? { extraModes: ['advantage'] } : {}),
        fast: options.fast,
      })
      if (!result) return false
      await spendClueEdge(actor)
      total = result.roll.total
      natural = naturalD20(result.roll)
      rollMessage = await result.roll.toMessage(
        { speaker: ChatMessage.getSpeaker({ actor }), flavor: await defenseFlavor(game.i18n.format('CRAWLSPACE.Combat.EvadeAgainst', { attack: declaration.attack.name }), result.mode), flags: defenseFlags(this.id, declarationId, combatantId, kind) },
        { messageMode: game.settings.get('core', 'messageMode') },
      )
    }
    if (kind === 'block' || kind === 'clap') {
      // A Shield Block check: the Shield Block skill against the attack's to-hit.
      const skill = kind === 'clap' ? bladeClapSkill(actor) : shieldBlockSkill(actor)
      const block = kind === 'clap' ? { rank: skill?.system.rank.total } : shieldBlockFor(actor)
      if (!skill || !block || !(kind === 'clap' ? bladeClapAllowed(declaration.attack, block.rank) : shieldBlockAllowed({ area: declaration.attack.isArea, types: declaration.attack.damageTypes }, block.rank)))
        return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Combat.CannotBlock'))
      const label = game.i18n.format(kind === 'clap' ? 'CRAWLSPACE.Combat.ClapAgainst' : 'CRAWLSPACE.Combat.BlockAgainst', { attack: declaration.attack.name })
      const result = await rollD20(actor, { label, kind: 'check', modifiers: skill.checkModifiers(), sources: [skill.name], fast: options.fast })
      if (!result) return false
      total = result.roll.total
      natural = naturalD20(result.roll)
      rollMessage = await result.roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: await defenseFlavor(label, result.mode), flags: defenseFlags(this.id, declarationId, combatantId, kind) }, { messageMode: game.settings.get('core', 'messageMode') })
      // A Shield Block that Major or Critically Fails against the attack wears the shield down.
      if (kind === 'block' && toHit !== null) await wearShields(actor, attackOutcome(total ?? 0, toHit, natural))
    }
    return combatAction(this, 'respondToDeclaration', declarationId, combatantId, kind, total ?? null, natural ?? null, rollMessage?.id ?? null)
  }

  /**
   * Player side: Evade all, Block all or Tank all on a card (rules/declaration-groups.ts): the same
   * answer to every attack on it this crawler hasn't answered that allows it, each rolled on its own as the rules
   * ask. The first roll opens the roll dialog; the rest roll straight away. A Disadvantaged attack's Evade is still
   * free (respondToDeclaration works that out per attack).
   */
  async defendAll(messageId: string, combatantId: string, kind: DefenseKind, actor: any) {
    const card = cardView(this.crawl.declarations, messageId).live
    const ids = cardAnswers(card, combatantId, actor).find((answer) => answer.kind === kind)?.ids ?? []
    for (const [index, id] of ids.entries()) {
      const done = await this.defendDeclaration(id, combatantId, kind, actor, { fast: index > 0 })
      if (done === false) return
    }
  }

  /** GM: record a crawler's response and its outcome (combat.ts defenseOutcome). One change to the declarations at a time. */
  async respondToDeclaration(declarationId: string, combatantId: string, kind: DefenseKind, total: number | null, natural: number | null, rollMessageId: string | null | { userId?: string } = null, context: { userId?: string } = {}) {
    // Called without the roll's message id (a Tank, or an older client): the context came in its place.
    if (rollMessageId && typeof rollMessageId === 'object') [context, rollMessageId] = [rollMessageId, null]
    const rollId = typeof rollMessageId === 'string' ? rollMessageId : null
    return queued(this, () => this.#respondToDeclaration(declarationId, combatantId, kind, total, natural, context, rollId), 'declarations')
  }

  async #respondToDeclaration(declarationId: string, combatantId: string, kind: DefenseKind, total: number | null, natural: number | null, context: { userId?: string } = {}, rollMessageId: string | null = null) {
    const declarations = foundry.utils.deepClone(this.crawl.declarations) as Declaration[]
    const declaration = declarations.find((entry) => entry.id === declarationId)
    const target = declaration?.targets.find((entry) => entry.combatantId === combatantId)
    if (!declaration || !target) return
    const combatant = this.combatants.get(combatantId)
    const user = game.users.get(context.userId ?? game.user.id)
    if (!user?.isGM && !combatant?.actor?.testUserPermission(user, 'OWNER')) return
    if (!['evade', 'tank', 'block', 'clap'].includes(kind)) return
    // One answer per crawler, except an Evade again after a failed free Evade against a Disadvantaged attack.
    const again = !!target.response
    if (again && !(kind === 'evade' && canEvadeAgain(evadeAgainMode(declaration, target), target.response))) return
    const toHit = targetToHit(declaration, target)
    if (kind === 'clap' && (!bladeClapSkill(combatant?.actor) || !bladeClapAllowed(declaration.attack, bladeClapSkill(combatant.actor).system.rank.total))) return
    target.response = defenseResponse(kind, toHit, total, natural, !!declaration.attack.isArea)
    if (again && target.response) target.response.again = true
    if (rollMessageId && target.response) target.response.rollMessageId = rollMessageId
    await this.update({ 'flags.crawlspace.declarations': declarations })
    if (kind === 'evade') await setEvadeEdge(combatant?.actor, declaration.mobActorUuid, !!target.response?.edge)
    // Gameplay stats: the answer, and how its roll fared against the attack.
    await addStats(combatant?.actor, addDelta({ [`answers.${kind}`]: 1 }, defenseDelta(toHit, total, natural)))
    // The defense is an Interrupt: Evade and Shield Block once a round however many attacks they answer, Blade Clap
    // each use. Tanking uses none, nor does the free Evade against a Disadvantaged attack. Evading again after a
    // failed free Evade is the round's Evade: an Action the first time, nothing more if it was already spent.
    // Dodge at Rank 15 Evades without an Action, and Taunt at Rank 5 gives a free first Evade against a Taunted attack.
    const freeEvade = kind === 'evade' && ((!again && (targetMode(declaration, target) === 'disadvantage' || tauntedFree(target))) || evadeIsFree(combatant?.actor))
    const evadeSpent = this.#evadeSpent(combatantId)
    if (kind !== 'tank' && !freeEvade)
      await recordEconomyUse(this, combatantId, { kind: 'interrupt', label: game.i18n.localize(DEFENSE_LABELS[kind]), ...(kind === 'clap' ? {} : { key: kind }), phase: this.phase.id }, context)
    await this.#refreshCards(declaration)
    // The round's Evade was just spent: other cards offering this crawler an Evade Again now say it is free.
    if (!evadeSpent && this.#evadeSpent(combatantId))
      for (const messageId of new Set(
        this.crawl.declarations
          .filter((other) => other.round === this.round && other.targets.some((entry) => entry.combatantId === combatantId))
          .map((other) => cardOf(other, other.targets.find((entry) => entry.combatantId === combatantId)!)),
      ))
        if (messageId && !cardsOf(declaration).has(messageId)) await this.#refreshCard(messageId)
    await this.#animateResolved(declarationId)
    await this.syncDone()
  }

  /**
   * GM: a defense roll rerolled with AI Favor (combat/ai-favor.ts) scores again. The Action it used stays used, and
   * damage already rolled for the attack is not taken back.
   */
  async rerollDefense(declarationId: string, combatantId: string, total: number, natural: number, context: { userId?: string } = {}) {
    return queued(this, () => this.#rerollDefense(declarationId, combatantId, total, natural, context), 'declarations')
  }

  async #rerollDefense(declarationId: string, combatantId: string, total: number, natural: number, context: { userId?: string } = {}) {
    const declarations = foundry.utils.deepClone(this.crawl.declarations) as Declaration[]
    const declaration = declarations.find((entry) => entry.id === declarationId)
    const target = declaration?.targets.find((entry) => entry.combatantId === combatantId)
    const kind = target?.response?.kind
    if (!declaration || !target || !kind || kind === 'tank') return
    const user = game.users.get(context.userId ?? game.user.id)
    if (!user?.isGM && !this.combatants.get(combatantId)?.actor?.testUserPermission(user, 'OWNER')) return
    const again = target.response?.again
    const rollMessageId = target.response?.rollMessageId
    // Gameplay stats: the defense counts once, at its new result.
    const old = target.response
    await addStats(this.combatants.get(combatantId)?.actor, rerollDelta('defenses', gradeDefense(targetToHit(declaration, target), old?.total ?? null, old?.natural ?? null), gradeDefense(targetToHit(declaration, target), total, natural)))
    target.response = defenseResponse(kind, targetToHit(declaration, target), Math.floor(Number(total) || 0), Math.floor(Number(natural) || 0), !!declaration.attack.isArea)
    if (again && target.response) target.response.again = true
    if (rollMessageId && target.response) target.response.rollMessageId = rollMessageId
    await this.update({ 'flags.crawlspace.declarations': declarations })
    if (kind === 'evade') await setEvadeEdge(this.combatants.get(combatantId)?.actor, declaration.mobActorUuid, !!target.response?.edge)
    await this.#refreshCards(declaration)
    await this.#animateResolved(declarationId)
    await this.syncDone()
  }

  /** May this user Intervene: the GM, or the owner of a crawler in this combat. */
  #mayIntervene(context: { userId?: string }) {
    const user = game.users.get(context.userId ?? game.user.id)
    return !!user && (user.isGM || this.combatants.some((combatant: any) => combatantSide(combatant) === 'crawler' && combatant.actor?.testUserPermission(user, 'OWNER')))
  }

  /** GM: an ally's Intervene die on a check or attack card (combat/intervene.ts). */
  async interveneCard(messageId: string, name: string, value: number, context: { userId?: string } = {}) {
    if (!this.#mayIntervene(context)) return
    return applyCardIntervene(messageId, name, value)
  }

  /** GM: an ally's Intervene die added to a target's failed Evade; the Evade is graded again. */
  async interveneDefense(declarationId: string, combatantId: string, name: string, value: number, context: { userId?: string } = {}) {
    if (!this.#mayIntervene(context)) return
    return queued(this, () => this.#interveneDefense(declarationId, combatantId, name, value), 'declarations')
  }

  async #interveneDefense(declarationId: string, combatantId: string, name: string, value: number) {
    const declarations = foundry.utils.deepClone(this.crawl.declarations) as Declaration[]
    const declaration = declarations.find((entry) => entry.id === declarationId)
    const target = declaration?.targets.find((entry) => entry.combatantId === combatantId)
    const response = target?.response
    if (!declaration || !target || response?.kind !== 'evade' || response.total === undefined) return
    const added = Math.max(0, Math.floor(Number(value) || 0))
    const intervened = [...(response.intervened ?? []), { name: String(name), value: added }]
    target.response = { ...defenseResponse('evade', targetToHit(declaration, target), response.total + added, response.natural ?? null, !!declaration.attack.isArea), intervened, ...(response.again ? { again: true } : {}), ...(response.rollMessageId ? { rollMessageId: response.rollMessageId } : {}) }
    await this.update({ 'flags.crawlspace.declarations': declarations })
    await setEvadeEdge(this.combatants.get(combatantId)?.actor, declaration.mobActorUuid, !!target.response?.edge)
    await this.#refreshCards(declaration)
    await this.#animateResolved(declarationId)
    await this.syncDone()
  }

  /**
   * GM: another crawler takes an unanswered attack in a target's place. Catch: the catcher Tanks it. Taunt: the
   * taunter answers it as usual. A catcher already targeted by the same attack takes it once.
   */
  async redirectDeclaration(declarationId: string, fromCombatantId: string, toCombatantId: string, how: 'catch' | 'taunt', check: TauntCheck | null | { userId?: string } = null, context: { userId?: string } = {}) {
    // Called without the Taunt check (a Catch, or an older client): the context came in its place.
    if (check && !('total' in check)) [context, check] = [check, null]
    const taunt = check as TauntCheck | null
    return queued(this, () => this.#redirectDeclaration(declarationId, fromCombatantId, toCombatantId, how, taunt, context), 'declarations')
  }

  /** GM: a Taunt against this attack failed; the card it is answered on says so. */
  async noteTauntFailed(declarationId: string, fromCombatantId: string, helperCombatantId: string, check: TauntCheck | null, context: { userId?: string } = {}) {
    return queued(this, () => this.#noteTauntFailed(declarationId, fromCombatantId, helperCombatantId, check, context), 'declarations')
  }

  async #noteTauntFailed(declarationId: string, fromCombatantId: string, helperCombatantId: string, check: TauntCheck | null, context: { userId?: string } = {}) {
    const helper = this.combatants.get(helperCombatantId)
    const user = game.users.get(context.userId ?? game.user.id)
    if (!helper?.actor || !user || (!user.isGM && !helper.actor.testUserPermission(user, 'OWNER'))) return
    const declarations = foundry.utils.deepClone(this.crawl.declarations) as Declaration[]
    const declaration = declarations.find((entry) => entry.id === declarationId)
    const target = declaration?.targets.find((entry) => entry.combatantId === fromCombatantId)
    if (!declaration || !target) return
    const messageId = cardOf(declaration, target)
    if (!messageId) return
    declaration.tauntFailed = [...(declaration.tauntFailed ?? []), { messageId, name: helper.name, helperId: helper.id, fromId: fromCombatantId, check: tauntCheckOf(check) }]
    await this.update({ 'flags.crawlspace.declarations': declarations })
    await this.#refreshCard(messageId)
  }

  /**
   * GM: an ally's Intervene die added to a failed Taunt. Graded again against the mob's INT Difficulty: a Success takes
   * the attack onto the taunter's card after all (one attack: the extra attacks of a higher degree aren't offered).
   */
  async interveneTaunt(declarationId: string, index: number, name: string, value: number, context: { userId?: string } = {}) {
    if (!this.#mayIntervene(context)) return
    return queued(this, () => this.#interveneTaunt(declarationId, index, name, value), 'declarations')
  }

  async #interveneTaunt(declarationId: string, index: number, name: string, value: number) {
    const declarations = foundry.utils.deepClone(this.crawl.declarations) as Declaration[]
    const declaration = declarations.find((entry) => entry.id === declarationId)
    const failed = declaration?.tauntFailed?.[Math.floor(Number(index))]
    if (!declaration || !failed?.check || failed.check.difficulty == null || !failed.helperId || !failed.fromId) return
    const added = Math.max(0, Math.floor(Number(value) || 0))
    const total = failed.check.total + added
    const outcome = attackOutcome(total, failed.check.difficulty, failed.check.natural ?? undefined)
    const check = { ...failed.check, total, outcome }
    const target = declaration.targets.find((entry) => entry.combatantId === failed.fromId)
    if (SUCCESS_OUTCOMES.includes(outcome) && target && !target.response && !declaration.damageRolled) {
      declaration.tauntFailed = declaration.tauntFailed!.filter((entry) => entry !== failed)
      await this.update({ 'flags.crawlspace.declarations': declarations })
      await this.#refreshCard(failed.messageId)
      return this.#redirectDeclaration(declarationId, failed.fromId, failed.helperId, 'taunt', check)
    }
    failed.check = check
    failed.intervened = [...(failed.intervened ?? []), { name: String(name), value: added }]
    await this.update({ 'flags.crawlspace.declarations': declarations })
    await this.#refreshCard(failed.messageId)
  }

  async #redirectDeclaration(declarationId: string, fromCombatantId: string, toCombatantId: string, how: 'catch' | 'taunt', check: TauntCheck | null = null, context: { userId?: string } = {}) {
    const to = this.combatants.get(toCombatantId)
    const user = game.users.get(context.userId ?? game.user.id)
    if (!to?.actor || !user || (!user.isGM && !to.actor.testUserPermission(user, 'OWNER')) || !['catch', 'taunt'].includes(how)) return
    const declarations = foundry.utils.deepClone(this.crawl.declarations) as Declaration[]
    const declaration = declarations.find((entry) => entry.id === declarationId)
    const index = declaration?.targets.findIndex((entry) => entry.combatantId === fromCombatantId) ?? -1
    if (!declaration || index < 0 || declaration.targets[index].response || declaration.damageRolled) return
    const from = declaration.targets[index]
    const existing = declaration.targets.find((entry) => entry.combatantId === toCombatantId)
    const taker: DeclarationTarget = existing ?? { combatantId: to.id, actorUuid: to.actor.uuid, name: to.name }
    // A catcher's Catcher Ranks add DR against the caught attack (rules/catcher.ts), counted when its damage is rolled.
    taker.redirected = { from: from.name, how, ...(how === 'catch' ? { catcherRank: catcherRank(to.actor) } : { tauntRank: tauntRank(to.actor), check: tauntCheckOf(check) }) }
    if (how === 'catch' && !taker.response) taker.response = { kind: 'tank', hit: true, half: false }
    const fromCard = cardOf(declaration, from)
    // A catcher answers on the same card. A Taunted attack goes to the taunter's card (their open one this round, else
    // a new one); the card it came off keeps a line saying where it went.
    let newCard: string | null = null
    if (!existing) {
      if (how === 'catch') {
        if (from.cardId) taker.cardId = from.cardId
      } else {
        const others = cardEntries(declarations.filter((entry) => entry.id !== declaration.id), this.round)
        const own = cardToJoin(others, this.round, [to.id])
        taker.cardId = own ?? foundry.utils.randomID()
        if (!own) newCard = taker.cardId!
      }
    }
    if (how === 'taunt' && (existing ? cardOf(declaration, existing) : taker.cardId) !== fromCard)
      declaration.tauntedAway = [...(declaration.tauntedAway ?? []), { messageId: fromCard!, from: from.name, to: to.name }]
    declaration.targets.splice(index, 1, ...(existing ? [] : [taker]))
    if (newCard) {
      const live = cardView(declarations, newCard).live
      await ChatMessage.create(
        {
          _id: newCard,
          content: await this.#renderCard(newCard, declarations),
          speaker: ChatMessage.getSpeaker({ actor: this.combatants.get(declaration.mobCombatantId)?.actor }),
          flags: { crawlspace: { kind: 'declaration', combatId: this.id, declarationId: declaration.id, declarationIds: live.map((entry) => entry.id), ...cardFlags(live) } },
        },
        { keepId: true },
      )
    }
    await this.update({ 'flags.crawlspace.declarations': declarations })
    await this.#refreshCards(declaration)
    await this.syncDone([toCombatantId])
  }

  /** GM: a crawler used a skill or spell with an AI Favor rating this round (combat/ai-favor.ts). */
  async recordAiFavorUse(combatantId: string, use: { key: string; name: string; favor: number }, context: { userId?: string } = {}) {
    return recordAiFavorUse(this, combatantId, use, context)
  }

  /** Can an Intervene die still save this failed Taunt: in combat, the attack unanswered, a near enough miss. */
  #tauntIntervenable(declaration: Declaration, failed: NonNullable<Declaration['tauntFailed']>[number]) {
    const check = failed.check
    const target = declaration.targets.find((entry) => entry.combatantId === failed.fromId)
    if (!this.started || !check || check.difficulty == null || !failed.helperId || !target || target.response || declaration.damageRolled) return false
    return canIntervene({ success: false, natural: check.natural ?? undefined, missBy: check.difficulty - check.total, reach: interveneReach() })
  }

  /** Has this crawler already spent its Evade Action this round? */
  #evadeSpent(combatantId: string) {
    return storedEntry(this, combatantId).used.some((entry) => entry.key === 'evade')
  }

  /** GM: roll the attack's damage once and post it for the crawlers it hit (shared pool, as in CrawlSpace). */
  async rollDeclarationDamage(declarationId: string) {
    return queued(this, () => this.#rollDeclarationDamage(declarationId), 'declarations')
  }

  /** GM: roll the damage of every attack on a card that still needs it (Roll all damage). */
  async rollCardDamage(messageId: string) {
    // Attacks every target avoided have nothing to roll.
    const ids = cardView(this.crawl.declarations, messageId).live.filter((entry) => !resolved(entry)).map((entry) => entry.id)
    for (const id of ids) await this.rollDeclarationDamage(id)
  }

  async #rollDeclarationDamage(declarationId: string) {
    const declarations = foundry.utils.deepClone(this.crawl.declarations) as Declaration[]
    const declaration = declarations.find((entry) => entry.id === declarationId)
    if (!declaration) return
    const mob = await fromUuid(declaration.mobActorUuid)
    const hit = declaration.targets.filter((target) => target.response?.hit ?? false)
    const unanswered = declaration.targets.filter((target) => !target.response)
    if (unanswered.length) ui.notifications.info(game.i18n.format('CRAWLSPACE.Combat.Unanswered', { names: unanswered.map((t) => t.name).join(', ') }))
    await this.#animateResolved(declarationId, true)
    if (!hit.length && !unanswered.length) return ui.notifications.info(game.i18n.localize('CRAWLSPACE.Combat.AllAvoided'))
    // The Size rule's melee damage, when every crawler hit qualifies for it.
    const { damage, details } = withSizeDamage<AttackDamage>(
      { formula: declaration.attack.damage, types: declaration.attack.damageTypes, armorPiercing: declaration.attack.armorPiercing, magic: declaration.attack.magic, area: declaration.attack.isArea },
      [...hit, ...unanswered],
    )
    // A failed Evade's degree: a Major Fail adds the Floor, a Critical Fail doubles the damage (that target only).
    const floor = Number(mob?.system?.floor ?? mob?.system?.details?.floor) || 0
    const targetMods: Record<string, { bonus?: number; multiplier?: number; note?: string; dr?: number }> = {}
    for (const target of hit) {
      const tier = target.response?.failTier
      if (tier) targetMods[target.actorUuid] = { ...evadeFailDamage(tier, floor), note: game.i18n.format(`CRAWLSPACE.Combat.EvadeFail.${tier}`, { floor }) }
      // A catcher's Catcher Ranks: more DR against the attack it caught.
      const dr = target.redirected?.how === 'catch' ? catcherDr(target.redirected.catcherRank) : 0
      if (dr) {
        const mod = targetMods[target.actorUuid] ?? {}
        targetMods[target.actorUuid] = { ...mod, dr, note: [mod.note, catcherNote(target.redirected!.catcherRank ?? 0)].filter(Boolean).join(' ') }
      }
    }
    await rollDamage(
      mob,
      damage,
      {
        label: `${declaration.mobName}: ${declaration.attack.name}`,
        details,
        targetMods,
        targets: [...hit, ...unanswered].map((target) => target.actorUuid),
        blocked: hit.filter((target) => target.response?.blocked).map((target) => target.actorUuid),
        onCard: rollsOnCard(),
        onMessage: (message: any) => {
          const roll = message.rolls?.[0]
          // A damage roll kept from the players (a GM-only or blind roll) keeps its total off their copy of this card.
          declaration.damage = { messageId: message.id, total: Math.floor(Number(roll?.total) || 0), formula: String(roll?.formula ?? ''), secret: !!message.blind || !!message.whisper?.length }
        },
      },
    )
    declaration.damageRolled = true
    declaration.animated = true
    await this.update({ 'flags.crawlspace.declarations': declarations })
    await this.#refreshCards(declaration)
    await this.syncDone()
  }

  /**
   * Automated Animations: a declared attack plays once, when it's resolved: when every crawler it targets has avoided
   * it, or when the GM rolls its damage (`damage`). It plays from the mob at each crawler it now targets (after any
   * Catch or Taunt), as a hit on those it hit and those who Blocked or Clapped it, and a miss on those who evaded.
   */
  async #animateResolved(declarationId: string, damage = false) {
    const declaration = this.crawl.declarations.find((entry) => entry.id === declarationId)
    if (!declaration || declaration.animated || !(damage || attackAvoided(declaration.targets))) return
    const declarations = this.crawl.declarations.map((entry) => (entry.id === declarationId ? { ...entry, animated: true } : entry))
    await this.update({ 'flags.crawlspace.declarations': declarations })
    const mob: any = await fromUuid(declaration.mobActorUuid)
    if (!mob) return
    const tokenOf = (combatantId: string) => this.combatants.get(combatantId)?.token?.object
    const attack = (mob.system?.attacks ?? []).find((entry: any) => entry.id === declaration.attack.id) ?? declaration.attack
    playItemAnimation(mob, mobAttackAnimationItem(mob, attack), {
      token: tokenOf(declaration.mobCombatantId),
      targets: declaration.targets.map((target) => tokenOf(target.combatantId)).filter(Boolean),
      hitTargets: animationHitIds(declaration.targets).map(tokenOf).filter(Boolean),
    })
  }

  /** Redraw a declaration card from every declaration it holds. */
  async #refreshCard(messageId?: string) {
    const message = messageId ? game.messages.get(messageId) : null
    if (!message) return
    const { live, moved } = cardView(this.crawl.declarations, messageId!)
    if (!live.length && !moved.length) return
    const { targetActors, pending } = cardFlags(live)
    await message.update({
      content: await this.#renderCard(messageId!),
      'flags.crawlspace.pending': pending,
      'flags.crawlspace.targetActors': targetActors,
      // The attacks answered on this card: its apply buttons take their damage.
      'flags.crawlspace.declarationIds': live.map((entry) => entry.id),
    })
  }

  /** Every card an attack shows on: its own, its taunters', and those it was Taunted off. */
  async #refreshCards(declaration: Declaration) {
    for (const messageId of cardsOf(declaration)) await this.#refreshCard(messageId)
  }

  /**
   * A declaration card: one attack as it always was, or several (Declare selected mobs, attacks on the same crawlers)
   * under one heading, each with its own answers and damage, and Roll all damage at the bottom.
   */
  async #renderCard(messageId: string, all: Declaration[] = this.crawl.declarations) {
    // One attack or several, it is the same card: the attacks, Roll damage once they're all answered, and one row
    // of apply buttons for the damage rolled (rules/declaration-groups.ts). Attacks Taunted off it keep a line saying
    // where they went; their answers are on the taunter's card.
    const { live: declarations } = cardView(all, messageId)
    const shown = all.filter((entry) => declarations.some((live) => live.id === entry.id) || (entry.tauntedAway ?? []).some((moved) => moved.messageId === messageId))
    const sections = await Promise.all(
      shown.map((entry) =>
        this.#renderDeclaration(
          declarations.find((live) => live.id === entry.id) ?? { ...entry, targets: [] },
          true,
          [
            ...(entry.tauntedAway ?? []).filter((moved) => moved.messageId === messageId).map((moved) => ({ text: game.i18n.format('CRAWLSPACE.Intervene.TauntedOnto', moved), roll: null })),
            ...(entry.tauntFailed ?? []).map((failed, index) => ({ failed, index })).filter(({ failed }) => failed.messageId === messageId).map(({ failed, index }) => ({
              text: [game.i18n.format('CRAWLSPACE.Intervene.TauntFailed', { name: failed.name, mob: entry.mobName }), tauntCheckText(failed.check), ...(failed.intervened ?? []).map((help) => game.i18n.format('CRAWLSPACE.Intervene.Added', { name: help.name, value: help.value }))].filter(Boolean).join(' '),
              roll: failed.check?.messageId ?? null,
              // While the attack is still open and a die could still make the Taunt a Success (not a Natural 1).
              intervene: this.#tauntIntervenable(entry, failed),
              interveneIndex: index,
            })),
          ],
        ),
      ),
    )
    const targets = [...new Set(declarations.flatMap((entry) => entry.targets.map((target) => target.name)))]
    // A card whose attacks were all Taunted away still names who they were aimed at.
    if (!targets.length) targets.push(...new Set(shown.flatMap((entry) => (entry.tauntedAway ?? []).filter((moved) => moved.messageId === messageId).map((moved) => moved.from))))
    const rolled = declarations.map((entry) => entry.damage).filter((damage): damage is NonNullable<Declaration['damage']> => !!damage)
    // Evade all, Block all, Tank all: per crawler, while two or more attacks on it wait for an answer.
    const crawlers = new Map<string, DeclarationTarget>()
    for (const target of declarations.flatMap((entry) => entry.targets)) if (!crawlers.has(target.combatantId)) crawlers.set(target.combatantId, target)
    const answerAll = [...crawlers.values()]
      .map((target) => {
        const actor = fromUuidSync(target.actorUuid)
        const answers = cardAnswers(declarations, target.combatantId, actor)
        const key = (answer: CardAnswer) => (answer.free ? 'freeEvade' : answer.kind)
        return {
          combatantId: target.combatantId,
          actorUuid: target.actorUuid,
          name: target.name,
          answers: answers.map((answer) => ({ ...answer, count: answer.ids.length, label: game.i18n.localize(`CRAWLSPACE.Combat.Group.All.${key(answer)}`), hintKey: `CRAWLSPACE.Combat.Group.AllHint.${key(answer)}`, icon: ANSWER_ICONS[answer.kind] })),
          // The row shows while this crawler has two or more attacks on the card and something left to answer.
          attacks: declarations.filter((entry) => entry.targets.some((entry) => entry.combatantId === target.combatantId)).length,
        }
      })
      .filter((entry) => entry.attacks >= 2 && entry.answers.length > 0)
    return foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/chat/declaration-group.hbs', {
      title: game.i18n.format(shown.length === 1 ? 'CRAWLSPACE.Combat.Group.TitleOne' : 'CRAWLSPACE.Combat.Group.Title', { count: shown.length, targets: targets.join(', ') }),
      answerAll,
      sections,
      canRoll: cardDamageReady(declarations),
      damage: rolled.length ? { total: rolled.reduce((sum, entry) => sum + entry.total, 0), secret: rolled.every((entry) => entry.secret) } : null,
    })
  }

  async #renderDeclaration(declaration: Declaration, grouped = false, movedNotes: { text: string; roll: string | null; intervene?: boolean; interveneIndex?: number }[] = []) {
    // Damage rolled: its total on the attack's own line; click it for the dice (chat/card-rolls.ts).
    return foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/chat/declaration.hbs', {
      declaration,
      grouped,
      movedNotes,
      // Damage rolled, or every target avoided it: a tick by its name.
      resolved: resolved(declaration),
      combatId: this.id,
      toHit: declaration.attack.toHit ?? game.i18n.localize('CRAWLSPACE.Combat.AutoHit'),
      mode: declaration.attack.mode && declaration.attack.mode !== 'normal' ? game.i18n.localize(`CRAWLSPACE.Combat.MobMode.${declaration.attack.mode}`) : '',
      freeEvade: declaration.targets.some((target) => targetMode(declaration, target) === 'disadvantage' && targetToHit(declaration, target) !== null),
      targets: declaration.targets.map((target) => ({
        ...target,
        own: target.mode && target.mode !== declaration.attack.mode
          ? `${game.i18n.localize('CRAWLSPACE.Mob.ToHitShort')} ${target.toHit ?? game.i18n.localize('CRAWLSPACE.Combat.AutoHit')} · ${game.i18n.localize(target.mode === 'normal' ? 'CRAWLSPACE.Combat.MobModeChoice.normal' : `CRAWLSPACE.Combat.MobMode.${target.mode}`)}`
          : '',
        evadeAgain: canEvadeAgain(evadeAgainMode(declaration, target), target.response),
        // Against a Disadvantaged attack the first Evade is free; any other Evade is the round's one Evade Action.
        freeEvade: firstEvadeFree(declaration, target),
        evadeSpent: this.#evadeSpent(target.combatantId),
        halfNote: target.response?.half,
        failNote: target.response?.failTier ? game.i18n.format(`CRAWLSPACE.Combat.EvadeFail.${target.response.failTier}`, { floor: Number(fromUuidSync(declaration.mobActorUuid)?.system?.floor) || 0 }) : '',
        edgeNote: target.response?.edge ? game.i18n.localize('CRAWLSPACE.Combat.EvadeEdge') : '',
        // A failed Evade (not a Natural 1) can still be saved by an ally's Intervene.
        // Only while an Intervene die could still turn it into a successful Evade.
        canIntervene: !!this.started && target.response?.kind === 'evade' && target.response.hit && !target.response.half && canIntervene({ success: false, natural: target.response.natural, missBy: (targetToHit(declaration, target) ?? NaN) - (target.response.total ?? 0), reach: interveneReach() }),
        intervened: (target.response?.intervened ?? []).map((entry) => game.i18n.format('CRAWLSPACE.Intervene.Added', { name: entry.name, value: entry.value })).join('; '),
        // The defense roll's dice, on hover over the result.
        // The defense roll is hidden from the log: its AI Favor reroll is offered here instead.
        favorReroll: !!target.response?.rollMessageId && !!game.messages.get(target.response.rollMessageId)?.flags?.crawlspace?.onCard && !game.messages.get(target.response.rollMessageId)?.flags?.crawlspace?.aiFavorReroll && target.response.natural !== 1,
        redirectNote: target.redirected
          ? [game.i18n.format(`CRAWLSPACE.Intervene.${target.redirected.how === 'catch' ? 'Caught' : 'Taunted'}`, { from: target.redirected.from }), target.redirected.how === 'catch' ? catcherNote(target.redirected.catcherRank ?? 0) : tauntNote(target.redirected.tauntRank ?? 0)].filter(Boolean).join(' ')
          : '',
        // The Taunt check that brought the attack here, its dice on hover.
        tauntCheck: target.redirected?.how === 'taunt' && target.redirected.check ? { text: tauntCheckText(target.redirected.check), roll: target.redirected.check.messageId } : null,
        canBlock: answerAllowed(declaration, fromUuidSync(target.actorUuid), 'block'),
        canClap: answerAllowed(declaration, fromUuidSync(target.actorUuid), 'clap'),
        // A catcher at Catcher Rank 15 ignores the caught attack's Debuffs.
        failedDebuff: target.response?.hit && declaration.attack.failedDebuff && !(target.redirected?.how === 'catch' && catcherIgnoresDebuffs(target.redirected.catcherRank)) ? declaration.attack.failedDebuff : '',
      })),
    })
  }

  /* ------------------------------------------------------------------ */
  /*  Action economy (combat/economy.ts)                                 */
  /* ------------------------------------------------------------------ */

  /** GM: record an Action, Interrupt or Move Action this combatant used. */
  async recordEconomyUse(combatantId: string, entry: UsedAction, context: { userId?: string } = {}) {
    return recordEconomyUse(this, combatantId, entry, context)
  }

  /** GM: the tracker's manual controls (add, remove, undo, resetMovement). */
  async adjustEconomy(combatantId: string, op: string, context: { userId?: string } = {}) {
    return adjustEconomy(this, combatantId, op, context)
  }

  /* ------------------------------------------------------------------ */
  /*  Clean Up                                                           */
  /* ------------------------------------------------------------------ */

  /** Roll each combatant's recurring condition damage once, and count down Dying crawlers. */
  async runCleanUp() {
    if (!game.user.isGM) return
    for (const combatant of this.combatants) {
      const actor = combatant.actor
      if (!actor || combatant.defeated) continue
      const floor = Number(actor.system.details?.floor ?? actor.system.floor) || 0
      for (const effect of actor.effects) {
        if (!effect.active) continue
        // The condition's Clean Up Damage rule, else the standard debuff's.
        const rule = (actor.system.specials ?? []).find((special: any) => special.type === 'cleanup' && special.effectId === effect.id && special.value)
        const standard = [...effect.statuses].map((id: string) => debuffById(id)).find((debuff) => debuff?.cleanup)
        const formula = rule?.value || effect.system?.cleanup?.formula || standard?.cleanup?.formula
        if (!formula) continue
        const types = rule ? (rule.damageTypes ?? []) : effect.system?.cleanup?.types?.length ? effect.system.cleanup.types : (standard?.cleanup?.types ?? [])
        const stacks = Math.max(1, Number(effect.system?.stacks) || 1)
        const resolved = resolveFormulaTokens(formula, { floor })
        // Debuff damage bypasses DR, and a crawler it would drop to 0% gets a Con save when it is applied.
        await rollDamage(
          actor,
          { formula: stacks > 1 ? `(${resolved})*${stacks}` : resolved, types, floor, ignoreDr: true, fromDebuff: effect.uuid },
          { label: game.i18n.format('CRAWLSPACE.Combat.CleanupDamage', { effect: effect.name, name: actor.name }), targets: [actor.uuid] },
        )
      }
      if (actor.type === 'crawler' && actor.statuses.has('dying')) {
        const countdown = (actor.system.health.dyingCountdown ?? actor.system.attributes.con.mod) - 1
        await actor.update({ 'system.health.dyingCountdown': Math.max(0, countdown) })
        if (countdown <= 0) await actor.update({ 'system.health.value': 0 })
      }
      // Mana Recovery house rule: Combat Recovery for a crawler who cast no spell this round and is not Dying.
      if (manaRecoveryHouseRuleOn() && actor.type === 'crawler' && !actor.statuses.has('dying')) {
        const cast = actor.getFlag('crawlspace', 'lastSpellCast')
        const castThisRound = cast?.combat === this.id && cast?.round === this.round
        const max = Number(actor.system.mana?.max) || 0
        const value = Number(actor.system.mana?.value) || 0
        if (!castThisRound && value < max) await actor.update({ 'system.mana.value': Math.min(max, value + combatRecoveryMana(floor)) })
      }
    }
    await expireActorEvent('cleanUp', [...this.combatants].map((combatant: any) => combatant.actor).filter(Boolean))
  }
}

/**
 * Evade all, Block all, Tank all for one crawler on a card (rules/declaration-groups.ts groupAnswers). Evade first
 * offers only the free first Evades (a Disadvantaged attack, or one Taunted at Taunt Rank 5): "Roll free Evades". Once
 * those are rolled it is "Evade all": every attack still unanswered, and the failed free Evades that may Evade again.
 */
type CardAnswer = { kind: string; ids: string[]; free?: boolean }
function cardAnswers(card: Declaration[], combatantId: string, actor: any): CardAnswer[] {
  const answers: CardAnswer[] = groupAnswers(card, combatantId, (entry, kind) => answerAllowed(entry as Declaration, actor, kind)).filter((answer) => answer.kind !== 'evade')
  const mine = card
    .filter((entry) => !entry.damageRolled)
    .map((entry) => ({ entry, target: entry.targets.find((target) => target.combatantId === combatantId) }))
    .filter((pair): pair is { entry: Declaration; target: DeclarationTarget } => !!pair.target)
  const free = mine.filter(({ entry, target }) => !target.response && firstEvadeFree(entry, target)).map(({ entry }) => entry.id)
  const evade = free.length
    ? { kind: 'evade', ids: free, free: true }
    : { kind: 'evade', ids: mine.filter(({ entry, target }) => !target.response || canEvadeAgain(evadeAgainMode(entry, target), target.response)).map(({ entry }) => entry.id) }
  return evade.ids.length ? [evade, ...answers] : answers
}

/** A Taunt check as passed from the taunter's client, kept to what the card shows. */
function tauntCheckOf(check: any): TauntCheck | null {
  if (!check || typeof check !== 'object') return null
  const whole = (value: unknown) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Math.floor(Number(value)))
  return { total: Math.floor(Number(check.total) || 0), outcome: String(check.outcome ?? ''), messageId: typeof check.messageId === 'string' ? check.messageId : null, difficulty: whole(check.difficulty), natural: whole(check.natural) }
}

/** "Taunt 17 · Amazing Success" ('' without a check). */
const tauntCheckText = (check?: TauntCheck | null) => (check ? game.i18n.format('CRAWLSPACE.Intervene.TauntCheck', { total: check.total, outcome: check.outcome ? outcomeLabel(check.outcome as AttackOutcome, true) : '' }) : '')


/** The card a target's row and answers are on: its own (a Taunted attack: the taunter's), else the attack's. */
const cardOf = (declaration: Declaration, target: DeclarationTarget) => target.cardId ?? declaration.messageId

/** Every card an attack shows on: its own, its targets', and those it was Taunted off. */
const cardsOf = (declaration: Declaration) =>
  new Set([declaration.messageId, ...declaration.targets.map((target) => target.cardId), ...(declaration.tauntedAway ?? []).map((moved) => moved.messageId), ...(declaration.tauntFailed ?? []).map((failed) => failed.messageId)].filter((id): id is string => !!id))

/**
 * What a card shows: `live`, its attacks with only the targets answered on it (an attack Taunted wholly onto another
 * crawler's card is left out); `moved`, the attacks Taunted off it, for their line.
 */
function cardView(declarations: Declaration[], messageId: string) {
  const live = declarations.map((entry) => ({ ...entry, targets: entry.targets.filter((target) => cardOf(entry, target) === messageId) })).filter((entry) => entry.targets.length > 0)
  const moved = declarations.filter((entry) => (entry.tauntedAway ?? []).some((away) => away.messageId === messageId))
  return { live, moved }
}

/** This round's attacks as each card shows them, for finding the card a new attack joins. */
function cardEntries(declarations: Declaration[], round: number) {
  const ids = new Set(declarations.filter((entry) => entry.round === round).flatMap((entry) => [...cardsOf(entry)]))
  return [...ids].flatMap((id) => cardView(declarations, id).live.map((entry) => ({ ...entry, messageId: id })))
}

/** An attack after its card `from` is reposted as `to`. */
function movedToCard(entry: Declaration, from: string, to: string): Declaration {
  if (!cardsOf(entry).has(from)) return entry
  return {
    ...entry,
    messageId: entry.messageId === from ? to : entry.messageId,
    targets: entry.targets.map((target) => (target.cardId === from ? { ...target, cardId: to } : target)),
    ...(entry.tauntedAway ? { tauntedAway: entry.tauntedAway.map((away) => (away.messageId === from ? { ...away, messageId: to } : away)) } : {}),
  }
}

/** A declaration card's crawlers (their actors) and whether an attack on it still waits for an answer or damage. */
const cardFlags = (declarations: Declaration[]) => ({
  targetActors: [...new Set(declarations.flatMap((entry) => entry.targets.map((target) => target.actorUuid)).filter(Boolean))],
  pending: declarations.some((entry) => !resolved(entry)),
})

/** Can this crawler give this answer to this attack: Shield Block and Blade Clap depend on it, Evade and Tank never do. */
function answerAllowed(declaration: Declaration, actor: any, kind: string) {
  if (kind === 'block') {
    const block = shieldBlockFor(actor)
    return !!block && shieldBlockAllowed({ area: declaration.attack.isArea, types: declaration.attack.damageTypes }, block.rank)
  }
  if (kind === 'clap') {
    const skill = bladeClapSkill(actor)
    return !!skill && bladeClapAllowed(declaration.attack, skill.system.rank.total)
  }
  return kind === 'evade' || kind === 'tank'
}

const ANSWER_ICONS: Record<string, string> = { evade: 'fa-person-running', block: 'fa-shield-halved', tank: 'fa-person-falling-burst' }

/** The flags on a crawler's defense roll, so AI Favor can reroll it (combat/ai-favor.ts). */
const defenseFlags = (combatId: string, declarationId: string, combatantId: string, defense: DefenseKind) => ({ crawlspace: { kind: 'defense', combatId, declarationId, combatantId, defense, ...(rollsOnCard() ? { onCard: true } : {}) } })

/** A defense roll's outcome against the attack's to-hit, for gameplay stats (null for a Tank or no roll). */
const gradeDefense = (toHit: number | null, total: number | null | undefined, natural: number | null | undefined) =>
  toHit === null || total === null || total === undefined ? null : attackOutcome(Number(total), toHit, natural ?? undefined)

const defenseDelta = (toHit: number | null, total: number | null, natural: number | null) => rollDelta('defenses', gradeDefense(toHit, total, natural))

/** A crawler's answer to a declared attack, from its defense roll against the attack's to-hit. */
function defenseResponse(kind: DefenseKind, toHit: number | null, total: number | null, natural: number | null, isArea: boolean): any {
  if (kind === 'tank' || toHit === null || total === null) return { kind, hit: true, half: false }
  const outcome = attackOutcome(total, toHit, natural ?? undefined)
  const success = SUCCESS_OUTCOMES.includes(outcome)
  // A Shield Block never avoids the hit: a successful one halves the damage when it is applied.
  if (kind === 'block') return { kind, total, natural: natural ?? undefined, outcome: outcomeLabel(outcome, true), hit: true, half: false, blocked: success }
  // Evade's degrees (CRB Degrees of Success in Combat), area attacks included: a Major or Critical Fail costs more,
  // an Amazing or Critical Success earns Advantage on the next Attack against the mob.
  const evade = kind === 'evade'
  return {
    kind,
    total,
    natural: natural ?? undefined,
    outcome: degreeText(outcome, total, toHit, natural ?? undefined),
    hit: !success || isArea,
    half: success && isArea,
    ...(evade && !success ? { failTier: evadeFailTier(outcome) } : {}),
    ...(evade && evadeEarnsEdge(outcome) ? { edge: true } : {}),
  }
}

/**
 * The crawler-side tokens the user targets on this combat's scene: each one's combatant, or (`join`) a new one for a
 * token not yet in the fight, so targeting a crawler is enough to declare an attack on it.
 */
export function targetedCrawlerTokens(combat: CrawlCombat) {
  return [...game.user.targets].filter((token: any) => token.document?.parent?.id === (combat.scene ?? canvas?.scene)?.id && token.actor && combatantSide({ actor: token.actor, flags: {} }) === 'crawler')
}

export async function targetedCrawlers(combat: CrawlCombat, options: { join?: boolean } = {}) {
  const ids: string[] = []
  const missing: any[] = []
  for (const token of targetedCrawlerTokens(combat)) {
    const combatant = combat.combatants.find((c: any) => c.tokenId === token.id)
    if (combatant) {
      if (!combatant.defeated) ids.push(combatant.id)
    } else missing.push(token)
  }
  if (options.join && missing.length && game.user.isGM) {
    const created = await combat.createEmbeddedDocuments('Combatant', missing.map((token: any) => ({ tokenId: token.id, sceneId: token.document.parent.id, actorId: token.actor.id })))
    ids.push(...created.map((c: any) => c.id))
  }
  return ids
}

/** What a mob attack counts as for effects that name their targets: its own name, Ranged, Spells. */
const attackSources = (attack: any) => [attack.name, ...(attack.ranged ? ['Ranged'] : []), ...(attack.magic ? ['Spells'] : [])]

/** The Difficulty and mode one target faces: its own when its conditions changed the attack's. */
const targetToHit = (declaration: Declaration, target: DeclarationTarget) => (target.toHit !== undefined ? target.toHit : declaration.attack.toHit)
const targetMode = (declaration: Declaration, target: DeclarationTarget) => (target.mode ?? declaration.attack.mode) as Mode | undefined

/** A taunter at Taunt Rank 5 gets a free Evade against the attack they Taunted, as against a Disadvantaged one. */
const tauntedFree = (target: DeclarationTarget) => target.redirected?.how === 'taunt' && tauntFreeEvade(target.redirected.tauntRank)

/** This target's first Evade against the attack is free: a Disadvantaged attack (with a Difficulty), or one it Taunted at Rank 5. */
const firstEvadeFree = (declaration: Declaration, target: DeclarationTarget) => (targetMode(declaration, target) === 'disadvantage' && targetToHit(declaration, target) !== null) || tauntedFree(target)

/** The mode that decides Evade Again: a Taunted attack's free Evade counts like a Disadvantaged attack's. */
const evadeAgainMode = (declaration: Declaration, target: DeclarationTarget) => (tauntedFree(target) ? 'disadvantage' : targetMode(declaration, target))
