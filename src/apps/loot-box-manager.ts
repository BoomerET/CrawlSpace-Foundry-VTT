/**
 * Loot Box Manager (GM): which loot system fills loot boxes, and the GM's Custom systems.
 *
 * It opens on a landing page: the three kinds of system (Default, Homebrew, and any number of named Custom ones), which
 * one is active, and five tools. Every tool works on the system being viewed, which is not necessarily the active one;
 * nothing here switches the active system except "Make active".
 * - Quick Settings: generosity, extra rewards per tier, gold on or off, for the whole system.
 * - Loot Boxes: a searchable browser of box kinds (favorites, recently edited, filters) and the box editor: guaranteed
 *   rewards, random rewards (frequency presets, or exact weights in advanced mode, with live chances), the box's own
 *   settings, templates, copy from and copy to, reset, and a test roll.
 * - Bulk Edit: one change to many boxes, with a preview of what changes, and undo.
 * - Loot Simulator: roll a box 1 to 1,000 times without giving anything, and see what comes out.
 * - Advanced: the kind × tier matrix, with row, column and cell selection for copy, paste, reset and bulk edit.
 * Default and Homebrew never change: the first edit to either saves a new Custom copy of it (not made active).
 * Items and Roll Tables drop in from the sidebar, compendiums and the Compendium Browser.
 */
import { lootTiers, lootTypes, type LootTier, type LootType } from '../crawlspace-shared/shared/lootData'
import { contextFor } from '../loot/database'
import {
  activeSystem,
  cellTitle,
  customSystems,
  deleteSystem,
  entryLabel,
  getSystem,
  lootRuleset,
  managerPrefs,
  missingRefs,
  rollCell,
  saveSystem,
  setActiveSystem,
  setManagerPrefs,
  simulateBox,
  systemName,
} from '../loot/loot-tables'
import {
  ALL_KEYS,
  BULK_FILTERS,
  BULK_OPS,
  FREQUENCIES,
  GENERATED_KINDS,
  IMPORT_MODES,
  QUICK_DEFAULTS,
  TEMPLATES,
  applyBulk,
  boxSettings,
  bulkTargets,
  cellIssues,
  cellKey,
  cellKinds,
  copyCell,
  editCell,
  entrySig,
  exportSystem,
  frequencyOf,
  frequencyWeight,
  homebrewCovers,
  importFile,
  isBuiltin,
  mergeImport,
  newId,
  newSystem,
  parseCellKey,
  passesFilter,
  percentages,
  quickSettings,
  recentKeys,
  resetCell,
  resolveCell,
  templateCell,
  tenth,
  validFormula,
  type BaseId,
  type BulkFilter,
  type BulkOp,
  type CopyPart,
  type GeneratedKind,
  type Imported,
  type LootCell,
  type LootEntryDef,
  type LootSystem,
  type Template,
} from '../rules/loot-tables'

const { HandlebarsApplicationMixin, ApplicationV2, DialogV2 } = foundry.applications.api

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.LootTables.${key}`, data) : game.i18n.localize(`CRAWLSPACE.LootTables.${key}`))
const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))
const ID = 'crawl-loot-tables'
type List = 'fixed' | 'entries'
const VIEWS = ['home', 'quick', 'boxes', 'bulk', 'sim', 'matrix'] as const
type View = (typeof VIEWS)[number]
const VIEW_ICONS: Record<View, string> = {
  home: 'fa-solid fa-house',
  quick: 'fa-solid fa-sliders',
  boxes: 'fa-solid fa-box-open',
  bulk: 'fa-solid fa-layer-group',
  sim: 'fa-solid fa-flask',
  matrix: 'fa-solid fa-table-cells',
}
const BROWSER_FILTERS = ['all', 'customized', 'favorites', 'generated', 'curated'] as const
const SIM_COUNTS = [1, 10, 100, 1000]

const KIND_ICONS: Record<string, string> = {
  item: 'fa-solid fa-cube',
  generated: 'fa-solid fa-wand-magic-sparkles',
  gold: 'fa-solid fa-coins',
  table: 'fa-solid fa-table-list',
  rolltable: 'fa-solid fa-dice-d20',
  nothing: 'fa-solid fa-ban',
  reward: 'fa-solid fa-scroll',
}

/** A new reward of a kind, as the add buttons make it. */
function blankEntry(kind: LootEntryDef['kind'], key: string, gen: GeneratedKind = 'item'): LootEntryDef {
  const entry: LootEntryDef = { id: newId(), kind, weight: frequencyWeight('common'), quantity: '1' }
  if (kind === 'gold') entry.quantity = 'tier'
  if (kind === 'generated') entry.gen = gen
  if (kind === 'table') {
    const parsed = parseCellKey(key) ?? { type: 'Adventurer', tier: 'Silver' as LootTier }
    // A sensible first pick: the same kind one tier down (or up, from Bronze).
    const at = lootTiers.indexOf(parsed.tier)
    entry.cell = cellKey(parsed.type, lootTiers[at > 0 ? at - 1 : 1])
  }
  return entry
}

/** Form values from a dialog's form: one value per name, or every checked value. */
const formValues = (form: HTMLFormElement) => {
  const data = new FormData(form)
  return { get: (name: string) => String(data.get(name) ?? ''), all: (name: string) => data.getAll(name).map(String) }
}

export class LootBoxManager extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    id: ID,
    classes: ['crawlspace', 'crawl-loot-tables'],
    position: { width: 1180, height: 800 },
    window: { title: 'CRAWLSPACE.LootTables.Title', icon: 'fa-solid fa-boxes-stacked', resizable: true },
    actions: {
      view: LootBoxManager.#onView,
      viewSystem: LootBoxManager.#onViewSystem,
      activate: LootBoxManager.#onActivate,
      newSystem: LootBoxManager.#onNewSystem,
      renameSystem: LootBoxManager.#onRenameSystem,
      duplicateSystem: LootBoxManager.#onDuplicateSystem,
      deleteSystem: LootBoxManager.#onDeleteSystem,
      favorite: LootBoxManager.#onFavorite,
      browserFilter: LootBoxManager.#onBrowserFilter,
      pickType: LootBoxManager.#onPickType,
      pickBox: LootBoxManager.#onPickBox,
      pickTier: LootBoxManager.#onPickTier,
      addEntry: LootBoxManager.#onAddEntry,
      removeEntry: LootBoxManager.#onRemoveEntry,
      moveEntry: LootBoxManager.#onMoveEntry,
      duplicateEntry: LootBoxManager.#onDuplicateEntry,
      openEntry: LootBoxManager.#onOpenEntry,
      equalize: LootBoxManager.#onEqualize,
      toggleAdvanced: LootBoxManager.#onToggleAdvanced,
      copyTo: LootBoxManager.#onCopyTo,
      resetCell: LootBoxManager.#onResetCell,
      resetSettings: LootBoxManager.#onResetSettings,
      rollTest: LootBoxManager.#onRollTest,
      quickReset: LootBoxManager.#onQuickReset,
      quickResetAll: LootBoxManager.#onQuickResetAll,
      bulkAll: LootBoxManager.#onBulkAll,
      bulkPick: LootBoxManager.#onBulkPick,
      bulkApply: LootBoxManager.#onBulkApply,
      bulkUndo: LootBoxManager.#onBulkUndo,
      bulkClearKeys: LootBoxManager.#onBulkClearKeys,
      simRun: LootBoxManager.#onSimRun,
      simEdit: LootBoxManager.#onSimEdit,
      matrixCell: LootBoxManager.#onMatrixCell,
      matrixRow: LootBoxManager.#onMatrixRow,
      matrixCol: LootBoxManager.#onMatrixCol,
      matrixSelectMode: LootBoxManager.#onMatrixSelectMode,
      matrixClear: LootBoxManager.#onMatrixClear,
      matrixCopy: LootBoxManager.#onMatrixCopy,
      matrixPaste: LootBoxManager.#onMatrixPaste,
      matrixReset: LootBoxManager.#onMatrixReset,
      matrixBulk: LootBoxManager.#onMatrixBulk,
      exportTables: LootBoxManager.#onExport,
      importTables: LootBoxManager.#onImport,
    },
  }

  static PARTS = {
    body: { template: 'systems/crawlspace/templates/apps/loot-box-manager.hbs', scrollable: ['.lbm-scroll', '.lbm-browser-list', '.lbm-editor'] },
  }

  view: View = 'home'
  /** The system the tools show and change (not necessarily the active one). */
  viewing = lootRuleset()
  selected = cellKey('Adventurer', 'Bronze')
  browserFilter: (typeof BROWSER_FILTERS)[number] = 'all'
  search = ''
  advanced = false
  floor = 5
  test: { gold: number; items: { name: string; quantity: string; img: string }[]; notes: string[] } | null = null
  busy = false
  bulk = {
    types: new Set<string>(lootTypes),
    tiers: new Set<string>(lootTiers),
    filter: 'all' as BulkFilter,
    op: 'setRolls' as (typeof BULK_OPS)[number],
    value: '1',
    delta: 1,
    factor: 1.5,
    match: '',
    from: 'item' as GeneratedKind,
    to: 'consumable' as GeneratedKind,
    entry: null as LootEntryDef | null,
    /** Boxes picked in the matrix (instead of kinds × tiers). */
    keys: null as string[] | null,
  }
  undo: { id: string; before: LootSystem | null; viewing: string; count: number } | null = null
  sim = { system: '', key: cellKey('Adventurer', 'Bronze'), floor: 5, count: 0, stats: null as any, sample: null as any, missing: [] as string[] }
  marked = new Set<string>()
  selectMode = false
  matrixFilter: BulkFilter = 'all'
  clipboard: { cell: LootCell; from: string } | null = null

  get system(): LootSystem {
    return getSystem(this.viewing)
  }

  async _prepareContext() {
    const systems = customSystems()
    if (!isBuiltin(this.viewing) && !systems[this.viewing]) this.viewing = lootRuleset()
    const active = lootRuleset()
    const system = this.system
    const context: any = {
      view: this.view,
      views: VIEWS.map((id) => ({ id, label: t(`View.${id}`), icon: VIEW_ICONS[id], active: id === this.view })),
      viewing: this.viewing,
      viewingName: systemName(this.viewing, systems),
      readOnly: isBuiltin(this.viewing),
      isActive: this.viewing === active,
      activeName: systemName(active, systems),
      systemChoices: this.#systemChoices(systems),
      partial: `systems/crawlspace/templates/apps/loot-box-manager/${this.view}.hbs`,
    }
    context.banner = context.readOnly ? t('ReadOnlyBanner', { name: context.viewingName }) : ''
    context.showBanner = !!context.banner && ['quick', 'boxes', 'bulk', 'matrix'].includes(this.view)
    if (this.view === 'home') Object.assign(context, this.#homeContext(systems, active))
    if (this.view === 'quick') Object.assign(context, this.#quickContext(system))
    if (this.view === 'boxes') Object.assign(context, this.#boxesContext(system))
    if (this.view === 'bulk') Object.assign(context, this.#bulkContext(system))
    if (this.view === 'sim') Object.assign(context, this.#simContext(systems))
    if (this.view === 'matrix') Object.assign(context, this.#matrixContext(system))
    return context
  }

  #systemChoices(systems: Record<string, LootSystem>) {
    return [
      { value: 'default', label: t('Ruleset.default'), group: t('BuiltIn') },
      { value: 'homebrew', label: t('Ruleset.homebrew'), group: t('BuiltIn') },
      ...Object.values(systems).map((system) => ({ value: system.id, label: system.name, group: t('Ruleset.custom') })),
    ]
  }

  #homeContext(systems: Record<string, LootSystem>, active: string) {
    const custom = Object.values(systems)
      .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))
      .map((system) => ({
        id: system.id,
        name: system.name,
        base: t(`Base.${system.base}`),
        changed: Object.keys(system.cells).length,
        quick: Object.keys(system.quick ?? {}).length > 0,
        active: system.id === active,
        viewing: system.id === this.viewing,
        updated: system.updated ? new Date(system.updated).toLocaleDateString() : '',
      }))
    return {
      builtins: (['default', 'homebrew'] as const).map((id) => ({ id, icon: id === 'default' ? 'fa-gears' : 'fa-scroll', label: t(`Ruleset.${id}`), hint: t(`RulesetHint.${id}`), active: id === active, viewing: id === this.viewing })),
      custom,
      customActive: !isBuiltin(active),
      tools: (['quick', 'boxes', 'bulk', 'sim', 'matrix'] as const).map((id) => ({ id, label: t(`View.${id}`), hint: t(`ViewHint.${id}`), icon: VIEW_ICONS[id] })),
    }
  }

  #quickContext(system: LootSystem) {
    const quick = quickSettings(system)
    const own = system.quick ?? {}
    return {
      generosity: quick.generosity,
      generosityPct: Math.floor(quick.generosity * 100),
      generositySet: own.generosity !== undefined,
      gold: quick.gold,
      goldSet: own.gold !== undefined,
      bonuses: lootTiers.map((tier) => ({ tier, tierClass: tier.toLowerCase(), value: quick.bonus[tier], set: own.bonus?.[tier] !== undefined })),
      anySet: Object.keys(own).length > 0,
      onLabel: t('On'),
      defaults: QUICK_DEFAULTS,
    }
  }

  #boxesContext(system: LootSystem) {
    const parsed = parseCellKey(this.selected)!
    const favorites = managerPrefs().favorites
    const types = lootTypes
      .map((type) => {
        const tiers = lootTiers.map((tier) => {
          const key = cellKey(type, tier)
          const { cell, edited } = resolveCell(system, type, tier)
          return { tier, key, tierClass: tier.toLowerCase(), edited, selected: key === this.selected, kinds: cellKinds(cell) }
        })
        return {
          type,
          favorite: favorites.includes(type),
          selected: type === parsed.type,
          tiers,
          edited: tiers.filter((tier) => tier.edited).length,
          generated: tiers.some((tier) => tier.kinds.generated),
          curated: tiers.some((tier) => tier.kinds.curated),
        }
      })
      .filter((row) => {
        if (this.browserFilter === 'customized') return row.edited > 0
        if (this.browserFilter === 'favorites') return row.favorite
        if (this.browserFilter === 'generated') return row.generated
        if (this.browserFilter === 'curated') return row.curated
        return true
      })
      .sort((a, b) => Number(b.favorite) - Number(a.favorite))
    const recent = recentKeys(system)
      .slice(0, 6)
      .map((key) => ({ key, label: cellTitle(key), tierClass: parseCellKey(key)!.tier.toLowerCase() }))
    return {
      browserFilters: BROWSER_FILTERS.map((id) => ({ id, label: t(`Filter.${id}`), active: id === this.browserFilter })),
      search: this.search,
      types,
      recent,
      box: this.#boxContext(system, parsed.type, parsed.tier),
      templates: TEMPLATES.map((id) => ({ value: id, label: t(`Template.${id}`) })),
      copyChoices: ALL_KEYS.filter((key) => key !== this.selected).map((key) => ({ value: key, label: cellTitle(key) })),
      cellChoices: ALL_KEYS.map((key) => ({ value: key, label: cellTitle(key) })),
      generatedChoices: GENERATED_KINDS.map((value) => ({ value, label: t(`Gen.${value}`) })),
      frequencies: FREQUENCIES.map(([value, weight]) => ({ value, label: t(`Frequency.${value}`), weight })),
      advanced: this.advanced,
      floor: this.floor,
      test: this.test,
      busy: this.busy,
    }
  }

  #boxContext(system: LootSystem, type: LootType, tier: LootTier) {
    const key = cellKey(type, tier)
    const { cell, edited, isDefault, inherited } = resolveCell(system, type, tier)
    const settings = boxSettings(system, cell, tier)
    const quick = quickSettings(system)
    const own = cell.settings ?? {}
    const lookup = (target: string) => {
      const at = parseCellKey(target)
      return at ? resolveCell(system, at.type, at.tier).cell : null
    }
    const issues = cellIssues(cell, key, lookup, entryLabel).map((issue) => t(`Issue.${issue.code}`, { name: issue.name ?? '' }))
    const kinds = cellKinds(cell)
    return {
      key,
      type,
      tier,
      title: cellTitle(key),
      tierClass: tier.toLowerCase(),
      tiers: lootTiers.map((other) => ({ tier: other, tierClass: other.toLowerCase(), selected: other === tier, edited: resolveCell(system, type, other).edited })),
      edited,
      inherited,
      isDefault,
      generated: kinds.generated,
      curated: kinds.curated,
      fallback: system.base === 'homebrew' && !edited && !homebrewCovers(type, tier),
      canReset: !isBuiltin(system.id) && edited,
      rolls: cell.rolls,
      rollsValid: validFormula(cell.rolls),
      fixed: this.#entryViews(cell, 'fixed'),
      entries: this.#entryViews(cell, 'entries'),
      settings: {
        generosity: own.generosity ?? '',
        generosityInherit: quick.generosity,
        bonus: own.bonus ?? '',
        bonusInherit: quick.bonus[tier],
        gold: own.gold === undefined ? '' : own.gold ? 'on' : 'off',
        goldInheritLabel: t('Inherit', { value: quick.gold ? t('On') : t('Off') }),
        unique: settings.unique,
        any: Object.keys(own).length > 0,
      },
      issues,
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
      frequency: frequencyOf(entry.weight) ?? 'custom',
      customWeight: !frequencyOf(entry.weight),
      quantityHint: t(`QuantityHint.${entry.kind}`),
      quantityValid: entry.kind === 'reward' || entry.kind === 'nothing' || validFormula(entry.quantity, entry.kind === 'gold'),
      hasQuantity: entry.kind !== 'reward' && entry.kind !== 'nothing',
      isGenerated: entry.kind === 'generated',
      isTable: entry.kind === 'table',
      openable: !!entry.uuid,
    }))
  }

  /** The bulk change the form describes, or null while it's missing something. */
  #bulkChange(): BulkOp | null {
    const bulk = this.bulk
    switch (bulk.op) {
      case 'setRolls':
        return validFormula(bulk.value) ? { op: 'setRolls', value: bulk.value } : null
      case 'addRolls':
        return { op: 'addRolls', delta: bulk.delta }
      case 'addFixed':
      case 'addRandom':
        return bulk.entry ? { op: bulk.op, entry: bulk.entry } : null
      case 'removeFixed':
      case 'removeRandom':
        return bulk.match ? { op: bulk.op, match: bulk.match } : null
      case 'replace':
        return bulk.match && bulk.entry ? { op: 'replace', match: bulk.match, entry: bulk.entry } : null
      case 'scaleWeights':
        return { op: 'scaleWeights', factor: bulk.factor, match: bulk.match || undefined }
      case 'scaleGold':
      case 'scaleGenerated':
        return { op: bulk.op, factor: bulk.factor }
      case 'replaceGen':
        return bulk.from !== bulk.to ? { op: 'replaceGen', from: bulk.from, to: bulk.to } : null
      default:
        return { op: bulk.op } as BulkOp
    }
  }

  #bulkKeys(system: LootSystem) {
    if (this.bulk.keys) return this.bulk.keys.filter((key) => passesFilter(system, key, this.bulk.filter))
    return bulkTargets(system, [...this.bulk.types], [...this.bulk.tiers], this.bulk.filter)
  }

  #bulkContext(system: LootSystem) {
    const bulk = this.bulk
    const keys = this.#bulkKeys(system)
    const change = this.#bulkChange()
    const preview = change ? applyBulk(system, keys, change).changed : []
    // Rewards the chosen boxes have, for the remove, replace and weight changes.
    const matches = new Map<string, string>()
    const lists = bulk.op === 'removeFixed' ? ['fixed'] : bulk.op === 'removeRandom' || bulk.op === 'scaleWeights' ? ['entries'] : ['fixed', 'entries']
    for (const key of keys) {
      const parsed = parseCellKey(key)!
      const { cell } = resolveCell(system, parsed.type, parsed.tier)
      for (const list of lists) for (const entry of cell[list as List]) matches.set(entrySig(entry), entryLabel(entry))
    }
    const needs = {
      value: bulk.op === 'setRolls',
      delta: bulk.op === 'addRolls',
      factor: ['scaleWeights', 'scaleGold', 'scaleGenerated'].includes(bulk.op),
      match: ['removeFixed', 'removeRandom', 'replace', 'scaleWeights'].includes(bulk.op),
      entry: ['addFixed', 'addRandom', 'replace'].includes(bulk.op),
      gens: bulk.op === 'replaceGen',
    }
    return {
      bulk: { ...bulk, types: undefined, tiers: undefined },
      bulkTypes: lootTypes.map((type) => ({ type, checked: bulk.types.has(type) })),
      bulkTiers: lootTiers.map((tier) => ({ tier, tierClass: tier.toLowerCase(), checked: bulk.tiers.has(tier) })),
      bulkPicked: bulk.keys ? bulk.keys.length : 0,
      bulkFilters: BULK_FILTERS.map((id) => ({ value: id, label: t(`Filter.${id}`) })),
      bulkOps: BULK_OPS.map((id) => ({ value: id, label: t(`Bulk.${id}`) })),
      opHint: t(`BulkHint.${bulk.op}`),
      needs,
      matches: [...matches].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
      matchPrompt: bulk.op === 'scaleWeights' ? t('AnyReward') : t('PickReward'),
      bulkEntry: bulk.entry ? { label: entryLabel(bulk.entry), icon: KIND_ICONS[bulk.entry.kind], img: bulk.entry.img } : null,
      generatedChoices: GENERATED_KINDS.map((value) => ({ value, label: t(`Gen.${value}`) })),
      targetCount: keys.length,
      ready: !!change,
      preview: preview.map((key) => ({ key, label: cellTitle(key), tierClass: parseCellKey(key)!.tier.toLowerCase() })),
      previewCount: preview.length,
      undo: this.undo ? { count: this.undo.count } : null,
    }
  }

  #simContext(systems: Record<string, LootSystem>) {
    const sim = this.sim
    if (!sim.system) sim.system = this.viewing
    const parsed = parseCellKey(sim.key)!
    const stats = sim.stats
    let results: any = null
    if (stats) {
      const per = (value: number) => tenth(value / Math.max(1, stats.boxes))
      results = {
        boxes: stats.boxes,
        rewards: stats.rewards,
        avgRewards: per(stats.rewards),
        avgGold: per(stats.gold),
        guaranteed: per(stats.guaranteed),
        random: per(stats.random),
        empty: stats.empty,
        items: stats.items.slice(0, 40).map((row: any) => ({ ...row, pct: tenth((row.boxes / stats.boxes) * 100), bar: Math.min(100, Math.floor((row.boxes / stats.boxes) * 100)) })),
        more: Math.max(0, stats.items.length - 40),
        odds: stats.odds.map((row: any) => ({ ...row, diff: tenth(row.simulated - row.expected), off: stats.picks >= 100 && Math.abs(row.simulated - row.expected) >= Math.max(3, row.expected / 2) })),
        generated: Object.entries(stats.generated).map(([gen, count]) => ({ label: t(`Gen.${gen}`), count, avg: per(count as number) })),
        issues: sim.stats.issues ?? [],
        sample: sim.sample,
        // One box: show that box (its own roll), not counts from a separate one.
        single: stats.boxes === 1 && !!sim.sample,
      }
    }
    return {
      simSystemChoices: this.#systemChoices(systems),
      simSystem: sim.system,
      simType: parsed.type,
      simTier: parsed.tier,
      simTypes: lootTypes.map((type) => ({ value: type, label: type })),
      simTiers: lootTiers.map((tier) => ({ value: tier, label: tier })),
      simFloor: sim.floor,
      simCounts: SIM_COUNTS.map((count) => ({ count, label: count.toLocaleString() })),
      simTitle: cellTitle(sim.key),
      results,
      busy: this.busy,
    }
  }

  #matrixContext(system: LootSystem) {
    return {
      tiers: lootTiers.map((tier) => ({ tier, tierClass: tier.toLowerCase() })),
      grid: lootTypes.map((type) => ({
        type,
        cells: lootTiers.map((tier) => {
          const key = cellKey(type, tier)
          const { cell, edited, inherited } = resolveCell(system, type, tier)
          const kinds = cellKinds(cell)
          return {
            key,
            tier,
            tierClass: tier.toLowerCase(),
            selected: key === this.selected,
            marked: this.marked.has(key),
            dim: !passesFilter(system, key, this.matrixFilter),
            edited,
            inherited,
            generated: kinds.generated,
            curated: kinds.curated,
            rows: cell.entries.length,
            empty: !cell.entries.length && !cell.fixed.length,
          }
        }),
      })),
      matrixFilters: BULK_FILTERS.map((id) => ({ value: id, label: t(`Filter.${id}`) })),
      matrixFilter: this.matrixFilter,
      markedCount: this.marked.size,
      selectMode: this.selectMode,
      pasteReady: !!this.clipboard && this.marked.size > 0,
      pasteHint: this.clipboard ? t('PasteHint', { box: cellTitle(this.clipboard.from) }) : t('PasteEmpty'),
      markRow: t('MarkRow'),
      markColumn: t('MarkColumn'),
      selectedTitle: cellTitle(this.selected),
    }
  }

  _onFirstRender(context: any, options: any) {
    super._onFirstRender(context, options)
    // The root lives across renders, so these go on once.
    this.element.addEventListener('dragover', (event: DragEvent) => {
      if ((event.target as HTMLElement).closest('[data-drop]')) event.preventDefault()
    })
    this.element.addEventListener('drop', (event: DragEvent) => this.#onDrop(event))
    this.element.addEventListener('change', (event) => this.#onChange(event))
    this.element.addEventListener('input', (event) => {
      const input = event.target as HTMLInputElement
      if (input.name === 'search') {
        this.search = input.value
        this.#filterBrowser()
      }
      if (input.name === 'quick-generosity-range') {
        const label = (this.element as HTMLElement).querySelector<HTMLElement>('[data-generosity-label]')
        if (label) label.textContent = `${Math.floor(Number(input.value) * 100)}%`
      }
    })
  }

  _onRender(context: any, options: any) {
    super._onRender(context, options)
    this.#filterBrowser()
    this.element.querySelector('.lbm-type.selected')?.scrollIntoView({ block: 'nearest' })
  }

  /** The browser's search box hides kinds without re-rendering (so typing keeps focus). */
  #filterBrowser() {
    const query = this.search.trim().toLowerCase()
    for (const row of (this.element as HTMLElement).querySelectorAll<HTMLElement>('.lbm-type')) row.hidden = !!query && !String(row.dataset.type).toLowerCase().includes(query)
  }

  /**
   * Every change goes through here. Default and Homebrew never change: a change to either is saved as a new Custom
   * copy (not made active), which becomes the system being viewed.
   */
  async #mutate(change: (system: LootSystem) => LootSystem) {
    let system = this.system
    const builtin = isBuiltin(system.id)
    if (builtin) system = newSystem(this.#uniqueName(t('CopyName', { name: systemName(system.id) })), system.base)
    const before = builtin ? null : system
    const next = change(system)
    await saveSystem(next)
    if (builtin) {
      this.viewing = next.id
      ui.notifications.info(t('CopyMade', { name: systemName(before?.id ?? 'default'), copy: next.name }))
    }
    this.test = null
    this.render()
    return { system: next, before, created: builtin }
  }

  #editBox(change: (cell: LootCell) => LootCell | void) {
    return this.#mutate((system) => editCell(system, this.selected, change))
  }

  #uniqueName(name: string) {
    const names = new Set(Object.values(customSystems()).map((system) => system.name))
    if (!names.has(name)) return name
    for (let count = 2; ; count++) if (!names.has(`${name} ${count}`)) return `${name} ${count}`
  }

  #entry(target: HTMLElement) {
    const row = target.closest<HTMLElement>('[data-entry]')
    return row ? { list: row.dataset.list as List, index: Number(row.dataset.index) } : null
  }

  async #onChange(event: Event) {
    const input = event.target as HTMLInputElement
    const name = input.name
    const value = input.value
    if (name === 'search') return
    if (name === 'viewing') {
      this.viewing = value
      this.test = null
      this.undo = null
      return this.render()
    }
    if (name === 'floor') {
      this.floor = Math.max(1, Math.min(18, Math.floor(Number(value)) || 1))
      return
    }
    // Quick Settings.
    if (name === 'quick-generosity' || name === 'quick-generosity-range') {
      const generosity = Math.max(0, Math.min(10, Number(value)))
      if (!Number.isFinite(generosity)) return this.render()
      return this.#mutate((system) => ({ ...system, quick: { ...system.quick, generosity }, updated: Date.now() }))
    }
    if (name === 'quick-gold') return this.#mutate((system) => ({ ...system, quick: { ...system.quick, gold: input.checked }, updated: Date.now() }))
    if (name.startsWith('quick-bonus-')) {
      const tier = name.slice('quick-bonus-'.length) as LootTier
      const bonus = Math.max(-20, Math.min(20, Math.floor(Number(value)) || 0))
      return this.#mutate((system) => ({ ...system, quick: { ...system.quick, bonus: { ...(system.quick.bonus ?? {}), [tier]: bonus } }, updated: Date.now() }))
    }
    // The box editor.
    if (name === 'template') return this.#applyTemplate(value as Template)
    if (name === 'copyFrom') {
      if (!value) return
      const parsed = parseCellKey(value)!
      const source = resolveCell(this.system, parsed.type, parsed.tier).cell
      return this.#editBox((cell) => copyCell(source, cell, ['all'], this.selected))
    }
    if (name === 'rolls') return this.#editBox((cell) => void (cell.rolls = value.trim() || '0'))
    if (input.dataset.setting) {
      const setting = input.dataset.setting
      return this.#editBox((cell) => {
        const settings: any = { ...(cell.settings ?? {}) }
        if (setting === 'unique') settings.unique = input.checked || undefined
        else if (setting === 'gold') settings.gold = value === '' ? undefined : value === 'on'
        else if (value.trim() === '') delete settings[setting]
        else settings[setting] = Number(value)
        for (const key of Object.keys(settings)) if (settings[key] === undefined) delete settings[key]
        cell.settings = settings
      })
    }
    // Bulk edit.
    if (name.startsWith('bulk-')) return this.#onBulkChange(input)
    // Simulator.
    if (name.startsWith('sim-')) {
      const sim = this.sim
      const parsed = parseCellKey(sim.key)!
      if (name === 'sim-system') sim.system = value
      if (name === 'sim-type') sim.key = cellKey(value, parsed.tier)
      if (name === 'sim-tier') sim.key = cellKey(parsed.type, value)
      if (name === 'sim-floor') sim.floor = Math.max(1, Math.min(18, Math.floor(Number(value)) || 1))
      sim.stats = null
      sim.sample = null
      return this.render()
    }
    if (name === 'matrix-filter') {
      this.matrixFilter = value as BulkFilter
      return this.render()
    }
    const at = this.#entry(input)
    const field = input.dataset.field
    if (!at || !field) return
    return this.#editBox((cell) => {
      const entry = cell[at.list][at.index]
      if (!entry) return
      if (field === 'weight') entry.weight = Math.max(0, Math.floor(Number(value)) || 0)
      else if (field === 'frequency' && value !== 'custom') entry.weight = frequencyWeight(value)
      else if (field === 'quantity') entry.quantity = value.trim() || '1'
      else if (field === 'gen') entry.gen = value as GeneratedKind
      else if (field === 'cell' && parseCellKey(value)) entry.cell = value
    })
  }

  async #applyTemplate(template: Template) {
    if (!template) return
    const { type, tier } = parseCellKey(this.selected)!
    const { edited } = resolveCell(this.system, type, tier)
    let cell: LootCell | null = null
    if (template === 'copy') {
      const picked = await this.#pickBox()
      if (!picked) return this.render()
      const at = parseCellKey(picked.key)!
      cell = copyCell(resolveCell(getSystem(picked.system), at.type, at.tier).cell, templateCell('blank', type, tier), ['all'], this.selected)
    } else cell = templateCell(template, type, tier)
    if (edited && !(await this.#confirm(t('ReplaceTable', { box: cellTitle(this.selected) })))) return this.render()
    return this.#editBox(() => cell!)
  }

  /** A box to copy, from any system. */
  async #pickBox(): Promise<{ system: string; key: string } | null> {
    const systems = this.#systemChoices(customSystems())
    const options = (list: { value: string; label: string }[], selected: string) => list.map((item) => `<option value="${esc(item.value)}" ${item.value === selected ? 'selected' : ''}>${esc(item.label)}</option>`).join('')
    const content = `<div class="crawl-lbm-dialog">
      <label>${t('System')} <select name="system">${options(systems, this.viewing)}</select></label>
      <label>${t('Box')} <select name="key">${options(ALL_KEYS.map((key) => ({ value: key, label: cellTitle(key) })), this.selected)}</select></label>
    </div>`
    const result = await DialogV2.wait({
      window: { title: t('Template.copy') },
      content,
      buttons: [{ action: 'ok', label: t('Copy'), default: true, callback: (_event: any, button: any) => ({ system: button.form.elements.system.value, key: button.form.elements.key.value }) }, { action: 'cancel', label: t('Cancel') }],
      rejectClose: false,
    })
    return result && typeof result === 'object' ? (result as any) : null
  }

  async #confirm(text: string) {
    return !!(await DialogV2.confirm({ window: { title: t('Title') }, content: `<p>${text}</p>`, rejectClose: false }))
  }

  async #onDrop(event: DragEvent) {
    const zone = (event.target as HTMLElement).closest<HTMLElement>('[data-drop]')
    if (!zone) return
    event.preventDefault()
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    if (!data?.uuid || !['Item', 'RollTable'].includes(data.type)) return ui.notifications.warn(t('DropWhat'))
    const document: any = await fromUuid(data.uuid)
    if (!document) return
    const entry: LootEntryDef = { id: newId(), kind: document.documentName === 'RollTable' ? 'rolltable' : 'item', weight: frequencyWeight('common'), quantity: '1', uuid: document.uuid, name: document.name, img: document.img }
    if (zone.dataset.drop === 'bulk') {
      this.bulk.entry = entry
      return this.render()
    }
    const list = zone.dataset.drop as List
    return this.#editBox((cell) => void cell[list].push(entry))
  }

  /* ---------- Navigation and systems ---------- */

  static #onView(this: LootBoxManager, _event: Event, target: HTMLElement) {
    this.view = (target.dataset.view as View) ?? 'home'
    this.test = null
    this.render()
  }

  static #onViewSystem(this: LootBoxManager, _event: Event, target: HTMLElement) {
    this.viewing = target.dataset.id ?? this.viewing
    if (target.dataset.view) this.view = target.dataset.view as View
    this.undo = null
    this.render()
  }

  static async #onActivate(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const id = target.dataset.id ?? this.viewing
    await setActiveSystem(id)
    ui.notifications.info(t('Activated', { name: systemName(id) }))
    this.render()
  }

  static async #onNewSystem(this: LootBoxManager) {
    const systems = Object.values(customSystems())
    const existing = systems.map((system) => `<option value="${esc(system.id)}">${esc(system.name)}</option>`).join('')
    const radio = (value: string, label: string, hint: string, checked = false, extra = '') =>
      `<label class="lbm-radio"><input type="radio" name="from" value="${value}" ${checked ? 'checked' : ''}> <span><strong>${label}</strong><small>${hint}</small>${extra}</span></label>`
    const content = `<div class="crawl-lbm-dialog">
      <label>${t('SystemName')} <input type="text" name="name" value="${esc(this.#uniqueName(t('NewName')))}" autofocus></label>
      <fieldset><legend>${t('StartFrom')}</legend>
        ${radio('default', t('Start.default'), t('StartHint.default'), true)}
        ${radio('homebrew', t('Start.homebrew'), t('StartHint.homebrew'))}
        ${systems.length ? radio('existing', t('Start.existing'), t('StartHint.existing'), false, `<select name="existing">${existing}</select>`) : ''}
        ${radio('blank', t('Start.blank'), t('StartHint.blank'))}
      </fieldset>
      <p class="hint">${t('NotActivated')}</p>
    </div>`
    const result: any = await DialogV2.wait({
      window: { title: t('NewSystemTitle'), icon: 'fa-solid fa-file-circle-plus' },
      position: { width: 460 },
      content,
      buttons: [
        { action: 'ok', label: t('Create'), icon: 'fa-solid fa-check', default: true, callback: (_event: any, button: any) => ({ name: button.form.elements.name.value, from: formValues(button.form).get('from'), existing: button.form.elements.existing?.value }) },
        { action: 'cancel', label: t('Cancel') },
      ],
      rejectClose: false,
    })
    if (!result || typeof result !== 'object') return
    const name = this.#uniqueName(String(result.name ?? '').trim() || t('NewName'))
    const from: BaseId | LootSystem = result.from === 'existing' ? (customSystems()[result.existing] ?? 'default') : (result.from as BaseId)
    const system = newSystem(name, from)
    await saveSystem(system)
    this.viewing = system.id
    ui.notifications.info(t('Created', { name }))
    this.render()
  }

  static async #onRenameSystem(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const system = customSystems()[target.dataset.id ?? '']
    if (!system) return
    const name = await DialogV2.wait({
      window: { title: t('Rename') },
      content: `<div class="crawl-lbm-dialog"><label>${t('SystemName')} <input type="text" name="name" value="${esc(system.name)}" autofocus></label></div>`,
      buttons: [{ action: 'ok', label: t('Rename'), default: true, callback: (_event: any, button: any) => String(button.form.elements.name.value ?? '').trim() }, { action: 'cancel', label: t('Cancel') }],
      rejectClose: false,
    })
    if (typeof name !== 'string' || !name || name === 'cancel' || name === system.name) return
    await saveSystem({ ...system, name: name.slice(0, 80), updated: Date.now() })
    this.render()
  }

  static async #onDuplicateSystem(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const system = customSystems()[target.dataset.id ?? '']
    if (!system) return
    const copy = newSystem(this.#uniqueName(t('CopyName', { name: system.name })), system)
    await saveSystem(copy)
    this.viewing = copy.id
    this.render()
  }

  static async #onDeleteSystem(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const system = customSystems()[target.dataset.id ?? '']
    if (!system) return
    const active = lootRuleset() === system.id
    if (!(await this.#confirm(t(active ? 'DeleteActive' : 'DeleteConfirm', { name: esc(system.name), count: Object.keys(system.cells).length })))) return
    await deleteSystem(system.id)
    if (this.viewing === system.id) this.viewing = lootRuleset()
    this.render()
  }

  /* ---------- Box browser and editor ---------- */

  static async #onFavorite(this: LootBoxManager, event: Event, target: HTMLElement) {
    event.stopPropagation()
    const type = target.dataset.type ?? ''
    const { favorites } = managerPrefs()
    await setManagerPrefs({ favorites: favorites.includes(type) ? favorites.filter((other) => other !== type) : [...favorites, type] })
    this.render()
  }

  static #onBrowserFilter(this: LootBoxManager, _event: Event, target: HTMLElement) {
    this.browserFilter = (target.dataset.filter as any) ?? 'all'
    this.render()
  }

  static #onPickType(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const tier = parseCellKey(this.selected)!.tier
    this.selected = cellKey(target.dataset.type ?? 'Adventurer', tier)
    this.test = null
    this.render()
  }

  static #onPickBox(this: LootBoxManager, _event: Event, target: HTMLElement) {
    if (!parseCellKey(target.dataset.key ?? '')) return
    this.selected = target.dataset.key!
    this.view = 'boxes'
    this.test = null
    this.render()
  }

  static #onPickTier(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const type = parseCellKey(this.selected)!.type
    this.selected = cellKey(type, target.dataset.tier ?? 'Bronze')
    this.test = null
    this.render()
  }

  static #onAddEntry(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const list = target.dataset.list as List
    const entry = blankEntry(target.dataset.kind as LootEntryDef['kind'], this.selected)
    return this.#editBox((cell) => {
      cell[list].push(entry)
      // A first random reward in a box that never rolls: roll once.
      if (list === 'entries' && cell.entries.length === 1 && (cell.rolls === '0' || !cell.rolls)) cell.rolls = '1'
    })
  }

  static #onRemoveEntry(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const at = this.#entry(target)
    if (!at) return
    return this.#editBox((cell) => void cell[at.list].splice(at.index, 1))
  }

  static #onMoveEntry(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const at = this.#entry(target)
    if (!at) return
    const to = at.index + Number(target.dataset.step)
    return this.#editBox((cell) => {
      const list = cell[at.list]
      if (to < 0 || to >= list.length) return
      ;[list[at.index], list[to]] = [list[to], list[at.index]]
    })
  }

  static #onDuplicateEntry(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const at = this.#entry(target)
    if (!at) return
    return this.#editBox((cell) => {
      const entry = cell[at.list][at.index]
      if (entry) cell[at.list].splice(at.index + 1, 0, { ...foundry.utils.deepClone(entry), id: newId() })
    })
  }

  static async #onOpenEntry(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const at = this.#entry(target)
    if (!at) return
    const parsed = parseCellKey(this.selected)!
    const entry = resolveCell(this.system, parsed.type, parsed.tier).cell[at.list][at.index]
    if (entry?.kind === 'table' && entry.cell) {
      this.selected = entry.cell
      return this.render()
    }
    const document: any = entry?.uuid ? await fromUuid(entry.uuid) : null
    document?.sheet?.render(true)
  }

  static #onEqualize(this: LootBoxManager) {
    return this.#editBox((cell) => {
      for (const entry of cell.entries) entry.weight = frequencyWeight('common')
    })
  }

  static #onToggleAdvanced(this: LootBoxManager) {
    this.advanced = !this.advanced
    this.render()
  }

  static async #onResetCell(this: LootBoxManager) {
    if (isBuiltin(this.viewing)) return
    if (!(await this.#confirm(t('ResetConfirm', { box: cellTitle(this.selected) })))) return
    return this.#mutate((system) => resetCell(system, this.selected))
  }

  static #onResetSettings(this: LootBoxManager) {
    return this.#editBox((cell) => void delete cell.settings)
  }

  /** Copy this box to other kinds and tiers. */
  static async #onCopyTo(this: LootBoxManager) {
    const parsed = parseCellKey(this.selected)!
    const source = resolveCell(this.system, parsed.type, parsed.tier).cell
    const check = (name: string, value: string, label: string, checked = false) => `<label class="lbm-check"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked ? 'checked' : ''}> ${esc(label)}</label>`
    const content = `<div class="crawl-lbm-dialog lbm-copy-to">
      <p class="hint">${t('CopyToHint', { box: cellTitle(this.selected) })}</p>
      <fieldset><legend>${t('Tiers')} <a data-all="tier">${t('All')}</a> · <a data-none="tier">${t('None')}</a></legend><div class="lbm-checks">${lootTiers.map((tier) => check('tier', tier, tier, true)).join('')}</div></fieldset>
      <fieldset><legend>${t('Kinds')} <a data-all="type">${t('All')}</a> · <a data-none="type">${t('None')}</a></legend><div class="lbm-checks lbm-checks-wide">${lootTypes.map((type) => check('type', type, type, type === parsed.type)).join('')}</div></fieldset>
      <fieldset><legend>${t('CopyWhat')}</legend><div class="lbm-checks">${(['all', 'fixed', 'entries', 'weights', 'settings'] as const).map((part) => check('part', part, t(`CopyPart.${part}`), part === 'all')).join('')}</div></fieldset>
      <p class="lbm-copy-count"></p>
    </div>`
    const count = (form: HTMLFormElement) => {
      const values = formValues(form)
      const keys = values.all('type').flatMap((type) => values.all('tier').map((tier) => cellKey(type, tier))).filter((key) => key !== this.selected)
      return { keys, parts: values.all('part') as CopyPart[] }
    }
    const result: any = await DialogV2.wait({
      window: { title: t('CopyToTitle', { box: cellTitle(this.selected) }), icon: 'fa-solid fa-clone' },
      position: { width: 640 },
      content,
      render: (_event: any, dialog: any) => {
        const form = dialog.element.querySelector('form') as HTMLFormElement
        const update = () => {
          const { keys, parts } = count(form)
          const line = form.querySelector('.lbm-copy-count')
          if (line) line.textContent = parts.length ? t('CopyToCount', { count: keys.length }) : t('CopyToNoParts')
        }
        form.addEventListener('change', update)
        form.addEventListener('click', (event) => {
          const link = (event.target as HTMLElement).closest<HTMLElement>('[data-all],[data-none]')
          if (!link) return
          const name = link.dataset.all ?? link.dataset.none
          for (const box of form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)) box.checked = !!link.dataset.all
          update()
        })
        update()
      },
      buttons: [{ action: 'ok', label: t('CopyApply'), icon: 'fa-solid fa-clone', default: true, callback: (_event: any, button: any) => count(button.form) }, { action: 'cancel', label: t('Cancel') }],
      rejectClose: false,
    })
    if (!result || typeof result !== 'object' || !result.keys.length || !result.parts.length) return
    await this.#mutate((system) => {
      let next = system
      for (const key of result.keys) next = editCell(next, key, (cell) => copyCell(source, cell, result.parts, key))
      return next
    })
    ui.notifications.info(t('CopiedTo', { count: result.keys.length }))
  }

  /** Roll this box as if it were opened, without giving anything. */
  static async #onRollTest(this: LootBoxManager) {
    if (this.busy) return
    this.busy = true
    this.render()
    try {
      const parsed = parseCellKey(this.selected)!
      const { context } = await contextFor(null, this.floor)
      context.floor = this.floor
      const system = this.system
      const { cell } = resolveCell(system, parsed.type, parsed.tier)
      const rolled = await rollCell(cell, this.selected, parsed.tier, parsed.type, context, system)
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

  /* ---------- Quick Settings ---------- */

  static #onQuickReset(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const field = target.dataset.field ?? ''
    return this.#mutate((system) => {
      const quick: any = foundry.utils.deepClone(system.quick ?? {})
      if (field.startsWith('bonus.')) {
        delete quick.bonus?.[field.slice(6)]
        if (quick.bonus && !Object.keys(quick.bonus).length) delete quick.bonus
      } else delete quick[field]
      return { ...system, quick, updated: Date.now() }
    })
  }

  static async #onQuickResetAll(this: LootBoxManager) {
    if (!(await this.#confirm(t('QuickResetConfirm')))) return
    return this.#mutate((system) => ({ ...system, quick: {}, updated: Date.now() }))
  }

  /* ---------- Bulk edit ---------- */

  #onBulkChange(input: HTMLInputElement) {
    const bulk = this.bulk
    const value = input.value
    switch (input.name) {
      case 'bulk-type':
        input.checked ? bulk.types.add(value) : bulk.types.delete(value)
        break
      case 'bulk-tier':
        input.checked ? bulk.tiers.add(value) : bulk.tiers.delete(value)
        break
      case 'bulk-filter':
        bulk.filter = value as BulkFilter
        break
      case 'bulk-op':
        bulk.op = value as any
        bulk.match = ''
        break
      case 'bulk-value':
        bulk.value = value.trim()
        break
      case 'bulk-delta':
        bulk.delta = Math.max(-20, Math.min(20, Math.floor(Number(value)) || 0))
        break
      case 'bulk-factor':
        bulk.factor = Math.max(0, Math.min(10, Number(value) || 0))
        break
      case 'bulk-match':
        bulk.match = value
        break
      case 'bulk-from':
        bulk.from = value as GeneratedKind
        break
      case 'bulk-to':
        bulk.to = value as GeneratedKind
        break
    }
    this.render()
  }

  static #onBulkAll(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const group = target.dataset.group === 'tiers' ? this.bulk.tiers : this.bulk.types
    const all: readonly string[] = target.dataset.group === 'tiers' ? lootTiers : lootTypes
    group.clear()
    if (target.dataset.value === 'all') for (const value of all) group.add(value)
    this.render()
  }

  static #onBulkPick(this: LootBoxManager, _event: Event, target: HTMLElement) {
    const kind = target.dataset.kind as LootEntryDef['kind']
    this.bulk.entry = blankEntry(kind, this.selected, (target.dataset.gen as GeneratedKind) ?? 'item')
    this.render()
  }

  static #onBulkClearKeys(this: LootBoxManager) {
    this.bulk.keys = null
    this.render()
  }

  static async #onBulkApply(this: LootBoxManager) {
    const change = this.#bulkChange()
    if (!change) return
    const keys = this.#bulkKeys(this.system)
    const preview = applyBulk(this.system, keys, change).changed
    if (!preview.length) return ui.notifications.warn(t('BulkNothing'))
    const destructive = ['resetTable', 'removeFixed', 'removeRandom', 'replace', 'resetSettings'].includes(change.op)
    if (destructive && !(await this.#confirm(t('BulkConfirm', { count: preview.length, op: t(`Bulk.${change.op}`) })))) return
    const viewing = this.viewing
    let changed: string[] = []
    const result = await this.#mutate((system) => {
      const applied = applyBulk(system, keys, change)
      changed = applied.changed
      return applied.system
    })
    this.undo = { id: result.system.id, before: result.before, viewing, count: changed.length }
    ui.notifications.info(t('BulkDone', { count: changed.length }))
    this.render()
  }

  static async #onBulkUndo(this: LootBoxManager) {
    const undo = this.undo
    if (!undo) return
    if (undo.before) await saveSystem(undo.before)
    else await deleteSystem(undo.id)
    this.viewing = undo.viewing
    this.undo = null
    ui.notifications.info(t('BulkUndone', { count: undo.count }))
    this.render()
  }

  /* ---------- Simulator ---------- */

  static async #onSimRun(this: LootBoxManager, _event: Event, target: HTMLElement) {
    if (this.busy) return
    const count = Math.max(1, Math.min(1000, Number(target.dataset.count) || 1))
    const sim = this.sim
    const system = getSystem(sim.system || this.viewing)
    this.busy = true
    this.render()
    try {
      const { cell, stats } = simulateBox(system, sim.key, sim.floor, count)
      const parsed = parseCellKey(sim.key)!
      const lookup = (target: string) => {
        const at = parseCellKey(target)
        return at ? resolveCell(system, at.type, at.tier).cell : null
      }
      const missing = (await missingRefs({ [sim.key]: cell })).map((row) => t('Issue.missingItem', { name: row.name }))
      ;(stats as any).issues = [...cellIssues(cell, sim.key, lookup, entryLabel).map((issue) => t(`Issue.${issue.code}`, { name: issue.name ?? '' })), ...missing]
      sim.stats = stats
      sim.count = count
      sim.sample = null
      // One box: roll it for real (items made, nothing given), as the editor's test does.
      if (count === 1) {
        const { context } = await contextFor(null, sim.floor)
        context.floor = sim.floor
        const rolled = await rollCell(cell, sim.key, parsed.tier, parsed.type, context, system)
        sim.sample = { gold: rolled.gold, items: rolled.items.map(({ item }: any) => ({ name: item.name, quantity: String(item.quantity ?? 1), img: item.foundry?.img ?? 'icons/svg/item-bag.svg' })), notes: rolled.notes }
      }
    } catch (error: any) {
      console.error(error)
      ui.notifications.error(error.message)
    } finally {
      this.busy = false
      this.render()
    }
  }

  static #onSimEdit(this: LootBoxManager) {
    this.viewing = this.sim.system || this.viewing
    this.selected = this.sim.key
    this.view = 'boxes'
    this.render()
  }

  /* ---------- Advanced matrix ---------- */

  static #onMatrixCell(this: LootBoxManager, event: MouseEvent, target: HTMLElement) {
    const key = target.dataset.key ?? ''
    if (!parseCellKey(key)) return
    if (this.selectMode || event.shiftKey || event.ctrlKey || event.metaKey) {
      this.marked.has(key) ? this.marked.delete(key) : this.marked.add(key)
      this.selected = key
      return this.render()
    }
    this.selected = key
    this.view = 'boxes'
    this.render()
  }

  #markAll(keys: string[]) {
    const all = keys.every((key) => this.marked.has(key))
    for (const key of keys) all ? this.marked.delete(key) : this.marked.add(key)
    this.render()
  }

  static #onMatrixRow(this: LootBoxManager, _event: Event, target: HTMLElement) {
    this.#markAll(lootTiers.map((tier) => cellKey(target.dataset.type ?? '', tier)))
  }

  static #onMatrixCol(this: LootBoxManager, _event: Event, target: HTMLElement) {
    this.#markAll(lootTypes.map((type) => cellKey(type, target.dataset.tier ?? '')))
  }

  static #onMatrixSelectMode(this: LootBoxManager) {
    this.selectMode = !this.selectMode
    this.render()
  }

  static #onMatrixClear(this: LootBoxManager) {
    this.marked.clear()
    this.render()
  }

  static #onMatrixCopy(this: LootBoxManager) {
    const parsed = parseCellKey(this.selected)!
    this.clipboard = { cell: foundry.utils.deepClone(resolveCell(this.system, parsed.type, parsed.tier).cell), from: this.selected }
    ui.notifications.info(t('Copied', { box: cellTitle(this.selected) }))
    this.render()
  }

  static async #onMatrixPaste(this: LootBoxManager) {
    const clip = this.clipboard
    const keys = [...this.marked].filter((key) => key !== clip?.from)
    if (!clip || !keys.length) return
    if (!(await this.#confirm(t('PasteConfirm', { box: cellTitle(clip.from), count: keys.length })))) return
    await this.#mutate((system) => keys.reduce((next, key) => editCell(next, key, (cell) => copyCell(clip.cell, cell, ['all'], key)), system))
  }

  static async #onMatrixReset(this: LootBoxManager) {
    if (isBuiltin(this.viewing)) return
    const keys = [...this.marked].filter((key) => this.system.cells[key])
    if (!keys.length) return ui.notifications.warn(t('ResetNothing'))
    if (!(await this.#confirm(t('ResetMany', { count: keys.length })))) return
    await this.#mutate((system) => keys.reduce((next, key) => resetCell(next, key), system))
  }

  static #onMatrixBulk(this: LootBoxManager) {
    if (!this.marked.size) return
    this.bulk.keys = [...this.marked]
    this.view = 'bulk'
    this.render()
  }

  /* ---------- Import and export ---------- */

  static async #onExport(this: LootBoxManager) {
    const system = this.system
    const radio = (value: string, label: string, checked = false, extra = '') => `<label class="lbm-radio"><input type="radio" name="scope" value="${value}" ${checked ? 'checked' : ''}> <span><strong>${label}</strong>${extra}</span></label>`
    const check = (name: string, value: string, checked = false) => `<label class="lbm-check"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked ? 'checked' : ''}> ${esc(value)}</label>`
    const parsed = parseCellKey(this.selected)!
    const content = `<div class="crawl-lbm-dialog">
      <p class="hint">${t('ExportHint', { name: esc(systemName(system.id)) })}</p>
      ${radio('system', t('ExportScope.system'), true)}
      ${isBuiltin(system.id) ? '' : radio('overrides', t('ExportScope.overrides'))}
      ${radio('types', t('ExportScope.types'), false, `<div class="lbm-checks lbm-checks-wide">${lootTypes.map((type) => check('type', type, type === parsed.type)).join('')}</div>`)}
      ${radio('tiers', t('ExportScope.tiers'), false, `<div class="lbm-checks">${lootTiers.map((tier) => check('tier', tier, tier === parsed.tier)).join('')}</div>`)}
      ${radio('box', t('ExportScope.box', { box: cellTitle(this.selected) }))}
      ${radio('quick', t('ExportScope.quick'))}
    </div>`
    const result: any = await DialogV2.wait({
      window: { title: t('Export'), icon: 'fa-solid fa-file-export' },
      position: { width: 640 },
      content,
      buttons: [
        { action: 'ok', label: t('Export'), icon: 'fa-solid fa-download', default: true, callback: (_event: any, button: any) => ({ scope: formValues(button.form).get('scope'), types: formValues(button.form).all('type'), tiers: formValues(button.form).all('tier') }) },
        { action: 'cancel', label: t('Cancel') },
      ],
      rejectClose: false,
    })
    if (!result || typeof result !== 'object') return
    const json = exportSystem(system, result.scope, { types: result.types, tiers: result.tiers, key: this.selected })
    const slug = systemName(system.id).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'loot'
    foundry.utils.saveDataToFile(json, 'application/json', `crawlspace-loot-${slug}-${result.scope}.json`)
  }

  static async #onImport(this: LootBoxManager) {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.addEventListener('change', async () => {
      const file = input.files?.[0]
      if (!file) return
      try {
        const imported = importFile(await foundry.utils.readTextFromFile(file))
        await this.#importDialog(imported)
      } catch (error: any) {
        ui.notifications.error(game.i18n.localize(error.message))
      }
    })
    input.click()
  }

  /** Preview an import, pick what to bring in and how, then apply it (never made active). */
  async #importDialog(imported: Imported) {
    const systems = Object.values(customSystems())
    const keys = ALL_KEYS.filter((key) => imported.cells[key])
    const missing = await missingRefs(imported.cells)
    const byType = new Map<string, string[]>()
    for (const key of keys) {
      const { type } = parseCellKey(key)!
      byType.set(type, [...(byType.get(type) ?? []), key])
    }
    const boxes = [...byType]
      .map(([type, list]) => `<div class="lbm-import-type"><strong>${esc(type)}</strong> ${list.map((key) => `<label class="lbm-check"><input type="checkbox" name="key" value="${esc(key)}" checked> ${esc(parseCellKey(key)!.tier)}</label>`).join('')}</div>`)
      .join('')
    const target = !isBuiltin(this.viewing) ? this.viewing : (systems[0]?.id ?? '')
    const modes = IMPORT_MODES.filter((mode) => mode === 'new' || systems.length)
      .map((mode) => `<label class="lbm-radio"><input type="radio" name="mode" value="${mode}" ${mode === (systems.length ? 'merge' : 'new') ? 'checked' : ''}> <span><strong>${t(`ImportMode.${mode}`)}</strong><small>${t(`ImportModeHint.${mode}`)}</small></span></label>`)
      .join('')
    const content = `<div class="crawl-lbm-dialog lbm-import">
      <p>${t('ImportSummary', { name: esc(imported.name), base: t(`Base.${imported.base}`), count: keys.length })}</p>
      ${imported.dropped ? `<p class="lbm-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${t('ImportDropped', { count: imported.dropped })}</p>` : ''}
      ${missing.length ? `<p class="lbm-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${t('ImportMissing', { count: missing.length })}</p><ul class="lbm-missing">${missing.slice(0, 12).map((row) => `<li>${esc(row.name)} <small>${esc(cellTitle(row.key))}</small></li>`).join('')}</ul>` : ''}
      ${keys.length ? `<fieldset><legend>${t('ImportBoxes')}</legend><div class="lbm-import-boxes">${boxes}</div></fieldset>` : ''}
      ${imported.quick ? `<label class="lbm-check"><input type="checkbox" name="quick" checked> ${t('ImportQuick')}</label>` : ''}
      <fieldset><legend>${t('ImportHow')}</legend>${modes}</fieldset>
      ${systems.length ? `<label>${t('ImportInto')} <select name="target">${systems.map((system) => `<option value="${esc(system.id)}" ${system.id === target ? 'selected' : ''}>${esc(system.name)}</option>`).join('')}</select></label>` : ''}
      <label>${t('ImportNewName')} <input type="text" name="name" value="${esc(this.#uniqueName(imported.name))}"></label>
      <p class="hint">${t('NotActivated')}</p>
    </div>`
    const result: any = await DialogV2.wait({
      window: { title: t('Import'), icon: 'fa-solid fa-file-import' },
      position: { width: 640 },
      content,
      buttons: [
        {
          action: 'ok',
          label: t('Import'),
          icon: 'fa-solid fa-check',
          default: true,
          callback: (_event: any, button: any) => {
            const values = formValues(button.form)
            return { keys: values.all('key'), quick: values.get('quick') === 'on', mode: values.get('mode'), target: values.get('target'), name: values.get('name').trim() }
          },
        },
        { action: 'cancel', label: t('Cancel') },
      ],
      rejectClose: false,
    })
    if (!result || typeof result !== 'object') return
    if (result.mode === 'new') {
      const system = newSystem(this.#uniqueName(result.name || imported.name), imported.base)
      const merged = mergeImport(system, imported, result.keys, 'replace', result.quick)
      await saveSystem(merged.system)
      this.viewing = merged.system.id
      ui.notifications.info(t('ImportedNew', { name: merged.system.name, count: merged.changed.length }))
    } else {
      const into = customSystems()[result.target]
      if (!into) return
      const merged = mergeImport(into, imported, result.keys, result.mode, result.quick)
      await saveSystem(merged.system)
      this.viewing = into.id
      ui.notifications.info(t('Imported', { name: into.name, count: merged.changed.length }))
    }
    this.render()
  }
}

export function openLootBoxManager(key?: string) {
  if (!game.user.isGM) return
  const open = foundry.applications.instances.get(ID) as LootBoxManager | undefined
  const app = open ?? new LootBoxManager()
  if (key && parseCellKey(key)) {
    app.selected = key
    app.viewing = activeSystem().id
    app.view = 'boxes'
  }
  return app.render({ force: true })
}

/** One reward row, in guaranteed and random rewards. */
const ENTRY_PARTIAL = `<li class="ltb-entry kind-{{kind}}" data-entry data-list="{{list}}" data-index="{{index}}">
  <span class="ltb-entry-icon">{{#if img}}<img src="{{img}}" alt="">{{else}}<i class="{{icon}}"></i>{{/if}}</span>
  <div class="ltb-entry-main">
    {{#if isGenerated}}<select data-field="gen" aria-label="{{kindLabel}}">{{selectOptions @root.generatedChoices selected=gen valueAttr="value" labelAttr="label"}}</select>
    {{else if isTable}}<select data-field="cell" aria-label="{{kindLabel}}">{{selectOptions @root.cellChoices selected=cell valueAttr="value" labelAttr="label"}}</select>
    {{else if openable}}<a class="ltb-entry-name" data-action="openEntry">{{label}}</a>
    {{else}}<span class="ltb-entry-name">{{label}}</span>{{/if}}
    <small>{{kindLabel}}</small>
  </div>
  {{#if hasQuantity}}<label class="ltb-field" data-tooltip="{{quantityHint}}"><span>×</span><input type="text" data-field="quantity" value="{{quantity}}" class="{{#unless quantityValid}}invalid{{/unless}}"></label>{{/if}}
  {{#if weighted}}
  <select class="lbm-frequency" data-field="frequency" data-tooltip="{{localize 'CRAWLSPACE.LootTables.FrequencyHint'}}">
    {{#each @root.frequencies}}<option value="{{value}}" {{#if (eq value ../frequency)}}selected{{/if}}>{{label}}</option>{{/each}}
    {{#if customWeight}}<option value="custom" selected>{{localize "CRAWLSPACE.LootTables.Frequency.custom" weight=weight}}</option>{{/if}}
  </select>
  {{#if @root.advanced}}<label class="ltb-field" data-tooltip="{{localize 'CRAWLSPACE.LootTables.WeightHint'}}"><i class="fa-solid fa-scale-unbalanced"></i><input type="number" data-field="weight" value="{{weight}}" min="0" step="1"></label>{{/if}}
  <span class="ltb-chance" data-tooltip="{{localize 'CRAWLSPACE.LootTables.ChanceHint'}}"><span class="ltb-bar" style="width: {{chance}}%"></span><span class="ltb-pct">{{chance}}%</span></span>
  {{/if}}
  <span class="ltb-entry-tools">
    {{#if isTable}}<button type="button" class="icon" data-action="openEntry" data-tooltip="{{localize 'CRAWLSPACE.LootTables.GoTo'}}"><i class="fa-solid fa-arrow-right"></i></button>{{/if}}
    <button type="button" class="icon" data-action="moveEntry" data-step="-1" {{disabled first}} data-tooltip="{{localize 'CRAWLSPACE.LootTables.Up'}}"><i class="fa-solid fa-chevron-up"></i></button>
    <button type="button" class="icon" data-action="moveEntry" data-step="1" {{disabled last}} data-tooltip="{{localize 'CRAWLSPACE.LootTables.Down'}}"><i class="fa-solid fa-chevron-down"></i></button>
    {{#if weighted}}<button type="button" class="icon" data-action="duplicateEntry" data-tooltip="{{localize 'CRAWLSPACE.LootTables.Duplicate'}}"><i class="fa-solid fa-copy"></i></button>{{/if}}
    <button type="button" class="icon" data-action="removeEntry" data-tooltip="{{localize 'CRAWLSPACE.LootTables.Remove'}}"><i class="fa-solid fa-trash"></i></button>
  </span>
</li>`

export function registerLootBoxManager() {
  Handlebars.registerPartial('ltbEntry', ENTRY_PARTIAL)
}
