/**
 * The Compendium Browser: every Item, Actor and ActiveEffect compendium the user can see, and the world's own Items
 * and Actors (the sidebar's, marked World), in tabs (skills, spells, weapons…), with filters like the sheet tables'.
 * Built on Foundry's compendium indexes (getIndex with the fields the filters read) and the world's documents, cached
 * per compendium (and for the world) and listed a page at a time as the list scrolls.
 *
 * Any element with `data-browse="<tab>"` opens it on that tab, with `data-browse-filter` preset (rules/compendium-browser.ts
 * parsePreset). Opened from a sheet, each row has an Add button that drops the entry where the button sits, through
 * that window's own drop handling, as if it had been dragged there.
 */
import {
  BROWSER_TABS,
  INDEX_FIELDS,
  emptyState,
  filterEntries,
  groupOptions,
  numberBounds,
  parsePreset,
  partialNameMatches,
  tabSpec,
  tagOptions,
  toEntry,
  type BrowserEntry,
  type FilterState,
  type TabSpec,
} from '../rules/compendium-browser'
import { seesValue } from '../actors/item-value'
import { GEAR_SLOTS } from '../config'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api

const PAGE = 80
const ID = 'crawl-compendium-browser'
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Browser.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Browser.${key}`))
const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))

/** The entries of each compendium, by pack id (and whether prices were shown), cached until one of its documents changes. */
const cache = new Map<string, Promise<BrowserEntry[]>>()

const showPrice = () => {
  try {
    return seesValue(null)
  } catch {
    return game.user.isGM
  }
}

/** The world's own documents stand in the browser as one more source, by this id. */
const WORLD = 'world'

/** The world's entries of one document kind (and whether prices were shown), cached until one of them changes. */
const worldCache = new Map<string, BrowserEntry[]>()

/** The world's own Items or Actors this user can see, as browser entries marked World. */
function worldEntries(documentName: 'Item' | 'Actor'): BrowserEntry[] {
  const prices = showPrice()
  const key = `${documentName}|${prices}`
  if (!worldCache.has(key)) {
    const collection: any = documentName === 'Item' ? game.items : game.actors
    const source = { id: WORLD, label: t('World') }
    worldCache.set(key, [...(collection ?? [])].filter((document: any) => document.visible).map((document: any) => toEntry({ ...document._source, uuid: document.uuid }, documentName, source, prices)))
  }
  return worldCache.get(key) as BrowserEntry[]
}

/** The world's document kinds a tab lists: its own, and Items where it lists item types beside another kind. */
const worldKinds = (tab: TabSpec) => [...new Set([tab.documentName, ...(tab.itemTypes?.length ? ['Item'] : [])])].filter((kind): kind is 'Item' | 'Actor' => kind === 'Item' || kind === 'Actor')

/** The compendiums a tab reads: those of its document kind this user can see. */
const packsFor = (tab: TabSpec) =>
  game.packs.filter((pack: any) => pack.visible && (pack.documentName === tab.documentName || (tab.itemTypes?.length && pack.documentName === 'Item')))

async function packEntries(pack: any): Promise<BrowserEntry[]> {
  const prices = showPrice()
  const key = `${pack.collection}|${prices}`
  if (!cache.has(key)) {
    const load = (async () => {
      const documentName = pack.documentName
      const index = await pack.getIndex({ fields: INDEX_FIELDS[documentName as keyof typeof INDEX_FIELDS] ?? [] })
      return [...index].map((raw: any) =>
        toEntry({ ...raw, uuid: raw.uuid ?? `Compendium.${pack.collection}.${documentName}.${raw._id}` }, documentName, { id: pack.collection, label: pack.title ?? pack.metadata.label }, prices),
      )
    })()
    load.catch(() => cache.delete(key))
    cache.set(key, load)
  }
  return cache.get(key) as Promise<BrowserEntry[]>
}

async function tabEntries(tab: TabSpec) {
  const lists = await Promise.all(packsFor(tab).map((pack: any) => packEntries(pack).catch(() => [])))
  return [...worldKinds(tab).flatMap(worldEntries), ...lists.flat()].filter((entry) =>
    entry.documentName === tab.documentName ? !tab.types.length || tab.types.includes(entry.type) : !!tab.itemTypes?.includes(entry.type),
  )
}

/** Where an Add goes: the button the browser was opened from, found again if its window has re-rendered. */
type Opener = { button: HTMLElement; appId: string; selector: string; index: number; title: string }

function openerFrom(button: HTMLElement): Opener | null {
  const app = button.closest<HTMLElement>('.application')
  if (!app?.id || app.id === ID || button.dataset.browseAdd === 'false') return null
  const attrs = ['data-browse', 'data-browse-filter', 'data-browse-zone'].filter((name) => button.hasAttribute(name))
  const selector = attrs.map((name) => `[${name}="${CSS.escape(button.getAttribute(name) ?? '')}"]`).join('')
  const index = [...app.querySelectorAll(selector)].indexOf(button)
  const instance = foundry.applications.instances.get(app.id) as any
  const title = instance?.title ?? app.querySelector('.window-title')?.textContent ?? ''
  return { button, appId: app.id, selector, index, title }
}

function openerTarget(opener: Opener | null) {
  if (!opener) return null
  const app = document.getElementById(opener.appId)
  const button = opener.button.isConnected ? opener.button : ((app?.querySelectorAll<HTMLElement>(opener.selector)[opener.index] ?? null) as HTMLElement | null)
  // A field that takes drops on itself (a scroll's spell) is named by data-browse-target, beside the button.
  const field = button?.dataset.browseTarget ? (button.closest('label') ?? button.parentElement)?.querySelector<HTMLElement>(button.dataset.browseTarget) : null
  return field ?? button
}

export class CompendiumBrowser extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    id: ID,
    classes: ['crawlspace', 'crawl-browser'],
    position: { width: 900, height: 720 },
    window: { title: 'CRAWLSPACE.Browser.Title', icon: 'fa-solid fa-book-open-reader', resizable: true },
    actions: {
      // Not "tab": that is ApplicationV2's own tab action, which wants a tab group.
      browserTab: CompendiumBrowser.#onTab,
      clearAll: CompendiumBrowser.#onClearAll,
      clearGroup: CompendiumBrowser.#onClearGroup,
      toggleDirection: CompendiumBrowser.#onToggleDirection,
      removeTag: CompendiumBrowser.#onRemoveTag,
      dropTarget: CompendiumBrowser.#onDropTarget,
    },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/compendium-browser.hbs' } }

  /** Open (or bring forward) the browser on a tab, with a preset. */
  static open(tabId = 'skills', options: { filter?: string; opener?: HTMLElement | null } = {}) {
    const app = (foundry.applications.instances.get(ID) as CompendiumBrowser | undefined) ?? new CompendiumBrowser()
    app.show(tabId, options)
    return app
  }

  activeTab = 'skills'
  states = new Map<string, FilterState>()
  closedGroups = new Set<string>()
  opener: Opener | null = null
  #results: BrowserEntry[] = []
  #shown = 0
  #observer: IntersectionObserver | null = null
  #searchTimer: number | undefined

  show(tabId: string, { filter, opener }: { filter?: string; opener?: HTMLElement | null } = {}) {
    const tab = tabSpec(tabId)
    this.activeTab = tab.id
    if (filter !== undefined || opener) this.states.set(tab.id, { ...emptyState(), ...parsePreset(filter, tab) })
    this.opener = opener ? openerFrom(opener) : null
    this.render({ force: true })
    if (this.rendered) this.bringToFront?.()
  }

  get tab() {
    return tabSpec(this.activeTab)
  }

  get state() {
    if (!this.states.has(this.activeTab)) this.states.set(this.activeTab, emptyState())
    return this.states.get(this.activeTab) as FilterState
  }

  #valueLabel(key: string, value: string, tab: TabSpec) {
    if (key === 'type') {
      const config = (CONFIG as any)[tab.documentName]
      return game.i18n.localize(config?.typeLabels?.[value] ?? value)
    }
    if (key === 'slot') return GEAR_SLOTS[value as keyof typeof GEAR_SLOTS] ?? value
    const path = `CRAWLSPACE.Browser.Value.${key}.${value}`
    if (game.i18n.has(path)) return game.i18n.localize(path)
    return value ? value[0].toUpperCase() + value.slice(1) : value
  }

  async _prepareContext() {
    const tab = this.tab
    const state = this.state
    const entries = await tabEntries(tab)
    const gm = showPrice()
    // Other groups offer what the ticked types have: Weapon shows weapon filters, not armor slots.
    const types = state.values.type ?? []
    const scoped = types.length ? entries.filter((entry) => types.includes(entry.type)) : entries
    const groups = tab.checkboxes.map((group) => {
      const options = groupOptions(group.key === 'type' ? entries : scoped, group.key, group.options)
      const checked = state.values[group.key] ?? []
      return {
        key: group.key,
        label: t(`Filter.${group.label}`),
        open: !this.closedGroups.has(`${tab.id}.${group.key}`) && (group.open || checked.length > 0),
        active: checked.length > 0,
        options: options.map((option) => ({ ...option, label: this.#valueLabel(group.key, option.value, tab), checked: checked.includes(option.value) })),
      }
    }).filter((group) => group.options.length > 1 || group.active)
    const packs = [{ value: WORLD, label: t('World') }, ...packsFor(tab).map((pack: any) => ({ value: pack.collection, label: pack.title ?? pack.metadata.label }))]
      .map((pack) => ({ ...pack, count: entries.filter((entry) => entry.pack === pack.value).length, checked: state.packs.includes(pack.value) }))
      .filter((pack) => pack.count || pack.checked)
    const ranges = tab.ranges
      .filter((range) => !range.gm || gm)
      .map((range) => {
        const bounds = numberBounds(scoped, range.key)
        const value = state.ranges[range.key] ?? { min: null, max: null }
        return { key: range.key, label: t(`Filter.${range.label}`), min: value.min ?? '', max: value.max ?? '', low: bounds.min ?? '', high: bounds.max ?? '', open: !this.closedGroups.has(`${tab.id}.range.${range.key}`) }
      })
      .filter((range) => range.low !== '' || range.min !== '' || range.max !== '')
    const sorts = [{ key: 'name', label: t('Sort.name') }, ...tab.sorts.filter((sort) => !sort.gm || gm).map((sort) => ({ key: sort.key, label: t(`Filter.${sort.label}`) }))]
    return {
      tabs: BROWSER_TABS.map((entry) => ({ id: entry.id, icon: entry.icon, label: t(`Tab.${entry.id}`), active: entry.id === tab.id })),
      tab: { id: tab.id, label: t(`Tab.${tab.id}`) },
      state,
      groups,
      packs: packs.length > 1 || state.packs.length ? packs : [],
      packsOpen: !this.closedGroups.has(`${tab.id}.packs`),
      ranges,
      sorts: sorts.map((sort) => ({ ...sort, selected: sort.key === state.sort })),
      tags: tagOptions(entries),
      selectedTags: state.tags,
      adding: !!this.opener,
      addTo: this.opener?.title ?? '',
    }
  }

  async _onRender(context: any, options: any) {
    await super._onRender(context, options)
    const root = this.element as HTMLElement
    const state = this.state

    const search = root.querySelector<HTMLInputElement>('[data-browser-search]')
    search?.addEventListener('input', () => {
      window.clearTimeout(this.#searchTimer)
      this.#searchTimer = window.setTimeout(() => {
        state.search = search.value
        void this.refresh()
      }, 150)
    })
    if (search && options.isFirstRender) search.focus()

    root.querySelector<HTMLSelectElement>('[data-browser-sort]')?.addEventListener('change', (event) => {
      state.sort = (event.currentTarget as HTMLSelectElement).value
      void this.refresh()
    })

    for (const box of root.querySelectorAll<HTMLInputElement>('input[data-group]')) {
      box.addEventListener('change', () => {
        const key = box.dataset.group as string
        if (key === '__packs') state.packs = toggled(state.packs, box.value, box.checked)
        else state.values[key] = toggled(state.values[key] ?? [], box.value, box.checked)
        if (key === 'type') return void this.render()
        box.closest('details')?.classList.toggle('active', !!box.closest('details')?.querySelector('input:checked'))
        void this.refresh()
      })
    }
    for (const input of root.querySelectorAll<HTMLInputElement>('input[data-range]')) {
      input.addEventListener('change', () => {
        const key = input.dataset.range as string
        const range = state.ranges[key] ?? { min: null, max: null }
        const value = input.value === '' ? null : Math.floor(Number(input.value))
        state.ranges[key] = { ...range, [input.dataset.bound as 'min' | 'max']: Number.isFinite(value) ? value : null }
        void this.refresh()
      })
    }
    for (const radio of root.querySelectorAll<HTMLInputElement>('input[name=tagMode]')) {
      radio.addEventListener('change', () => {
        state.tagMode = radio.value === 'any' ? 'any' : 'all'
        void this.refresh()
      })
    }
    const tagInput = root.querySelector<HTMLInputElement>('[data-browser-tag]')
    tagInput?.addEventListener('change', () => {
      const tag = tagInput.value.trim()
      if (tag && !state.tags.includes(tag)) state.tags.push(tag)
      void this.render()
    })
    for (const details of root.querySelectorAll<HTMLDetailsElement>('details[data-fold]')) {
      details.addEventListener('toggle', () => {
        const key = `${this.activeTab}.${details.dataset.fold}`
        if (details.open) this.closedGroups.delete(key)
        else this.closedGroups.add(key)
      })
    }

    const list = root.querySelector<HTMLElement>('[data-browser-list]')
    list?.addEventListener('click', (event) => void this.#onListClick(event))
    list?.addEventListener('dragstart', (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-uuid]')
      if (!row) return
      event.dataTransfer?.setData('text/plain', JSON.stringify({ type: row.dataset.document, uuid: row.dataset.uuid }))
    })
    await this.refresh()
  }

  /** Filter and sort the tab's entries, and list the first page. */
  async refresh() {
    const root = this.element as HTMLElement
    const list = root?.querySelector<HTMLElement>('[data-browser-list]')
    if (!list) return
    const entries = await tabEntries(this.tab)
    this.#results = filterEntries(entries, this.state)
    this.#shown = 0
    list.replaceChildren()
    list.scrollTop = 0
    const count = root.querySelector<HTMLElement>('[data-browser-count]')
    if (count) count.textContent = t('Count', { shown: this.#results.length, total: entries.length })
    if (!this.#results.length) {
      const why = entries.length ? 'NoMatch' : packsFor(this.tab).length ? 'NoEntries' : 'NoPacks'
      list.innerHTML = `<li class="browser-empty">${esc(t(why))}</li>`
      return
    }
    this.#observer?.disconnect()
    this.#observer = new IntersectionObserver((seen) => {
      if (seen.some((entry) => entry.isIntersecting)) this.#more(list)
    }, { root: list, rootMargin: '300px' })
    this.#more(list)
  }

  /** The next page of rows, with a sentinel at the end that loads the one after. */
  #more(list: HTMLElement) {
    list.querySelector('.browser-sentinel')?.remove()
    const page = this.#results.slice(this.#shown, this.#shown + PAGE)
    this.#shown += page.length
    list.insertAdjacentHTML('beforeend', page.map((entry) => this.#row(entry)).join(''))
    if (this.#shown < this.#results.length) {
      const sentinel = document.createElement('li')
      sentinel.className = 'browser-sentinel'
      list.append(sentinel)
      this.#observer?.observe(sentinel)
    }
  }

  #row(entry: BrowserEntry) {
    const price = entry.numbers.price
    const badge = entry.badge ? `<span class="browser-badge badge-${esc(entry.badge.toLowerCase().replace(/[^a-z]+/g, '-'))}">${esc(entry.badge)}</span>` : '<span></span>'
    const cols = [0, 1, 2].map((index) => `<span class="browser-col">${esc(entry.cols[index] ?? '')}</span>`).join('')
    const add = this.opener ? `<a class="browser-add" data-add data-tooltip="${esc(t('AddHint', { name: this.opener.title }))}"><i class="fa-solid fa-plus"></i></a>` : ''
    return `<li class="browser-row" draggable="true" data-uuid="${esc(entry.uuid)}" data-document="${entry.documentName}">
      <img src="${esc(entry.img || 'icons/svg/item-bag.svg')}" alt="" loading="lazy">
      <span class="browser-name"><span class="name">${esc(entry.name)}</span><small${entry.pack === WORLD ? ' class="browser-world"' : ''}>${entry.pack === WORLD ? '<i class="fa-solid fa-earth-americas"></i> ' : ''}${esc(entry.packLabel)}</small></span>
      ${badge}${cols}
      <span class="browser-price">${price !== null && price !== undefined ? `${price} <i class="fa-solid fa-coins"></i>` : ''}</span>
      ${add}
    </li>`
  }

  async #onListClick(event: MouseEvent) {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-uuid]')
    if (!row) return
    const uuid = row.dataset.uuid as string
    if ((event.target as HTMLElement).closest('[data-add]')) return this.#add(row, uuid)
    const document = await fromUuid(uuid)
    return document?.sheet?.render(true)
  }

  /** Drop the entry where the browser was opened from, through that window's own drop handling. */
  #add(row: HTMLElement, uuid: string) {
    const target = openerTarget(this.opener)
    if (!target) {
      this.opener = null
      ui.notifications.warn(t('OpenerGone'))
      return this.render()
    }
    const transfer = new DataTransfer()
    transfer.setData('text/plain', JSON.stringify({ type: row.dataset.document, uuid }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    row.classList.remove('added')
    void row.offsetWidth
    row.classList.add('added')
  }

  static #onTab(this: CompendiumBrowser, _event: Event, target: HTMLElement) {
    this.activeTab = tabSpec(target.dataset.tab ?? '').id
    return this.render()
  }

  static #onClearAll(this: CompendiumBrowser) {
    this.states.set(this.activeTab, emptyState())
    return this.render()
  }

  static #onClearGroup(this: CompendiumBrowser, event: Event, target: HTMLElement) {
    event.preventDefault()
    const key = target.dataset.group as string
    if (key === '__packs') this.state.packs = []
    else if (target.dataset.range) delete this.state.ranges[key]
    else delete this.state.values[key]
    return this.render()
  }

  static #onToggleDirection(this: CompendiumBrowser) {
    this.state.desc = !this.state.desc
    return this.render()
  }

  static #onRemoveTag(this: CompendiumBrowser, _event: Event, target: HTMLElement) {
    this.state.tags = this.state.tags.filter((tag) => tag !== target.dataset.tag)
    return this.render()
  }

  /** The "Adding to" bar's close button: rows stop offering Add. */
  static #onDropTarget(this: CompendiumBrowser) {
    this.opener = null
    return this.render()
  }

  _onClose(options: any) {
    super._onClose(options)
    this.#observer?.disconnect()
  }
}

const toggled = (values: string[], value: string, on: boolean) => (on ? [...new Set([...values, value])] : values.filter((entry) => entry !== value))

/** A search button's markup, for HTML built in code (templates use the crawlBrowse helper). */
export function browseButton(tab: string, filter = '', { label = '', zone = '' } = {}) {
  const tip = esc(game.i18n.localize('CRAWLSPACE.Browser.Open'))
  return `<a class="crawl-browse" data-browse="${esc(tab)}"${filter ? ` data-browse-filter="${esc(filter)}"` : ''}${zone ? ` data-browse-zone="${esc(zone)}"` : ''} data-tooltip="${tip}" aria-label="${tip}"><i class="fa-solid fa-magnifying-glass"></i>${label ? ` ${esc(label)}` : ''}</a>`
}

/**
 * The Compendium sidebar's search finds parts of words too. Foundry's own search matches whole-word prefixes
 * ("sword" doesn't find "Longsword"); this adds, after Foundry's matches, the index entries whose names contain
 * every word of the query, from the packs the user can see and the document types the sidebar's filter allows.
 */
function partialSearchDirectory(Base: any) {
  return class CrawlCompendiumDirectory extends Base {
    _matchSearchDocuments(query: string, documents: Set<any>) {
      super._matchSearchDocuments(query, documents)
      const types: Set<string> = this.activeFilters ?? new Set()
      const candidates: { entry: any; type: string }[] = []
      for (const pack of game.packs) {
        if (types.size && !types.has(pack.documentName)) continue
        if (!pack.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED)) continue
        for (const entry of pack.index) candidates.push({ entry, type: pack.documentName })
      }
      const skip = new Set<string>([...documents].map((entry: any) => entry.uuid))
      for (const entry of partialNameMatches(candidates, query, { skip })) documents.add(entry)
    }
  }
}

export function registerCompendiumBrowser() {
  CONFIG.ui.compendium = partialSearchDirectory(CONFIG.ui.compendium)
  // Shift+Space opens the browser; users can rebind it under Configure Controls.
  game.keybindings.register('crawlspace', 'compendiumBrowser', {
    name: 'CRAWLSPACE.Browser.Open',
    hint: 'CRAWLSPACE.Browser.KeybindHint',
    editable: [{ key: 'Space', modifiers: ['Shift'] }],
    onDown: () => {
      void CompendiumBrowser.open()
      return true
    },
  })
  Handlebars.registerHelper('crawlBrowse', (options: any) => {
    const hash = options?.hash ?? {}
    return new Handlebars.SafeString(browseButton(String(hash.tab ?? 'skills'), String(hash.filter ?? ''), { label: String(hash.label ?? ''), zone: String(hash.zone ?? '') }))
  })

  // Any [data-browse] element opens the browser. Capture phase, so a sheet's own click actions don't also fire.
  document.addEventListener(
    'click',
    (event) => {
      const button = (event.target as HTMLElement)?.closest?.<HTMLElement>('[data-browse]')
      if (!button) return
      event.preventDefault()
      event.stopPropagation()
      CompendiumBrowser.open(button.dataset.browse, { filter: button.dataset.browseFilter ?? '', opener: button })
    },
    true,
  )

  // A changed compendium document drops that compendium's cached entries; a changed world document, the world's.
  for (const documentName of ['Item', 'Actor', 'ActiveEffect']) {
    for (const event of ['create', 'update', 'delete']) {
      Hooks.on(`${event}${documentName}`, (document: any) => {
        // A world document (not one on an actor) drops the world's cached entries of its kind.
        if (!document?.pack && document?.parent) return
        if (document?.pack) for (const key of [...cache.keys()]) if (key.startsWith(`${document.pack}|`)) cache.delete(key)
        if (document && !document.pack) for (const key of [...worldCache.keys()]) if (key.startsWith(`${documentName}|`)) worldCache.delete(key)
        const app = foundry.applications.instances.get(ID) as CompendiumBrowser | undefined
        // Only a tab that lists this kind redraws: a world actor's every Health change shouldn't redraw the Items.
        if (app?.rendered && (app.tab.documentName === documentName || (documentName === 'Item' && !!app.tab.itemTypes?.length))) void app.render()
      })
    }
  }

  // The window the browser adds to closed: its rows stop offering Add.
  Hooks.on('closeApplicationV2', (closed: any) => {
    const app = foundry.applications.instances.get(ID) as CompendiumBrowser | undefined
    if (!app?.opener || closed === app || closed?.id !== app.opener.appId) return
    app.opener = null
    if (app.rendered) void app.render()
  })

  // The Compendium sidebar tab gets a button that opens the browser.
  Hooks.on('renderCompendiumDirectory', (_app: any, html: HTMLElement) => {
    const root = html instanceof HTMLElement ? html : (html as any)?.[0]
    if (!root || root.querySelector('.crawl-browser-open')) return
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'crawl-browser-open'
    button.innerHTML = `<i class="fa-solid fa-book-open-reader"></i> ${esc(game.i18n.localize('CRAWLSPACE.Browser.Title'))}`
    button.addEventListener('click', () => CompendiumBrowser.open())
    const actions = root.querySelector('.header-actions') ?? root.querySelector('.directory-header')
    if (actions) actions.append(button)
    else root.prepend(button)
  })
}
