/**
 * Crawler Awards and the Loot Box generator (CrawlerAwardsPopup.tsx, LootBoxGenerator.tsx).
 *
 * Award mode gives one crawler or several AI Favor, Popularity, an achievement (custom or premade) and a sealed loot
 * box: generated here (previewed, or blind), a GM's prepared box, or a named box that rolls when it is opened.
 * Several crawlers get the same award each, and either copies of one box or a box each of their own.
 * Prepare mode fills a loot box item's contents ahead of time; awarding it later hands out exactly those.
 * Compendium "database picker" choices are drag and drop here: items onto the preview, achievements onto theirs.
 */
import { lootRuleset, rollBox, systemName, usesGenerator } from '../loot/loot-tables'
import { openLootBoxManager } from './loot-box-manager'
import { lootTiers, lootTypes, tierRules, type LootTier, type LootType } from '../crawlspace-shared/shared/lootData'
import { generateLoot, generateLootEntry, goldAllowed, rollLootGold, xValueLabel, type LootEntry, type LootSettings } from '../crawlspace-shared/shared/lootGenerator'
import { describeInventoryItem, finalizeLootItem } from '../crawlspace-shared/shared/inventoryItems'
import { textHtml } from '../crawlspace-shared/shared/lootDescriptions'
import { normalizePreparedLoot } from '../crawlspace-shared/shared/preparedLootBoxes'
import { awardNumber, awardsEach, BOSS_KILL_CARD, boxIdentity, missingBoxes } from '../rules/crawler-awards'
import { membersOfParty, partyKeyFor, playersPartyCrawlers } from '../actors/party'
import { isCrawler } from '../rules/party'
import { contextFor, inventoryFromFoundry, rowKey, type DatabaseRow } from '../loot/database'
import { enteredQuantity, fitsInBox } from '../rules/box-contents'

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api

type Settings = Pick<LootSettings, 'tier' | 'type' | 'items' | 'consumables' | 'potions'>
type Preview = { settings: Settings; entries: LootEntry[]; gold: number; confirmGold: boolean; manual: boolean; table?: boolean }

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Awards.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Awards.${key}`))
const tierDefaults = (tier: LootTier) => ({ items: tierRules[tier].items, consumables: tierRules[tier].consumables, potions: tierRules[tier].potions })
const plain = (html: unknown) => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const sentence = (text: unknown) => String(text ?? '').trim().replace(/[.!?]+$/, '')
const awardsId = (doc: any) => `crawl-awards-${doc.uuid.replace(/\./g, '-')}`
const blankPreview = (settings: Settings): Preview => ({ settings: { ...settings }, entries: [], gold: 0, confirmGold: true, manual: true })
const has = (actors: any[], actor: any) => actors.some((entry) => entry.uuid === actor.uuid)

export class CrawlerAwards extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    tag: 'form',
    classes: ['crawlspace', 'crawler-awards'],
    position: { width: 640, height: 'auto' },
    window: { resizable: true, icon: 'fa-solid fa-trophy' },
    form: { submitOnChange: true, closeOnSubmit: false, handler: CrawlerAwards.#onChange },
    actions: {
      tier: CrawlerAwards.#onTier,
      resetQuantities: CrawlerAwards.#onResetQuantities,
      generate: CrawlerAwards.#onGenerate,
      blind: CrawlerAwards.#onBlind,
      manual: CrawlerAwards.#onManual,
      rerollAll: CrawlerAwards.#onRerollAll,
      reroll: CrawlerAwards.#onReroll,
      removeEntry: CrawlerAwards.#onRemoveEntry,
      expand: CrawlerAwards.#onExpand,
      clearPremade: CrawlerAwards.#onClearPremade,
      award: CrawlerAwards.#onAward,
      saveBox: CrawlerAwards.#onSaveBox,
      lootTables: () => openLootBoxManager(),
    },
  }

  static PARTS = {
    // The body scrolls, not the part: naming it keeps the GM's place when a reroll or a checkbox renders the window again.
    form: { template: 'systems/crawlspace/templates/apps/awards.hbs', scrollable: ['.awards-body'] },
  }

  /** The crawler the window opened for (award mode), or the loot box item being filled (prepare mode). Kept off the options, which ApplicationV2 deep-merges. */
  actor: any
  box: any
  /** Award mode: the crawlers the award goes to, each getting all of it. */
  recipients: any[] = []
  /** Crawlers the window opened with or the GM dropped in, offered alongside the first one's party and the players' party. */
  extra: any[] = []
  /** With several crawlers: a box each of their own, rolled or prepared apart, instead of copies of one. */
  boxEach = false
  /** Generated and prepared boxes: their Gold isn't fixed now but rolls when the box is opened, on the opener's floor. */
  goldOnOpen = false
  previews: Record<string, Preview> = {}
  preparedEach: Record<string, string> = {}
  #contexts = new Map<string, any>()
  /** The crawler list as last drawn: its checkboxes are named by position. */
  #candidates: any[] = []
  rows: DatabaseRow[] = []
  context: any = null
  loading = true
  busy = false
  error = ''
  favor = ''
  popularity = ''
  achievement = { on: false, premade: '', name: '', description: '', reward: '', link: false }
  loot = { on: false, source: 'generate', prepared: '', name: 'Bronze Adventurer Box', quantity: '1', notes: '' }
  settings: Settings = { tier: 'Bronze', type: 'Adventurer', ...tierDefaults('Bronze') }
  floor = 1
  preview: Preview | null = null
  expanded = new Set<string>()
  /** The generator's Adjust counts box stays as the GM left it across renders. */
  quantitiesOpen = false
  prepared: { uuid: string; name: string; summary: string; awarded: boolean }[] = []

  constructor(target: { actor?: any; actors?: any[]; box?: any }) {
    const actors = target.actors ?? (target.actor ? [target.actor] : [])
    super({ id: awardsId(actors[0] ?? target.box) } as any)
    this.actor = actors[0] ?? null
    this.box = target.box ?? null
    this.recipients = [...actors]
    this.extra = [...actors]
    if (this.actor) this.floor = Number(this.actor.system.details?.floor) || 1
    if (this.box) {
      this.goldOnOpen = !!this.box.system.goldOnOpen
      const loot = normalizePreparedLoot(this.box.system.loot)
      const tier = (lootTiers.includes(this.box.system.tier) ? this.box.system.tier : 'Bronze') as LootTier
      this.settings = { tier, type: (lootTypes.includes(this.box.system.boxType) ? this.box.system.boxType : 'Adventurer') as LootType, ...tierDefaults(tier) }
      if (loot) {
        this.floor = loot.floor
        this.settings = { ...this.settings, tier: loot.tier, type: loot.type }
        this.preview = { settings: { ...this.settings }, entries: loot.items.map((item) => ({ item, kind: 'database', checked: true, index: 0, rolls: [] })), gold: loot.gold, confirmGold: true, manual: true }
      }
    }
  }

  get title() {
    if (this.actor) return t('TitleFor', { name: (this.recipients.length ? this.recipients : [this.actor]).map((actor) => actor.name).join(', ') })
    return game.i18n.format('CRAWLSPACE.Loot.PrepareTitle', { name: this.box.name })
  }

  /** A box each of their own: rolled apart (one preview per crawler) or a prepared box chosen per crawler. */
  get #each() {
    return !!this.actor && this.loot.on && awardsEach(this.recipients.length, this.boxEach, this.loot.source)
  }

  get #eachGenerated() {
    return this.#each && this.loot.source === 'generate'
  }

  /** Every crawler the window offers, in a steady order: its own crawlers, the first one's party, the players' party. */
  #candidateList() {
    const seen = new Map<string, any>()
    const party = this.actor ? membersOfParty(partyKeyFor(this.actor)) : []
    for (const actor of [...this.extra, ...party, ...playersPartyCrawlers()]) if (actor && !seen.has(actor.uuid)) seen.set(actor.uuid, actor)
    return [...seen.values()]
  }

  /** A crawler's own loot context (its floor, its Skills and Spells), for a box rolled just for them. */
  async #contextOf(actor: any) {
    if (!this.context) throw new Error('CRAWLSPACE.Awards.Loading')
    if (!actor || actor === this.actor) return this.context
    if (!this.#contexts.has(actor.uuid)) this.#contexts.set(actor.uuid, (await contextFor(actor)).context)
    return this.#contexts.get(actor.uuid)
  }

  get boxName() {
    if (this.loot.source === 'named') return boxIdentity(this.loot.name, lootTypes).name
    if (this.loot.source === 'prepared') return this.prepared.find((box) => box.uuid === this.loot.prepared)?.name ?? ''
    return `${this.settings.tier} ${this.settings.type} Box`
  }

  async _preFirstRender(context: any, options: any) {
    await super._preFirstRender(context, options)
    try {
      const { rows, context: lootContext } = await contextFor(this.actor, this.floor)
      this.rows = rows
      this.context = lootContext
      this.prepared = await preparedBoxes()
    } catch (error: any) {
      this.error = error.message
    }
    this.loading = false
  }

  async _prepareContext() {
    const floor = this.context?.floor ?? this.floor
    const { tier, type } = this.settings
    const preview = this.preview
    const achievements = this.rows.filter((row) => row.content_type === 'achievement').sort((a, b) => a.name.localeCompare(b.name))
    this.#candidates = this.actor ? this.#candidateList() : []
    const several = this.recipients.length > 1
    const one = this.recipients.length === 1 ? this.recipients[0] : null
    const preparedFor = (chosen: string) => this.prepared.filter((box) => !box.awarded || box.uuid === chosen).map((box) => ({ value: box.uuid, label: box.name }))
    const eachGenerated = this.#eachGenerated
    return {
      awardMode: !!this.actor,
      actorName: this.actor?.name ?? '',
      recipients: this.#candidates.map((actor, index) => ({ index, name: actor.name, img: actor.img, chosen: has(this.recipients, actor), favor: actor.system.details?.aiFavor ?? 0, popularity: actor.system.details?.popularity ?? 0 })),
      several,
      // Blank with several crawlers: each keeps their own number, and the crawler list shows them.
      favorNow: one ? (one.system.details.aiFavor ?? 0) : '',
      popularityNow: one ? (one.system.details.popularity ?? 0) : '',
      eachOption: several && this.loot.source !== 'named',
      boxModeChoices: { same: t('BoxSame'), each: t('BoxEach') },
      boxMode: this.boxEach ? 'each' : 'same',
      namedSeveral: several && this.loot.source === 'named',
      preparedEach: this.#each && this.loot.source === 'prepared'
        ? this.recipients.map((actor, index) => {
            const chosen = this.preparedEach[actor.uuid] ?? ''
            return { index, name: actor.name, chosen, choices: preparedFor(chosen), summary: this.prepared.find((box) => box.uuid === chosen)?.summary ?? '' }
          })
        : null,
      favor: this.favor,
      popularity: this.popularity,
      achievement: this.achievement,
      premadeChoices: achievements.map((row) => ({ value: row.uuid, label: row.source === 'homebrew' ? row.name : `${row.name} (${game.i18n.localize('CRAWLSPACE.Awards.Game')})` })),
      loot: this.loot,
      sourceChoices: { generate: t('SourceGenerate'), prepared: t('SourcePrepared'), named: t('SourceNamed') },
      preparedChoices: preparedFor(this.loot.prepared),
      preparedSummary: this.prepared.find((box) => box.uuid === this.loot.prepared)?.summary ?? '',
      generating: !this.actor || (this.loot.on && this.loot.source === 'generate'),
      goldOnOpen: this.goldOnOpen,
      loading: this.loading,
      busy: this.busy,
      error: this.error,
      floor,
      tiers: lootTiers.map((value) => ({ value, active: value === tier })),
      types: Object.fromEntries(lootTypes.filter((value) => value !== 'Earth' || tier === 'Silver').map((value) => [value, value])),
      settings: this.settings,
      earth: type === 'Earth',
      quantitiesOpen: this.quantitiesOpen,
      // A box whose loot table cell isn't the built-in generator's rolls on that table, so the counts don't apply.
      fromTable: !usesGenerator(type, tier),
      ruleset: systemName(lootRuleset()),
      gold: goldAllowed(tier, floor, type) ? tierRules[tier].gold : tier === 'Celestial' ? t('NoGold') : t('NoGoldFloor'),
      propertyRolls: tierRules[tier].rolls || t('Mundane'),
      xValues: tier === 'Bronze' ? '—' : t('XValues', { stat: xValueLabel(tier, false, floor), skill: xValueLabel(tier, true, floor), passive: Math.min(15, floor) }),
      preview: eachGenerated ? null : this.#previewContext(preview),
      previews: eachGenerated ? this.recipients.map((actor, recipient) => ({ recipient, prefix: `box${recipient}.`, name: actor.name, box: this.#previewContext(this.previews[actor.uuid]) })) : null,
    }
  }

  /** One box's preview for the template: the shared one, or a crawler's own. */
  #previewContext(preview: Preview | null | undefined) {
    const floor = this.context?.floor ?? this.floor
    return preview && {
      title: `${preview.settings.tier} ${preview.settings.type} Box`,
      manual: preview.manual,
      count: preview.manual ? t('Chosen', { count: preview.entries.length }) : t('Selected', { checked: preview.entries.filter((entry) => entry.checked).length, count: preview.entries.length }),
      gold: preview.gold,
      confirmGold: preview.confirmGold,
      goldAllowed: goldAllowed(preview.settings.tier, floor, preview.settings.type) && !this.goldOnOpen,
      goldOnOpen: this.goldOnOpen,
      entries: preview.entries.map((entry, index) => ({
        index,
        name: entry.item.name || t('Unnamed'),
        quantity: entry.item.quantity,
        checked: entry.checked,
        rerollable: entry.kind !== 'database' && !preview.manual,
        tags: entry.item.tags ?? [],
        description: [
          textHtml(entry.item.properties?.details?.trim() || describeInventoryItem(entry.item)),
          ...(entry.item.lootNotes?.gm ?? []).map((note) => textHtml(`GM: ${note}`)),
        ].join(''),
        expanded: this.expanded.has(entry.item.id),
      })),
    }
  }

  /**
   * Compendium and sidebar items drop into the preview; achievements onto the achievement fields. The window's root
   * element lives across renders, so the listeners go on once: binding them on every render added one more copy of
   * each dropped item per render.
   */
  _onFirstRender(context: any, options: any) {
    super._onFirstRender(context, options)
    this.element.addEventListener('dragover', (event: DragEvent) => event.preventDefault())
    this.element.addEventListener('drop', (event: DragEvent) => this.#onDrop(event))
    // toggle doesn't bubble: caught on the way down, so the listener goes on once.
    this.element.addEventListener('toggle', (event: Event) => {
      const details = event.target as HTMLDetailsElement
      if (details.classList?.contains('loot-quantities')) this.quantitiesOpen = details.open
    }, true)
  }

  async #onDrop(event: DragEvent) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    // A crawler dropped on the window joins the award.
    if (data?.type === 'Actor' && this.actor) {
      const actor = await fromUuid(data.uuid)
      if (!actor || !isCrawler(actor)) return
      if (!has(this.extra, actor)) this.extra.push(actor)
      if (!has(this.recipients, actor)) this.recipients.push(actor)
      return this.render()
    }
    if (data?.type !== 'Item') return
    const item = await fromUuid(data.uuid)
    if (!item) return
    if (item.type === 'achievement') {
      if (!this.actor) return
      this.achievement.on = true
      return this.#choosePremade(item)
    }
    if (item.type === 'lootBox' && this.actor) {
      if (!normalizePreparedLoot(item.system.loot)) return ui.notifications.warn(t('NotPrepared', { name: item.name }))
      if (!this.prepared.some((box) => box.uuid === item.uuid)) this.prepared.push(preparedEntry(item))
      Object.assign(this.loot, { on: true, source: 'prepared', prepared: item.uuid })
      return this.render()
    }
    if (!fitsInBox(item.type) || item.uuid === this.box?.uuid) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Loot.WrongDrop'))
    for (const preview of this.#dropTargets(event)) preview.entries.push({ item: inventoryFromFoundry(item), kind: 'database', checked: true, index: 0, rolls: [] })
    if (this.actor) this.loot.on = true
    this.render()
  }

  /** The boxes a dropped item goes into: the shared one, or with a box each, the crawler's it lands on (everyone's when it lands elsewhere). */
  #dropTargets(event: DragEvent): Preview[] {
    if (!this.#eachGenerated) return [(this.preview ??= blankPreview(this.settings))]
    const recipient = (event.target as HTMLElement)?.closest?.<HTMLElement>('[data-recipient]')?.dataset.recipient
    const actors = recipient === undefined ? this.recipients : [this.recipients[Number(recipient)]].filter(Boolean)
    return actors.map((actor) => (this.previews[actor.uuid] ??= blankPreview(this.settings)))
  }

  async #choosePremade(item: any) {
    const record = item.flags?.crawlspace?.data ?? {}
    // A premade achievement's linked box (a sourceId key) is awarded with it when it has prepared contents.
    const linked = record.lootBoxId && !item.system.rewards?.length ? this.rows.find((row) => row.content_type === 'loot_box' && rowKey(row) === record.lootBoxId) : null
    Object.assign(this.achievement, { premade: item.uuid, name: item.name, description: plain(record.description ?? item.system.description), reward: linked?.name ?? String(record.reward ?? item.system.reward ?? '') })
    if (linked && normalizePreparedLoot(linked.data.prepared)) {
      if (!this.prepared.some((box) => box.uuid === linked.uuid)) this.prepared.push({ uuid: linked.uuid, name: linked.name, summary: '', awarded: false })
      Object.assign(this.loot, { on: true, source: 'prepared', prepared: linked.uuid })
      this.achievement.link = true
    }
    this.render()
  }

  static async #onChange(this: CrawlerAwards, _event: Event, _form: HTMLFormElement, formData: any) {
    const data = foundry.utils.expandObject(formData.object)
    if (this.actor) {
      // The crawler fields are named by position as drawn, so they're read before the crawler list changes.
      for (const [index, actor] of this.recipients.entries()) {
        if (data[`prepared${index}`] !== undefined) this.preparedEach[actor.uuid] = String(data[`prepared${index}`])
        const own = this.previews[actor.uuid]
        if (own && data[`box${index}`]) applyPreview(own, data[`box${index}`])
      }
      if (this.#candidates.length) this.recipients = this.#candidates.filter((_, index) => data[`recipient${index}`])
      if (data.boxMode) this.boxEach = data.boxMode === 'each'
      this.favor = String(data.favor ?? '')
      this.popularity = String(data.popularity ?? '')
      const premade = String(data.achievement?.premade ?? '')
      Object.assign(this.achievement, { ...data.achievement, on: !!data.achievement?.on, link: !!data.achievement?.link })
      Object.assign(this.loot, { ...data.loot, on: !!data.loot?.on })
      if (!this.loot.on) this.achievement.link = false
      if (this.achievement.link) this.loot.on = true
      if (premade && premade !== this.#lastPremade) {
        this.#lastPremade = premade
        const item = await fromUuid(premade)
        if (item) return this.#choosePremade(item)
      }
      this.#lastPremade = premade
    }
    if (data.settings) {
      const type = data.settings.type as LootType
      this.settings.type = type === 'Earth' && this.settings.tier !== 'Silver' ? 'Adventurer' : type
      for (const key of ['items', 'consumables', 'potions'] as const) this.settings[key] = Math.max(0, Math.min(50, Math.floor(Number(data.settings[key]) || 0)))
    }
    if (data.floor !== undefined && !this.actor) {
      this.floor = Math.max(1, Math.min(18, Math.floor(Number(data.floor)) || 1))
      if (this.context) this.context.floor = this.floor
    }
    if (data.goldOnOpen !== undefined) this.goldOnOpen = !!data.goldOnOpen
    if (this.preview) applyPreview(this.preview, data)
    this.render()
  }

  #lastPremade = ''

  #run(fn: () => void | Promise<void>) {
    this.error = ''
    return Promise.resolve()
      .then(fn)
      .catch((error: any) => {
        this.error = game.i18n.localize(error.message)
      })
      .finally(() => this.render())
  }

  static #onTier(this: CrawlerAwards, _event: Event, target: HTMLElement) {
    const tier = target.dataset.tier as LootTier
    this.settings = { tier, type: this.settings.type === 'Earth' && tier !== 'Silver' ? 'Adventurer' : this.settings.type, ...tierDefaults(tier) }
    this.render()
  }

  static #onResetQuantities(this: CrawlerAwards) {
    Object.assign(this.settings, tierDefaults(this.settings.tier))
    this.render()
  }

  /** Roll one box with the generator's settings, for a crawler (their own floor and Skills) or the window's crawler. */
  async #roll(actor: any = this.actor, settings: Settings = this.settings): Promise<Preview> {
    const context = await this.#contextOf(actor)
    const lootSettings: LootSettings = { ...settings, mode: 'Random', choices: [] }
    // The built-in generator's cell keeps the adjustable counts; any other cell rolls on its loot table.
    if (usesGenerator(lootSettings.type, lootSettings.tier)) {
      const entries = generateLoot(lootSettings, context)
      return { settings: { ...settings }, entries, gold: rollLootGold(lootSettings.tier, context.floor, lootSettings.type), confirmGold: true, manual: false, table: false }
    }
    const rolled = await rollBox(lootSettings.tier, lootSettings.type, context)
    const slots: Record<string, number> = {}
    const note = rolled.notes.join('; ')
    const entries: LootEntry[] = rolled.items.map(({ item, gen }) => ({
      item,
      checked: true,
      // Generated items can be rerolled one by one; items from the table can't.
      kind: gen ?? 'database',
      index: gen ? (slots[gen] = (slots[gen] ?? -1) + 1) : 0,
      rolls: note ? [note] : [],
    }))
    return { settings: { ...settings }, entries, gold: rolled.gold, confirmGold: true, manual: false, table: true }
  }

  /** A box rolled for each crawler apart, by UUID. */
  async #rollEach() {
    const boxes: Record<string, Preview> = {}
    for (const actor of this.recipients) boxes[actor.uuid] = await this.#roll(actor)
    return boxes
  }

  /** The preview a button sits in: a crawler's own box (data-recipient), or the shared one. */
  #previewAt(target: HTMLElement) {
    const recipient = target.closest<HTMLElement>('[data-recipient]')?.dataset.recipient
    if (recipient === undefined) return { preview: this.preview, actor: this.actor, set: (preview: Preview) => (this.preview = preview) }
    const actor = this.recipients[Number(recipient)]
    return { preview: actor ? this.previews[actor.uuid] : null, actor, set: (preview: Preview) => (this.previews[actor.uuid] = preview) }
  }

  static #onGenerate(this: CrawlerAwards) {
    return this.#run(async () => {
      if (this.#eachGenerated) this.previews = await this.#rollEach()
      else this.preview = await this.#roll()
      this.expanded.clear()
    })
  }

  /** Roll and award at once: nobody sees the contents until the box is opened. */
  static #onBlind(this: CrawlerAwards) {
    return this.#run(async () => {
      if (this.#eachGenerated) return this.#award(await this.#rollEach())
      const preview = await this.#roll()
      await this.#award(Object.fromEntries(this.recipients.map((actor) => [actor.uuid, preview])))
    })
  }

  static #onManual(this: CrawlerAwards) {
    if (this.#eachGenerated) this.previews = Object.fromEntries(this.recipients.map((actor) => [actor.uuid, blankPreview(this.settings)]))
    else this.preview = blankPreview(this.settings)
    this.render()
  }

  static #onRerollAll(this: CrawlerAwards, _event: Event, target: HTMLElement) {
    return this.#run(async () => {
      const { preview, actor, set } = this.#previewAt(target)
      if (!preview) return
      // A loot table roll is rolled again whole: its rows decide what is in the box.
      if (preview.table) return void set(await this.#roll(actor, preview.settings))
      const context = await this.#contextOf(actor)
      const settings: LootSettings = { ...preview.settings, mode: 'Random', choices: [] }
      preview.entries = preview.entries.map((entry) => (entry.kind === 'database' ? entry : { ...generateLootEntry(settings, context, entry.kind, entry.index), checked: entry.checked }))
      preview.gold = rollLootGold(preview.settings.tier, context.floor, preview.settings.type)
    })
  }

  static #onReroll(this: CrawlerAwards, _event: Event, target: HTMLElement) {
    return this.#run(async () => {
      const { preview, actor } = this.#previewAt(target)
      const index = Number(target.closest<HTMLElement>('[data-index]')?.dataset.index)
      const entry = preview?.entries[index]
      if (!preview || !entry || entry.kind === 'database') return
      const context = await this.#contextOf(actor)
      const settings: LootSettings = { ...preview.settings, mode: 'Random', choices: [] }
      preview.entries[index] = { ...generateLootEntry(settings, context, entry.kind, entry.index), checked: entry.checked }
    })
  }

  static #onRemoveEntry(this: CrawlerAwards, _event: Event, target: HTMLElement) {
    const index = Number(target.closest<HTMLElement>('[data-index]')?.dataset.index)
    this.#previewAt(target).preview?.entries.splice(index, 1)
    this.render()
  }

  static #onExpand(this: CrawlerAwards, _event: Event, target: HTMLElement) {
    const entry = this.#previewAt(target).preview?.entries[Number(target.closest<HTMLElement>('[data-index]')?.dataset.index)]
    if (!entry) return
    if (this.expanded.has(entry.item.id)) this.expanded.delete(entry.item.id)
    else this.expanded.add(entry.item.id)
    this.render()
  }

  static #onClearPremade(this: CrawlerAwards) {
    Object.assign(this.achievement, { premade: '', name: '', description: '', reward: '', link: false })
    this.#lastPremade = ''
    this.render()
  }

  static #onAward(this: CrawlerAwards) {
    return this.#run(() => this.#award())
  }

  /** Prepare mode: the box keeps exactly these contents until it is awarded and opened. */
  static #onSaveBox(this: CrawlerAwards) {
    return this.#run(async () => {
      const preview = this.preview
      if (!preview) throw new Error('CRAWLSPACE.Awards.GenerateFirst')
      const gold = preview.confirmGold && goldAllowed(preview.settings.tier, this.floor, preview.settings.type) ? preview.gold : 0
      const items = preview.entries.filter((entry) => entry.checked).map((entry) => finalizeLootItem(entry.item))
      await this.box.update({
        'system.tier': preview.settings.tier,
        'system.boxType': preview.settings.type,
        'system.loot': { tier: preview.settings.tier, type: preview.settings.type, floor: this.floor, gold: this.goldOnOpen ? 0 : gold, items },
        'system.goldOnOpen': this.goldOnOpen,
      })
      ui.notifications.info(game.i18n.format('CRAWLSPACE.Loot.Saved', { name: this.box.name }))
      await this.close()
    })
  }

  /**
   * Give every chosen crawler the award: the same AI Favor and Popularity change, the same achievement, and a sealed
   * box each (copies of one, or their own). Everything is checked and built first, so a missing box or a bad number
   * stops the award before any crawler gets it. Each crawler gets their own chat card and Undo.
   */
  async #award(blind: Record<string, Preview> | null = null) {
    if (this.busy) return
    const recipients = [...this.recipients]
    if (!recipients.length) throw new Error('CRAWLSPACE.Awards.NeedRecipient')
    const each = this.#each
    const source = this.loot.source
    const floorOf = (actor: any) => (actor === this.actor ? (this.context?.floor ?? this.floor) : Number(actor.system.details?.floor) || 1)
    if (this.achievement.on && !this.achievement.name.trim()) throw new Error('CRAWLSPACE.Awards.NeedName')
    const generated: Record<string, Preview> = this.loot.on && source === 'generate' ? (blind ?? (each ? this.previews : Object.fromEntries(this.preview ? recipients.map((actor) => [actor.uuid, this.preview!]) : []))) : {}
    if (this.loot.on && source === 'generate') {
      const missing = missingBoxes(recipients, generated)
      if (missing.length) throw new Error(each ? t('GenerateFirstFor', { names: missing.join(', ') }) : 'CRAWLSPACE.Awards.GenerateFirst')
    }
    const prepared: Record<string, any> = {}
    /** Crawlers whose floor bars their prepared box's Gold, which the GM agreed to leave out. */
    const noGold = new Set<string>()
    if (this.loot.on && source === 'prepared') {
      const sources = new Map<string, any>()
      for (const actor of recipients) {
        const uuid = each ? this.preparedEach[actor.uuid] : this.loot.prepared
        if (uuid && !sources.has(uuid)) sources.set(uuid, await fromUuid(uuid))
        const item = uuid ? sources.get(uuid) : null
        if (!normalizePreparedLoot(item?.system.loot)) throw new Error(each ? t('ChoosePreparedFor', { name: actor.name }) : 'CRAWLSPACE.Awards.ChoosePrepared')
        prepared[actor.uuid] = item
      }
      // Gold a crawler's floor doesn't allow: one question for all of them.
      const barred = recipients.filter((actor) => {
        const loot = normalizePreparedLoot(prepared[actor.uuid].system.loot)!
        return loot.gold && !goldAllowed(loot.tier, floorOf(actor), loot.type)
      })
      if (barred.length) {
        const gold = normalizePreparedLoot(prepared[barred[0].uuid].system.loot)!.gold
        const question = recipients.length > 1 ? t('GoldNotAllowedFor', { names: barred.map((actor) => actor.name).join(', ') }) : t('GoldNotAllowed', { gold })
        const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: t('Title') }, content: `<p>${foundry.utils.escapeHTML(question)}</p>`, rejectClose: false })
        if (!ok) return
        for (const actor of barred) noGold.add(actor.uuid)
      }
    }
    if (this.loot.on && source === 'named') {
      const quantity = Number(this.loot.quantity)
      if (!this.loot.name.trim() || !Number.isInteger(quantity) || quantity < 1 || quantity > 9999) throw new Error('CRAWLSPACE.Awards.InvalidQuantity')
    }
    const premade = this.achievement.on && this.achievement.premade ? await fromUuid(this.achievement.premade) : null
    const plans = recipients.map((actor) => {
      const before = { favor: Number(actor.system.details.aiFavor) || 0, popularity: Number(actor.system.details.popularity) || 0 }
      const after = { favor: awardNumber(this.favor, before.favor), popularity: awardNumber(this.popularity, before.popularity) }
      const items: any[] = []
      const box = this.loot.on ? this.#boxFor(generated[actor.uuid], prepared[actor.uuid], floorOf(actor), noGold.has(actor.uuid)) : null
      if (box) items.push(box)
      let notification = ''
      if (this.achievement.on) {
        const data = premade ? premade.toObject() : { name: '', type: 'achievement', img: 'icons/svg/trophy.svg', system: {} }
        delete data._id
        const linked = this.achievement.link && box
        const reward = linked ? box.name : this.achievement.reward
        foundry.utils.mergeObject(data, {
          name: this.achievement.name.trim(),
          system: { description: premade && this.achievement.description === plain(premade.system.description) ? premade.system.description : `<p>${foundry.utils.escapeHTML(this.achievement.description)}</p>`, reward },
          flags: { crawlspace: { lootBoxId: linked ? box._id : null } },
        })
        items.push(data)
        notification = t('Notification', { name: sentence(data.name), description: sentence(this.achievement.description), reward: reward || t('None') })
      }
      return { actor, before, after, items, box, notification }
    })
    this.busy = true
    try {
      for (const { actor, before, after, items, box, notification } of plans) {
        const created = items.length ? await actor.createEmbeddedDocuments('Item', items, { keepId: true }) : []
        await actor.update({ 'system.details.aiFavor': after.favor, 'system.details.popularity': after.popularity })
        await awardMessage(actor, { notification, before, after, box, itemIds: created.map((item: any) => item.id) })
      }
      // A world prepared box is marked awarded, like the app's planning marker; compendium copies stay as they are.
      const given = new Map<any, string[]>()
      for (const actor of recipients) {
        const item = prepared[actor.uuid]
        if (item) given.set(item, [...(given.get(item) ?? []), actor.name])
      }
      for (const [item, names] of given) if (!item.pack && item.isOwner) await item.setFlag('crawlspace', 'awardedTo', names.join(', '))
    } finally {
      this.busy = false
    }
    await this.close()
  }

  /** One crawler's sealed box: from a generated preview, a prepared box (its Gold dropped when their floor bars it), or a name. */
  #boxFor(preview: Preview | undefined, source: any, floor: number, noGold: boolean) {
    const box: any = { _id: foundry.utils.randomID(), type: 'lootBox', img: 'icons/svg/chest.svg', system: { sealed: true, quantity: 1, notes: '' } }
    if (this.loot.source === 'generate') {
      const gold = preview!.confirmGold && goldAllowed(preview!.settings.tier, floor, preview!.settings.type) ? preview!.gold : 0
      Object.assign(box, { name: `${preview!.settings.tier} ${preview!.settings.type} Box` })
      Object.assign(box.system, { tier: preview!.settings.tier, boxType: preview!.settings.type, goldOnOpen: this.goldOnOpen, loot: { gold: this.goldOnOpen ? 0 : gold, items: preview!.entries.filter((entry) => entry.checked).map((entry) => finalizeLootItem(entry.item)) } })
    } else if (this.loot.source === 'prepared') {
      const loot = normalizePreparedLoot(source.system.loot)!
      // Fresh ids, so the same prepared box can be handed out again.
      Object.assign(box, { name: source.name, img: source.img })
      Object.assign(box.system, { tier: loot.tier, boxType: loot.type, description: source.system.description ?? '', goldOnOpen: !!source.system.goldOnOpen, loot: { gold: noGold ? 0 : loot.gold, items: loot.items.map((item) => ({ ...item, id: foundry.utils.randomID() })) } })
    } else {
      const identity = boxIdentity(this.loot.name, lootTypes)
      Object.assign(box, { name: identity.name })
      Object.assign(box.system, { tier: identity.tier, boxType: identity.boxType, quantity: Number(this.loot.quantity), notes: this.loot.notes, loot: null })
    }
    return box
  }
}

/** A box preview's form fields: its Gold, and each item's tick and count. */
function applyPreview(preview: Preview, data: any) {
  if (data.gold !== undefined) preview.gold = Math.max(0, Math.floor(Number(data.gold) || 0))
  if ('confirmGold' in data) preview.confirmGold = !!data.confirmGold
  for (const [index, entry] of preview.entries.entries()) {
    const fields = data.entry?.[index]
    if (fields === undefined) continue
    if ('checked' in fields || !preview.manual) entry.checked = !!fields.checked
    // The GM's count stands: a whole number from 1 up, or a roll formula ("1d4", "2d6+1") rolled when the box is opened.
    if (fields.quantity !== undefined && String(fields.quantity).trim() !== String(entry.item.quantity ?? '').trim()) {
      const quantity = enteredQuantity(fields.quantity, (formula) => Roll.validate(formula))
      if (quantity === null) ui.notifications.warn(game.i18n.format('CRAWLSPACE.Loot.BadQuantity', { value: fields.quantity }))
      else entry.item.quantity = quantity
    }
  }
}

/** Loot box items with prepared contents, in the world and in compendia. */
async function preparedBoxes() {
  const boxes: { uuid: string; name: string; summary: string; awarded: boolean }[] = []
  for (const item of game.items) if (item.type === 'lootBox' && normalizePreparedLoot(item.system.loot)) boxes.push(preparedEntry(item))
  for (const pack of game.packs.filter((pack: any) => pack.documentName === 'Item')) {
    const index = await pack.getIndex({ fields: ['type', 'system.loot'] })
    for (const entry of index) if (entry.type === 'lootBox' && normalizePreparedLoot(entry.system?.loot)) boxes.push(preparedEntry({ ...entry, uuid: entry.uuid ?? `Compendium.${pack.collection}.Item.${entry._id}` }))
  }
  return boxes.sort((a, b) => a.name.localeCompare(b.name))
}

function preparedEntry(item: any) {
  const loot = normalizePreparedLoot(item.system.loot)!
  const summary = [`${loot.tier} ${loot.type} (${game.i18n.format('CRAWLSPACE.Loot.FloorN', { floor: loot.floor })})`, item.system?.goldOnOpen ? game.i18n.localize('CRAWLSPACE.Loot.GoldOnOpenShort') : loot.gold ? `${loot.gold} ${game.i18n.localize('CRAWLSPACE.Crawler.Gold')}` : '', loot.items.map((entry) => `${entry.name} ×${entry.quantity ?? 1}`).join(', ')]
  return { uuid: item.uuid, name: item.name, summary: summary.filter(Boolean).join(' · '), awarded: !!item.flags?.crawlspace?.awardedTo }
}

/** The award's chat card: the System AI's achievement line, what changed, and a GM Undo. */
async function awardMessage(actor: any, award: { notification: string; before: any; after: any; box: any; itemIds: string[] }) {
  const esc = foundry.utils.escapeHTML
  const lines = [
    award.before.favor !== award.after.favor ? `${t('aiFavor')}: ${award.before.favor} → ${award.after.favor}` : '',
    award.before.popularity !== award.after.popularity ? `${t('popularity')}: ${award.before.popularity} → ${award.after.popularity}` : '',
    award.box ? `${t('BoxAwarded', { name: award.box.name, quantity: award.box.system.quantity })}` : '',
  ].filter(Boolean)
  const content = `<div class="crawl-card award-card">
    <h4 class="card-title"><i class="fa-solid fa-trophy"></i> ${t('TitleFor', { name: esc(actor.name) })}</h4>
    ${award.notification ? `<p class="system-ai">${esc(award.notification)}</p>` : ''}
    <ul>${lines.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>
    <div class="card-buttons"><button type="button" data-crawl-action="undo-award" data-tooltip="${t('UndoHint')}"><i class="fa-solid fa-rotate-left"></i> ${t('Undo')}</button></div>
  </div>`
  return ChatMessage.create({
    content,
    speaker: { alias: game.i18n.localize('CRAWLSPACE.Awards.SystemAI') },
    flags: { crawlspace: { kind: 'award', actorUuid: actor.uuid, before: award.before, after: award.after, itemIds: award.itemIds, boxId: award.box?._id ?? null } },
  })
}

/** Reverse one award (undoCrawlerAward): only while its box is still sealed and its achievement unchanged in name. */
export async function undoAward(message: any) {
  const flags = message.flags.crawlspace
  if (!game.user.isGM || flags.undone) return
  const actor = await fromUuid(flags.actorUuid)
  if (!actor) return
  const box = flags.boxId ? actor.items.get(flags.boxId) : null
  if (flags.boxId && (!box || !box.system.sealed)) return ui.notifications.warn(t('UndoOpened'))
  const details = actor.system.details
  // Unchanged values go back exactly; values changed since then lose only this award's change.
  const favor = Number(details.aiFavor) === flags.after.favor ? flags.before.favor : Number(details.aiFavor) - (flags.after.favor - flags.before.favor)
  const popularity = Number(details.popularity) === flags.after.popularity ? flags.before.popularity : Number(details.popularity) - (flags.after.popularity - flags.before.popularity)
  // Rewards linked to the awarded achievement came with it (actors/achievement-rewards.ts), so they go too.
  const rewards = actor.items.filter((item: any) => flags.itemIds.includes(item.flags?.crawlspace?.rewardOf)).map((item: any) => item.id)
  const ids = [...flags.itemIds.filter((id: string) => actor.items.has(id)), ...rewards]
  if (ids.length) await actor.deleteEmbeddedDocuments('Item', ids)
  await actor.update({ 'system.details.aiFavor': favor, 'system.details.popularity': popularity })
  await message.update({ 'flags.crawlspace.undone': true })
}

/** Open one Awards window for these crawlers, all of them ticked; a window already open for the first one takes the rest in. */
export async function openAwards(actors: any[]) {
  if (!game.user.isGM || !actors.length) return
  const open = foundry.applications.instances.get(awardsId(actors[0])) as CrawlerAwards | undefined
  if (!open) return new CrawlerAwards({ actors }).render({ force: true })
  for (const actor of actors) {
    if (!has(open.extra, actor)) open.extra.push(actor)
    if (!has(open.recipients, actor)) open.recipients.push(actor)
  }
  return open.render({ force: true })
}

/** Fill a loot box item's contents ahead of time. */
export function prepareLootBox(box: any) {
  const open = foundry.applications.instances.get(awardsId(box))
  if (open) return open.render({ force: true })
  return new CrawlerAwards({ box }).render({ force: true })
}

/**
 * A boss went down (apps/table-tools.ts offerLevels): the active GM is asked whether to open Crawler Awards for the
 * killer's party. The question lives as long as its card: an Undo that brings the boss back deletes the card, and
 * the question closes with it. Later, the card's own Crawler Awards button does the same.
 */
export function registerBossAwardsPrompt() {
  const open = new Map<string, any>()
  Hooks.on('createChatMessage', async (message: any) => {
    const flags = message.flags?.crawlspace
    if (flags?.kind !== BOSS_KILL_CARD || !game.user.isActiveGM) return
    const actors = (await Promise.all((flags.actorUuids ?? []).map((uuid: string) => fromUuid(uuid).catch(() => null)))).filter(Boolean)
    if (!actors.length) return
    const esc = foundry.utils.escapeHTML
    const dialog = new foundry.applications.api.DialogV2({
      window: { title: t('Title'), icon: 'fa-solid fa-trophy' },
      content: `<p>${esc(t('BossPrompt', { names: actors.map((actor: any) => actor.name).join(', ') }))}</p>`,
      buttons: [
        { action: 'open', label: t('BossPromptOpen'), icon: 'fa-solid fa-trophy', default: true, callback: () => openAwards(actors) },
        { action: 'later', label: t('BossPromptLater'), icon: 'fa-solid fa-clock' },
      ],
    })
    dialog.addEventListener('close', () => open.delete(message.id))
    open.set(message.id, dialog)
    await dialog.render({ force: true })
  })
  Hooks.on('deleteChatMessage', (message: any) => {
    open.get(message.id)?.close()
    open.delete(message.id)
  })
}
