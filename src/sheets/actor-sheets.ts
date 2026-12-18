import { partyChoices, setCrawlerParty } from '../actors/party'
import { adoptShownOrder, bindTableSorts } from './table-sort'
import { liftingLimit } from '../rules/crb-rules'
import { escapeCondition } from '../effects/crb-effects'
import { PHYSICAL_TYPES, valuePerk } from '../actors/item-value'
import { isStackableType, planStacking, type StackItem } from '../rules/item-stacking'
import { sortByValue } from '../rules/item-value'
import { mobCrawlerCount } from '../actors/elite'
import { isBossLike, isDeity, mobActionsPerRound, statBudget } from '../rules/mob-kinds'
import { actorTurnedOff, itemEffectKey } from '../data/effect'
import { repairShields } from '../rules/repair'
import { equippedShields } from '../rules/shield-block'
import { cooldownLabel, itemCooldown } from '../effects/cooldowns'
import { CHECK_FILTERS, CHECK_TYPES, CREATURE_SIZES, CREATURE_TYPES, DAMAGE_TYPES, GEAR_SLOTS, STATS, STAT_KEYS } from '../config'
import { DEBUFFS } from '../rules/debuffs'
import { penaltyModifiers, rollCheck } from '../dice/rolls'
import { openUpkeep } from '../apps/upkeep'
import { gmActorAction, upkeepAction } from '../socket'
import { createFollower, followerKind, followersOf, linkFollower, unlinkFollower } from '../actors/companions'
import { isOpposed } from '../rules/opposed'
import { consumableKind } from '../rules/compendium-browser'
import { applyFollowerAbility, assignPetStats, commandFollower, currentPetRole, followerEvade, hasFollowerEvade, hasRegeneration, isFollowerAbility, petRoles, regeneratePet, setPetRole, tameFollower } from '../actors/pets'
import { ATTITUDES, petStatButton } from '../rules/pets'
import { pendingStatPoints } from '../rules/upkeep'
import { grindingBadge, openGrindingHours } from '../apps/grinding-hours'
import { attackRows, attackWithRow, damageWithRow, displayFormula, findAttackRow, resolveAttack, rowAmmunition, UNARMED_ID, unarmedRow } from '../actors/attacks'
import { compatibleAmmo, isInfiniteAmmo } from '../rules/ammunition'
import { handlingSkillNames, isExplosive } from '../rules/explosives'
import { castInherent, inherentSpellRows } from '../actors/inherent'
import { CrawlRowConfig, type RowKind } from '../apps/row-config'
import { fillActorDamage } from '../import/fill-damage'
import { PaperDollApp } from '../apps/paper-doll-app'
import { TokenMakerApp } from '../apps/token-maker'
import { HeadshotMakerApp } from '../apps/headshot-maker'
import { KillsApp } from '../apps/kills'
import { confirmResetStats, statsContext } from '../effects/game-stats'
import { CraftingApp } from '../apps/crafting'
import { editLootBoxes } from '../apps/sealed-boxes'
import { applyTableUpgrade, upgradeableTables } from '../actors/crafting'
import { chooseSampleVehicle, ramWith } from '../actors/vehicles'
import { moveInOrder } from '../rules/row-order'
import { effectMultiplier } from '../rules/damage-effects'
import { stripRankUpgradeText } from '../rules/rank-upgrade-text'
import { applyBackground, applyBuildItem, openBuildPacks } from '../apps/build-drop'
import { chooseForm, endForm, forgetForm, formsContext, learnFromTargets, pickForLibrary } from '../actors/forms'
import { ActionsConfig, actionRowsOf, addActionRow, addToHotlist, cooldownState, HotlistConfig, postAction, runAction } from '../apps/actions-config'
import { canConfigureAnimations, openMobAttackAnimation } from '../tokens/animations'
import { potionCounterContext } from '../effects/potion-limit'
import { examineContext, examineRoleOf, examines } from '../actors/examine'
import { actionGroups, actionView, activateHotbar, attackView, hotbarContext, HotlistWindow, mobAttackDamage, postMobAbility, useMobAttack } from '../apps/action-hud'

const { HandlebarsApplicationMixin } = foundry.applications.api
const { ActorSheetV2 } = foundry.applications.sheets
const TextEditor = () => foundry.applications.ux.TextEditor.implementation

const STAT_CODES = STAT_KEYS.map((key) => STATS[key].code)

/** Inventory categories and their subtypes, as CrawlSpace's inventory filter groups them. */
const INVENTORY_CATEGORIES = [
  { id: 'weapon', types: ['weapon'], subtypes: ['melee', 'ranged'] },
  { id: 'equipment', types: ['equipment'], subtypes: Object.keys(GEAR_SLOTS) },
  { id: 'consumable', types: ['consumable', 'ammunition'], subtypes: ['potion', 'scroll', 'ammunition', 'explosives', 'other'] },
  { id: 'tattoo', types: ['tattoo'], subtypes: [] },
  // Loot boxes aren't listed: the count beside the gold shows them, as in CrawlSpace.
  { id: 'crafting', types: ['material', 'craftingTable'], subtypes: ['material', 'craftingTable'] },
  { id: 'other', types: ['loot'], subtypes: [] },
]
const INVENTORY_TYPES = INVENTORY_CATEGORIES.flatMap((category) => category.types)

function inventorySubtype(item: any) {
  switch (item.type) {
    case 'weapon':
      return ['ranged', 'thrown', 'ammunition'].includes(item.system.weaponType) ? 'ranged' : 'melee'
    case 'equipment':
      return item.system.slot
    case 'ammunition':
      return 'ammunition'
    case 'consumable':
      return consumableKind(item.system.consumableType)
    case 'material':
    case 'craftingTable':
      return item.type
    default:
      return ''
  }
}

const subtypeLabel = (category: string, subtype: string) =>
  category === 'equipment' ? GEAR_SLOTS[subtype as keyof typeof GEAR_SLOTS] : game.i18n.localize(`CRAWLSPACE.Filter.${subtype}`)

/** Shared behavior: item/effect rows, inline item edits, rolling stats, pinning, expanding and filtering rows. */
class CrawlActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS: any = {
    classes: ['crawlspace', 'actor'],
    form: { submitOnChange: true },
    window: { resizable: true },
    actions: {
      makeToken: CrawlActorSheet.#onMakeToken,
      makeHeadshot: CrawlActorSheet.#onMakeHeadshot,
      rollStat: CrawlActorSheet.#onRollStat,
      useItem: CrawlActorSheet.#onUseItem,
      editItem: CrawlActorSheet.#onEditItem,
      deleteItem: CrawlActorSheet.#onDeleteItem,
      createItem: CrawlActorSheet.#onCreateItem,
      toggleEquip: CrawlActorSheet.#onToggleEquip,
      adjustQuantity: CrawlActorSheet.#onAdjustQuantity,
      editEffect: CrawlActorSheet.#onEditEffect,
      toggleEffect: CrawlActorSheet.#onToggleEffect,
      deleteEffect: CrawlActorSheet.#onDeleteEffect,
      createEffect: CrawlActorSheet.#onCreateEffect,
      addDebuff: CrawlActorSheet.#onAddDebuff,
      stackEffect: CrawlActorSheet.#onStackEffect,
      escapeEffect: CrawlActorSheet.#onEscapeEffect,
      itemToChat: CrawlActorSheet.#onItemToChat,
      toggleExpand: CrawlActorSheet.#onToggleExpand,
      setFilter: CrawlActorSheet.#onSetFilter,
      editTraits: CrawlActorSheet.#onEditTraits,
    },
  }

  get actor() {
    return this.document
  }

  /** Edit Immunities / Vulnerabilities / Resistances as damage-type checkboxes. */
  /** Every actor sheet's menu offers the token maker (sheets that set their own controls keep this one too). */
  _getHeaderControls() {
    const controls = super._getHeaderControls()
    if (this.actor.isOwner) controls.push({ icon: 'fa-solid fa-circle-user', label: 'CRAWLSPACE.TokenMaker.Open', action: 'makeToken' }, { icon: 'fa-solid fa-id-badge', label: 'CRAWLSPACE.Headshot.Open', action: 'makeHeadshot' })
    return controls
  }

  static #onMakeToken(this: CrawlActorSheet) {
    return TokenMakerApp.open(this.actor)
  }

  static #onMakeHeadshot(this: CrawlActorSheet) {
    return HeadshotMakerApp.open(this.actor)
  }

  static async #onEditTraits(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const key = target.dataset.trait as (typeof TRAIT_SECTIONS)[number]
    const selected = new Set<string>(this.actor._source.system.traits[key] ?? [])
    const boxes = ['All', ...DAMAGE_TYPES]
      .map((type) => `<label class="check"><input type="checkbox" name="types" value="${type}" ${selected.has(type) ? 'checked' : ''}> ${type}</label>`)
      .join('')
    const result = await foundry.applications.api.DialogV2.prompt({
      window: { title: game.i18n.localize(`CRAWLSPACE.Sheet.${key}`) },
      content: `<div class="crawl-trait-grid">${boxes}</div>`,
      ok: {
        label: game.i18n.localize('CRAWLSPACE.Sheet.Apply'),
        callback: (_event: Event, button: any) =>
          [...button.form.querySelectorAll('input[name="types"]:checked')].map((input: any) => input.value),
      },
      rejectClose: false,
    })
    if (!result) return
    await this.actor.update({ [`system.traits.${key}`]: result })
  }


  /** Rows the user has opened (name click), kept across re-renders. */
  protected expanded = new Set<string>()
  /** Filter state per table: { search, stat, check, category, subtype }. */
  protected filters = new Map<string, Record<string, string>>()

  async _prepareContext(options: any) {
    const context = await super._prepareContext(options)
    // Crawler Examine and Party Examine (actors/examine.ts): the examine part prepares its own, and nothing else is read.
    if (examines(this.actor)) return context
    const actor = this.actor
    const system = actor.system
    context.system = system
    context.systemSource = actor._source.system
    // The race and class items, for the ⋮ beside their fields (opens the one the crawler has).
    context.buildOwned = { race: actor.items.some((item: any) => item.type === 'race'), class: actor.items.some((item: any) => item.type === 'class') }
    context.systemFields = actor.system.schema.fields
    context.stats = STAT_KEYS.map((key) => ({
      key,
      ...STATS[key],
      ...system.attributes[key],
      source: actor._source.system.attributes[key],
      // Strength's lifting limit, on the (i) beside it.
      ...(key === 'str' ? { lift: liftingLimit(system.attributes[key]?.total ?? system.attributes[key]?.value) } : {}),
    }))
    context.statChoices = Object.fromEntries(STAT_CODES.map((code) => [code, code]))
    context.checkChoices = Object.fromEntries(CHECK_TYPES.map((type) => [type, type]))
    context.damageTypes = DAMAGE_TYPES
    context.debuffChoices = DEBUFFS.map((debuff) => ({ id: debuff.id, name: debuff.name }))
    context.effects = this.#prepareEffects()
    context.isGM = game.user.isGM
    return context
  }

  #prepareEffects() {
    const rows = (effect: any, owner: any = null) => ({
      id: effect.id,
      uuid: effect.uuid,
      name: effect.name,
      img: effect.img,
      // An item's effect the actor switched off shows as off here; the item itself is unchanged.
      disabled: effect.disabled || (!!owner && actorTurnedOff(effect)),
      suppressed: effect.isSuppressed && effect.system?.suppression !== 'off',
      suppression:
        effect.system?.suppression && effect.system.suppression !== 'off' ? game.i18n.localize(`CRAWLSPACE.Effect.Suppressed.${effect.system.suppression}`) : '',
      stacks: effect.system?.stacks ?? 1,
      stackable: effect.statuses.size && DEBUFFS.some((debuff) => effect.statuses.has(debuff.id)) ? DEBUFFS.find((debuff) => effect.statuses.has(debuff.id))?.stackable : Number(effect.system?.maxStacks) > 1,
      kind: effect.system?.conditionType || (effect.statuses.size ? 'debuff' : ''),
      duration: effect.duration?.label ?? effect.system?.durationText ?? '',
      source: owner?.name ?? '',
      itemId: owner?.id ?? '',
      changes: (effect.system?.changes ?? []).length,
      // Burned can be put out (Extinguish) and Held escaped (Escape) with a check (effects/crb-effects.ts).
      escape: !owner && effect.statuses?.has('burned') ? 'burned' : !owner && effect.statuses?.has('held') ? 'held' : '',
    })
    const all = this.actor.effects.map((effect: any) => {
      const cooldown = !!effect.flags?.crawlspace?.cooldownKey
      // A cooldown shows the time left; the clock updates it in place each tick.
      return { ...rows(effect), cooldown, ...(cooldown ? { duration: cooldownLabel(effect) } : {}) }
    })
    const actorEffects = all.filter((effect: any) => !effect.cooldown)
    const fromItems = (types: string[]) =>
      [...this.actor.items]
        .filter((item: any) => types.includes(item.type))
        .flatMap((item: any) => item.effects.filter((e: any) => e.transfer).map((effect: any) => rows(effect, item)))
    // A spell's own effects show up as buffs or debuffs once it is cast (the copies are the actor's).
    const groups = [
      { label: 'CRAWLSPACE.Effect.FromItems', types: ['weapon', 'equipment', 'tattoo', 'consumable', 'ammunition', 'loot', 'lootBox', 'trap'] },
      { label: 'CRAWLSPACE.Effect.FromAbilities', types: ['ability'] },
      { label: 'CRAWLSPACE.Effect.FromSkills', types: ['skill'] },
      { label: 'CRAWLSPACE.Effect.FromBuild', types: ['race', 'class', 'background'] },
      { label: 'CRAWLSPACE.Effect.FromAchievements', types: ['achievement'] },
    ]
    return {
      conditions: actorEffects.filter((e: any) => e.kind === 'debuff'),
      buffs: actorEffects.filter((e: any) => e.kind !== 'debuff'),
      cooldowns: all.filter((effect: any) => effect.cooldown),
      sources: groups.map((group) => ({ label: group.label, effects: fromItems(group.types) })).filter((group) => group.effects.length),
    }
  }

  /** Read-only facts shown when a row is expanded. */
  protected detailTags(item: any) {
    const system = item.system
    const tags: string[] = []
    const add = (label: string, value: unknown) => {
      if (value !== undefined && value !== null && String(value).trim() !== '') tags.push(`${game.i18n.localize(label)}: ${value}`)
    }
    if (item.type === 'skill' || item.type === 'spell') {
      add('CRAWLSPACE.Item.CheckType', system.checkType)
      add('CRAWLSPACE.Item.Cooldown', system.cooldownAtRank ?? system.cooldown)
      add('CRAWLSPACE.Item.Range', system.rangeAtRank ?? system.range)
      if (item.type === 'spell') {
        add('CRAWLSPACE.Stat.Mana', system.mana)
        add('CRAWLSPACE.Item.Duration', system.duration)
      }
    }
    const damage = system.damage?.atRank || system.damage?.formula
    const multiplier = effectMultiplier(system)
    if (multiplier !== null) add('CRAWLSPACE.DamageEffect.Multiplier', `×${multiplier}`)
    else if (damage) add(item.type === 'weapon' ? 'CRAWLSPACE.Item.DamageBonus' : 'CRAWLSPACE.Item.Damage', `${damage} ${(system.damage.types ?? []).join(', ')}`)
    add('CRAWLSPACE.Item.Healing', system.healing?.atRank || system.healing?.formula || '')
    // Skills and spells with an AI Favor rating (rules/ai-favor.ts).
    if ((item.type === 'skill' || item.type === 'spell') && system.aiFavor?.value)
      add('CRAWLSPACE.AiFavor.Label', game.i18n.format(system.aiFavor.noDamageEffect ? 'CRAWLSPACE.AiFavor.RatingNoEffect' : 'CRAWLSPACE.AiFavor.Rating', { value: system.aiFavor.value }))
    if (item.type === 'consumable') add('CRAWLSPACE.Item.ManaRestore', system.manaRestore)
    if (item.type === 'equipment') add('CRAWLSPACE.Item.ArmorDr', system.armorDr || '')
    if (item.type === 'weapon') {
      add('CRAWLSPACE.Item.Skill', system.skill)
      add('CRAWLSPACE.Item.Ammunition', system.ammunition)
    }
    return tags
  }

  protected async itemRow(item: any) {
    return {
      id: item.id,
      uuid: item.uuid,
      name: item.name,
      img: item.img,
      type: item.type,
      typeLabel: game.i18n.localize(`TYPES.Item.${item.type}`),
      system: item.system,
      equippable: ['weapon', 'equipment', 'tattoo'].includes(item.type),
      hasQuantity: item.system.quantity !== undefined,
      expanded: this.expanded.has(item.id),
      // A running cooldown shows on the item's own row, ticking, with its reset.
      cooldown: cooldownState(this.actor, itemCooldown(item).key),
      tags: this.detailTags(item),
      upgrades: ['rank5', 'rank10', 'rank15']
        .filter((key) => item.system.upgrades?.[key])
        .map((key) => ({ label: game.i18n.localize(`CRAWLSPACE.Item.Upgrade${key.slice(4)}`), text: item.system.upgrades[key] })),
      // Without the description's written Rank upgrades: the row lists them above.
      details: await this.enrich(stripRankUpgradeText(item.system.description)),
    }
  }

  /** Dragging a row in a table sorted by a column keeps the order shown, then moves the row (sheets/table-sort.ts). */
  async _onSortItem(event: DragEvent, item: any) {
    await adoptShownOrder(this.actor, event)
    return super._onSortItem(event, item)
  }

  async _onRender(context: any, options: any) {
    await super._onRender(context, options)
    // Item tables sort by their column headers (sheets/table-sort.ts).
    bindTableSorts(this, this.element)
    // A crawler mob's party.
    this.element.querySelector('[data-crawl-party]')?.addEventListener('change', (event: Event) => {
      event.stopPropagation()
      void setCrawlerParty(this.actor, (event.currentTarget as HTMLSelectElement).value)
    })
    // A pet's role brings its level 1 abilities; a cancelled change puts the menu back.
    this.element.querySelector('[data-pet-role]')?.addEventListener('change', async (event: Event) => {
      event.stopPropagation()
      await setPetRole(this.actor, (event.currentTarget as HTMLSelectElement).value)
      this.render()
    })
    // Inline edits on embedded items (rank, quantity, stat...).
    for (const input of this.element.querySelectorAll('[data-item-field]')) {
      input.addEventListener('change', async (event: Event) => {
        event.stopPropagation()
        const target = event.currentTarget as HTMLInputElement
        const item = this.actor.items.get(target.closest<HTMLElement>('[data-item-id]')?.dataset.itemId)
        if (!item) return
        let value: any = target.type === 'checkbox' ? target.checked : target.type === 'number' ? (target.value === '' ? null : Number(target.value)) : target.value
        // A Base rank shown with race/class ranks included stores only the crawler's own ranks.
        if (typeof value === 'number' && target.dataset.rankOffset) value = Math.max(0, value - (Number(target.dataset.rankOffset) || 0))
        await item.update({ [target.dataset.itemField as string]: value })
      })
    }
    // A range shown lengthened (Rank upgrades, Range rules) edits the range as written: it shows while focused.
    for (const input of (this.element as HTMLElement).querySelectorAll<HTMLInputElement>('input[data-written]')) {
      const shown = input.value
      input.addEventListener('focus', () => {
        if (input.value === shown) input.value = input.dataset.written ?? ''
      })
      input.addEventListener('blur', () => {
        if (input.value === input.dataset.written) input.value = shown
      })
    }
    // Search boxes filter as you type.
    for (const input of (this.element as HTMLElement).querySelectorAll<HTMLInputElement>('[data-filter-search]')) {
      const table = input.closest<HTMLElement>('[data-filter-table]')?.dataset.filterTable as string
      input.value = this.filters.get(table)?.search ?? ''
      input.addEventListener('input', () => {
        this.#filter(table).search = input.value
        this.applyFilters(table)
      })
      input.addEventListener('change', (event) => event.stopPropagation())
    }
    for (const bar of (this.element as HTMLElement).querySelectorAll<HTMLElement>('[data-filter-table]')) this.applyFilters(bar.dataset.filterTable as string)
  }

  #filter(table: string) {
    if (!this.filters.has(table)) this.filters.set(table, {})
    return this.filters.get(table) as Record<string, string>
  }

  /** Show only the rows of a table that match its filters; done in the DOM so typing never re-renders. */
  protected applyFilters(table: string) {
    const filter = this.filters.get(table) ?? {}
    const bar = (this.element as HTMLElement).querySelector<HTMLElement>(`[data-filter-table="${table}"]`)
    for (const button of bar?.querySelectorAll<HTMLElement>('[data-filter-key]') ?? []) {
      button.classList.toggle('active', (filter[button.dataset.filterKey as string] ?? '') === (button.dataset.filterValue ?? ''))
    }
    for (const group of bar?.querySelectorAll<HTMLElement>('[data-subtype-group]') ?? []) group.hidden = group.dataset.subtypeGroup !== filter.category
    const search = (filter.search ?? '').trim().toLowerCase()
    for (const row of (this.element as HTMLElement).querySelectorAll<HTMLElement>(`[data-filter-scope="${table}"] [data-filter-row]`)) {
      const data = row.dataset
      const visible =
        (!search || (data.fName ?? '').includes(search)) &&
        (!filter.stat || data.fStat === filter.stat) &&
        // Opposed takes in every Stat-Opposed check.
        (!filter.check || data.fCheck === filter.check || (filter.check === 'Opposed' && isOpposed(data.fCheck))) &&
        (!filter.category || data.fCategory === filter.category) &&
        (!filter.subtype || data.fSubtype === filter.subtype)
      row.hidden = !visible
    }
    for (const section of (this.element as HTMLElement).querySelectorAll<HTMLElement>(`[data-filter-scope="${table}"] [data-filter-section]`)) {
      const filtered = !!(search || filter.category || filter.subtype || filter.stat || filter.check)
      section.hidden = filtered && !section.querySelector('[data-filter-row]:not([hidden])')
    }
  }

  static async #onSetFilter(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const table = target.closest<HTMLElement>('[data-filter-table]')?.dataset.filterTable as string
    const key = target.dataset.filterKey as string
    const value = target.dataset.filterValue ?? ''
    const filter = this.#filter(table)
    filter[key] = filter[key] === value ? '' : value
    if (key === 'category') filter.subtype = ''
    this.applyFilters(table)
  }

  static async #onToggleExpand(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const row = target.closest<HTMLElement>('[data-expand-key]')
    const key = row?.dataset.expandKey
    if (!row || !key) return
    if (this.expanded.has(key)) this.expanded.delete(key)
    else this.expanded.add(key)
    row.classList.toggle('expanded', this.expanded.has(key))
  }

  static async #onRollStat(this: CrawlActorSheet, event: PointerEvent, target: HTMLElement) {
    const key = target.dataset.stat as keyof typeof STATS
    const actor = this.actor
    if (key === ('evade' as any)) {
      return rollCheck(actor, {
        label: game.i18n.localize('CRAWLSPACE.Stat.Evade'),
        kind: 'evade',
        modifiers: [{ label: game.i18n.localize('CRAWLSPACE.Stat.Evade'), value: Number(actor.system.evade.total) || 0 }, ...penaltyModifiers(actor)],
        fast: event.shiftKey,
      })
    }
    return rollCheck(actor, {
      label: game.i18n.format('CRAWLSPACE.Roll.StatCheck', { stat: STATS[key].label }),
      kind: 'check',
      modifiers: [{ label: STATS[key].label, value: actor.system.attributes[key].mod }, ...penaltyModifiers(actor)],
      sources: [STATS[key].code, STATS[key].label],
      fast: event.shiftKey,
    })
  }

  protected itemFrom(target: HTMLElement) {
    return this.actor.items.get(target.closest<HTMLElement>('[data-item-id]')?.dataset.itemId)
  }

  protected effectFrom(target: HTMLElement) {
    const row = target.closest<HTMLElement>('[data-effect-id]')
    if (!row) return null
    const item = row.dataset.itemId ? this.actor.items.get(row.dataset.itemId) : null
    return (item ?? this.actor).effects.get(row.dataset.effectId)
  }

  static async #onUseItem(this: CrawlActorSheet, event: PointerEvent, target: HTMLElement) {
    return this.itemFrom(target)?.use({ fast: event.shiftKey })
  }
  static async #onItemToChat(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    return this.itemFrom(target)?.toMessage()
  }
  static async #onEditItem(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    return this.itemFrom(target)?.sheet.render(true)
  }
  static async #onDeleteItem(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    return this.itemFrom(target)?.deleteDialog()
  }
  static async #onCreateItem(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const type = target.dataset.type ?? 'loot'
    const data: any = { name: game.i18n.format('DOCUMENT.New', { type: game.i18n.localize(`TYPES.Item.${type}`) }), type }
    if (target.dataset.slot) data.system = { slot: target.dataset.slot }
    if (target.dataset.category) data.system = { category: target.dataset.category }
    const [item] = await this.actor.createEmbeddedDocuments('Item', [data])
    item?.sheet.render(true)
  }
  static async #onToggleEquip(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const item = this.itemFrom(target)
    if (item) await item.update({ 'system.equipped': !item.system.equipped })
  }
  static async #onAdjustQuantity(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const item = this.itemFrom(target)
    if (!item) return
    const next = Math.max(0, (Number(item.system.quantity) || 0) + Number(target.dataset.delta ?? 1))
    await item.update({ 'system.quantity': next })
  }
  static async #onEditEffect(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    return this.effectFrom(target)?.sheet.render(true)
  }
  static async #onToggleEffect(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const effect = this.effectFrom(target)
    if (!effect) return
    if (effect.parent?.documentName !== 'Item') return effect.update({ disabled: !effect.disabled })
    // An item's effect is switched for this actor only (a flag), so the item's own setting stays as it is.
    const key = itemEffectKey(effect)
    const off = new Set<string>(this.actor.flags?.crawlspace?.offEffects ?? [])
    if (effect.disabled || off.has(key)) {
      off.delete(key)
      if (effect.disabled) await effect.update({ disabled: false })
    } else off.add(key)
    await this.actor.setFlag('crawlspace', 'offEffects', [...off])
  }
  static async #onDeleteEffect(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    return this.effectFrom(target)?.delete()
  }
  static async #onEscapeEffect(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const effect = this.effectFrom(target)
    if (effect) await escapeCondition(this.actor, effect)
  }
  static async #onStackEffect(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const effect = this.effectFrom(target)
    if (!effect) return
    const next = (Number(effect.system.stacks) || 1) + Number(target.dataset.delta ?? 1)
    if (next < 1) return effect.delete()
    return effect.update({ 'system.stacks': next })
  }
  static async #onCreateEffect(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const kind = target.dataset.kind ?? 'buff'
    const [effect] = await this.actor.createEmbeddedDocuments('ActiveEffect', [
      { name: game.i18n.localize(kind === 'debuff' ? 'CRAWLSPACE.Effect.NewDebuff' : 'CRAWLSPACE.Effect.NewBuff'), img: 'icons/svg/aura.svg', system: { conditionType: kind } },
    ])
    effect?.sheet.render(true)
  }
  static async #onAddDebuff(this: CrawlActorSheet, _event: PointerEvent, target: HTMLElement) {
    const select = this.element.querySelector('[data-debuff-select]') as HTMLSelectElement | null
    if (select?.value) await this.actor.addDebuff(select.value)
  }

  /** Enrich an HTML field for display. */
  protected enrich(htmlText: string) {
    return TextEditor().enrichHTML(htmlText ?? '', { relativeTo: this.actor, secrets: this.actor.isOwner, rollData: this.actor.getRollData() })
  }

  /** Open the popup editor for one row of an array field. */
  protected openRow(kind: RowKind, index: number) {
    return CrawlRowConfig.open(this.actor, kind, index)
  }

  /** Append a row to an array field and open it for editing. */
  protected async addRow(kind: RowKind, path: string, row: Record<string, unknown>) {
    const rows = [...(foundry.utils.getProperty(this.actor._source, path) ?? []), { id: foundry.utils.randomID(), ...row }]
    await this.actor.update({ [path]: rows })
    return this.openRow(kind, rows.length - 1)
  }

  protected async deleteRow(path: string, index: number) {
    const rows = [...(foundry.utils.getProperty(this.actor._source, path) ?? [])]
    rows.splice(index, 1)
    await this.actor.update({ [path]: rows })
  }

  /**
   * A stackable item (potion, ammo, material...) dropped from elsewhere, or added from the Compendium Browser, joins
   * a matching stack's quantity instead of becoming a second item (rules/item-stacking.ts). Drops on one actor run
   * one at a time so quick repeated adds see the stack the last one made.
   */
  async _onDropItem(event: DragEvent, item: any) {
    if (!this.actor.isOwner || !item || item.parent?.uuid === this.actor.uuid || !isStackableType(item.type)) return super._onDropItem(event, item)
    return queueStacking(this.actor, async () => {
      const items = this.actor.items.contents
      const { updates } = planStacking(items.map(stackItemOf), [stackItemOf(item)])
      if (!updates.length) return super._onDropItem(event, item)
      const target = items[updates[0].index]
      await target.update({ 'system.quantity': updates[0].quantity })
      return target
    })
  }

  /** An Item folder adds its physical items in one go, stacking repeats onto each other and onto what the actor has. */
  async _onDropFolder(event: DragEvent, folder: any) {
    if (!this.actor.isOwner || folder?.type !== 'Item') return super._onDropFolder(event, folder)
    const pack = folder.pack ? game.packs.get(folder.pack) : null
    const contents: any[] = (pack ? await pack.getDocuments({ folder: folder.id }) : folder.contents) ?? []
    const dropped = contents.filter((item) => [...PHYSICAL_TYPES, 'lootBox'].includes(item.type))
    if (!dropped.length) return null
    return queueStacking(this.actor, async () => {
      const items = this.actor.items.contents
      const plan = planStacking(items.map(stackItemOf), dropped.map(stackItemOf))
      if (plan.updates.length) await this.actor.updateEmbeddedDocuments('Item', plan.updates.map(({ index, quantity }) => ({ _id: items[index].id, 'system.quantity': quantity })))
      const data = plan.creates.map(({ index, quantity }) => {
        const item = dropped[index]
        const source = item.inCompendium ? game.items.fromCompendium(item, { clearFolder: true }) : item.toObject()
        delete source._id
        if (isStackableType(item.type)) foundry.utils.setProperty(source, 'system.quantity', quantity)
        return source
      })
      if (data.length) await this.actor.createEmbeddedDocuments('Item', data)
      return folder
    })
  }
}

/** The stacking view of an Item document: what rules/item-stacking.ts compares. */
const stackItemOf = (item: any): StackItem => ({
  type: item.type,
  name: item.name,
  system: item.system,
  source: (item.inCompendium ? item.uuid : item._stats?.compendiumSource) || undefined,
})

/** Each actor's stacking drops, run in order. */
const stackQueues = new Map<string, Promise<unknown>>()
function queueStacking<T>(actor: any, task: () => Promise<T>): Promise<T> {
  const run = (stackQueues.get(actor.uuid) ?? Promise.resolve()).catch(() => undefined).then(task)
  stackQueues.set(actor.uuid, run)
  void run.finally(() => stackQueues.get(actor.uuid) === run && stackQueues.delete(actor.uuid)).catch(() => undefined)
  return run
}

/** Tab icons from CrawlSpace's sheet (AlternateCharacterSheet.tsx), drawn inside a 24×24 stroke SVG. */
const TAB_ICONS: Record<string, string> = {
  character: '<circle cx="12" cy="7" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3"/>',
  actions: '<path d="m4 20 13-13 3-4-4 3L3 19m9-9 3 3M5 15l4 4"/>',
  inventory: '<path d="M5 8h14v13H5zM8 8V5h8v3M5 13h14M10 12v3h4v-3"/>',
  skills: '<path d="m4 20 13-13M15 4l1-3m4 8 3-1M5 5l1-3m3 8 3-1M16 16l1-3"/><path d="m5 15 4 4"/>',
  spells: '<path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z"/>',
  abilities: '<path d="m12 2 7 4v6c0 5-7 10-7 10S5 17 5 12V6zM8 12l3 3 5-6"/>',
  effects: '<path d="M9 2h6M10 2v7L4 19q-1 3 3 3h10q4 0 3-3L14 9V2M7 15h10"/>',
  biography: '<path d="M12 6C8 3 3 4 3 4v16s5-1 9 2c4-3 9-2 9-2V4s-5-1-9 2Zm0 0v16"/>',
  gameStats: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
}

const TRAIT_SECTIONS = ['immunities', 'vulnerabilities', 'resistances'] as const

/** Where each inventory section's search button opens the Compendium Browser (apps/compendium-browser.ts). */
const INVENTORY_BROWSE: Record<string, { tab: string; filter?: string }> = {
  weapon: { tab: 'items', filter: 'type:weapon' },
  equipment: { tab: 'items', filter: 'type:equipment' },
  consumable: { tab: 'items', filter: 'type:consumable,ammunition' },
  tattoo: { tab: 'items', filter: 'type:tattoo' },
  crafting: { tab: 'items', filter: 'type:material,craftingTable' },
  other: { tab: 'items', filter: 'type:loot' },
}

/** The window for an examine view: small for Crawler Examine, the party card's width for Party Examine. */
const examineSize = (role: string): { width: number; height: number | 'auto' } | null => (role === 'party' ? { width: 760, height: 720 } : role === 'crawler' ? { width: 460, height: 'auto' } : null)

export class CrawlerSheet extends CrawlActorSheet {
  static DEFAULT_OPTIONS: any = {
    classes: ['crawler'],
    position: { width: 1120, height: 720 },
    window: {
      controls: [{ icon: 'fa-solid fa-burst', label: 'CRAWLSPACE.Sheet.FillDamage', action: 'fillDamage', ownership: 'OWNER' }],
    },
    actions: {
      fillDamage: CrawlerSheet.#onFillDamage,
      slot: CrawlerSheet.#onHealthSlot,
      shield: CrawlerSheet.#onShieldSlot,
      shieldPrompt: CrawlerSheet.#onShieldPrompt,
      repairShield: CrawlerSheet.#onRepairShield,
      upkeep: CrawlerSheet.#onUpkeep,
      openKills: CrawlerSheet.#onOpenKills,
      resetGameStats: CrawlerSheet.#onResetGameStats,
      levelUp: CrawlerSheet.#onLevelUp,
      grindingHours: CrawlerSheet.#onGrindingHours,
      openEffects: CrawlerSheet.#onOpenEffects,
      addClub: CrawlerSheet.#onAddClub,
      removeClub: CrawlerSheet.#onRemoveClub,
      attackRoll: CrawlerSheet.#onAttackRoll,
      toggleAmmo: CrawlerSheet.#onToggleAmmo,
      loadAmmo: CrawlerSheet.#onLoadAmmo,
      attackDamage: CrawlerSheet.#onAttackDamage,
      handleExplosive: CrawlerSheet.#onHandleExplosive,
      addAttack: CrawlerSheet.#onAddAttack,
      editAttack: CrawlerSheet.#onEditAttack,
      deleteAttack: CrawlerSheet.#onDeleteAttack,
      attackToChat: CrawlerSheet.#onAttackToChat,
      addAction: CrawlerSheet.#onAddAction,
      editAction: CrawlerSheet.#onEditAction,
      deleteAction: CrawlerSheet.#onDeleteAction,
      useAction: CrawlerSheet.#onUseAction,
      actionToChat: CrawlerSheet.#onActionToChat,
      configureHotlist: CrawlerSheet.#onConfigureHotlist,
      configureActions: CrawlerSheet.#onConfigureActions,
      openBuildPack: CrawlerSheet.#onOpenBuildPack,
      openOwnedBuild: CrawlerSheet.#onOpenOwnedBuild,
      formAction: CrawlerSheet.#onFormAction,
      openPaperDoll: CrawlerSheet.#onOpenPaperDoll,
      openCrafting: CrawlerSheet.#onOpenCrafting,
      editLootBoxes: CrawlerSheet.#onEditLootBoxes,
      toggleValueSort: CrawlerSheet.#onToggleValueSort,
      popOutHotlist: CrawlerSheet.#onPopOutHotlist,
      castInherent: CrawlerSheet.#onCastInherent,
      openCompanion: CrawlerSheet.#onOpenCompanion,
      addCompanion: CrawlerSheet.#onAddCompanion,
      unlinkCompanion: CrawlerSheet.#onUnlinkCompanion,
    },
  }

  static PARTS = {
    sidebar: { template: 'systems/crawlspace/templates/actor/crawler-sidebar.hbs', scrollable: [''] },
    header: { template: 'systems/crawlspace/templates/actor/crawler-header.hbs' },
    tabs: { template: 'systems/crawlspace/templates/actor/crawler-tabs.hbs' },
    character: { template: 'systems/crawlspace/templates/actor/crawler-character.hbs', scrollable: [''] },
    actions: { template: 'systems/crawlspace/templates/actor/crawler-actions.hbs', scrollable: [''] },
    inventory: { template: 'systems/crawlspace/templates/actor/crawler-inventory.hbs', scrollable: [''] },
    skills: { template: 'systems/crawlspace/templates/actor/crawler-skills.hbs', scrollable: [''] },
    spells: { template: 'systems/crawlspace/templates/actor/crawler-spells.hbs', scrollable: [''] },
    abilities: { template: 'systems/crawlspace/templates/actor/crawler-abilities.hbs', scrollable: [''] },
    effects: { template: 'systems/crawlspace/templates/actor/effects.hbs', scrollable: [''] },
    biography: { template: 'systems/crawlspace/templates/actor/crawler-biography.hbs', scrollable: [''] },
    gameStats: { template: 'systems/crawlspace/templates/actor/crawler-game-stats.hbs', scrollable: [''] },
  }

  static TABS = {
    primary: {
      tabs: ['character', 'actions', 'inventory', 'skills', 'spells', 'abilities', 'effects', 'biography', 'gameStats'].map((id) => ({ id })),
      initial: 'character',
      labelPrefix: 'CRAWLSPACE.Tab',
    },
  }

  /** The Calculations drawer stays open across re-renders. */
  #calculationsOpen = false

  /**
   * Crawler Examine and Party Examine see one part, the examine view (actors/examine.ts), in a smaller window;
   * Observer and Owner see the whole sheet.
   */
  _initializeApplicationOptions(options: any) {
    options = super._initializeApplicationOptions(options)
    options.position = { ...options.position, ...examineSize(examineRoleOf(options.document)) }
    return options
  }

  /** The role the sheet was last drawn for: a change resizes the window to suit the other view. */
  #drawnRole = ''

  _configureRenderParts(options: any) {
    const parts = super._configureRenderParts(options)
    return examines(this.actor) ? { examine: { template: 'systems/crawlspace/templates/actor/crawler-examine.hbs', scrollable: [''] } } : parts
  }

  async _preparePartContext(partId: string, context: any, options: any) {
    context = await super._preparePartContext(partId, context, options)
    if (context.tabs?.[partId]) context.tab = context.tabs[partId]
    const actor = this.actor
    const system = actor.system
    const items = [...actor.items].sort((a: any, b: any) => (a.sort || 0) - (b.sort || 0))
    switch (partId) {
      case 'examine':
        Object.assign(context, examineContext(actor, examineRoleOf(actor)))
        break
      case 'sidebar': {
        context.companions = followersOf(actor).map((follower: any) => ({
          uuid: follower.uuid,
          name: follower.name,
          img: follower.img,
          kind: game.i18n.localize(`CRAWLSPACE.Companion.${followerKind(follower)}`),
          health: follower.system.health,
          raised: followerKind(follower) === 'raised',
        }))
        const evadeBuffs = system.evade.buff + (system.evade.bonus ?? 0)
        const drBuffs = system.dr.buff + (system.dr.bonus ?? 0)
        context.evadeTooltip = `DEX MOD (${system.attributes.dex.mod}) + ${game.i18n.localize('CRAWLSPACE.Stat.EvadeBuffs')} (${evadeBuffs}) = ${system.evade.total}`
        context.drTooltip = `${game.i18n.localize('CRAWLSPACE.Stat.ArmorBase')} (${system.dr.armorTotal}) + ${game.i18n.localize('CRAWLSPACE.Stat.ShieldDr')} (${system.shieldDr.value}) + ${game.i18n.localize('CRAWLSPACE.Stat.DrBuffs')} (${drBuffs}) = ${system.dr.total}`
        context.hasShield = system.shieldDr.max > 0
        context.shieldBroken = equippedShields(this.actor).some((item: any) => item.system.broken)
        context.traitSections = TRAIT_SECTIONS.map((key) => ({
          key,
          label: game.i18n.localize(`CRAWLSPACE.Sheet.${key}`),
          values: [...(system.traits[key] ?? [])].sort(),
        }))
        break
      }
      case 'header':
        // Left to right: 10% … 100%, like CrawlSpace's health bar.
        context.healthBoxes = [...system.health.slots].reverse()
        context.shieldBoxes = system.shield.slots.map((on: boolean, index: number) => ({ on, index })).filter((slot: any) => slot.on)
        // Condition Shield rules (e.g. Hot Stuff Aura): one box per slot left, beside the magical shield.
        context.conditionShieldBoxes = (this.actor.conditionShields?.() ?? []).flatMap((shield: any) =>
          Array.from({ length: shield.remaining }, () => ({
            perSlot: shield.perSlot,
            tooltip: game.i18n.format('CRAWLSPACE.Effect.ShieldBadge', { name: shield.effect.name, remaining: shield.remaining, perSlot: shield.perSlot }),
          })),
        )
        context.anyShield = context.shieldBoxes.length + context.conditionShieldBoxes.length > 0
        context.pendingStatPoints = pendingStatPoints(system.details.level, system.upkeep.allocatedThroughLevel)
        context.grinding = grindingBadge(this.actor)
        break
      case 'tabs': {
        for (const tab of Object.values(context.tabs ?? {}) as any[]) tab.svg = TAB_ICONS[tab.id] ?? ''
        const active = Object.values(context.tabs ?? {}).find((tab: any) => tab.active) as any
        context.activeTabLabel = active ? game.i18n.localize(active.label) : ''
        break
      }
      case 'character':
        context.clubs = system.clubs.map((value: string, index: number) => ({ value, index }))
        context.sponsors = Array.from({ length: Math.max(3, system.details.sponsors.length) }, (_, index) => ({
          index,
          number: index + 1,
          value: system.details.sponsors[index] ?? '',
        }))
        context.calculationsOpen = this.#calculationsOpen
        break
      case 'actions':
        context.hotbar = hotbarContext(actor)
        context.attacks = await this.#attackContext()
        context.actionGroups = await this.#actionContext()
        break
      case 'skills':
        context.filterStats = STAT_CODES
        context.filterChecks = CHECK_FILTERS
        context.skills = await Promise.all(items.filter((i: any) => i.type === 'skill').map((i: any) => this.itemRow(i)))
        break
      case 'spells':
        context.filterStats = STAT_CODES
        context.filterChecks = CHECK_FILTERS
        context.spells = await Promise.all(items.filter((i: any) => i.type === 'spell' && i.system.usage !== 'inherent').map((i: any) => this.itemRow(i)))
        context.inherent = await this.#inherentContext()
        break
      case 'inventory': {
        const filter = this.filters.get('inventory') ?? {}
        context.categories = INVENTORY_CATEGORIES.map((category) => ({
          id: category.id,
          label: game.i18n.localize(`CRAWLSPACE.Filter.${category.id}`),
          subtypes: category.subtypes.map((subtype) => ({ id: subtype, label: subtypeLabel(category.id, subtype) })),
        }))
        // Determine Value 1: the inventory can be sorted by gold value, most valuable first (the value stays hidden).
        context.potionCounter = potionCounterContext(actor)
        context.valueSort = valuePerk(actor, 'sort')
        context.valueSorted = context.valueSort && !!actor.getFlag('crawlspace', 'sortByValue')
        const order = (list: any[]) => (context.valueSorted ? sortByValue(list) : list)
        context.inventorySections = await Promise.all(
          INVENTORY_CATEGORIES.map(async (category) => ({
            ...category,
            label: game.i18n.localize(`CRAWLSPACE.Filter.${category.id}`),
            createType: category.types[0],
            browse: INVENTORY_BROWSE[category.id],
            items: await Promise.all(
              order(items.filter((i: any) => category.types.includes(i.type))).map(async (i: any) => ({ ...(await this.itemRow(i)), category: category.id, subtype: inventorySubtype(i) })),
            ),
          })),
        )
        context.inventoryCount = items.filter((i: any) => INVENTORY_TYPES.includes(i.type)).length
        context.filterCategory = filter.category ?? ''
        context.gold = system.details.gold
        const boxes = items.filter((i: any) => i.type === 'lootBox')
        context.lootBoxes = {
          count: boxes.reduce((sum: number, box: any) => sum + Math.max(0, Number(box.system.quantity) || 0), 0),
          names: boxes.map((box: any) => `${box.name}${Number(box.system.quantity) > 1 ? ` ×${box.system.quantity}` : ''}`).join(', '),
        }
        break
      }
      // Achievements are listed on the Biography tab, the rest on Abilities.
      case 'abilities':
        context.featureSections = (await this.#featureSections(items)).filter((section) => section.key !== 'achievement')
        context.forms = await formsContext(this.actor, (item: any) => this.itemRow(item))
        break
      case 'gameStats':
        context.gameStats = statsContext(actor)
        break
      case 'biography':
        context.achievementSection = (await this.#featureSections(items)).find((section) => section.key === 'achievement')
        context.enriched = {
          biography: await this.enrich(system.biography),
          notes: await this.enrich(system.notes),
          pastTrauma: await this.enrich(system.journal.pastTrauma),
          looseEnds: await this.enrich(system.journal.looseEnds),
          regrets: await this.enrich(system.journal.regrets),
        }
        break
    }
    return context
  }

  async #attackContext() {
    const actor = this.actor
    const saved: any[] = actor.system.attacks ?? []
    return Promise.all(
      attackRows(actor).map(async (row) => {
        const index = saved.findIndex((entry) => entry.id === row.id)
        const key = `attack:${row.id}`
        return {
          ...attackView(actor, row),
          saved: index >= 0,
          expanded: this.expanded.has(key),
          expandKey: key,
          notes: await this.enrich(row.notes ?? ''),
          ammo: this.#ammoContext(row),
          handle: this.#handleContext(row),
        }
      }),
    )
  }

  /** A bomb's Handle button: its handling skill check (documents/item.ts handle). */
  #handleContext(row: any) {
    const bomb = row.sourceId ? this.actor.items.get(row.sourceId) : null
    if (!isExplosive(bomb)) return null
    const skill = bomb.handlingSkill()?.name ?? handlingSkillNames(bomb)[0]
    return { hint: game.i18n.format('CRAWLSPACE.Explosive.HandleHint', { skill }) }
  }

  /** A weapon that takes ammunition: what is loaded, and the ammunition it can load instead (like PF2e's). */
  #ammoContext(row: any) {
    const actor = this.actor
    const weapon = row.sourceId ? actor.items.get(row.sourceId) : null
    const takes = weapon?.type === 'weapon' ? String(weapon.system.ammunition ?? '').trim() : ''
    if (!takes && !row.ammunitionId) return null
    const loaded = rowAmmunition(actor, row)
    const entry = (item: any) => ({
      id: item.id,
      name: item.name,
      img: item.img,
      quantity: Number(item.system.quantity) || 0,
      special: item.type === 'ammunition' && !!item.system.special,
      infinite: isInfiniteAmmo(item),
      loaded: item.id === loaded?.id,
    })
    const choices = compatibleAmmo(weapon, [...actor.items])
    if (loaded && !choices.some((item: any) => item.id === loaded.id)) choices.unshift(loaded)
    return { takes, loaded: loaded ? entry(loaded) : null, choices: choices.map(entry) }
  }

  async #actionContext() {
    const actor = this.actor
    const rows = await Promise.all(
      actionRowsOf(actor).map(async (action: any) => {
        const source = action.sourceId ? actor.items.get(action.sourceId) : null
        const key = `action:${action.id}`
        return {
          ...actionView(actor, action),
          expanded: this.expanded.has(key),
          expandKey: key,
          notesHtml: await this.enrich(action.notes || source?.system?.description || ''),
        }
      }),
    )
    return actionGroups(rows)
  }

  /**
   * The abilities tab, laid out like a feats list: Race, Class, Backgrounds and Other Abilities (Achievements go on the
   * Biography tab).
   * Abilities a race or class granted sit under it; a detriment and a background's stage get a badge.
   */
  async #featureSections(items: any[]) {
    const t = (key: string) => game.i18n.localize(`CRAWLSPACE.${key}`)
    const row = async (item: any, children: any[] = []) => {
      const base: any = await this.itemRow(item)
      if (item.type === 'background') {
        const stage = String(item.system.stage ?? '')
        base.badge = stage.slice(0, 2).toUpperCase()
        base.badgeHint = t(`Crawler.${stage.charAt(0).toUpperCase()}${stage.slice(1)}`)
      } else if (item.flags?.crawlspace?.detriment || /detriment/i.test(String(item.system.notes ?? ''))) {
        base.badge = '−'
        base.badgeClass = 'detriment'
        base.badgeHint = t('Build.Detriment')
      }
      // An achievement shows its reward beside its name: the Reward text, then the items it gives.
      if (item.type === 'achievement') {
        const text = String(item.system.reward ?? '').trim()
        const links = (item.system.rewards ?? []).map((reward: any) => ({ name: reward.name, img: reward.img, uuid: reward.uuid, times: Number(reward.quantity) > 1 ? ` ×${Number(reward.quantity)}` : '' }))
        if (text || links.length) base.reward = { text, links }
      }
      base.children = children
      return base
    }
    // What an adopted form gave is listed under its rule in the Forms section.
    const abilities = items.filter((item: any) => item.type === 'ability' && !item.flags?.crawlspace?.adoptedBy)
    const claimed = new Set<string>()
    const build = async (type: 'race' | 'class', category: string) => {
      const owners = items.filter((item: any) => item.type === type)
      const rows: any[] = []
      for (const owner of owners) {
        const granted = abilities.filter((ability: any) => ability.flags?.crawlspace?.grantedBy === owner.name)
        granted.forEach((ability: any) => claimed.add(ability.id))
        rows.push(await row(owner, await Promise.all(granted.map((ability: any) => row(ability)))))
      }
      const loose = abilities.filter((ability: any) => !claimed.has(ability.id) && ability.system.category === category)
      loose.forEach((ability: any) => claimed.add(ability.id))
      rows.push(...(await Promise.all(loose.map((ability: any) => row(ability)))))
      return rows
    }
    const race = await build('race', 'racial')
    const cls = await build('class', 'class')
    const stages = ['childhood', 'adolescence', 'career', 'hobby']
    const backgrounds = items
      .filter((item: any) => item.type === 'background')
      .sort((a: any, b: any) => stages.indexOf(a.system.stage) - stages.indexOf(b.system.stage))
    return [
      { key: 'race', label: t('Feature.Race'), rows: race, browse: { kind: 'race' }, create: { type: 'ability', category: 'racial' } },
      { key: 'class', label: t('Feature.Class'), rows: cls, browse: { kind: 'class' }, create: { type: 'ability', category: 'class' } },
      { key: 'background', label: t('Feature.Backgrounds'), rows: await Promise.all(backgrounds.map((item: any) => row(item))), browse: { kind: 'background' }, create: { type: 'background' } },
      { key: 'other', label: t('Feature.Other'), rows: await Promise.all(abilities.filter((ability: any) => !claimed.has(ability.id)).map((ability: any) => row(ability))), browser: { tab: 'abilities', filter: 'type:ability' }, create: { type: 'ability', category: 'other' } },
      { key: 'achievement', label: t('Feature.Achievements'), rows: await Promise.all(items.filter((item: any) => item.type === 'achievement').map((item: any) => row(item))), browser: { tab: 'achievements' }, create: { type: 'achievement' } },
    ]
  }

  async #inherentContext() {
    const rows = await inherentSpellRows(this.actor)
    return Promise.all(
      rows.map(async (row) => {
        const key = `inherent:${row.key}`
        const item = row.itemId ? this.actor.items.get(row.itemId) : null
        return {
          ...row,
          expanded: this.expanded.has(key),
          expandKey: key,
          details: item ? await this.enrich(item.system.description ?? '') : '',
          sourceLabel: row.source ? game.i18n.format('CRAWLSPACE.Spell.GrantedBy', { source: row.source }) : '',
          running: cooldownState(this.actor, row.itemId ? `item:${row.itemId}` : row.key),
        }
      }),
    )
  }

  async _onRender(context: any, options: any) {
    await super._onRender(context, options)
    // A role that changed while the sheet was open leaves the other view's parts behind: they go.
    const examining = examines(this.actor)
    const role = examineRoleOf(this.actor)
    if (this.#drawnRole && this.#drawnRole !== role) this.setPosition(examineSize(role) ?? { width: CrawlerSheet.DEFAULT_OPTIONS.position.width, height: CrawlerSheet.DEFAULT_OPTIONS.position.height })
    this.#drawnRole = role
    this.element.classList.toggle('examining', examining)
    for (const part of this.element.querySelectorAll('[data-application-part]')) if (((part as HTMLElement).dataset.applicationPart === 'examine') !== examining) part.remove()
    if (examining) return
    activateHotbar(this.element, this.actor)
    this.element.querySelector('details.char-calculations')?.addEventListener('toggle', (event: Event) => {
      this.#calculationsOpen = (event.currentTarget as HTMLDetailsElement).open
    })
  }

  /** Keep the nav title in step with the selected tab without a re-render. */
  changeTab(tab: string, group: string, options?: any) {
    super.changeTab(tab, group, options)
    const title = this.element?.querySelector('.crawl-tab-title')
    const button = this.element?.querySelector(`.crawl-tab-icons [data-tab="${tab}"]`) as HTMLElement | null
    if (title && button?.dataset.label) title.textContent = button.dataset.label
  }

  /** Clubs and sponsors post as `system.clubs.0`…; turn them back into arrays. */
  _processFormData(event: any, form: any, formData: any) {
    const data = super._processFormData(event, form, formData)
    for (const path of ['system.clubs', 'system.details.sponsors']) {
      const value = foundry.utils.getProperty(data, path)
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const current = [...(foundry.utils.getProperty(this.actor._source, path) ?? [])]
      for (const [index, entry] of Object.entries(value)) current[Number(index)] = entry
      foundry.utils.setProperty(data, path, current)
    }
    return data
  }

  // ---- Attacks ----

  #attackFrom(target: HTMLElement) {
    const id = target.closest<HTMLElement>('[data-attack-id]')?.dataset.attackId
    return id ? findAttackRow(this.actor, id) : null
  }

  /** Open or close a weapon's ammunition list. */
  static #onToggleAmmo(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const picker = target.closest<HTMLElement>('.ammo-picker')
    const open = !picker?.classList.contains('open')
    for (const other of this.element.querySelectorAll('.ammo-picker.open')) other.classList.remove('open')
    picker?.classList.toggle('open', open)
  }

  /** Load the picked ammunition: into the row when its settings name one, else into the weapon. */
  static async #onLoadAmmo(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const row = this.#attackFrom(target)
    const id = target.dataset.ammoId ?? ''
    if (!row || !this.isEditable) return
    const saved = this.actor.system.toObject().attacks ?? []
    const index = saved.findIndex((entry: any) => entry.id === row.id)
    if (index >= 0 && saved[index].ammunitionId) {
      saved[index].ammunitionId = id
      return this.actor.update({ 'system.attacks': saved })
    }
    const weapon = row.sourceId ? this.actor.items.get(row.sourceId) : null
    if (weapon) return weapon.update({ 'system.loadedAmmo': id })
  }

  static async #onAttackRoll(this: CrawlerSheet, event: PointerEvent, target: HTMLElement) {
    const row = this.#attackFrom(target)
    if (row) return attackWithRow(this.actor, row, { fast: event.shiftKey })
  }

  static async #onHandleExplosive(this: CrawlerSheet, event: PointerEvent, target: HTMLElement) {
    const row = this.#attackFrom(target)
    return row?.sourceId ? this.actor.items.get(row.sourceId)?.handle({ fast: event.shiftKey }) : null
  }

  static async #onAttackDamage(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const row = this.#attackFrom(target)
    if (row) return damageWithRow(this.actor, row, (target.dataset.tier as any) ?? 'normal')
  }

  static async #onAddAttack(this: CrawlerSheet) {
    return this.addRow('attack', 'system.attacks', { name: game.i18n.localize('CRAWLSPACE.Attack.New') })
  }

  /** Automatic rows (equipped weapons, attack skills, Unarmed) become saved rows the first time they are edited. */
  static async #onEditAttack(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const row = this.#attackFrom(target)
    if (!row) return
    const saved = this.actor._source.system.attacks ?? []
    const index = saved.findIndex((entry: any) => entry.id === row.id)
    if (index >= 0) return this.openRow('attack', index)
    const materialised = row.id === UNARMED_ID ? { ...unarmedRow(), id: UNARMED_ID } : { ...row, id: foundry.utils.randomID() }
    // The row keeps its place in the table under its new id.
    const order = (this.actor.flags?.crawlspace?.rowOrder?.attacks ?? []).map((id: string) => (id === row.id ? materialised.id : id))
    await this.actor.update({ 'system.attacks': [...saved, materialised], 'flags.crawlspace.rowOrder.attacks': order })
    return this.openRow('attack', saved.length)
  }

  static async #onDeleteAttack(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const row = this.#attackFrom(target)
    const index = (this.actor._source.system.attacks ?? []).findIndex((entry: any) => entry.id === row?.id)
    if (index >= 0) return this.deleteRow('system.attacks', index)
  }

  static async #onAttackToChat(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const row = this.#attackFrom(target)
    if (!row) return
    const source = row.sourceId ? this.actor.items.get(row.sourceId) : null
    if (source && !row.notes) return source.toMessage()
    const attack = resolveAttack(this.actor, row)
    const content = `<h3>${foundry.utils.escapeHTML(row.name)}</h3><p>${game.i18n.localize('CRAWLSPACE.Attack.ToHit')} ${Handlebars.helpers.crawlSigned(attack.toHit)} · ${displayFormula(this.actor, attack.damage.formula)} ${attack.damage.types.join(', ')}</p>${row.notes ?? ''}`
    return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: this.actor }), content })
  }

  // ---- Actions and interrupt actions ----

  #actionIndex(target: HTMLElement) {
    return Number(target.closest<HTMLElement>('[data-action-index]')?.dataset.actionIndex)
  }

  /** The row clicked: a saved one by index, or one the hotlist adds by id. */
  #actionRow(target: HTMLElement) {
    const id = target.closest<HTMLElement>('[data-action-row]')?.dataset.actionRow
    return actionRowsOf(this.actor).find((row: any) => row.id === id) ?? null
  }

  /** The hotlist in its own small window, usable with the sheet closed. */
  static #onPopOutHotlist(this: CrawlerSheet) {
    return HotlistWindow.open(this.actor)
  }

  static #onOpenPaperDoll(this: CrawlerSheet) {
    return PaperDollApp.open(this.actor)
  }

  /** Sort the inventory by gold value, or back to the hand-made order. */
  static async #onToggleValueSort(this: CrawlerSheet) {
    await this.actor.setFlag('crawlspace', 'sortByValue', !this.actor.getFlag('crawlspace', 'sortByValue'))
  }

  static #onOpenCrafting(this: CrawlerSheet) {
    return CraftingApp.open(this.actor)
  }

  /** The GM's list of this crawler's loot boxes, to edit a sealed one before it is opened (apps/sealed-boxes.ts). */
  static #onEditLootBoxes(this: CrawlerSheet) {
    return editLootBoxes(this.actor)
  }

  static #onConfigureHotlist(this: CrawlerSheet) {
    return HotlistConfig.open(this.actor)
  }

  static #onConfigureActions(this: CrawlerSheet) {
    return ActionsConfig.open(this.actor)
  }

  static async #onAddAction(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const kind = target.dataset.kind ?? 'action'
    return this.addRow('action', 'system.sheetActions', { kind, name: game.i18n.localize(`CRAWLSPACE.Actions.new${kind === 'interrupt' ? 'Interrupt' : 'Action'}`) })
  }

  static async #onEditAction(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    return this.openRow('action', this.#actionIndex(target))
  }

  static async #onDeleteAction(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    return this.deleteRow('system.sheetActions', this.#actionIndex(target))
  }

  /** Use an action: its item, its behavior (check, Evade, hotlist item, move), its skill, its formula, or post it. */
  static async #onUseAction(this: CrawlerSheet, event: PointerEvent, target: HTMLElement) {
    const action = this.#actionRow(target)
    if (action) return runAction(this.actor, action, { fast: event.shiftKey })
  }

  static async #onActionToChat(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const action = this.#actionRow(target)
    if (!action) return
    const source = action.sourceId ? this.actor.items.get(action.sourceId) : null
    return source && !action.notes ? source.toMessage() : postAction(this.actor, action)
  }

  // ---- Inherent spells ----

  static async #onCastInherent(this: CrawlerSheet, event: PointerEvent, target: HTMLElement) {
    const row = target.closest<HTMLElement>('[data-inherent-name]')
    if (!row) return
    return castInherent(this.actor, row.dataset.inherentName as string, Number(row.dataset.inherentRank) || 1, {
      fast: event.shiftKey,
      key: row.dataset.inherentKey,
      toChat: target.dataset.chat === 'true',
    })
  }

  // ---- Sidebar ----

  /** The shield badge's +: mend the equipped shields and restore their DR. */
  static async #onRepairShield(this: CrawlerSheet) {
    if (this.actor.system.shieldDr.max) await repairShields(this.actor)
  }

  /** Fill skill and spell damage the CrawlSpace backup left out, from the compendium entries with the same name. */
  static async #onFillDamage(this: CrawlerSheet) {
    const count = await fillActorDamage(this.actor)
    ui.notifications.info(game.i18n.format('CRAWLSPACE.Sheet.FillDamageDone', { count }))
  }

  static async #onLevelUp(this: CrawlerSheet) {
    // Through upkeep, so a player's goes to the GM and the "Automate upkeep" setting applies.
    return upkeepAction([this.actor.uuid], 'level')
  }

  static async #onGrindingHours(this: CrawlerSheet) {
    return openGrindingHours(this.actor)
  }

  static async #onOpenEffects(this: CrawlerSheet) {
    this.changeTab('effects', 'primary')
  }

  static async #onAddClub(this: CrawlerSheet) {
    await this.actor.update({ 'system.clubs': [...this.actor._source.system.clubs, ''] })
  }

  static async #onRemoveClub(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const clubs = [...this.actor._source.system.clubs]
    clubs.splice(Number(target.dataset.index), 1)
    await this.actor.update({ 'system.clubs': clubs })
  }

  /** CrawlSpace's Shield popup: set how many shield slots the crawler has (each worth CON mod). */
  static async #onShieldPrompt(this: CrawlerSheet) {
    const current = this.actor.system.shield.slots.filter(Boolean).length
    const label = game.i18n.format('CRAWLSPACE.Sheet.ShieldSlots', { value: this.actor.system.shield.value })
    const count = await foundry.applications.api.DialogV2.prompt({
      window: { title: game.i18n.localize('CRAWLSPACE.Section.Shield') },
      content: `<label class="crawl-dialog-field"><span>${label}</span><input type="number" name="slots" min="0" max="20" value="${current}" autofocus></label>`,
      ok: {
        label: game.i18n.localize('CRAWLSPACE.Sheet.Apply'),
        callback: (_event: Event, button: any) => Number(button.form.elements.slots.value) || 0,
      },
      rejectClose: false,
    })
    if (count === null || count === undefined) return
    await this.actor.update({ 'system.shield.slots': Array.from({ length: Math.clamp(count, 0, 20) }, () => true) })
  }

  /** Clicking a health slot sets health to that slot (CrawlSpace's slot click); clicking the top filled slot empties it. */
  static async #onHealthSlot(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const percentage = Number(target.dataset.percentage)
    const current = this.actor.system.health.value
    const next = current > percentage && current <= percentage + 10 ? percentage : percentage + 10
    await this.actor.update({ 'system.health.value': next })
  }

  static async #onShieldSlot(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const slots = [...this.actor.system.shield.slots]
    const index = Number(target.dataset.index)
    if (target.dataset.mode === 'add') slots.push(true)
    else if (target.dataset.mode === 'clear') slots.length = 0
    else slots[index] = !slots[index]
    await this.actor.update({ 'system.shield.slots': slots })
  }

  static async #onUpkeep(this: CrawlerSheet) {
    return openUpkeep(this.actor)
  }

  /** GM: start this crawler's gameplay stats over (effects/game-stats.ts). */
  static async #onResetGameStats(this: CrawlerSheet) {
    return confirmResetStats(this.actor)
  }

  static #onOpenKills(this: CrawlerSheet) {
    return KillsApp.open(this.actor)
  }


  static #onOpenCompanion(this: CrawlerSheet, _event: Event, target: HTMLElement) {
    fromUuidSync(target.closest<HTMLElement>('[data-uuid]')?.dataset.uuid ?? '')?.sheet.render(true)
  }

  static #onAddCompanion(this: CrawlerSheet, _event: Event, target: HTMLElement) {
    return createFollower(this.actor, (target.dataset.kind as 'pet' | 'mount' | 'minion') ?? 'pet')
  }

  static async #onUnlinkCompanion(this: CrawlerSheet, _event: Event, target: HTMLElement) {
    const companion = fromUuidSync(target.closest<HTMLElement>('[data-uuid]')?.dataset.uuid ?? '')
    if (companion) await unlinkFollower(companion)
    this.render()
  }

  /** A deity from the lore compendium (or dropped onto the Deity field) names the crawler's deity. */
  async _onDropDocument(event: DragEvent, document: any) {
    if (document?.documentName === 'JournalEntry') {
      const onField = (event.target as HTMLElement)?.closest?.('[data-deity-drop]')
      if (onField || document.flags?.crawlspace?.contentType === 'deity') return this.actor.update({ 'system.details.deity': document.name })
      return null
    }
    return super._onDropDocument(event, document)
  }

  /** The Forms section's buttons: choose a form, change back, learn or forget one. */
  static #onFormAction(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    const key = target.closest<HTMLElement>('[data-form-key]')?.dataset.formKey ?? ''
    switch (target.dataset.op) {
      case 'choose':
        return chooseForm(this.actor, key)
      case 'end':
        return endForm(this.actor, key)
      case 'learn':
        return learnFromTargets(this.actor, key)
      case 'add':
        return pickForLibrary(this.actor, key)
      case 'forget':
        return forgetForm(this.actor, key, target.dataset.name ?? '')
    }
  }

  /** The Deity field's lore compendium. Race, class and backgrounds open the Compendium Browser (data-browse). */
  static #onOpenBuildPack(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    return openBuildPacks(target.dataset.kind as any, target.dataset.stage)
  }

  /** The crawler's own race or class, opened. */
  static #onOpenOwnedBuild(this: CrawlerSheet, _event: PointerEvent, target: HTMLElement) {
    this.actor.items.find((item: any) => item.type === target.dataset.kind)?.sheet?.render(true)
  }

  /** Attack and action rows drag as their own data, for the hotbar; item rows drag as items. */
  async _onDragStart(event: DragEvent) {
    const target = event.currentTarget as HTMLElement
    const attackId = target.dataset.attackId
    const actionId = target.dataset.actionRow
    if (attackId || actionId) {
      const row = attackId ? findAttackRow(this.actor, attackId) : actionRowsOf(this.actor).find((entry: any) => entry.id === actionId)
      if (!row) return
      const source = row.sourceId ? this.actor.items.get(row.sourceId) : null
      const data = { type: attackId ? 'CrawlAttack' : 'CrawlAction', actorUuid: this.actor.uuid, id: row.id, name: row.name, img: row.img || source?.img || '' }
      return event.dataTransfer?.setData('text/plain', JSON.stringify(data))
    }
    return super._onDragStart(event)
  }

  /** Attack and action rows dragged within the sheet reorder their table (an action can also change tables). */
  async _onDrop(event: DragEvent) {
    const data: any = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    if ((data?.type === 'CrawlAttack' || data?.type === 'CrawlAction') && data.actorUuid === this.actor.uuid) {
      if (!this.isEditable) return
      return data.type === 'CrawlAttack' ? this.#dropAttackRow(event, data.id) : this.#dropActionRow(event, data.id)
    }
    return super._onDrop(event)
  }

  async #dropAttackRow(event: DragEvent, id: string) {
    const targetId = (event.target as HTMLElement)?.closest?.<HTMLElement>('[data-attack-id]')?.dataset.attackId
    if (!targetId || targetId === id) return
    const ids = attackRows(this.actor).map((row) => row.id)
    return this.actor.setFlag('crawlspace', 'rowOrder.attacks', moveInOrder(ids, id, targetId))
  }

  async #dropActionRow(event: DragEvent, id: string) {
    const target = event.target as HTMLElement
    const table = target?.closest?.<HTMLElement>('[data-action-drop]')
    if (!table) return
    const rows = actionRowsOf(this.actor)
    const row = rows.find((entry: any) => entry.id === id)
    if (!row) return
    const kind = table.dataset.actionDrop as 'action' | 'interrupt'
    const targetId = target.closest<HTMLElement>('[data-action-row]')?.dataset.actionRow
    const ids = rows.map((entry: any) => entry.id)
    // Onto the other table: a saved row changes tables (rows the hotlist adds stay where they are).
    const update: Record<string, unknown> = {}
    if (row.kind !== kind) {
      if (row.auto) return
      const saved = foundry.utils.deepClone(this.actor._source.system.sheetActions ?? [])
      const entry = saved.find((action: any) => action.id === id)
      if (entry) entry.kind = kind
      update['system.sheetActions'] = saved
    }
    let order = ids
    if (targetId && targetId !== id) order = moveInOrder(ids, id, targetId)
    else if (row.kind !== kind) order = [...ids.filter((other: string) => other !== id), id]
    update['flags.crawlspace.rowOrder.actions'] = order
    return this.actor.update(update)
  }

  /** Drop a pet, mount, vehicle or minion onto the crawler to make it theirs. */
  async _onDropActor(_event: DragEvent, actor: any) {
    if (!['companion', 'minion'].includes(actor.type)) return
    await linkFollower(actor, this.actor)
    this.render()
  }

  /**
   * Drops: onto the hotlist puts the item in its first empty slot; onto an actions table adds an action row; onto the Attacks table adds an attack
   * row for it. Anything else is the normal item drop.
   */
  async _onDropItem(event: DragEvent, item: any) {
    const target = event.target as HTMLElement
    const owned = item.parent === this.actor
    if (target?.closest?.('[data-hotlist]')) return addToHotlist(this.actor, item)
    // A race or class brings its abilities; a background fills its stage.
    if (!owned && (item.type === 'race' || item.type === 'class')) return applyBuildItem(this.actor, item)
    if (!owned && item.type === 'background') return applyBackground(this.actor, item)
    // A table upgrade dropped on a crawler with a table it fits goes on that table instead of into the inventory.
    if (!owned && upgradeableTables(this.actor, item).length) return applyTableUpgrade(this.actor, item)
    const actionTable = target?.closest?.('[data-action-drop]') as HTMLElement | null
    if (actionTable && (owned || item.type === 'action')) return addActionRow(this.actor, item, actionTable.dataset.actionDrop as 'action' | 'interrupt')
    // Pack actions only go on the actions tables.
    if (item.type === 'action') return addActionRow(this.actor, item, item.system.kind)
    if (owned && target?.closest?.('[data-attack-drop]')) {
      const saved = this.actor._source.system.attacks ?? []
      return this.actor.update({ 'system.attacks': [...saved, { id: foundry.utils.randomID(), name: item.name, img: item.img, sourceId: item.id }] })
    }
    return super._onDropItem(event, item)
  }
}

/**
 * A mob's stat budget (mobRules.ts getMobDerived): level × 3 points, or the boss tier's points per level, spread over
 * its five stats on top of their base (1 each for mobs, 5 for bosses and deities). Published stat blocks that only
 * give modifiers have no budget to show.
 */
export function mobStatBudget(actor: any) {
  const attributes = actor._source.system.attributes ?? {}
  const values = Object.values(attributes).map((attribute: any) => attribute?.value)
  if (actor.type === 'companion' || values.every((value) => value === null || value === undefined)) return null
  return statBudget(actor.system.kind, Number(actor.system.statPoints) || 0, values as (number | null)[])
}

export class MobSheet extends CrawlActorSheet {
  static DEFAULT_OPTIONS: any = {
    classes: ['mob', 'pf-actor'],
    position: { width: 760, height: 760 },
    actions: {
      mobAttack: MobSheet.#onMobAttack,
      mobDamage: MobSheet.#onMobDamage,
      addAttack: MobSheet.#onAddAttack,
      editAttack: MobSheet.#onEditAttack,
      animateAttack: MobSheet.#onAnimateAttack,
      deleteAttack: MobSheet.#onDeleteAttack,
      addAbility: MobSheet.#onAddAbility,
      editAbility: MobSheet.#onEditAbility,
      deleteAbility: MobSheet.#onDeleteAbility,
      abilityToChat: MobSheet.#onAbilityToChat,
      slotLost: MobSheet.#onSlot,
      endMinion: MobSheet.#onEndMinion,
      openMaster: MobSheet.#onOpenMaster,
      clearMaster: MobSheet.#onClearMaster,
      ramVehicle: MobSheet.#onRamVehicle,
      sampleVehicle: MobSheet.#onSampleVehicle,
      commandFollower: MobSheet.#onCommandFollower,
      tameFollower: MobSheet.#onTameFollower,
      assignPetStats: MobSheet.#onAssignPetStats,
      addFollowerSkill: MobSheet.#onAddFollowerSkill,
      regeneratePet: MobSheet.#onRegeneratePet,
      followerEvade: MobSheet.#onFollowerEvade,
      resetGameStats: MobSheet.#onResetGameStats,
    },
  }

  static PARTS = {
    sidebar: { template: 'systems/crawlspace/templates/actor/mob-sidebar.hbs', scrollable: [''] },
    header: { template: 'systems/crawlspace/templates/actor/mob-header.hbs' },
    tabs: { template: 'systems/crawlspace/templates/sheets/pf-tabs.hbs' },
    main: { template: 'systems/crawlspace/templates/actor/mob-main.hbs', scrollable: [''] },
    effects: { template: 'systems/crawlspace/templates/actor/effects.hbs', scrollable: [''] },
    notes: { template: 'systems/crawlspace/templates/actor/mob-description.hbs', scrollable: [''] },
  }

  static TABS = {
    primary: {
      tabs: [{ id: 'main' }, { id: 'effects' }, { id: 'notes' }],
      initial: 'main',
      labelPrefix: 'CRAWLSPACE.Tab',
    },
  }

  async _preparePartContext(partId: string, context: any, options: any) {
    context = await super._preparePartContext(partId, context, options)
    if (context.tabs?.[partId]) context.tab = context.tabs[partId]
    const actor = this.actor
    const system = actor.system
    switch (partId) {
      case 'tabs':
        context.tabList = Object.values(context.tabs ?? {})
        break
      case 'sidebar':
        context.slots = Array.from({ length: system.health.max }, (_, index) => ({ index, filled: index < system.health.value }))
        context.traitSections = TRAIT_SECTIONS.map((key) => ({ key, label: game.i18n.localize(`CRAWLSPACE.Sheet.${key}`), values: [...(system.traits?.[key] ?? [])].sort() }))
        break
      case 'header':
        context.statBudget = mobStatBudget(actor)
        context.kindChoices =
          actor.type === 'companion'
            ? { pet: 'CRAWLSPACE.Companion.pet', mount: 'CRAWLSPACE.Companion.mount', vehicle: 'CRAWLSPACE.Companion.vehicle' }
            : { mob: 'CRAWLSPACE.Mob.KindMob', boss: 'CRAWLSPACE.Mob.KindBoss', feralGod: 'CRAWLSPACE.Mob.KindFeralGod', god: 'CRAWLSPACE.Mob.KindGod' }
        context.isDeity = isDeity(system.kind)
        context.bossLike = isBossLike(system.kind)
        // Bosses, deities and Elites act once per crawler in the party.
        context.actionsPerRound = actor.type === 'companion' ? system.actionsPerRound : mobActionsPerRound(system, mobCrawlerCount(actor))
        if (actor.type === 'companion' && system.kind !== 'vehicle')
          context.petHeader = {
            pet: system.kind === 'pet',
            attitudeChoices: Object.fromEntries(ATTITUDES.map((key) => [key, `CRAWLSPACE.Pet.Attitude.${key}`])),
            statButton: petStatButton(system.level, system.pet?.allocatedThrough, system.floor),
            canRegenerate: system.kind === 'pet' && system.health.value <= 0 && hasRegeneration(actor),
            role: currentPetRole(actor),
            roleChoices: system.kind === 'pet' ? (await petRoles()).map((role) => role.name) : [],
          }
        if (actor.type === 'companion' || actor.type === 'minion') context.followerFloor = system.floor
        if (actor.type === 'minion') context.minionCommand = { command: system.command, bereft: system.bereft }
        // A mob can be a GM-run crawler, standing with a party.
        if (actor.type === 'mob') context.crawlerParty = { on: !!system.crawler, choices: system.crawler ? partyChoices(actor) : [] }
        context.bossTierChoices = Object.fromEntries(Object.keys(CONFIG.CRAWLSPACE.BOSS_TIERS).map((tier) => [tier, tier]))
        {
          const master = system.master ? fromUuidSync(system.master) : null
          const raised = !!system.minion?.temporary
          if (actor.type === 'companion') context.companion = { vehicle: system.kind !== 'pet', isVehicle: system.kind === 'vehicle' }
          if (actor.type !== 'mob' || raised)
            context.follower = {
              master: master?.name ?? '',
              raised,
              condition: system.minion?.condition ?? '',
              icon: raised ? 'skull-crossbones' : actor.type === 'minion' ? 'user-shield' : system.kind === 'pet' ? 'paw' : 'horse',
              canEnd: raised && actor.isOwner,
            }
        }
        context.tagList = String(system.tags ?? '').split(',').map((tag) => tag.trim()).filter(Boolean)
        context.sizeChoices = Object.fromEntries(CREATURE_SIZES.map((size) => [size.value, `${size.value} · ${size.name}`]))
        if (system.size && !(system.size in context.sizeChoices)) context.sizeChoices[system.size] = system.size
        context.creatureTypes = CREATURE_TYPES
        break
      case 'main':
        context.canAnimate = canConfigureAnimations()
        context.attacks = await Promise.all(
          system.attacks.map(async (attack: any, index: number) => {
            const key = `mobAttack:${attack.id || index}`
            return {
              ...attack,
              index,
              toHitSigned: Handlebars.helpers.crawlSigned((attack.toHit ?? 10) - 10),
              damageText: displayFormula(actor, attack.damage),
              types: attack.damageTypes.join(', '),
              tags: [
                ...attack.damageTypes,
                ...(attack.ranged ? [game.i18n.localize('CRAWLSPACE.Item.Ranged')] : []),
                ...(attack.range ? [attack.range] : []),
                ...(attack.aoeType ? [`${attack.aoeType}${attack.areaFeet ? ` ${attack.areaFeet}ft` : ''}`] : []),
                ...(attack.magic ? [game.i18n.localize('CRAWLSPACE.Item.Magic')] : []),
                ...(attack.armorPiercing ? [game.i18n.localize('CRAWLSPACE.Item.ArmorPiercing')] : []),
              ],
              expandKey: key,
              expanded: this.expanded.has(key),
              notesHtml: await this.enrich(attack.notes ?? ''),
            }
          }),
        )
        context.abilities = await Promise.all(
          system.abilities.map(async (ability: any, index: number) => {
            const key = `mobAbility:${index}`
            return { ...ability, index, expandKey: key, expanded: this.expanded.has(key), descriptionHtml: await this.enrich(ability.description ?? '') }
          }),
        )
        {
          // Pets, mounts and minions use skills like crawlers do, at Rank = floor; their abilities are items.
          const follower = actor.type === 'companion' || actor.type === 'minion'
          context.isFollowerSheet = follower
          context.canAddAttack = !follower
          context.showAttacks = !follower || system.attacks.length > 0
          const ranked = follower ? actor.items.filter((item: any) => ['skill', 'spell'].includes(item.type)).sort((a: any, b: any) => (a.sort || 0) - (b.sort || 0)) : []
          context.followerSkills = await Promise.all(
            ranked.map(async (item: any) => ({
              ...(await this.itemRow(item)),
              rank: item.system.rank.total,
              override: item._source.system?.rank?.override,
              attack: !!item.system.isAttack,
              damageText: item.system.damage?.atRank ? displayFormula(actor, item.system.damage.atRank) : '',
              types: (item.system.damage?.types ?? []).join(', '),
              mana: item.type === 'spell' ? item.system.manaCost : null,
            })),
          )
          const abilities = follower ? actor.items.filter((item: any) => item.type === 'ability') : []
          // The built-in Evade Interrupt, above the role and abilities (actors/pets.ts).
          context.followerEvade = follower && hasFollowerEvade(actor)
            ? { signed: Handlebars.helpers.crawlSigned(Number(system.evade?.total) || 0), expanded: this.expanded.has('followerEvade') }
            : null
          context.abilityItems = await Promise.all(
            abilities.map(async (item: any) => ({ ...(await this.itemRow(item)), typeLabel: game.i18n.localize(`CRAWLSPACE.Ability.${item.system.category}`) })),
          )
          const shown = new Set([...ranked, ...abilities].map((item: any) => item.id))
          context.items = await Promise.all(actor.items.filter((item: any) => !shown.has(item.id)).map((item: any) => this.itemRow(item)))
        }
        break
      case 'notes':
        context.enriched = { description: await this.enrich(system.description), notes: await this.enrich(system.notes) }
        if (actor.type === 'companion' && system.kind !== 'pet') context.enriched.accessories = await this.enrich(system.companion.accessories)
        // A pet's, mount's or minion's gameplay stats, under its notes (null for a mob, which keeps none).
        context.gameStats = statsContext(actor)
        break
    }
    return context
  }

  async _prepareContext(options: any) {
    const context = await super._prepareContext(options)
    context.isCompanion = this.actor.type === 'companion'
    return context
  }

  #attackIndex(target: HTMLElement) {
    return Number(target.closest<HTMLElement>('[data-attack-index]')?.dataset.attackIndex)
  }

  static async #onMobAttack(this: MobSheet, event: PointerEvent, target: HTMLElement) {
    const attack = this.actor.system.attacks[this.#attackIndex(target)]
    if (attack) return useMobAttack(this.actor, attack, { fast: event.shiftKey })
  }

  static async #onMobDamage(this: MobSheet, _event: PointerEvent, target: HTMLElement) {
    const attack = this.actor.system.attacks[this.#attackIndex(target)]
    if (attack) return mobAttackDamage(this.actor, attack, (target.dataset.tier as any) ?? 'normal')
  }

  static async #onAddAttack(this: MobSheet) {
    return this.addRow('mobAttack', 'system.attacks', { name: game.i18n.localize('CRAWLSPACE.Mob.NewAttack'), stat: 'STR', damage: '1d6', damageTypes: [] })
  }
  static async #onEditAttack(this: MobSheet, _event: PointerEvent, target: HTMLElement) {
    return this.openRow('mobAttack', this.#attackIndex(target))
  }
  /** Automated Animations' own settings for this attack (tokens/animations.ts). */
  static async #onAnimateAttack(this: MobSheet, _event: PointerEvent, target: HTMLElement) {
    return openMobAttackAnimation(this.actor, this.actor.system.attacks[this.#attackIndex(target)])
  }
  static async #onDeleteAttack(this: MobSheet, _event: PointerEvent, target: HTMLElement) {
    return this.deleteRow('system.attacks', this.#attackIndex(target))
  }

  #abilityIndex(target: HTMLElement) {
    return Number(target.closest<HTMLElement>('[data-ability-index]')?.dataset.abilityIndex)
  }
  static async #onAddAbility(this: MobSheet) {
    const rows = [...(this.actor._source.system.abilities ?? []), { name: game.i18n.localize('CRAWLSPACE.Mob.NewAbility'), description: '' }]
    await this.actor.update({ 'system.abilities': rows })
    return this.openRow('mobAbility', rows.length - 1)
  }
  static async #onEditAbility(this: MobSheet, _event: PointerEvent, target: HTMLElement) {
    return this.openRow('mobAbility', this.#abilityIndex(target))
  }
  static async #onDeleteAbility(this: MobSheet, _event: PointerEvent, target: HTMLElement) {
    return this.deleteRow('system.abilities', this.#abilityIndex(target))
  }
  static async #onAbilityToChat(this: MobSheet, _event: PointerEvent, target: HTMLElement) {
    const ability = this.actor.system.abilities[this.#abilityIndex(target)]
    if (ability) return postMobAbility(this.actor, ability)
  }

  static async #onSlot(this: MobSheet, _event: PointerEvent, target: HTMLElement) {
    const index = Number(target.dataset.index)
    const max = this.actor.system.health.max
    const remaining = this.actor.system.health.value
    const nextRemaining = index + 1 === remaining ? index : index + 1
    await this.actor.update({ 'system.slotsLost': Math.max(0, max - nextRemaining) })
  }

  /** End the minion now (the app's "End Second Chance"); the GM's client does the work. */
  static async #onEndMinion(this: MobSheet) {
    return gmActorAction(this.actor, 'endMinion')
  }

  static async #onOpenMaster(this: MobSheet) {
    const master = await fromUuid(this.actor.system.master)
    master?.sheet.render(true)
  }

  static async #onClearMaster(this: MobSheet) {
    await unlinkFollower(this.actor)
  }

  static async #onRamVehicle(this: MobSheet, event: PointerEvent) {
    return ramWith(this.actor, { fast: event.shiftKey })
  }

  static async #onSampleVehicle(this: MobSheet) {
    return chooseSampleVehicle(this.actor)
  }

  static async #onCommandFollower(this: MobSheet, event: PointerEvent) {
    return commandFollower(this.actor, { fast: event.shiftKey })
  }

  static async #onTameFollower(this: MobSheet, event: PointerEvent) {
    return tameFollower(this.actor, { fast: event.shiftKey })
  }

  static async #onAssignPetStats(this: MobSheet) {
    return assignPetStats(this.actor)
  }

  /** GM: start this pet's, mount's or minion's gameplay stats over (effects/game-stats.ts). */
  static async #onResetGameStats(this: MobSheet) {
    return confirmResetStats(this.actor)
  }

  static async #onRegeneratePet(this: MobSheet) {
    return regeneratePet(this.actor)
  }

  static async #onFollowerEvade(this: MobSheet, event: PointerEvent) {
    return followerEvade(this.actor, { fast: event.shiftKey })
  }

  /** The game content's Pets, Mounts & Minions compendium (homebrew items if it isn't installed). */
  /** A new skill for a pet, mount or minion: most use an unarmed attack (Bite, Slice), at Rank = floor. */
  static async #onAddFollowerSkill(this: MobSheet) {
    const [item] = await this.actor.createEmbeddedDocuments('Item', [
      { name: game.i18n.localize('CRAWLSPACE.Pet.NewSkill'), type: 'skill', system: { stat: 'STR', checkType: 'Attack', isAttack: true, isUnarmed: true, damage: { formula: '1d4+STR', types: ['Slashing'] } } },
    ])
    item?.sheet.render(true)
  }

  /** A pet role, special ability, level 15 benefit or mount upgrade asks its choices and picks when dropped. */
  async _onDropItem(event: DragEvent, item: any) {
    if (this.actor.type === 'companion' && this.actor.isOwner && isFollowerAbility(item) && item.parent !== this.actor) return applyFollowerAbility(this.actor, item)
    return super._onDropItem(event, item)
  }

  /** Drop a crawler onto a pet, mount or minion to make it follow that crawler. */
  async _onDropActor(_event: DragEvent, actor: any) {
    if (!['companion', 'minion'].includes(this.actor.type) || actor.type !== 'crawler') return
    return linkFollower(this.actor, actor)
  }

  /** A raised minion's players move it and roll for it, but only a GM edits it. */
  get isEditable() {
    if (this.actor.system.minion?.temporary && !game.user.isGM) return false
    return super.isEditable
  }
}

export class NpcSheet extends CrawlActorSheet {
  static DEFAULT_OPTIONS: any = {
    classes: ['npc', 'pf-actor'],
    position: { width: 720, height: 680 },
    actions: { openStatBlock: NpcSheet.#onOpenStatBlock, clearStatBlock: NpcSheet.#onClearStatBlock },
  }

  static PARTS = {
    sidebar: { template: 'systems/crawlspace/templates/actor/npc-sidebar.hbs', scrollable: [''] },
    header: { template: 'systems/crawlspace/templates/actor/npc-header.hbs' },
    tabs: { template: 'systems/crawlspace/templates/sheets/pf-tabs.hbs' },
    main: { template: 'systems/crawlspace/templates/actor/npc.hbs', scrollable: [''] },
    effects: { template: 'systems/crawlspace/templates/actor/effects.hbs', scrollable: [''] },
    notes: { template: 'systems/crawlspace/templates/actor/npc-notes.hbs', scrollable: [''] },
  }

  static TABS = {
    primary: {
      tabs: [{ id: 'main' }, { id: 'effects' }, { id: 'notes' }],
      initial: 'main',
      labelPrefix: 'CRAWLSPACE.Tab',
    },
  }

  async _preparePartContext(partId: string, context: any, options: any) {
    context = await super._preparePartContext(partId, context, options)
    if (context.tabs?.[partId]) context.tab = context.tabs[partId]
    const system = this.actor.system
    switch (partId) {
      case 'tabs':
        context.tabList = Object.values(context.tabs ?? {})
        break
      case 'header':
        // The Merchant box: ticking it makes the NPC a merchant (apps/shop.ts), which opens it on the Merchant sheet.
        context.isMerchant = !!this.actor.getFlag('crawlspace', 'merchant')?.enabled
        context.isGM = game.user.isGM
        break
      case 'sidebar':
        context.traitSections = TRAIT_SECTIONS.map((key) => ({ key, label: game.i18n.localize(`CRAWLSPACE.Sheet.${key}`), values: [...(system.traits?.[key] ?? [])].sort() }))
        break
      case 'main': {
        const statBlock = system.statBlock ? fromUuidSync(system.statBlock) : null
        context.statBlock = statBlock
        context.statBlockAttacks = statBlock?.system?.attacks ?? []
        context.items = await Promise.all(this.actor.items.map((item: any) => this.itemRow(item)))
        context.enriched = { description: await this.enrich(system.description) }
        break
      }
      case 'notes':
        context.enriched = { notes: await this.enrich(system.notes) }
        break
    }
    return context
  }

  static async #onOpenStatBlock(this: NpcSheet) {
    const mob = await fromUuid(this.actor.system.statBlock)
    mob?.sheet.render(true)
  }

  static async #onClearStatBlock(this: NpcSheet) {
    await this.actor.update({ 'system.statBlock': '' })
  }

  /** Drop a Mob onto the NPC to use it as the stat block. */
  async _onDropActor(_event: DragEvent, actor: any) {
    if (actor.type !== 'mob') return
    return this.actor.update({ 'system.statBlock': actor.uuid })
  }
}
