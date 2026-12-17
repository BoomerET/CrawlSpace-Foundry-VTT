import { CREATE_ITEM_CLASS } from '../apps/item-create'
import { notePotion } from '../effects/table-aids'
import { askPotionLimit, countPotion } from '../effects/potion-limit'
import { prepareRankPotion } from '../effects/rank-potions'
import { fireTriggers } from '../effects/triggers'
import { applyCastEffects, runReductions } from '../effects/use-conditions'
import { recordSpellCast } from '../settings/mana'
import { castScroll, learnFromTome, scrollSpell, tomeSpell } from '../actors/scrolls'
import { openLootBoxes } from '../loot/boxes'
import { countConsumable, countUse } from '../effects/game-stats'
import { recordUse } from '../actors/item-value'
import { buildEffect, effectDuration, stableId } from '../import/convert'
import { BUILD_EFFECT_FIELDS } from '../data/items'
import { isHandItem } from '../rules/hands'
import { isInfiniteAmmo } from '../rules/ammunition'
import { handlingSkillNames, isExplosive, THROWING_SKILL } from '../rules/explosives'
import { floorCheckDc } from '../rules/floor-checks'
import { SUCCESS_OUTCOMES } from '../rules/core'
import { healingDegreeBonus } from '../rules/crb-rules'
import { itemCooldown, withCooldowns } from '../effects/cooldowns'
import { usedLine } from '../chat/used-line'
import { penaltyModifiers, rollAttack, rollCheck, rollDamage, speakerFor, type Modifier } from '../dice/rolls'
import { playItemAnimation } from '../tokens/animations'
import { STATS, statKeyFromCode } from '../config'
import { attackWithRow, resolveAttack, rowForItem, withEffectBonuses } from '../actors/attacks'
import { conditionRows, itemCardDetails } from '../effects/use-conditions'
import { advancementPick, joinFormula } from '../rules/damage-effects'
import { applyCastChange, type CastChoice } from '../rules/cast-options'
import { opposedStat } from '../rules/opposed'
import { castOptionAt, choiceLabel, chooseCastOption, spellCastChoices } from '../actors/cast-options'
import { afterSpellCast } from '../actors/spell-automation'
import { applyTableUpgrade, tableUpgradeOf } from '../actors/crafting'
import { noteFavorUse } from '../combat/ai-favor'
import { useAction } from '../combat/economy'
import { useCountsAsAction } from '../rules/action-economy'

/** Targeted tokens, or the user themself when nothing is targeted. */
const healTargets = (actor: any): string[] => {
  const targeted = [...game.user.targets].map((token: any) => token.actor?.uuid).filter(Boolean)
  return targeted.length ? targeted : [actor.uuid]
}

export class CrawlItem extends Item {
  /** The Create Item dialog is marked so its types can be listed in groups (apps/item-create.ts). */
  static async createDialog(data: any = {}, createOptions: any = {}, options: any = {}, ...rest: any[]) {
    const classes = [...(options.classes ?? []), CREATE_ITEM_CLASS]
    return (super.createDialog as any)(data, createOptions, { ...options, classes }, ...rest)
  }

  get isRanked() {
    return this.type === 'skill' || this.type === 'spell'
  }

  /** Modifiers for a check made with this skill or spell: Rank + stat mod + debuff penalties. */
  checkModifiers(): Modifier[] {
    const actor = this.actor
    const system = this.system
    const stat = statKeyFromCode(system.stat)
    return [
      { label: game.i18n.format('CRAWLSPACE.Roll.RankOf', { name: this.name }), value: Number(system.rank?.total) || 0 },
      { label: stat ? STATS[stat].label : game.i18n.localize('CRAWLSPACE.Roll.Modifier'), value: Number(system.rank?.mod) || 0, ...(stat ? { stat } : {}) },
      ...penaltyModifiers(actor),
    ]
  }

  /** The skill used to attack with a weapon: its named skill if the actor has it. */
  weaponSkill() {
    if (!['weapon', 'consumable'].includes(this.type) || !this.actor) return null
    // A bomb is thrown: Throwing, whatever its details name (none needed to throw one).
    if (isExplosive(this as any)) return this.actor.items.find((item: any) => item.type === 'skill' && item.name.toLowerCase() === THROWING_SKILL.toLowerCase()) ?? null
    const names = [this.system.skill, this.name, `${this.name} Training`].map((name) => String(name || '').trim().toLowerCase()).filter(Boolean)
    for (const name of names) {
      const skill = this.actor.items.find((item: any) => item.type === 'skill' && item.name.toLowerCase() === name)
      if (skill) return skill
    }
    // No skill named: the longest skill name that appears as a word in the weapon's name ("Dagger of the Night Stalker" → Dagger).
    const words = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `
    const weaponName = words(this.name)
    const contained = this.actor.items
      .filter((item: any) => item.type === 'skill' && item.name.length > 2 && weaponName.includes(words(item.name)))
      .sort((a: any, b: any) => b.name.length - a.name.length)
    return contained[0] ?? null
  }

  /** The crawler's skill for handling this bomb safely (rules/explosives.ts), or null when they have none. */
  handlingSkill() {
    if (!this.actor) return null
    for (const name of handlingSkillNames(this as any)) {
      const skill = this.actor.items.find((item: any) => item.type === 'skill' && item.name.toLowerCase() === name.toLowerCase())
      if (skill) return skill
    }
    return null
  }

  /**
   * Handle a bomb: an unopposed INT check with its handling skill (no skill needed: INT alone), against the floor's
   * Difficulty. The book leaves a failure to the GM, so a failed check whispers the skill's own text to the GMs.
   */
  async handle(options: { fast?: boolean } = {}) {
    const actor = this.actor
    if (!actor || !isExplosive(this as any)) return null
    const skill = this.handlingSkill()
    const skillName = skill?.name ?? handlingSkillNames(this as any)[0]
    const modifiers: Modifier[] = skill
      ? skill.checkModifiers()
      : [{ label: STATS.int.label, value: actor.system.statMod?.('int') ?? 0, stat: 'int' }, ...penaltyModifiers(actor)]
    const result = await rollCheck(actor, {
      label: `${this.name}: ${skillName}`,
      kind: 'check',
      modifiers,
      sources: [skillName],
      fast: options.fast,
      difficulty: floorCheckDc(actor.system.details?.floor ?? actor.system.floor, 'skill'),
    })
    if (!result) return null
    if (skill) await markForAdvancement([skill])
    if (result.outcome && !SUCCESS_OUTCOMES.includes(result.outcome)) {
      const text = skill ? await itemCardDetails(skill) : ''
      const esc = foundry.utils.escapeHTML
      await ChatMessage.create({
        speaker: speakerFor(actor),
        whisper: ChatMessage.getWhisperRecipients('GM'),
        content: `<div class="crawlspace explosive-failed"><h3>${esc(game.i18n.format('CRAWLSPACE.Explosive.Failed', { actor: actor.name, item: this.name, skill: skillName }))}</h3>${text || `<p>${esc(game.i18n.localize('CRAWLSPACE.Explosive.GMDecides'))}</p>`}</div>`,
      })
    }
    return result
  }

  /** Spend mana for a spell (a cast option's cost when given); refuses when there is not enough (spellCasting.ts). */
  async payMana(manaCost?: number): Promise<boolean> {
    const actor = this.actor
    const cost = Math.floor(Number(manaCost ?? this.system.manaCost) || 0)
    if (!actor || this.type !== 'spell' || cost <= 0 || ['inherent', 'scroll'].includes(this.system.usage)) return true
    if (actor.statuses.has('muted')) {
      ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.Muted', { name: actor.name }))
      return false
    }
    const current = Number(actor.system.mana?.value) || 0
    if (current < cost) {
      ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.NoMana', { name: this.name, cost, current }))
      return false
    }
    await actor.update({ 'system.mana.value': current - cost })
    return true
  }

  /** Spend one unit of a consumable or linked ammunition; false (and a warning) when none are left. */
  async spendOne(): Promise<boolean> {
    // Infinite ammunition is never used up.
    if (isInfiniteAmmo(this as any)) return true
    const quantity = Number(this.system.quantity) || 0
    if (quantity <= 0) {
      ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.NoneLeft', { name: this.name }))
      return false
    }
    await this.update({ 'system.quantity': quantity - 1 })
    return true
  }

  /** A consumable whose last one was used leaves the inventory (called once its use has finished with it). */
  async removeIfUsedUp() {
    if (this.type !== 'consumable' || (Number(this.system.quantity) || 0) > 0) return
    if (this.actor?.items.has(this.id)) await this.delete()
  }

  /**
   * Main "use" action from sheets, hotbar macros and the hotlist. A spell with cast options open at its Rank asks
   * which to use first (actors/cast-options.ts); `castOption` is the choice (−1 the usual cast). In combat a skill,
   * spell or consumable used counts as an Action (combat/economy.ts); `noAction` when the caller counts it itself (an
   * action row, an attack row, a scroll's spell).
   */
  async use(options: { fast?: boolean; castOption?: number; noAction?: boolean } = {}) {
    const result = await this.#use(options)
    // "On use" rules on this item (effects/trigger-events.ts) fire once it has been used.
    if (result && this.actor) await fireTriggers(this.actor, ['onUse'], { timing: 'before', afterPhase: false, sources: [this.name] })
    if (result && this.actor && !options.noAction && this.#countsAsAction()) await useAction(this.actor, { kind: 'action', label: this.name })
    if (result && this.actor) await this.#countStats(result)
    if (result) await this.removeIfUsedUp()
    return result
  }

  /**
   * Gameplay stats (effects/game-stats.ts): a skill or spell of the actor's own used (a scroll's copy of its spell
   * isn't), a potion drunk, a scroll read.
   */
  async #countStats(result: any) {
    const actor = this.actor
    // A damage effect skill ticked for the attack (Powerful Strike) is used with it.
    const effects = (Array.isArray(result?.effectItemIds) ? result.effectItemIds : []).map((id: string) => actor.items.get(id))
    if (['skill', 'spell'].includes(this.type)) return actor.items.get(this.id) === this ? countUse(actor, [this, ...effects]) : undefined
    if (this.type !== 'consumable') return
    const potion = this.system?.consumableType === 'potion' || /\bpotion\b/i.test(String(this.name ?? ''))
    return countConsumable(actor, this, scrollSpell(this) ? 'scroll' : potion ? 'potion' : null)
  }

  #countsAsAction() {
    return useCountsAsAction({
      type: this.type,
      checkType: this.system?.checkType,
      explosive: this.type === 'consumable' && this.system?.consumableType === 'explosives',
      tome: !!tomeSpell(this),
      upgrade: !!tableUpgradeOf(this),
    })
  }

  async #use(options: { fast?: boolean; castOption?: number; noAction?: boolean }) {
    const actor = this.actor
    if (!actor) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.NoActor'))
    // Broken gear can't be used until it is repaired.
    if (this.system?.broken) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.Broken', { name: this.name }))
    switch (this.type) {
      case 'skill':
      case 'spell': {
        let choice: CastChoice | null = null
        if (this.type === 'spell') {
          const choices = spellCastChoices(this)
          if (choices.length > 1) {
            const index = options.castOption ?? (await chooseCastOption(this, choices))
            if (index === null) return null
            choice = choices.find((entry) => entry.index === index) ?? null
            if (!choice) return null
          }
        }
        options = { ...options, castOption: choice?.index }
        return withCooldowns(actor, [itemCooldown(this)], async () => {
          const result = await this.#useRanked(options)
          // A Passive skill only posts its card; anything rolled (or any spell cast) counts toward advancement, and so
          // does any use of a Rank 0 skill.
          const rankZero = this.type === 'skill' && (Number(this.system.rank?.total) || 0) <= 0
          if (result && (this.type === 'spell' || rankZero || this.system.checkType !== 'Passive')) await markAttackAdvancement(actor, [this], (result as any)?.effectSkills ?? [])
          if (result) await applyCastEffects(this)
          // In combat, a skill or spell with an AI Favor rating counts toward the combat's award (combat/ai-favor.ts).
          if (result) await noteFavorUse(actor, [this], { damageEffectUsed: !!(result as any)?.effectSkills?.length })
          // Mana Recovery house rule: a crawler who cast a spell this round gets no Combat Recovery at Clean Up.
          if (result && this.type === 'spell') await recordSpellCast(actor)
          // Spells with canvas automation (Puddle Jumper, Torch) carry on from their cast card.
          if (result) await afterSpellCast(this, result)
          // Attacks play their animation from rollAttack; other skills and spells (Heal) play it here.
          if (result && !this.system.isAttack) playItemAnimation(actor, this)
          return result
        })
      }
      case 'weapon':
        return this.#useWeapon(options)
      case 'consumable':
        // A scroll casts its spell and is used up.
        if (scrollSpell(this)) return castScroll(this, options)
        // A tome teaches its spell and is used up.
        if (tomeSpell(this)) return learnFromTome(this)
        // A table upgrade goes on one of the crawler's crafting tables and is used up.
        if (tableUpgradeOf(this)) return applyTableUpgrade(actor, this)
        if (this.system.consumableType === 'explosives') return attackWithRow(actor, rowForItem(this), options)
        return this.#useConsumable().then((result) => {
          if (result) playItemAnimation(actor, this)
          return result
        })
      case 'lootBox':
        return this.#openBox()
      default:
        return this.toMessage({ used: true })
    }
  }

  async #useRanked(options: { fast?: boolean; castOption?: number }) {
    const system = this.system
    // A cast option changes the Mana paid, the damage or healing and its types, and names itself on the card.
    const option = this.type === 'spell' ? castOptionAt(this, options.castOption) : null
    const choice = option ? spellCastChoices(this).find((entry) => entry.index === options.castOption) : null
    const cost = choice ? choice.mana : undefined
    const rank = Number(system.rank?.total) || 0
    const pay = this.type === 'spell' ? () => this.payMana(cost) : undefined
    const kind = this.type as 'skill' | 'spell'
    // One card per use: attacks show the roll and its buttons; other skills and spells add their description.
    const optionLine = choice
      ? `<p class="cast-option-used"><strong>${foundry.utils.escapeHTML(choiceLabel(choice))}</strong>${choice.details ? `: ${foundry.utils.escapeHTML(choice.details)}` : ''}</p>`
      : ''
    const details = optionLine + (await itemCardDetails(this, { attack: system.isAttack }))
    if (system.isAttack) {
      // The same attack the attacks table makes (its saved row, if any): modifiers, damage effect options, ranks.
      const saved = (this.actor.system.attacks ?? []).find((row: any) => row.sourceId === this.id)
      // Passing the item itself lets an inherent spell's temporary copy (not in actor.items) be its own source.
      const attack = resolveAttack(this.actor, saved ?? rowForItem(this), this)
      if (option && choice) {
        const changed = applyCastChange({ formula: attack.damage.formula, rankDice: attack.damage.rankDice }, option.damage, rank)
        attack.damage = { ...attack.damage, ...changed, types: option.types.length ? [...option.types] : attack.damage.types }
        attack.subtitle = [attack.subtitle, choice.label].filter(Boolean).join(' · ')
        attack.pay = () => this.payMana(cost)
      }
      const attacked = await rollAttack(
        this.actor,
        { ...attack, sources: [...new Set([...attack.sources, ...(this.type === 'spell' ? ['Spells'] : [])])], details },
        options,
      )
      // An attack that also heals (Drain Life) heals its caster once the attack goes through.
      const drain = String(system.healing?.atRank ?? '').trim()
      if (attacked && drain)
        await rollDamage(this.actor, { formula: drain, types: [] }, { label: `${this.name}: ${game.i18n.localize('CRAWLSPACE.Damage.Healing')}`, img: this.img, healing: true, targets: [this.actor.uuid], itemId: this.id })
      return attacked
    }
    // Heal spells and skills: pay, roll the healing at the current Rank, and let the card apply the slots.
    let healing = String(system.healing?.atRank ?? '').trim()
    if (option?.healing) {
      const changed = applyCastChange({ formula: healing }, option.healing, rank)
      healing = joinFormula(changed.formula, changed.rankDice)
    }
    // A healing skill with an Unopposed check (First Aid) rolls the check first and heals only on a Success;
    // First Aid heals 1 more slot per degree of Success past a Standard Success (rules/crb-rules.ts healingDegreeBonus).
    if (healing && this.type === 'skill' && String(system.checkType ?? '').trim().toLowerCase() === 'unopposed') {
      const checked = await rollCheck(this.actor, { details, label: this.name, kind: 'check', modifiers: this.checkModifiers(), sources: [this.name], fast: options.fast })
      if (!checked) return null
      // A failed check heals nothing. With the Difficulty unticked there is no result to judge: the healing is rolled.
      if (checked.outcome && !SUCCESS_OUTCOMES.includes(checked.outcome)) return checked
      const bonus = checked.outcome && /^first aid\b/i.test(this.name) ? healingDegreeBonus(checked.outcome) : 0
      return rollDamage(
        this.actor,
        { formula: bonus ? `${healing} + ${bonus}` : healing, types: [] },
        { label: `${this.name}: ${game.i18n.localize('CRAWLSPACE.Damage.Healing')}`, img: this.img, healing: true, targets: healTargets(this.actor), itemId: this.id },
      )
    }
    if (healing) {
      if (pay && !(await pay())) return null
      return rollDamage(
        this.actor,
        { formula: healing, types: [] },
        { label: `${this.name}: ${game.i18n.localize('CRAWLSPACE.Damage.Healing')}`, img: this.img, healing: true, targets: healTargets(this.actor), details, itemId: this.id },
      )
    }
    if (system.checkType === 'Passive') {
      if (pay && !(await pay())) return null
      return this.toMessage({ ranked: true })
    }
    return rollCheck(this.actor, {
      details,
      label: this.name,
      kind: 'check',
      pay,
      modifiers: this.checkModifiers(),
      sources: [this.name],
      fast: options.fast,
      // Stat-Opposed: each targeted token's Difficulty in that stat (rules/opposed.ts).
      opposed: opposedStat(system.checkType),
      targets: [...game.user.targets].map((token: any) => token.actor).filter(Boolean),
      flavor: this.type === 'spell' && (cost ?? this.system.manaCost) ? game.i18n.format('CRAWLSPACE.Spell.Cast', { mana: cost ?? this.system.manaCost }) : '',
    })
  }

  async #useWeapon(options: { fast?: boolean; noAction?: boolean }) {
    // A saved Attacks row for this weapon keeps its overrides; otherwise use the weapon as is.
    const saved = (this.actor.system.attacks ?? []).find((row: any) => row.sourceId === this.id)
    return attackWithRow(this.actor, saved ?? rowForItem(this), options)
  }

  async #useConsumable() {
    const system = this.system
    const actor = this.actor
    // Two skill and two stat potions over the crawl: a third waits for the GM, and isn't drunk if refused.
    const potionLimit = await askPotionLimit(actor, this)
    if (potionLimit === false) return null
    // A skill or stat potion: what it raises is settled now (a choice may be asked), and raised once it's drunk.
    const raise = await prepareRankPotion(actor, this)
    if (raise === null) return null
    // Counted before it's spent: the last one is gone afterwards.
    if ((Number(system.quantity) || 0) > 0) await recordUse(this)
    if (!(await this.spendOne())) return null
    await countPotion(actor, potionLimit)
    // One potion every other round in combat: sooner brings Potion Sickness (a warning, never a block).
    await notePotion(actor, this)
    if (system.manaRestore) {
      const max = Number(actor.system.mana?.max) || 0
      const text = String(system.manaRestore).trim()
      // manaRestore.ts manaRestorePoints: percentage and point recovery both round down.
      const restore = text.endsWith('%') ? Math.floor((max * Number(text.slice(0, -1))) / 100) : Math.floor(Number(text) || 0)
      await actor.update({ 'system.mana.value': Math.min(max, (Number(actor.system.mana.value) || 0) + restore) })
    }
    // Healing rolls give health slots; the card's Heal button applies them.
    if (system.healing?.formula)
      await rollDamage(actor, { formula: system.healing.formula, types: [] }, { label: `${this.name}: ${game.i18n.localize('CRAWLSPACE.Damage.Healing')}`, img: this.img, healing: true, targets: [actor.uuid], itemId: this.id })
    if (system.damage?.formula) await rollDamage(actor, { ...system.damage, types: system.damage.types }, { label: this.name, itemId: this.id })
    // Conditions the item gives when used (a potion's Good Mana Refill) go on the user, timed by core durations.
    // Reduce Condition rules act now (an Antidote), whether or not their effect applies to the owner; a
    // condition that only reduces isn't put on the user.
    const conditions: any[] = []
    for (const effect of this.effects) {
      const onlyReduces = await runReductions(effect, actor)
      if (!effect.transfer && !onlyReduces) conditions.push(effect)
    }
    if (conditions.length)
      await actor.createEmbeddedDocuments(
        'ActiveEffect',
        conditions.map((effect: any) => {
          const data = effect.toObject()
          delete data._id
          delete data.start
          data.duration = { ...data.duration, ...(effectDuration(data.system?.durationText) ? { expiry: null, ...effectDuration(data.system.durationText) } : {}), expired: false }
          return { ...data, transfer: true, disabled: false, origin: this.uuid }
        }),
      )
    const card = await this.toMessage({ used: true, consumed: true })
    await raise?.()
    return card
  }

  /** Open a sealed box now. Boxes usually open during Safe Room upkeep, so this asks first. */
  async #openBox() {
    if (!this.system.sealed) return this.toMessage()
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: this.name },
      content: `<p>${game.i18n.format('CRAWLSPACE.Loot.OpenConfirm', { name: foundry.utils.escapeHTML(this.name), quantity: this.system.quantity })}</p>`,
      rejectClose: false,
    })
    if (ok) return openLootBoxes(this.actor, [this])
  }

  /** Post the item's description as a chat card (with who used it, when `used`). */
  async toMessage(options: { ranked?: boolean; used?: boolean; consumed?: boolean } = {}) {
    // A used skill or spell shows what its Rank gives (upgrades reached), its area and conditions.
    const ranked = options.ranked && ['skill', 'spell'].includes(this.type)
    const description = ranked
      ? ''
      : await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.system.description ?? '', {
          relativeTo: this,
          rollData: this.actor?.getRollData?.() ?? {},
        })
    const content = await foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/chat/item.hbs', {
      item: this,
      description,
      notes: this.system.notes,
      conditions: ranked ? await itemCardDetails(this) : options.ranked ? conditionRows(this) : '',
      // Only when it was used, not just posted to chat: "Kim used Healing Potion. Healing Potion consumed."
      used: options.used ? usedLine(this.actor, this.name, !!options.consumed) : '',
    })
    const speaker = this.actor ? speakerFor(this.actor) : ChatMessage.getSpeaker()
    // No item reference in the flags: Automated Animations is called directly on use (tokens/animations.ts).
    return ChatMessage.create({ content, speaker, flags: { crawlspace: { kind: 'item' } } })
  }

  /** Enforce one item per body slot and ten accessories when equipping (hands: rules/hands-upkeep.ts). */
  async _preUpdate(changed: any, options: any, user: any) {
    if ((await super._preUpdate(changed, options, user)) === false) return false
    const equipping = foundry.utils.getProperty(changed, 'system.equipped') === true
    if (!equipping || !this.actor) return
    // Weapons and shields take a hand, putting away what no longer fits (rules/hands-upkeep.ts).
    if (isHandItem(this)) return
    // Gloves (the Hands slot) are worn, so they go with any weapon, two-handed included.
    if (this.type !== 'equipment') return
    const slot = foundry.utils.getProperty(changed, 'system.slot') ?? this.system.slot
    const occupied = this.actor.items.filter(
      (item: any) => item.id !== this.id && item.type === 'equipment' && item.system.equipped && !item.system.isShield && item.system.slot === slot,
    )
    const limit = slot === 'accessory' ? 10 : 1
    if (occupied.length >= limit) {
      ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.SlotFull', { slot, limit }))
      return false
    }
  }

  _onUpdate(changed: any, options: any, userId: string) {
    super._onUpdate(changed, options, userId)
    if (userId !== game.user.id || !['race', 'class'].includes(this.type)) return
    if (BUILD_EFFECT_FIELDS.some((key) => changed.system && key in changed.system)) this.syncBuildEffect()
  }

  /** Rebuild the race or class's "Build" effect from its stat, skill, spell and DR bonuses. */
  async syncBuildEffect() {
    const source = this._source.system
    const wanted = buildEffect(this.name, this.img, source)
    // Items imported before builds were tracked carry the same effect without the flag, under the id the importer gave it.
    const legacyId = stableId(`${this.name}-effect-0-${this.name}`)
    const current = this.effects.find((effect: any) => effect.getFlag('crawlspace', 'build')) ?? this.effects.get(legacyId)
    if (!wanted) return current?.delete()
    if (current) return current.update({ 'system.changes': wanted.system.changes, 'flags.crawlspace.build': true })
    return this.createEmbeddedDocuments('ActiveEffect', [wanted])
  }
}

/** Mark a crawler's rolled skills and spells for advancement (the upkeep checks them). */
export async function markForAdvancement(items: any[]) {
  const byActor = new Map<any, string[]>()
  for (const item of items) {
    const actor = item?.actor
    if (!actor || actor.type !== 'crawler' || !actor.isOwner || !['skill', 'spell'].includes(item.type) || item.system.marked) continue
    byActor.set(actor, [...(byActor.get(actor) ?? []), item.id])
  }
  for (const [actor, ids] of byActor) await actor.updateEmbeddedDocuments('Item', [...new Set(ids)].map((_id) => ({ _id, 'system.marked': true })))
}

/**
 * Mark an attack's skills for advancement. With damage effect skills ticked, the rules mark only one of the skills
 * used: an unmarked one when the rest already are, else the player's pick.
 */
export async function markAttackAdvancement(actor: any, attackItems: any[], effectNames: string[] = []) {
  // A temporary copy (an inherent spell or a scroll's) isn't the actor's own spell, so it can't advance.
  attackItems = attackItems.filter((item) => !item || actor.items.get(item.id) === item)
  const effects = [...new Set(effectNames)].map((name) => actor.items.find((item: any) => item.type === 'skill' && item.name === name)).filter(Boolean)
  if (!effects.length) return markForAdvancement(attackItems)
  if (actor.type !== 'crawler' || !actor.isOwner) return
  const entry = (item: any) => ({ id: item.id, marked: !!item.system.marked, item })
  const ranked = attackItems.filter((item) => item && ['skill', 'spell'].includes(item.type))
  const { mark, choose } = advancementPick(ranked.map(entry), effects.map(entry))
  if (mark.length) return markForAdvancement(mark.map((candidate) => candidate.item))
  if (!choose.length) return
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.localize('CRAWLSPACE.Advance.ChooseTitle'), icon: 'fa-solid fa-arrow-up-right-dots' },
    content: `<p>${game.i18n.localize('CRAWLSPACE.Advance.ChooseHint')}</p>`,
    buttons: choose.map((candidate, index) => ({ action: candidate.id, label: candidate.item.name, default: index === 0 })),
    rejectClose: false,
  })
  const item = picked ? actor.items.get(picked) : null
  if (item) await markForAdvancement([item])
}

export { usedLine } from '../chat/used-line'
