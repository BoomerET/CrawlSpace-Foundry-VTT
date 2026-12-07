/**
 * Loot Table Builder (GM): which loot ruleset fills loot boxes, and the Custom ruleset's tables.
 *
 * The top bar picks the ruleset: Default (the built-in generator), Homebrew (the community d100 tables) or Custom.
 * Under it, a grid of every box kind at every tier; picking a cell shows its default contents (always in the box) and
 * its weighted loot table. Default and Homebrew can be edited too, but they never change: the first edit makes a
 * Custom copy of them (rules/loot-tables.ts editCell) and switches to it. Items and Roll Tables drop in from the
 * sidebar, compendiums and the Compendium Browser (its Add button drops onto the search button's zone).
 */
import { lootTiers, lootTypes, type LootTier, type LootType } from '../crawlspace-shared/shared/lootData'
import { contextFor } from '../loot/database'
import { cellTitle, customTables, entryLabel, lootRuleset, rollCell } from '../loot/loot-tables'
import {
  GENERATED_KINDS,
  RULESETS,
  cellKey,
  editCell,
  editWouldReplace,
  exportCustom,
  homebrewCovers,
  homebrewExtras,
  importCustom,
  newCustom,
  newId,
  parseCellKey,
  percentages,
  resetCell,
  resolveCell,
  validFormula,
  type CustomBase,
  type CustomTables,
  type LootCell,
  type LootEntryDef,
  type Ruleset,
} from '../rules/loot-tables'

const { HandlebarsApplicationMixin, ApplicationV2, DialogV2 } = foundry.applications.api

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.LootTables.${key}`, data) : game.i18n.localize(`CRAWLSPACE.LootTables.${key}`))
const ID = 'crawl-loot-tables'
type List = 'fixed' | 'entries'

const KIND_ICONS: Record<string, string> = {
  item: 'fa-solid fa-cube',
  generated: 'fa-solid fa-wand-magic-sparkles',
  gold: 'fa-solid fa-coins',
  table: 'fa-solid fa-table-list',
  rolltable: 'fa-solid fa-dice-d20',
  nothing: 'fa-solid fa-ban',
  reward: 'fa-solid fa-scroll',
}

export class LootTableBuilder extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    id: ID,
    classes: ['crawlspace', 'crawl-loot-tables'],
    position: { width: 1120, height: 760 },
    window: { title: 'CRAWLSPACE.LootTables.Title', icon: 'fa-solid fa-table-list', resizable: true },
    actions: {
      ruleset: LootTableBuilder.#onRuleset,
      cell: LootTableBuilder.#onCell,
      addEntry: LootTableBuilder.#onAddEntry,
      removeEntry: LootTableBuilder.#onRemoveEntry,
      moveEntry: LootTableBuilder.#onMoveEntry,
      openEntry: LootTableBuilder.#onOpenEntry,
      rollTest: LootTableBuilder.#onRollTest,
      resetCell: LootTableBuilder.#onResetCell,
      clearCell: LootTableBuilder.#onClearCell,
      newCustom: LootTableBuilder.#onNewCustom,
      exportTables: LootTableBuilder.#onExport,
      importTables: LootTableBuilder.#onImport,
    },
  }

  static PARTS = {
    body: { template: 'systems/crawlspace/templates/apps/loot-table-builder.hbs', scrollable: ['.ltb-grid-wrap', '.ltb-editor'] },
  }

  selected = cellKey('Adventurer', 'Bronze')
  floor = 5
  test: { gold: number; items: { name: string; quantity: string; img: string }[]; notes: string[] } | null = null
  busy = false

  get state() {
    return { ruleset: lootRuleset(), custom: customTables() }
  }

  async _prepareContext() {
    const { ruleset, custom } = this.state
    const base = ruleset === 'custom' ? (custom?.base ?? 'blank') : ruleset
    const grid = lootTypes.map((type) => ({
      type,
      cells: lootTiers.map((tier) => {
        const key = cellKey(type, tier)
        const { cell, edited, isDefault } = resolveCell(ruleset, custom, type, tier)
        return {
          key,
          tier,
          tierClass: tier.toLowerCase(),
          selected: key === this.selected,
          edited,
          // Where Homebrew has no table of its own it uses Default's.
          fallback: ruleset !== 'default' && base === 'homebrew' && !edited && !homebrewCovers(type, tier),
          empty: !cell.entries.length && !cell.fixed.length,
          label: isDefault ? t('Generator') : cell.entries.length ? t('Rows', { count: cell.entries.length }) : cell.fixed.length ? t('Fixed', { count: cell.fixed.length }) : t('Empty'),
        }
      }),
    }))
    const parsed = parseCellKey(this.selected)!
    const { cell, edited, isDefault } = resolveCell(ruleset, custom, parsed.type, parsed.tier)
    const editedCount = Object.keys(custom?.cells ?? {}).length
    return {
      rulesets: RULESETS.map((id) => ({ id, label: t(`Ruleset.${id}`), hint: t(`RulesetHint.${id}`), active: id === ruleset })),
      ruleset,
      readOnly: ruleset !== 'custom',
      banner:
        ruleset === 'custom'
          ? custom
            ? t('CustomBanner', { base: t(`Base.${custom.base}`), count: editedCount, date: custom.created ? new Date(custom.created).toLocaleDateString() : '' })
            : t('CustomNone')
          : t('ReadOnlyBanner', { name: t(`Ruleset.${ruleset}`) }),
      hasCustom: !!custom && (custom.base !== 'blank' || editedCount > 0),
      tiers: lootTiers.map((tier) => ({ tier, tierClass: tier.toLowerCase() })),
      grid,
      cell: {
        key: this.selected,
        title: cellTitle(this.selected),
        tierClass: parsed.tier.toLowerCase(),
        edited,
        isDefault,
        canReset: ruleset === 'custom' && edited,
        rolls: cell.rolls,
        rollsValid: validFormula(cell.rolls),
        fixed: this.#entryViews(cell, 'fixed'),
        entries: this.#entryViews(cell, 'entries'),
        totalWeight: cell.entries.reduce((sum, entry) => sum + Math.max(0, Number(entry.weight) || 0), 0),
      },
      copyChoices: lootTypes.flatMap((type) => lootTiers.map((tier) => cellKey(type, tier))).filter((key) => key !== this.selected).map((key) => ({ value: key, label: cellTitle(key) })),
      generatedChoices: GENERATED_KINDS.map((value) => ({ value, label: t(`Gen.${value}`) })),
      floor: this.floor,
      test: this.test,
      busy: this.busy,
    }
  }

  #entryViews(cell: LootCell, list: List) {
    const entries = cell[list]
    const chances = percentages(entries)
    return entries.map((entry, index) => ({
      ...entry,
      list,
      index,
      first: index === 0,
      last: index === entries.length - 1,
      icon: KIND_ICONS[entry.kind] ?? 'fa-solid fa-question',
      label: entryLabel(entry),
      kindLabel: t(`Kind.${entry.kind}`),
      chance: chances[index],
      quantityHint: t(`QuantityHint.${entry.kind}`),
      quantityValid: entry.kind === 'reward' || entry.kind === 'nothing' || validFormula(entry.quantity, entry.kind === 'gold'),
      hasQuantity: entry.kind !== 'reward' && entry.kind !== 'nothing',
      isGenerated: entry.kind === 'generated',
      isTable: entry.kind === 'table',
      openable: !!entry.uuid,
    }))
  }

  _onFirstRender(context: any, options: any) {
    super._onFirstRender(context, options)
    // The root lives across renders, so these go on once.
    this.element.addEventListener('dragover', (event: DragEvent) => {
      if ((event.target as HTMLElement).closest('[data-drop]')) event.preventDefault()
    })
    this.element.addEventListener('drop', (event: DragEvent) => this.#onDrop(event))
    this.element.addEventListener('change', (event) => this.#onChange(event))
  }

  _onRender(context: any, options: any) {
    super._onRender(context, options)
    this.element.querySelector('.ltb-cell.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  /** Every change goes through here: copy-on-edit for Default and Homebrew, then save. */
  async #edit(change: (cell: LootCell) => LootCell | void) {
    const state = this.state
    if (editWouldReplace(state)) {
      const ok = await DialogV2.confirm({ window: { title: t('Title') }, content: `<p>${t('ReplaceCustom', { base: t(`Base.${state.custom!.base}`), name: t(`Ruleset.${state.ruleset}`) })}</p>`, rejectClose: false })
      if (!ok) return this.render()
    }
    const result = editCell(state, this.selected, change)
    await this.#save(result.custom, 'custom')
    if (result.created && state.ruleset !== 'custom') ui.notifications.info(t('CopyMade', { name: t(`Ruleset.${state.ruleset}`) }))
  }

  async #save(custom: CustomTables | null, ruleset: Ruleset) {
    const before = homebrewExtras(lootRuleset(), customTables())
    if (custom) await game.settings.set('crawlspace', 'lootCustomTables', custom)
    if (lootRuleset() !== ruleset) await game.settings.set('crawlspace', 'lootRuleset', ruleset)
    this.test = null
    this.render()
    // The Homebrew spell lists and random items are set at load.
    if (before !== homebrewExtras(ruleset, custom ?? customTables())) await foundry.applications.settings.SettingsConfig.reloadConfirm({ world: true })
  }

  #entry(target: HTMLElement) {
    const row = target.closest<HTMLElement>('[data-entry]')
    return row ? { list: row.dataset.list as List, index: Number(row.dataset.index) } : null
  }

  async #onChange(event: Event) {
    const input = event.target as HTMLInputElement
    if (input.name === 'floor') {
      this.floor = Math.max(1, Math.min(18, Math.floor(Number(input.value)) || 1))
      return
    }
    if (input.name === 'copyFrom') {
      const from = input.value
      if (!from) return
      const { ruleset, custom } = this.state
      const parsed = parseCellKey(from)!
      const source = foundry.utils.deepClone(resolveCell(ruleset, custom, parsed.type, parsed.tier).cell)
      // Copied entries get new ids; a sub-table pointing at this cell would loop, so it is dropped.
      const fresh = (entry: LootEntryDef) => ({ ...entry, id: newId() })
      return this.#edit(() => ({ rolls: source.rolls, fixed: source.fixed.map(fresh), entries: source.entries.map(fresh).filter((entry) => entry.cell !== this.selected) }))
    }
    if (input.name === 'rolls') return this.#edit((cell) => void (cell.rolls = input.value.trim() || '0'))
    const at = this.#entry(input)
    const field = input.dataset.field
    if (!at || !field) return
    return this.#edit((cell) => {
      const entry = cell[at.list][at.index]
      if (!entry) return
      if (field === 'weight') entry.weight = Math.max(0, Math.floor(Number(input.value)) || 0)
      else if (field === 'quantity') entry.quantity = input.value.trim() || '1'
      else if (field === 'gen') entry.gen = input.value as any
      else if (field === 'cell' && parseCellKey(input.value)) entry.cell = input.value
    })
  }

  async #onDrop(event: DragEvent) {
    const zone = (event.target as HTMLElement).closest<HTMLElement>('[data-drop]')
    if (!zone) return
    event.preventDefault()
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    if (!data?.uuid || !['Item', 'RollTable'].includes(data.type)) return ui.notifications.warn(t('DropWhat'))
    const document: any = await fromUuid(data.uuid)
    if (!document) return
    const list = zone.dataset.drop as List
    const entry: LootEntryDef =
      document.documentName === 'RollTable'
        ? { id: newId(), kind: 'rolltable', weight: 1, quantity: '1', uuid: document.uuid, name: document.name, img: document.img }
        : { id: newId(), kind: 'item', weight: 1, quantity: '1', uuid: document.uuid, name: document.name, img: document.img }
    return this.#edit((cell) => void cell[list].push(entry))
  }

  static async #onRuleset(this: LootTableBuilder, _event: Event, target: HTMLElement) {
    const ruleset = target.dataset.ruleset as Ruleset
    const { custom } = this.state
    if (ruleset === 'custom' && !custom) {
      const base = await this.#askBase()
      if (!base) return
      return this.#save(newCustom(base), 'custom')
    }
    return this.#save(null, ruleset)
  }

  /** Where a new Custom ruleset starts: a copy of Default or Homebrew, or a blank template. */
  async #askBase(): Promise<CustomBase | null> {
    const choice = await DialogV2.wait({
      window: { title: t('NewCustomTitle') },
      content: `<p>${t('NewCustomHint')}</p>`,
      buttons: (['blank', 'default', 'homebrew'] as const).map((base, index) => ({ action: base, label: t(`Start.${base}`), default: index === 0 })),
      rejectClose: false,
    })
    return (['blank', 'default', 'homebrew'] as string[]).includes(choice as string) ? (choice as CustomBase) : null
  }

  static async #onNewCustom(this: LootTableBuilder) {
    const { custom } = this.state
    const base = await this.#askBase()
    if (!base) return
    if (custom && Object.keys(custom.cells).length) {
      const ok = await DialogV2.confirm({ window: { title: t('Title') }, content: `<p>${t('ReplaceAll', { count: Object.keys(custom.cells).length })}</p>`, rejectClose: false })
      if (!ok) return
    }
    return this.#save(newCustom(base), 'custom')
  }

  static #onCell(this: LootTableBuilder, _event: Event, target: HTMLElement) {
    this.selected = target.dataset.key ?? this.selected
    this.test = null
    this.render()
  }

  static async #onAddEntry(this: LootTableBuilder, _event: Event, target: HTMLElement) {
    const list = target.dataset.list as List
    const kind = target.dataset.kind as LootEntryDef['kind']
    const entry: LootEntryDef = { id: newId(), kind, weight: 1, quantity: '1' }
    if (kind === 'gold') entry.quantity = 'tier'
    if (kind === 'generated') entry.gen = 'item'
    if (kind === 'table') {
      const parsed = parseCellKey(this.selected)!
      // A sensible first pick: the same kind one tier down (or up, from Bronze).
      const at = lootTiers.indexOf(parsed.tier)
      entry.cell = cellKey(parsed.type, lootTiers[at > 0 ? at - 1 : 1])
    }
    return this.#edit((cell) => void cell[list].push(entry))
  }

  static #onRemoveEntry(this: LootTableBuilder, _event: Event, target: HTMLElement) {
    const at = this.#entry(target)
    if (!at) return
    return this.#edit((cell) => void cell[at.list].splice(at.index, 1))
  }

  static #onMoveEntry(this: LootTableBuilder, _event: Event, target: HTMLElement) {
    const at = this.#entry(target)
    if (!at) return
    const to = at.index + Number(target.dataset.step)
    return this.#edit((cell) => {
      const list = cell[at.list]
      if (to < 0 || to >= list.length) return
      ;[list[at.index], list[to]] = [list[to], list[at.index]]
    })
  }

  static async #onOpenEntry(this: LootTableBuilder, _event: Event, target: HTMLElement) {
    const at = this.#entry(target)
    if (!at) return
    const parsed = parseCellKey(this.selected)!
    const entry = resolveCell(lootRuleset(), customTables(), parsed.type, parsed.tier).cell[at.list][at.index]
    if (entry?.kind === 'table' && entry.cell) {
      this.selected = entry.cell
      return this.render()
    }
    const document: any = entry?.uuid ? await fromUuid(entry.uuid) : null
    document?.sheet?.render(true)
  }

  /** Roll this cell as a box would, without giving anything. */
  static async #onRollTest(this: LootTableBuilder) {
    if (this.busy) return
    this.busy = true
    this.render()
    try {
      const parsed = parseCellKey(this.selected)!
      const { context } = await contextFor(null, this.floor)
      context.floor = this.floor
      const { cell } = resolveCell(lootRuleset(), customTables(), parsed.type, parsed.tier)
      const rolled = await rollCell(cell, this.selected, parsed.tier as LootTier, parsed.type as LootType, context)
      this.test = {
        gold: rolled.gold,
        items: rolled.items.map(({ item }: any) => ({ name: item.name, quantity: String(item.quantity ?? 1), img: item.foundry?.img ?? 'icons/svg/item-bag.svg' })),
        notes: rolled.notes,
      }
    } catch (error: any) {
      ui.notifications.error(error.message)
    } finally {
      this.busy = false
      this.render()
    }
  }

  static async #onResetCell(this: LootTableBuilder) {
    const custom = customTables()
    if (!custom) return
    return this.#save(resetCell(custom, this.selected), 'custom')
  }

  static #onClearCell(this: LootTableBuilder) {
    return this.#edit(() => ({ rolls: '1', entries: [], fixed: [] }))
  }

  static #onExport(this: LootTableBuilder) {
    const custom = customTables()
    if (!custom) return ui.notifications.warn(t('NothingToExport'))
    foundry.utils.saveDataToFile(exportCustom(custom), 'application/json', `crawlspace-loot-tables-${game.world.id}.json`)
  }

  static async #onImport(this: LootTableBuilder) {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.addEventListener('change', async () => {
      const file = input.files?.[0]
      if (!file) return
      try {
        const imported = importCustom(await foundry.utils.readTextFromFile(file))
        const ok = await DialogV2.confirm({ window: { title: t('Title') }, content: `<p>${t('ImportConfirm', { count: Object.keys(imported.cells).length, base: t(`Base.${imported.base}`) })}</p>`, rejectClose: false })
        if (!ok) return
        await this.#save(imported, 'custom')
        ui.notifications.info(t('Imported'))
      } catch (error: any) {
        ui.notifications.error(game.i18n.localize(error.message))
      }
    })
    input.click()
  }
}

export function openLootTableBuilder(key?: string) {
  if (!game.user.isGM) return
  const open = foundry.applications.instances.get(ID) as LootTableBuilder | undefined
  const app = open ?? new LootTableBuilder()
  if (key && parseCellKey(key)) app.selected = key
  return app.render({ force: true })
}

/** One entry row, in the default contents and the loot table. */
const ENTRY_PARTIAL = `<li class="ltb-entry kind-{{kind}}" data-entry data-list="{{list}}" data-index="{{index}}">
  <span class="ltb-entry-icon">{{#if img}}<img src="{{img}}" alt="">{{else}}<i class="{{icon}}"></i>{{/if}}</span>
  <div class="ltb-entry-main">
    {{#if isGenerated}}<select data-field="gen" aria-label="{{kindLabel}}">{{selectOptions @root.generatedChoices selected=gen valueAttr="value" labelAttr="label"}}</select>
    {{else if isTable}}<select data-field="cell" aria-label="{{kindLabel}}">{{selectOptions @root.copyChoices selected=cell valueAttr="value" labelAttr="label"}}</select>
    {{else if openable}}<a class="ltb-entry-name" data-action="openEntry">{{label}}</a>
    {{else}}<span class="ltb-entry-name">{{label}}</span>{{/if}}
    <small>{{kindLabel}}</small>
  </div>
  {{#if hasQuantity}}<label class="ltb-field" data-tooltip="{{quantityHint}}"><span>×</span><input type="text" data-field="quantity" value="{{quantity}}" class="{{#unless quantityValid}}invalid{{/unless}}"></label>{{/if}}
  {{#if weighted}}
  <label class="ltb-field" data-tooltip="{{localize 'CRAWLSPACE.LootTables.WeightHint'}}"><i class="fa-solid fa-scale-unbalanced"></i><input type="number" data-field="weight" value="{{weight}}" min="0" step="1"></label>
  <span class="ltb-chance" data-tooltip="{{localize 'CRAWLSPACE.LootTables.ChanceHint'}}"><span class="ltb-bar" style="width: {{chance}}%"></span><span class="ltb-pct">{{chance}}%</span></span>
  {{/if}}
  <span class="ltb-entry-tools">
    {{#if isTable}}<button type="button" class="icon" data-action="openEntry" data-tooltip="{{localize 'CRAWLSPACE.LootTables.GoTo'}}"><i class="fa-solid fa-arrow-right"></i></button>{{/if}}
    <button type="button" class="icon" data-action="moveEntry" data-step="-1" {{disabled first}} data-tooltip="{{localize 'CRAWLSPACE.LootTables.Up'}}"><i class="fa-solid fa-chevron-up"></i></button>
    <button type="button" class="icon" data-action="moveEntry" data-step="1" {{disabled last}} data-tooltip="{{localize 'CRAWLSPACE.LootTables.Down'}}"><i class="fa-solid fa-chevron-down"></i></button>
    <button type="button" class="icon" data-action="removeEntry" data-tooltip="{{localize 'CRAWLSPACE.LootTables.Remove'}}"><i class="fa-solid fa-trash"></i></button>
  </span>
</li>`

export function registerLootTableBuilder() {
  Handlebars.registerPartial('ltbEntry', ENTRY_PARTIAL)
}
