import { applyCrawlerSight } from '../actors/token-vision'
import { endMinion, isRaised } from '../actors/minions'
import { merchantSheetClass } from '../sheets/merchant-registry'
import { addStartingKit } from '../actors/starting-kit'
import { announceImmunity } from '../effects/immunity'
import { creditKillingBlow, spellKillBonus } from '../effects/killing-blows'
import { countKill, killerCrawlerOf, sharedKillActors } from '../effects/kill-marks'
import { KILL_KINDS, lastBlow, stepKill } from '../rules/crawler-marks'
import { expireActorEvent } from '../time'
import { endConditionsOn } from '../effects/end-triggers'
import { HEALTH_MAX } from '../config'
import { applySlotDamage, type ConditionShield } from '../rules/core'
import { statusesAfterHealth, syncDead, syncDying } from '../rules/defeat'
import { debuffById } from '../rules/debuffs'
import { CUSTOM_CHANGE_TYPES } from '../effects/mapping'
import { noteRegen } from '../effects/regen-collector'
import { capsMagicDamage, halvesAreaDamage, hasRegen, piercingDr, regenAdvance } from '../effects/specials'
import { afterHit, afterKill, fireEvent } from '../effects/triggers'
import { combatantsOf, involvedActors, recordUndo } from './undo'
import { addStats } from '../effects/game-stats'
import type { ActorUndo } from '../rules/undo-plan'
import { escalatedInjury, wouldDropToZero } from '../rules/crb-rules'
import { fatalDebuffSave } from '../effects/crb-effects'
import { offerDamageReflection } from '../effects/buffs'

export type DamageOptions = {
  types?: string[]
  multiplier?: number
  armorPiercing?: boolean
  magic?: boolean
  /** Area damage: halved for an actor with an areaDamageHalf effect. */
  area?: boolean
  /** Skill or spell damage, for magicDamageCap targets. */
  damageKind?: 'skill' | 'spell'
  /** The spell's Rank 1 base damage, rolled with the card (magicDamageCap). */
  killingBlowSpell?: string
  magicBase?: number
  shieldBlock?: { rank: number; strength: number }
  /** Post a health-change card with an Undo button. */
  chat?: boolean
  source?: string
  /** From a hit's damage card: its tier, the attacker's UUID and the attack's sources (triggered rules). */
  tier?: string
  attacker?: string
  sources?: string[]
  /** Debuff damage: bypasses DR (CRB Damage-Dealing Debuffs). */
  ignoreDr?: boolean
  /** More DR against this hit only (a catcher's Catcher Ranks). */
  extraDr?: number
  /** The condition (effect UUID) dealing this Clean Up damage: a crawler it would drop to 0% gets a Con save. */
  fromDebuff?: string
  /** Healing from a card: the actor (UUID) whose card it was, credited with the healing in its stats. */
  healer?: string
}

/** A hit's own extra DR (DamageOptions.extraDr), whole and never negative. */
const extraDrOf = (options: DamageOptions) => Math.max(0, Math.floor(Number(options.extraDr) || 0))

/** Health in whole slots: a crawler's points by 10, anyone else's slots left. */
const healthSlots = (actor: any) => (actor.type === 'crawler' ? Math.floor((Number(actor.system.health?.value) || 0) / 10) : Math.floor(Number(actor.system.health?.value) || 0))

/** The actor behind an attacker's or healer's UUID (an actor, or a token's actor). */
function sourceActor(uuid: string | undefined) {
  if (!uuid) return null
  const doc: any = fromUuidSync(uuid)
  const actor = doc?.documentName === 'Actor' ? doc : doc?.actor
  return actor?.documentName === 'Actor' ? actor : null
}

export class CrawlActor extends Actor {
  /**
   * A merchant NPC opens on the Merchant sheet (sheets/merchant-sheet.ts) unless a sheet was picked for it by hand.
   * apps/shop.ts redraws it when the merchant setting changes.
   */
  _getSheetClass() {
    const picked = this.getFlag?.('core', 'sheetClass')
    if (this.type === 'npc' && !picked && (this.getFlag?.('crawlspace', 'merchant') as any)?.enabled) {
      const merchant = merchantSheetClass()
      if (merchant) return merchant
    }
    return (super._getSheetClass as any)()
  }

  /** The Create Actor dialog is marked so the "Build a crawler" button can be added to it (crawlspace.ts). */
  static async createDialog(data: any = {}, createOptions: any = {}, options: any = {}, ...rest: any[]) {
    const classes = [...(options.classes ?? []), 'crawl-create-actor']
    return (super.createDialog as any)(data, createOptions, { ...options, classes }, ...rest)
  }

  /** A crawler made blank starts with Unarmed Combat (Rank 3) and Heal (actors/starting-kit.ts). */
  async _preCreate(data: any, options: any, user: any) {
    const allowed = await super._preCreate(data, options, user)
    if (allowed === false) return false
    await addStartingKit(this, data)
    applyCrawlerSight(this, data)
  }

  /** Not a class field: Foundry prepares data inside the Document constructor, before fields initialize. */
  declare _rankPrepass: Record<string, Record<string, number>> | null

  prepareBaseData() {
    this._rankPrepass = null
    super.prepareBaseData()
  }

  /**
   * Skill/spell rank bonuses from effects that are not themselves rank-gated. Rank-gated effects use this to
   * decide whether they are active without depending on each other.
   */
  rankPrepass(kind: 'skill' | 'spell') {
    if (!this._rankPrepass) {
      const prepass: Record<string, Record<string, number>> = { skill: {}, spell: {} }
      for (const effect of this.allApplicableEffects()) {
        if (effect.disabled || effect.system?.requiredRank != null || effect.system?.untilRank != null) continue
        for (const change of effect.system?.changes ?? []) {
          const bucket =
            change.type === CUSTOM_CHANGE_TYPES.skillRank || change.type === CUSTOM_CHANGE_TYPES.baseSkillRank
              ? 'skill'
              : change.type === CUSTOM_CHANGE_TYPES.spellRank || change.type === CUSTOM_CHANGE_TYPES.baseSpellRank
                ? 'spell'
                : null
          if (!bucket) continue
          for (const name of String(change.key).split(',').map((n) => n.trim().toLowerCase()))
            prepass[bucket][name] = (prepass[bucket][name] ?? 0) + (Number(change.value) || 0)
        }
      }
      this._rankPrepass = prepass
    }
    return this._rankPrepass[kind]
  }

  prepareDerivedData() {
    super.prepareDerivedData()
    // Items prepared before the actor's effects applied; recompute what depends on the actor now.
    for (const item of this.items) item.system?.prepareActorData?.()
  }

  /** Stacks of a standard debuff (status id) on this actor; 0 if absent. */
  debuffStacks(statusId: string): number {
    let stacks = 0
    for (const effect of this.effects) {
      if (effect.active && effect.statuses.has(statusId)) stacks += Number(effect.system?.stacks) || 1
    }
    return stacks
  }

  get isCrawler() {
    return this.type === 'crawler'
  }

  getRollData() {
    return { ...super.getRollData(), ...(this.system?.getRollData?.() ?? {}) }
  }

  /* ------------------------------------------------------------------ */
  /*  Health                                                             */
  /* ------------------------------------------------------------------ */

  /**
   * Active condition shields (e.g. Hot Stuff Aura) as damage-rule input. A condition's Shield effect gives
   * the slot count and health per slot (numbers or a stat), and a shield at 0 remaining starts full: a used-up
   * shield deletes its condition (conditionShields.ts activeConditionShields).
   */
  conditionShields(): (ConditionShield & { effect: any })[] {
    const statMod = (value: unknown) => {
      const text = String(value ?? '').trim()
      return /^(STR|INT|CON|DEX|CHA)$/i.test(text) ? Number(this.system.statMod?.(text.toUpperCase())) || 0 : Math.floor(Number(text) || 0)
    }
    const specials = (this.system.specials ?? []).filter((special: any) => special.type === 'shield')
    return this.effects
      .filter((effect: any) => effect.active)
      .map((effect: any) => {
        const special = specials.find((entry: any) => entry.effectId === effect.id)
        const shield = effect.system?.shield ?? {}
        return {
          id: effect.id,
          effect,
          remaining: Number(shield.remaining) || (special ? statMod(special.value) : 0),
          total: special ? statMod(special.value) : Number(shield.remaining) || 0,
          perSlot: (special ? statMod(special.target) : 0) || Number(shield.perSlot) || 0,
          nonMagic: special ? special.scope === 'nonMagic' : !!shield.nonMagic,
        }
      })
      .filter((shield: any) => shield.remaining > 0 && shield.perSlot > 0)
  }

  /**
   * Apply damage the way CrawlSpace does: condition shields, magical shield slots, Shield Block, DR,
   * resistances, then whole health slots. Returns the breakdown and posts an undoable chat card.
   */
  async applyDamage(amount: number, options: DamageOptions = {}) {
    return this.#recorded(options, () => this.#damage(amount, options))
  }

  /** Heal whole health slots (CrawlSpace heals in slots, not points). */
  async applyHealing(slots: number, options: DamageOptions = {}) {
    return this.#recorded(options, () => this.#heal(slots, options))
  }

  /** Run a health change and post its card, whose Undo puts back everything it changed (documents/undo.ts). */
  async #recorded(options: DamageOptions, run: () => Promise<{ message: string; snapshot: Record<string, any> } | undefined>) {
    if (options.chat === false) return run()
    // The killer's crawler too (a pet's or minion's master), and its party for a boss's star: a kill adds to their counts, and Undo takes it back.
    const killer = await killerCrawlerOf(options.attacker)
    const shared = sharedKillActors(this, killer).map((member: any) => member.uuid)
    const actors = await involvedActors(this, [options.attacker, options.healer, options.killingBlowSpell, killer?.uuid, ...shared])
    const before = healthSlots(this)
    const { result, undo } = await recordUndo(actors, async () => {
      const outcome = await run()
      if (outcome) await this.#countHealthChange(before, options)
      return outcome
    })
    if (!result) return result
    return this.#postHealthCard(result.message, result.snapshot, options, undo)
  }

  /**
   * Gameplay stats for a health card (effects/game-stats.ts): slots lost as damage taken, and dealt by the attacker;
   * slots healed as healing received, and done by the healer. Written inside the card's action, so Undo takes them back.
   */
  async #countHealthChange(before: number, options: DamageOptions) {
    const change = healthSlots(this) - before
    if (!change) return
    const lost = change < 0
    await addStats(this, { [lost ? 'damage.taken' : 'healing.received']: Math.abs(change) }, { now: true })
    const source = sourceActor(lost ? options.attacker : (options.healer ?? options.attacker))
    if (source) await addStats(source, { [lost ? 'damage.dealt' : 'healing.done']: Math.abs(change) }, { now: true })
  }

  async #damage(amount: number, options: DamageOptions) {
    const multiplier = options.multiplier ?? 1
    const halved = options.area && halvesAreaDamage(this)
    const incoming = Math.floor(Math.max(0, amount) * multiplier * (halved ? 0.5 : 1))
    const magicDamageCap =
      options.magic && options.magicBase != null && capsMagicDamage(this, options.damageKind) ? Number(options.magicBase) : undefined
    const system = this.system
    const types = options.types ?? []
    const armorPiercing = !!options.armorPiercing
    const shields = this.conditionShields()

    if (this.type === 'crawler') {
      const before = { health: system.health.value, shield: [...system.shield.slots] }
      // A Dying crawler loses a countdown round instead of taking damage.
      if (system.isDying && incoming > 0) {
        const countdown = Math.max(0, (system.health.dyingCountdown ?? system.attributes.con.mod) - 1)
        await this.update({ 'system.health.dyingCountdown': countdown, ...lastBlow(options.attacker, true) })
        return { message: `${this.name} is Dying: countdown drops to ${countdown}.`, snapshot: before }
      }
      const healthValues = system.health.slots
        .filter((slot: any) => slot.filled)
        .map((slot: any) => Number(slot.threshold))
      const result = applySlotDamage(incoming, system.shield.slots, system.shield.value, system.dr.total + extraDrOf(options), healthValues, {
        armorPiercing,
        piercingDr: piercingDr(this),
        damageTypes: types,
        responses: system.damageResponses,
        shieldBlock: options.shieldBlock,
        conditionShields: shields,
        magic: options.magic,
        magicDamageCap,
        ignoreDr: options.ignoreDr,
      })
      // Debuff damage that would drop the crawler to 0%: a Con Stat Check first; on a Success the debuff ends instead.
      if (options.fromDebuff && wouldDropToZero(system.health.value, result.slotsLost)) {
        const saved = await fatalDebuffSave(this, options.fromDebuff)
        if (saved) return { message: saved, snapshot: before }
      }
      const health = Math.max(0, system.health.value - result.slotsLost * 10)
      // Down to the last slot: whoever did it is credited if the crawler dies (effects/kill-marks.ts).
      await this.update({ 'system.health.value': health, 'system.shield.slots': result.shieldStates, ...lastBlow(options.attacker, health <= 10) })
      if (result.slotsLost > 0) await endConditionsOn(this, 'damaged')
      await this.#updateConditionShields(shields, result.conditionShields)
      const wasDying = this.statuses.has('dying')
      await this.#syncDying(before.health, health)
      const killed = before.health > 0 && health <= 0
      if (killed) await creditKillingBlow(options.killingBlowSpell)
      const summary = this.#describe(result, types, incoming)
      await this.#afterDamage(result.slotsLost, !wasDying && this.statuses.has('dying'), options, killed)
      return { message: `${this.name} lost ${result.slotsLost} health slot${result.slotsLost === 1 ? '' : 's'}. ${summary}`, snapshot: before }
    }

    // Mobs: health slots of CON-mod each.
    const before = { slotsLost: system.slotsLost }
    const perSlot = Math.max(0, Number(system.health.perSlot) || 0)
    const remaining = system.health.value
    const result = applySlotDamage(incoming, [], 0, (system.dr?.total ?? 0) + extraDrOf(options), Array(remaining).fill(perSlot || 1), {
      armorPiercing,
      piercingDr: piercingDr(this),
      damageTypes: types,
      responses: system.damageResponses,
      conditionShields: shields,
      magic: options.magic,
      magicDamageCap,
      ignoreDr: options.ignoreDr,
    })
    // The mob's killer gets first pick of its loot (the end-of-combat card names them).
    await this.update({ 'system.slotsLost': system.slotsLost + result.slotsLost, ...lastBlow(options.attacker, remaining > 0 && result.slotsLost >= remaining) })
    if (result.slotsLost > 0) await endConditionsOn(this, 'damaged')
    await this.#updateConditionShields(shields, result.conditionShields)
    if (result.slotsLost >= remaining) await this.#markDefeated()
    const killed = remaining > 0 && result.slotsLost >= remaining
    if (killed) await creditKillingBlow(options.killingBlowSpell)
    if (killed) await countKill(this, options.attacker)
    const summary = this.#describe(result, types, incoming)
    await this.#afterDamage(result.slotsLost, false, options, killed)
    return { message: `${this.name} lost ${result.slotsLost} health slot${result.slotsLost === 1 ? '' : 's'}. ${summary}`, snapshot: before }
  }

  /** A player ends their raised minion through the GM relay (the minion's owners only). */
  async endMinion() {
    if (isRaised(this)) return endMinion(this, 'released')
  }

  /** Each lethal hit credits its source spell once; subsequent damage to a defeated target gives nothing. */
  async awardKillingBlow(itemId: string) {
    const item = this.items.get(itemId)
    if (item?.type !== 'spell' || !item.system.killingBlowStacking) return
    const rank = item.system.rank.total
    await item.update({ 'system.killingBlowStacks': Math.min(rank, spellKillBonus(item, rank) + 1), 'system.killingBlowFloor': String(this.system.details.floor), 'system.killingBlowAt': Date.now(), 'flags.crawlspace.killingBlowTime': game.time.worldTime })
  }

  /** An ally's Called Play or Help, waiting for this actor's next roll (effects/table-aids.ts). */
  async addPendingBonus(entry: { kind: string; name: string; value: number; skill?: string }) {
    const kind = entry?.kind === 'help' ? 'help' : 'play'
    const bonus = { id: foundry.utils.randomID(), kind, name: String(entry?.name ?? '').slice(0, 80), value: Math.max(0, Math.floor(Number(entry?.value) || 0)), ...(entry?.skill ? { skill: String(entry.skill).slice(0, 80) } : {}) }
    // A new Called Play replaces an older one: only the latest call stands.
    const kept = (this.getFlag('crawlspace', 'pendingBonus') ?? []).filter((old: any) => kind === 'help' || old.kind !== 'play')
    await this.setFlag('crawlspace', 'pendingBonus', [...kept, bonus])
    ui.notifications.info(game.i18n.format(kind === 'play' ? 'CRAWLSPACE.Aid.PlayWaiting' : 'CRAWLSPACE.Aid.HelpWaiting', { name: this.name, value: bonus.value, from: bonus.name }))
  }

  async clearPendingBonus(ids: string[]) {
    const list = Array.isArray(ids) ? ids.map(String) : []
    await this.setFlag('crawlspace', 'pendingBonus', (this.getFlag('crawlspace', 'pendingBonus') ?? []).filter((bonus: any) => !list.includes(bonus.id)))
  }

  /** One more boss, crawler or hunter killed (effects/kill-marks.ts): the count by this crawler's name. */
  async recordKill(key: string) {
    if (this.type !== 'crawler' || !KILL_KINDS.some((kind) => kind.key === key)) return
    await this.update({ [`system.kills.${key}`]: stepKill(this.system.kills?.[key], 1) })
  }

  /** Mana and health regeneration effects, for in-game seconds that passed (combat rounds or the clock). */
  async regenerate(seconds: number, prepared?: ReturnType<typeof regenAdvance>) {
    if (!(seconds > 0) || (!prepared && !hasRegen(this))) return
    const result = prepared ?? regenAdvance(this, this.getFlag('crawlspace', 'regen') ?? {}, seconds)
    const update: Record<string, unknown> = { 'flags.crawlspace.regen': result.elapsed }
    const mana = this.system.mana
    if (result.mana > 0 && mana && Number(mana.value) < Number(mana.max))
      update['system.mana.value'] = Math.min(Number(mana.max) || 0, (Number(mana.value) || 0) + result.mana)
    // The counter changes every clock tick; only a mana change is worth redrawing the sheet for.
    await this.update(update, { render: 'system.mana.value' in update })
    const hurt = this.type === 'crawler' ? this.system.health.value < HEALTH_MAX : Number(this.system.slotsLost) > 0
    // During upkeep, the summary card says what regenerated instead of a card per tick.
    const sources = (this.system.specials ?? []).filter((special: any) => special.type === 'manaPerRound' || special.type === 'regenPerRound').map((special: any) => special.source)
    const quiet = (result.slots > 0 || result.mana > 0) && noteRegen(this, sources)
    if (result.slots > 0 && hurt) await this.applyHealing(result.slots, { source: game.i18n.localize('CRAWLSPACE.Effect.Regeneration'), ...(quiet ? { chat: false } : {}) })
  }

  async #heal(slots: number, _options: DamageOptions) {
    const count = Math.floor(Math.max(0, slots))
    if (!count) return
    if (this.statuses.has('the-taint')) {
      ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.Tainted', { name: this.name }))
      return
    }
    const system = this.system
    if (this.type === 'crawler') {
      const before = { health: system.health.value, shield: [...system.shield.slots] }
      const health = Math.min(HEALTH_MAX, system.health.value + count * 10)
      const healed = Math.floor((health - system.health.value) / 10)
      await this.update({ 'system.health.value': health, 'system.health.dyingCountdown': null, ...(health > 10 ? { 'flags.crawlspace.-=lastBlow': null } : {}) })
      await this.#syncDying(before.health, health)
      if (healed > 0) await expireActorEvent('healed', [this])
      if (healed > 0) await fireEvent(this, 'healed')
      return { message: `${this.name} healed ${healed} health slot${healed === 1 ? '' : 's'}.`, snapshot: before }
    }
    const before = { slotsLost: system.slotsLost }
    const healed = Math.max(0, system.slotsLost - Math.max(0, system.slotsLost - count))
    await this.update({ 'system.slotsLost': system.slotsLost - healed })
    // Back above 0 health: no longer dead.
    if (Number(this.system.health.value) > 0) await this.#clearDefeated()
    if (healed > 0) await expireActorEvent('healed', [this])
    if (healed > 0) await fireEvent(this, 'healed')
    return { message: `${this.name} healed ${healed} health slot${healed === 1 ? '' : 's'}.`, snapshot: before }
  }

  /**
   * Lose whole Health Bar slots, past DR and shields (Damage Reflection's 1 slot: effects/buffs.ts; a Lose Health Bar
   * slots rule, named as the card's source: Noggin Nocker). Posts the usual health card, with Undo.
   */
  async loseHealthSlots(slots: number, options: DamageOptions = {}) {
    return this.#recorded(options, async () => {
      const count = Math.floor(Math.max(0, Number(slots) || 0))
      if (!count) return
      const system = this.system
      if (this.type === 'crawler') {
        const before = { health: system.health.value, shield: [...system.shield.slots] }
        const health = Math.max(0, system.health.value - count * 10)
        await this.update({ 'system.health.value': health })
        await this.#syncDying(before.health, health)
        return { message: `${this.name} lost ${count} health slot${count === 1 ? '' : 's'}${options.source ? '' : ' (Damage Reflection)'}.`, snapshot: before }
      }
      const before = { slotsLost: system.slotsLost }
      const remaining = Number(system.health.value) || 0
      await this.update({ 'system.slotsLost': system.slotsLost + Math.min(count, remaining) })
      if (count >= remaining && remaining > 0) await this.#markDefeated()
      return { message: `${this.name} lost ${Math.min(count, remaining)} health slot${count === 1 ? '' : 's'}${options.source ? '' : ' (Damage Reflection)'}.`, snapshot: before }
    })
  }

  /** Restore a snapshot taken before a health change (the chat card's Undo button). */
  async restoreHealth(snapshot: Record<string, any>) {
    if (this.type === 'crawler') {
      const current = this.system.health.value
      await this.update({ 'system.health.value': snapshot.health, 'system.shield.slots': snapshot.shield ?? [] })
      await this.#syncDying(current, snapshot.health)
    } else {
      await this.update({ 'system.slotsLost': snapshot.slotsLost })
      if (Number(this.system.health.value) > 0) await this.#clearDefeated()
    }
  }

  async #updateConditionShields(before: any[], after: ConditionShield[]) {
    for (const shield of before) {
      const next = after.find((entry) => entry.id === shield.id)
      if (!next || next.remaining === shield.remaining) continue
      if (next.remaining <= 0) await shield.effect.delete()
      else await shield.effect.update({ 'system.shield.remaining': next.remaining })
    }
  }

  /** Triggered rules: the hit's "after" half, Damaged, Dying, and the attacker's Kill. */
  async #afterDamage(slotsLost: number, nowDying: boolean, options: DamageOptions, killed = false) {
    try {
      // Damage Reflection (External Buff): offer to cost the attacker a slot (effects/buffs.ts).
      await offerDamageReflection(this, slotsLost, options.attacker)
      await afterHit(this, options)
      if (slotsLost > 0) await fireEvent(this, 'damaged')
      if (nowDying) await fireEvent(this, 'dying')
      if (killed) await afterKill(this, options)
    } catch (error) {
      console.error('CrawlSpace | triggers', error)
    }
  }

  async #syncDying(previous: number, next: number) {
    const statuses = statusesAfterHealth(previous, next, this.statuses.has('dying'), true)
    await syncDying(this as any, statuses.dying)
    if (statuses.dead) await this.#markDefeated()
    else await this.#clearDefeated()
  }

  /** Dead: the status on the token, and defeated in the combat tracker. */
  async #markDefeated() {
    await syncDead(this as any, combatantsOf(this), true, CONFIG.specialStatusEffects.DEFEATED)
  }

  /** Alive again (healed above 0): the dead status goes, and the combat tracker agrees. */
  async #clearDefeated() {
    await syncDead(this as any, combatantsOf(this), false, CONFIG.specialStatusEffects.DEFEATED)
  }

  #describe(result: ReturnType<typeof applySlotDamage>, types: string[], incoming: number) {
    const parts = [`${incoming}${types.length ? ` ${types.join('/')}` : ''} incoming`]
    if (result.magicCapBlockedDamage) parts.push(`magic damage capped, ${result.magicCapBlockedDamage} ignored`)
    if (result.shieldBlockedDamage) parts.push(`shields blocked ${result.shieldBlockedDamage}`)
    if (result.physicalShieldBlockedDamage) parts.push(`Shield Block blocked ${result.physicalShieldBlockedDamage}`)
    if (result.drBlockedDamage) parts.push(`DR blocked ${result.drBlockedDamage}`)
    if (result.resistanceBlockedDamage) parts.push(`resistance blocked ${result.resistanceBlockedDamage}`)
    const immune = result.portions.filter((portion) => portion.immune).map((portion) => portion.damageType)
    if (immune.length) parts.push(`immune to ${immune.join(', ')}`)
    parts.push(`${result.damageReachingHealth} reached health`)
    return parts.join('; ') + '.'
  }

  async #postHealthCard(message: string, snapshot: Record<string, any>, options: DamageOptions = {}, undo: ActorUndo[] = []) {
    if (options.chat === false) return { message, snapshot }
    const content = await foundry.applications.handlebars.renderTemplate(
      'systems/crawlspace/templates/chat/health-change.hbs',
      { message, source: options.source ?? '' },
    )
    await ChatMessage.create({
      content,
      speaker: ChatMessage.getSpeaker({ actor: this }),
      flags: { crawlspace: { kind: 'healthChange', actorUuid: this.uuid, snapshot, undo } },
    })
    return { message, snapshot }
  }

  /* ------------------------------------------------------------------ */
  /*  Debuffs                                                            */
  /* ------------------------------------------------------------------ */

  /** Add (or stack) a standard debuff by status id. Immunities are respected. */
  /** End a condition (every stack of it), e.g. First Aid curing Blood Trail (effects/table-aids.ts). */
  async cureDebuff(statusId: string) {
    const ids = this.effects.filter((effect: any) => effect.statuses?.has(String(statusId))).map((effect: any) => effect.id)
    if (ids.length) await this.deleteEmbeddedDocuments('ActiveEffect', ids)
    return ids.length > 0
  }

  /**
   * A mob's own condition the system has no rules for ("Webbed", "Swallowed"), from a failed Evade's debuff button:
   * a plain named condition, so it shows on the token and can be removed by hand. Immunities by name are respected.
   */
  async addNamedCondition(name: string, origin = '') {
    const label = String(name ?? '').trim()
    if (!label) return
    const immune = this.system.traits?.conditionImmunities
    if (immune && [...immune].some((entry: string) => entry.toLowerCase() === label.toLowerCase())) return announceImmunity(this, label)
    const existing = this.effects.find((effect: any) => effect.active && effect.name.toLowerCase() === label.toLowerCase())
    if (existing) return existing
    const [created] = await this.createEmbeddedDocuments('ActiveEffect', [{ name: label, img: 'icons/svg/hazard.svg', origin: origin && fromUuidSync(origin) ? origin : null, transfer: true, disabled: false }])
    return created
  }

  async addDebuff(statusId: string, stacks = 1) {
    const definition = debuffById(statusId)
    if (!definition) return
    const immune = this.system.traits?.conditionImmunities
    if (immune && [...immune].some((name: string) => name.toLowerCase() === definition.name.toLowerCase())) {
      await announceImmunity(this, definition.name)
      return
    }
    const existing = this.effects.find((effect: any) => effect.active && effect.statuses.has(statusId))
    if (existing && definition.stackable)
      return existing.update({ 'system.stacks': (Number(existing.system.stacks) || 1) + stacks })
    // A second Minor or Major Injury becomes the Long-Term one (CRB Injuries).
    const longTerm = existing ? escalatedInjury(statusId) : null
    if (existing && longTerm) {
      await existing.delete()
      await ChatMessage.create({
        content: `<div class="crawlspace chat-card"><p>${game.i18n.format('CRAWLSPACE.Injury.Escalated', { name: this.name, from: definition.name, to: debuffById(longTerm)?.name ?? longTerm })}</p></div>`,
        speaker: { alias: game.i18n.localize('CRAWLSPACE.Combat.SystemAI') },
      })
      return this.addDebuff(longTerm)
    }
    if (existing) return existing
    const created: any = await this.toggleStatusEffect(statusId, { active: true })
    // A new stackable debuff starts with all the stacks asked for (Apply Condition: Poisoned, 3 stacks).
    if (definition.stackable && stacks > 1 && created?.update) await created.update({ 'system.stacks': stacks })
    return created
  }
}
