/**
 * Race or class selection: every race (or class) in the world and the Item compendia, or just the ones offered,
 * with a search box. Each row has Preview (opens its sheet, nothing changes) and Select.
 *
 * - The sheet's Race and Class fields: Select applies it, as dropping it on the sheet does (its choices are asked,
 *   its abilities added).
 * - Adopting a race or class (forms.ts): the forms the rule offers, and Select adopts one or adds it to the library.
 */
import { applyBuildItem } from './build-drop'

// Its own application (not actions-config's ActorPopup): forms.ts imports this, and actions-config's imports lead
// back to forms.ts, so extending ActorPopup here would run before it exists.
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api

type Kind = 'race' | 'class'
type Row = { uuid: string; name: string; img: string; source: string; detail: string; search: string }

export type PickerOptions = {
  kind: Kind
  /** Window title; defaults to "Race for <name>" / "Class for <name>". */
  title?: string
  /** Only these (uuid and name); every race or class when left out. */
  entries?: { uuid: string; name: string }[]
  /** What Select does; the window closes when it returns something. Defaults to applying it to the crawler. */
  onPick?: (doc: any) => Promise<unknown>
  /** Tooltip of the Select button. */
  pickLabel?: string
}

export class BuildPicker extends HandlebarsApplicationMixin(ApplicationV2) {
  actor: any
  settings: PickerOptions = { kind: 'race' }
  search = ''
  #resolve: ((value: unknown) => void) | null = null

  static DEFAULT_OPTIONS: any = {
    classes: ['crawlspace', 'crawl-build-picker'],
    position: { width: 400, height: 640 },
    window: { icon: 'fa-solid fa-dna', resizable: true },
    actions: { pick: BuildPicker.#onPick, preview: BuildPicker.#onPreview },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/build-picker.hbs', scrollable: ['.build-picker-list'] } }

  /** Open the picker; resolves with what Select did, or null when the window is closed without one. */
  static open(actor: any, settings: Kind | PickerOptions): Promise<unknown> {
    const options: PickerOptions = typeof settings === 'string' ? { kind: settings } : settings
    const id = `crawl-build-picker-${options.kind}-${actor.uuid.replace(/\./g, '-')}`
    const existing = foundry.applications.instances.get(id) as BuildPicker | undefined
    if (existing) existing.#resolve?.(null)
    const app = existing ?? new BuildPicker(actor, { id })
    app.settings = options
    return new Promise((resolve) => {
      app.#resolve = resolve
      app.render({ force: true })
    })
  }

  constructor(actor: any, options: any = {}) {
    super(options)
    this.actor = actor
  }

  get editable() {
    return this.actor.isOwner
  }

  get title() {
    return this.settings.title ?? game.i18n.format(`CRAWLSPACE.BuildPicker.Title${this.settings.kind === 'race' ? 'Race' : 'Class'}`, { name: this.actor.name })
  }

  /** Every entry of this kind: world items, then each Item compendium, A to Z; or just the ones offered. */
  async #rows(): Promise<Row[]> {
    const { kind, entries } = this.settings
    const rows: Row[] = []
    const add = (entry: any, uuid: string, where: string) => {
      // The compendium, and the book when it's a name ("Crawler Catalogue — Races", not an id like "carl-core-081226").
      const book = String(entry.system?.source?.book ?? '').trim()
      const readable = /\s/.test(book) && book !== where ? book : ''
      const detail = kind === 'class' ? String(entry.system?.classTypes ?? '').trim() : ''
      const source = [where, readable].filter(Boolean).join(' · ')
      rows.push({ uuid, name: entry.name, img: entry.img || 'icons/svg/item-bag.svg', source, detail, search: `${entry.name} ${source} ${detail}`.toLowerCase() })
    }
    for (const item of game.items ?? []) if (item.type === kind) add(item, item.uuid, game.i18n.localize('CRAWLSPACE.BuildPicker.World'))
    for (const pack of game.packs ?? []) {
      if (pack.documentName !== 'Item' || !pack.visible) continue
      const index = await pack.getIndex({ fields: ['img', 'system.source.book', 'system.classTypes'] })
      for (const entry of index) if (entry.type === kind) add(entry, entry.uuid ?? `Compendium.${pack.collection}.Item.${entry._id}`, pack.metadata.label)
    }
    rows.sort((a, b) => a.name.localeCompare(b.name))
    if (!entries) return rows
    // The ones offered, in their order; one found nowhere (a crawler's own copy) still gets a plain row.
    return entries.map((entry) => rows.find((row) => row.uuid === entry.uuid) ?? { uuid: entry.uuid, name: entry.name, img: 'icons/svg/item-bag.svg', source: '', detail: '', search: entry.name.toLowerCase() })
  }

  async _prepareContext() {
    const rows = await this.#rows()
    const current = this.settings.onPick ? '' : (this.actor.items.find((item: any) => item.type === this.settings.kind)?.name ?? '')
    return {
      rows: rows.map((row) => ({ ...row, current: !!current && row.name === current })),
      search: this.search,
      editable: this.editable,
      pickLabel: this.settings.pickLabel ?? game.i18n.localize('CRAWLSPACE.BuildPicker.Pick'),
      placeholder: game.i18n.localize(`CRAWLSPACE.BuildPicker.Search${this.settings.kind === 'race' ? 'Race' : 'Class'}`),
    }
  }

  _onRender(context: any, options: any) {
    super._onRender(context, options)
    const root = this.element as HTMLElement
    const input = root.querySelector<HTMLInputElement>('input[name="search"]')
    const rows = [...root.querySelectorAll<HTMLElement>('[data-search]')]
    const empty = root.querySelector<HTMLElement>('.build-picker-empty')
    const filter = () => {
      this.search = input?.value ?? ''
      const words = this.search.toLowerCase().split(/\s+/).filter(Boolean)
      let shown = 0
      for (const row of rows) {
        row.hidden = !words.every((word) => (row.dataset.search ?? '').includes(word))
        if (!row.hidden) shown++
      }
      if (empty) empty.hidden = shown > 0
    }
    input?.addEventListener('input', filter)
    filter()
    if (options.isFirstRender) input?.focus()
  }

  _onClose(options: any) {
    super._onClose(options)
    this.#resolve?.(null)
    this.#resolve = null
  }

  static async #onPreview(this: BuildPicker, _event: Event, target: HTMLElement) {
    const doc = await fromUuid(target.closest<HTMLElement>('[data-uuid]')?.dataset.uuid ?? '')
    doc?.sheet?.render(true)
  }

  static async #onPick(this: BuildPicker, _event: Event, target: HTMLElement) {
    if (!this.editable) return
    const doc = await fromUuid(target.closest<HTMLElement>('[data-uuid]')?.dataset.uuid ?? '')
    if (!doc) return
    // Its choices come first; cancelling them leaves the window open to pick again.
    const done = await (this.settings.onPick ? this.settings.onPick(doc) : applyBuildItem(this.actor, doc))
    if (done === null || done === undefined) return
    this.#resolve?.(done)
    this.#resolve = null
    this.close()
  }
}
