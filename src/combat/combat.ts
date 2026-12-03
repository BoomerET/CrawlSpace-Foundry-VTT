import { comparePartyOrder } from '../actors/companions'
import { bladeClapAllowed, bladeClapSkill } from '../rules/blade-clap'
import { expireActorEvent, expireCombatConditions, settleTime } from '../time'
import { COMBAT_PHASES } from '../config'
import { attackOutcome, outcomeLabel, resolveFormulaTokens, SUCCESS_OUTCOMES } from '../rules/core'
import { debuffById } from '../rules/debuffs'
import { mobModes, naturalD20, penaltyModifiers, rollD20, rollDamage, type RollModeName } from '../dice/rolls'
import { canEvadeAgain, mobDifficulty, netMode, targetDifficulty, type Mode } from '../rules/mob-advantage'
import { combatAction } from '../socket'
import { shieldBlockAllowed, shieldBlockFor, shieldBlockSkill } from '../rules/shield-block'
import { wearShields } from '../rules/repair'
import { endConditionsOn } from '../effects/end-triggers'
import { mobActionsPerRound } from '../rules/mob-kinds'
import { mobCrawlerCount } from '../actors/elite'
import { manaRecoveryHouseRuleOn } from '../settings/mana'
import { combatRecoveryMana } from '../rules/mana-recovery'

export type DefenseKind = 'evade' | 'tank' | 'block' | 'clap'
export type DeclarationTarget = {
  combatantId: string
  actorUuid: string
  name: string
  /** This target's Difficulty and mode when its own conditions (Held, Confusing Fog) change the attack's. */
  toHit?: number | null
  mode?: RollModeName
  /** `blocked`: a successful Shield Block, which halves the damage when it is applied. */
  response?: { kind: DefenseKind; total?: number; natural?: number; outcome?: string; hit: boolean; half: boolean; blocked?: boolean; again?: boolean }
}
export type Declaration = {
  id: string
  round: number
  mobCombatantId: string
  mobActorUuid: string
  mobName: string
  /** `toHit` is the Difficulty after the Mob's Advantage or Disadvantage (`mode`); `baseToHit` is the attack's own. */
  attack: { id: string; name: string; toHit: number | null; baseToHit?: number | null; mode?: RollModeName; damage: string; damageTypes: string[]; isArea: boolean; armorPiercing: boolean; magic: boolean; ranged?: boolean; failedDebuff: string; notes: string }
  targets: DeclarationTarget[]
  messageId?: string
  damageRolled?: boolean
}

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
    if (this.started) await expireCombatConditions([...this.combatants].map((combatant: any) => combatant.actor).filter(Boolean))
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
    await this.setFlag('crawlspace', 'phase', 0)
    await this.update({ 'flags.crawlspace.done': [], 'flags.crawlspace.declarations': [] })
    return super.startCombat()
  }

  async setPhase(phase: number) {
    await this.update({ 'flags.crawlspace.phase': phase, 'flags.crawlspace.done': [] })
    await this.#announcePhase()
    if (COMBAT_PHASES[phase]?.id === 'cleanUp') await this.runCleanUp()
  }

  async nextTurn() {
    if (!game.user.isGM) return
    const phase = this.crawl.phase
    if (phase >= COMBAT_PHASES.length - 1) return this.nextRound()
    return this.setPhase(phase + 1)
  }

  async previousTurn() {
    if (!game.user.isGM) return
    const phase = this.crawl.phase
    if (phase <= 0) return this.previousRound()
    return this.update({ 'flags.crawlspace.phase': phase - 1, 'flags.crawlspace.done': [] })
  }

  async nextRound() {
    if (!game.user.isGM) return
    await this.update({ 'flags.crawlspace.phase': 0, 'flags.crawlspace.done': [] }, { render: false })
    const result = await super.nextRound()
    await settleTime()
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
    const active = this.activeCombatants
    if (active.length && active.every((entry: any) => done.has(entry.id)) && game.settings.get('crawlspace', 'autoAdvancePhase'))
      await this.nextTurn()
  }

  async #announcePhase() {
    if (!game.user.isGM || !this.started) return
    const content = `<div class="crawlspace chat-card phase-card"><h3>${game.i18n.format('CRAWLSPACE.Combat.RoundPhase', {
      round: this.round,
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
    const mob = this.combatants.get(mobCombatantId)
    const attack = mob?.actor?.system?.attacks?.find((entry: any) => entry.id === attackId)
    if (!mob || !attack) return
    const floor = Number(mob.actor.system.floor) || 0
    const sources = attackSources(attack)
    // The GM's pick replaces the Mob's own reasons; each target's conditions still count against them.
    const own: string[] = mode ? (mode === 'normal' ? [] : [mode]) : mobModes(mob.actor, 'attackMode', sources)
    const attackMode = netMode(own) as Mode
    const forTarget = (combatant: any) => {
      const faced = targetDifficulty(attack.toHit ?? null, own, mobModes(combatant.actor, 'incomingAttackMode', sources))
      return faced.mode === attackMode ? {} : { toHit: faced.toHit, mode: faced.mode }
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
        toHit: mobDifficulty(attack.toHit ?? null, attackMode),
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
      },
      targets: targetCombatantIds
        .map((id) => this.combatants.get(id))
        .filter(Boolean)
        .map((combatant: any) => ({ combatantId: combatant.id, actorUuid: combatant.actor?.uuid ?? '', name: combatant.name, ...forTarget(combatant) })),
    }
    const message = await ChatMessage.create({
      content: await this.#renderDeclaration(declaration),
      speaker: ChatMessage.getSpeaker({ actor: mob.actor }),
      flags: { crawlspace: { kind: 'declaration', combatId: this.id, declarationId: declaration.id } },
    })
    declaration.messageId = message.id
    await this.update({ 'flags.crawlspace.declarations': [...this.crawl.declarations, declaration] })
    // Mobs don't roll: declaring the attack is their check and action, so conditions lasting until then end here.
    await endConditionsOn(mob.actor, 'check')
    await endConditionsOn(mob.actor, 'action')
  }

  /** Player side: roll the defense locally (so the roller sees their dice), then hand the result to the GM. */
  async defendDeclaration(declarationId: string, combatantId: string, kind: DefenseKind, actor: any) {
    const declaration = this.crawl.declarations.find((entry) => entry.id === declarationId)
    const target = declaration?.targets.find((entry) => entry.combatantId === combatantId)
    if (!declaration) return
    const toHit = target ? targetToHit(declaration, target) : declaration.attack.toHit
    let total: number | undefined
    let natural: number | undefined
    if (kind === 'evade') {
      const result = await rollD20(actor, {
        label: game.i18n.format('CRAWLSPACE.Combat.EvadeAgainst', { attack: declaration.attack.name }),
        kind: 'evade',
        modifiers: [{ label: game.i18n.localize('CRAWLSPACE.Stat.Evade'), value: Number(actor.system.evade?.total) || 0 }, ...penaltyModifiers(actor)],
        sources: [...(declaration.attack.magic ? ['Spells'] : [])],
      })
      if (!result) return
      total = result.roll.total
      natural = naturalD20(result.roll)
      await result.roll.toMessage(
        { speaker: ChatMessage.getSpeaker({ actor }), flavor: await defenseFlavor(game.i18n.format('CRAWLSPACE.Combat.EvadeAgainst', { attack: declaration.attack.name }), result.mode) },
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
      const result = await rollD20(actor, { label, kind: 'check', modifiers: skill.checkModifiers(), sources: [skill.name] })
      if (!result) return
      total = result.roll.total
      natural = naturalD20(result.roll)
      await result.roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: await defenseFlavor(label, result.mode) }, { messageMode: game.settings.get('core', 'messageMode') })
      // A Shield Block that Major or Critically Fails against the attack wears the shield down.
      if (kind === 'block' && toHit !== null) await wearShields(actor, attackOutcome(total ?? 0, toHit, natural))
    }
    return combatAction(this, 'respondToDeclaration', declarationId, combatantId, kind, total ?? null, natural ?? null)
  }

  /** GM: record a crawler's response and its outcome (combat.ts defenseOutcome). */
  async respondToDeclaration(
    declarationId: string,
    combatantId: string,
    kind: DefenseKind,
    total: number | null,
    natural: number | null,
    context: { userId?: string } = {},
  ) {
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
    if (again && !(kind === 'evade' && canEvadeAgain(targetMode(declaration, target), target.response))) return
    const toHit = targetToHit(declaration, target)
    if (kind === 'clap' && (!bladeClapSkill(combatant?.actor) || !bladeClapAllowed(declaration.attack, bladeClapSkill(combatant.actor).system.rank.total))) return
    if (kind === 'tank' || toHit === null || total === null) {
      target.response = { kind, hit: true, half: false }
    } else {
      const outcome = attackOutcome(total, toHit, natural ?? undefined)
      const success = SUCCESS_OUTCOMES.includes(outcome)
      // A Shield Block never avoids the hit: a successful one halves the damage when it is applied.
      if (kind === 'block')
        target.response = { kind, total, natural: natural ?? undefined, outcome: outcomeLabel(outcome, true), hit: true, half: false, blocked: success }
      else target.response = {
        kind,
        total,
        natural: natural ?? undefined,
        outcome: outcomeLabel(outcome, true),
        hit: !success || !!declaration.attack.isArea,
        half: success && !!declaration.attack.isArea,
      }
    }
    if (again && target.response) target.response.again = true
    await this.update({ 'flags.crawlspace.declarations': declarations })
    const message = game.messages.get(declaration.messageId)
    if (message) await message.update({ content: await this.#renderDeclaration(declaration) })
  }

  /** GM: roll the attack's damage once and post it for the crawlers it hit (shared pool, as in CrawlSpace). */
  async rollDeclarationDamage(declarationId: string) {
    const declarations = foundry.utils.deepClone(this.crawl.declarations) as Declaration[]
    const declaration = declarations.find((entry) => entry.id === declarationId)
    if (!declaration) return
    const mob = await fromUuid(declaration.mobActorUuid)
    const hit = declaration.targets.filter((target) => target.response?.hit ?? false)
    const unanswered = declaration.targets.filter((target) => !target.response)
    if (unanswered.length) ui.notifications.info(game.i18n.format('CRAWLSPACE.Combat.Unanswered', { names: unanswered.map((t) => t.name).join(', ') }))
    if (!hit.length && !unanswered.length) return ui.notifications.info(game.i18n.localize('CRAWLSPACE.Combat.AllAvoided'))
    await rollDamage(
      mob,
      { formula: declaration.attack.damage, types: declaration.attack.damageTypes, armorPiercing: declaration.attack.armorPiercing, magic: declaration.attack.magic, area: declaration.attack.isArea },
      {
        label: `${declaration.mobName}: ${declaration.attack.name}`,
        targets: [...hit, ...unanswered].map((target) => target.actorUuid),
        blocked: hit.filter((target) => target.response?.blocked).map((target) => target.actorUuid),
      },
    )
    declaration.damageRolled = true
    await this.update({ 'flags.crawlspace.declarations': declarations })
    const message = game.messages.get(declaration.messageId)
    if (message) await message.update({ content: await this.#renderDeclaration(declaration) })
  }

  async #renderDeclaration(declaration: Declaration) {
    const canBlock = (uuid: string, entry: Declaration) => {
      const block = shieldBlockFor(fromUuidSync(uuid))
      return !!block && shieldBlockAllowed({ area: entry.attack.isArea, types: entry.attack.damageTypes }, block.rank)
    }
    return foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/chat/declaration.hbs', {
      declaration,
      combatId: this.id,
      toHit: declaration.attack.toHit ?? game.i18n.localize('CRAWLSPACE.Combat.AutoHit'),
      mode: declaration.attack.mode && declaration.attack.mode !== 'normal' ? game.i18n.localize(`CRAWLSPACE.Combat.MobMode.${declaration.attack.mode}`) : '',
      freeEvade: declaration.targets.some((target) => targetMode(declaration, target) === 'disadvantage' && targetToHit(declaration, target) !== null),
      targets: declaration.targets.map((target) => ({
        ...target,
        own: target.mode && target.mode !== declaration.attack.mode
          ? `${game.i18n.localize('CRAWLSPACE.Mob.ToHitShort')} ${target.toHit ?? game.i18n.localize('CRAWLSPACE.Combat.AutoHit')} · ${game.i18n.localize(`CRAWLSPACE.Combat.MobMode.${target.mode}`)}`
          : '',
        evadeAgain: canEvadeAgain(targetMode(declaration, target), target.response),
        halfNote: target.response?.half,
        canBlock: canBlock(target.actorUuid, declaration),
        canClap: !!bladeClapSkill(fromUuidSync(target.actorUuid)) && bladeClapAllowed(declaration.attack, bladeClapSkill(fromUuidSync(target.actorUuid)).system.rank.total),
        failedDebuff: target.response?.hit && declaration.attack.failedDebuff ? declaration.attack.failedDebuff : '',
      })),
    })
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
        await rollDamage(
          actor,
          { formula: stacks > 1 ? `(${resolved})*${stacks}` : resolved, types, floor },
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

/** Default "Declare Attack" dialog for the GM, optionally opened on one mob and one of its attacks. */
/** A mob's name in the declare dialog, with its actions this round when it acts once per crawler. */
function actionsLabel(combat: CrawlCombat, mob: any) {
  const total = mobActionsPerRound(mob.actor?.system, mobCrawlerCount(mob.actor, combat))
  if (!total) return mob.name
  const declared = combat.crawl.declarations.filter((entry) => entry.round === combat.round && entry.mobCombatantId === mob.id).length
  return `${mob.name} (${game.i18n.format('CRAWLSPACE.Combat.ActionsUsed', { declared, total })})`
}

export async function promptDeclaration(combat: CrawlCombat, mobCombatantId?: string, attackId?: string) {
  const mobs = combat.combatants.filter((c: any) => combatantSide(c) === 'mob' && c.actor?.system?.attacks?.length)
  if (!mobs.length) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Combat.NoMobAttacks'))
  const crawlers = combat.combatants.filter((c: any) => combatantSide(c) === 'crawler' && !c.defeated)
  const targeted = new Set([...game.user.targets].map((token: any) => token.id))
  const content = await foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/dialogs/declare.hbs', {
    mobs: mobs.map((mob: any) => ({
      id: mob.id,
      name: actionsLabel(combat, mob),
      selected: mob.id === mobCombatantId,
      attacks: mob.actor.system.attacks.map((attack: any, index: number) => ({
        id: attack.id,
        name: attack.name,
        toHit: attack.toHit ?? '—',
        damage: attack.damage,
        checked: mob.id === mobCombatantId && attackId ? attack.id === attackId : index === 0,
      })),
    })),
    crawlers: crawlers.map((crawler: any) => ({ id: crawler.id, name: crawler.name, checked: targeted.has(crawler.tokenId) })),
    modes: ['auto', 'normal', 'advantage', 'disadvantage'].map((value) => ({ value, label: game.i18n.localize(`CRAWLSPACE.Combat.MobModeChoice.${value}`) })),
  })
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.localize('CRAWLSPACE.Combat.Declare') },
    content,
    rejectClose: false,
    render: (_event: Event, dialog: any) => {
      const form = dialog.element.querySelector('form') ?? dialog.element
      const mobSelect = form.querySelector('[name=mob]')
      const sync = () => {
        for (const group of form.querySelectorAll('[data-mob-attacks]'))
          (group as HTMLElement).hidden = (group as HTMLElement).dataset.mobAttacks !== mobSelect.value
      }
      mobSelect?.addEventListener('change', sync)
      sync()
    },
    buttons: [
      {
        action: 'declare',
        label: game.i18n.localize('CRAWLSPACE.Combat.Declare'),
        default: true,
        callback: (_event: Event, button: any) => {
          const form = button.form
          const mob = form.elements.mob.value
          const attack = form.querySelector(`[data-mob-attacks="${mob}"] input[name="attack-${mob}"]:checked`)?.value
          const targets = [...form.querySelectorAll('input[name=target]:checked')].map((input: any) => input.value)
          const mode = form.elements.mode?.value
          return { mob, attack, targets, mode: mode && mode !== 'auto' ? (mode as RollModeName) : undefined }
        },
      },
    ],
  })
  if (!answer?.mob || !answer.attack || !answer.targets.length) return
  return combat.declareAttack(answer.mob, answer.attack, answer.targets, answer.mode)
}

/** What a mob attack counts as for effects that name their targets: its own name, Ranged, Spells. */
const attackSources = (attack: any) => [attack.name, ...(attack.ranged ? ['Ranged'] : []), ...(attack.magic ? ['Spells'] : [])]

/** The Difficulty and mode one target faces: its own when its conditions changed the attack's. */
const targetToHit = (declaration: Declaration, target: DeclarationTarget) => (target.toHit !== undefined ? target.toHit : declaration.attack.toHit)
const targetMode = (declaration: Declaration, target: DeclarationTarget) => (target.mode ?? declaration.attack.mode) as Mode | undefined
