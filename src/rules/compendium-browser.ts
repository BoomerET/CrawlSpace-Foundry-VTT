/**
 * The compendium browser's data and filters (apps/compendium-browser.ts), kept free of Foundry so they can be tested.
 * Each compendium index entry becomes a flat BrowserEntry: the values its tab filters by (`fields`), the numbers it
 * sorts and ranges by (`numbers`), its tags and the short stats shown on its row.
 */
import { isOpposed } from './opposed.ts'

export type DocumentName = 'Item' | 'Actor' | 'ActiveEffect'

export type BrowserEntry = {
  uuid: string
  name: string
  img: string
  documentName: DocumentName
  type: string
  pack: string
  packLabel: string
  /** Filter values by key: a row matches a checkbox group when any of its values is ticked. */
  fields: Record<string, string[]>
  numbers: Record<string, number | null>
  tags: string[]
  /** Rarity, tier or kind, shown as a badge. */
  badge: string
  /** Short stats for the row's columns. */
  cols: string[]
  /** Lower-cased name and tags, for the search box. */
  search: string
}

export type CheckboxGroup = { key: string; label: string; options?: string[]; open?: boolean }
export type RangeGroup = { key: string; label: string; gm?: boolean }
export type SortKey = { key: string; label: string; gm?: boolean }

export type TabSpec = {
  id: string
  icon: string
  documentName: DocumentName
  types: string[]
  /** Item types listed too, on a tab of another document kind (condition items beside the effects). */
  itemTypes?: string[]
  checkboxes: CheckboxGroup[]
  ranges: RangeGroup[]
  sorts: SortKey[]
}

export type FilterState = {
  search: string
  values: Record<string, string[]>
  ranges: Record<string, { min: number | null; max: number | null }>
  tags: string[]
  tagMode: 'all' | 'any'
  packs: string[]
  sort: string
  desc: boolean
}

const PHYSICAL = ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'material', 'craftingTable']

const price: RangeGroup = { key: 'price', label: 'Price', gm: true }
const priceSort: SortKey = { key: 'price', label: 'Price', gm: true }
const rarity: CheckboxGroup = { key: 'rarity', label: 'Rarity' }
const damage: CheckboxGroup = { key: 'damage', label: 'DamageType' }
/** Everything a crawler carries, on one tab; the Type filter picks weapons, armor, consumables… */
const ITEM_TYPES = ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'material', 'craftingTable', 'gearSet', 'spaceUpgrade']

/** The browser's tabs, in order. Labels come from CRAWLSPACE.Browser.Tab.<id> and .Filter.<label>. */
export const BROWSER_TABS: TabSpec[] = [
  {
    id: 'skills',
    icon: 'fa-solid fa-person-running',
    documentName: 'Item',
    types: ['skill'],
    checkboxes: [{ key: 'stat', label: 'Stat', open: true }, { key: 'check', label: 'Check', open: true }, { key: 'use', label: 'Use' }, damage],
    ranges: [],
    sorts: [],
  },
  {
    id: 'spells',
    icon: 'fa-solid fa-wand-sparkles',
    documentName: 'Item',
    types: ['spell'],
    checkboxes: [{ key: 'stat', label: 'Stat', open: true }, { key: 'check', label: 'Check', open: true }, { key: 'use', label: 'Use' }, damage],
    ranges: [{ key: 'mana', label: 'Mana' }],
    sorts: [{ key: 'mana', label: 'Mana' }],
  },
  {
    id: 'items',
    icon: 'fa-solid fa-suitcase',
    documentName: 'Item',
    types: ITEM_TYPES,
    checkboxes: [
      { key: 'type', label: 'Type', options: ITEM_TYPES, open: true },
      { key: 'subtype', label: 'Kind', open: true },
      { key: 'weaponType', label: 'WeaponType', open: true },
      { key: 'slot', label: 'Slot', open: true },
      { key: 'shield', label: 'Shield' },
      { key: 'hands', label: 'Hands' },
      { key: 'skill', label: 'Skill' },
      { key: 'ammoType', label: 'AmmoType' },
      { key: 'category', label: 'Category' },
      damage,
      rarity,
    ],
    ranges: [{ key: 'dr', label: 'DR' }, { key: 'tier', label: 'Tier' }, price],
    sorts: [{ key: 'dr', label: 'DR' }, priceSort],
  },
  {
    id: 'lootBoxes',
    icon: 'fa-solid fa-gift',
    documentName: 'Item',
    types: ['lootBox'],
    checkboxes: [{ key: 'tier', label: 'Tier', open: true }, { key: 'boxType', label: 'BoxType' }],
    ranges: [],
    sorts: [{ key: 'tier', label: 'Tier' }],
  },
  {
    id: 'abilities',
    icon: 'fa-solid fa-bolt',
    documentName: 'Item',
    types: ['ability', 'action'],
    checkboxes: [{ key: 'type', label: 'Type', open: true }, { key: 'category', label: 'Category', open: true }, { key: 'kind', label: 'ActionKind' }],
    ranges: [],
    sorts: [],
  },
  {
    id: 'build',
    icon: 'fa-solid fa-dna',
    documentName: 'Item',
    types: ['race', 'class', 'background'],
    checkboxes: [{ key: 'type', label: 'Type', open: true }, { key: 'origin', label: 'Origin' }, { key: 'classType', label: 'ClassType' }, { key: 'stage', label: 'Stage' }, { key: 'species', label: 'Species' }],
    ranges: [],
    sorts: [],
  },
  {
    id: 'achievements',
    icon: 'fa-solid fa-trophy',
    documentName: 'Item',
    types: ['achievement'],
    checkboxes: [{ key: 'rewards', label: 'Rewards' }],
    ranges: [],
    sorts: [],
  },
  {
    id: 'bestiary',
    icon: 'fa-solid fa-dragon',
    documentName: 'Actor',
    types: ['mob', 'minion', 'npc'],
    checkboxes: [{ key: 'type', label: 'Type' }, { key: 'kind', label: 'MobKind', open: true }, { key: 'creature', label: 'Creature' }, { key: 'size', label: 'Size' }, { key: 'bossTier', label: 'BossTier' }],
    ranges: [{ key: 'level', label: 'Level' }, { key: 'floor', label: 'Floor' }],
    sorts: [{ key: 'level', label: 'Level' }, { key: 'floor', label: 'Floor' }],
  },
  {
    id: 'companions',
    icon: 'fa-solid fa-paw',
    documentName: 'Actor',
    types: ['companion'],
    checkboxes: [{ key: 'kind', label: 'CompanionKind', open: true }, { key: 'size', label: 'Size' }],
    ranges: [{ key: 'level', label: 'Level' }],
    sorts: [{ key: 'level', label: 'Level' }],
  },
  {
    id: 'traps',
    icon: 'fa-solid fa-dungeon',
    documentName: 'Item',
    types: ['trap'],
    checkboxes: [{ key: 'trapType', label: 'TrapType', open: true }, damage],
    ranges: [],
    sorts: [],
  },
  {
    id: 'effects',
    icon: 'fa-solid fa-sparkles',
    documentName: 'ActiveEffect',
    types: [],
    itemTypes: ['condition'],
    checkboxes: [{ key: 'condition', label: 'Condition', open: true }],
    ranges: [],
    sorts: [],
  },
]

export const tabSpec = (id: string) => BROWSER_TABS.find((tab) => tab.id === id) ?? BROWSER_TABS[0]

/** The tab a document of this kind is listed on. */
export function tabFor(documentName: string, type: string) {
  if (documentName === 'ActiveEffect' || (documentName === 'Item' && type === 'condition')) return 'effects'
  return BROWSER_TABS.find((tab) => tab.documentName === documentName && tab.types.includes(type))?.id ?? null
}

/** The index fields the browser reads, per document kind (CompendiumCollection#getIndex({ fields })). */
export const INDEX_FIELDS: Record<DocumentName, string[]> = {
  Item: [
    'system.rarity', 'system.tags', 'system.goldValue', 'system.stat', 'system.checkType', 'system.isAttack', 'system.actionKind',
    'system.damage.types', 'system.damage.formula', 'system.healing.formula', 'system.mana', 'system.weaponType', 'system.twoHanded', 'system.hands',
    'system.skill', 'system.slot', 'system.isShield', 'system.armorDr', 'system.consumableType', 'system.ammoType', 'system.special',
    'system.tier', 'system.boxType', 'system.category', 'system.categories', 'system.kind', 'system.stage', 'system.species', 'system.origin',
    'system.classTypes', 'system.earthClass', 'system.trapType', 'system.rewards', 'system.reward', 'system.conditionType', 'system.durationText',
  ],
  Actor: ['system.kind', 'system.level', 'system.floor', 'system.size', 'system.type', 'system.race', 'system.tags', 'system.bossTier', 'system.elite'],
  ActiveEffect: ['system.conditionType', 'statuses'],
}

/** A consumable's kind, as the inventory groups them: potion, scroll, ammunition, explosives or other. */
export function consumableKind(consumableType: unknown) {
  const kind = String(consumableType ?? '').toLowerCase()
  if (kind.includes('potion')) return 'potion'
  if (kind.includes('scroll')) return 'scroll'
  if (kind.includes('ammo') || kind.includes('ammunition')) return 'ammunition'
  if (kind.includes('explos') || kind.includes('bomb') || kind.includes('grenade')) return 'explosives'
  return 'other'
}

/** The skill and spell tables' check filters: Opposed takes in every Stat-Opposed check. */
export function checkBucket(checkType: unknown) {
  const text = String(checkType ?? '').trim()
  if (!text) return 'Unopposed'
  if (isOpposed(text)) return 'Opposed'
  const known = ['Unopposed', 'Attack', 'Passive']
  return known.find((value) => value.toLowerCase() === text.toLowerCase()) ?? 'Other'
}

const list = (value: unknown): string[] =>
  (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [])
    .map((entry) => String(entry ?? '').trim())
    .filter(Boolean)
const one = (value: unknown) => {
  const text = String(value ?? '').trim()
  return text ? [text] : []
}
const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(String(value).replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) ? Math.floor(n) : null
}
const titleCase = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text)

export type RawIndexEntry = {
  uuid: string
  name: string
  img?: string
  type?: string
  system?: any
  statuses?: unknown
}

/**
 * One compendium index entry, flattened for the browser. `showPrice` leaves gold values out for users who don't see
 * them (actors/item-value.ts seesValue).
 */
export function toEntry(raw: RawIndexEntry, documentName: DocumentName, pack: { id: string; label: string }, showPrice = true): BrowserEntry {
  const system = raw.system ?? {}
  const type = String(raw.type ?? (documentName === 'ActiveEffect' ? 'base' : ''))
  const fields: Record<string, string[]> = { type: [type] }
  const numbers: Record<string, number | null> = {}
  const cols: string[] = []
  let tags = list(system.tags)
  let badge = ''

  if (documentName === 'Item') {
    if (PHYSICAL.includes(type)) {
      fields.rarity = one(system.rarity)
      badge = String(system.rarity ?? '').trim()
      numbers.price = showPrice ? num(system.goldValue) : null
    }
    fields.damage = list(system.damage?.types)
    switch (type) {
      case 'skill':
      case 'spell': {
        fields.stat = one(String(system.stat ?? '').toUpperCase())
        fields.check = [checkBucket(system.checkType)]
        const use: string[] = []
        if (system.isAttack) use.push('attack')
        if (system.actionKind === 'both') use.push('action', 'interrupt')
        else if (system.actionKind) use.push(system.actionKind)
        if (system.healing?.formula) use.push('healing')
        fields.use = use
        cols.push(fields.stat[0] ?? '', String(system.checkType ?? ''))
        if (type === 'spell') {
          numbers.mana = num(system.mana)
          cols.push(system.mana ? `${system.mana} MP` : '')
        }
        break
      }
      case 'weapon':
        fields.weaponType = one(system.weaponType)
        fields.hands = [system.twoHanded || /2|two/i.test(String(system.hands ?? '')) ? 'two' : 'one']
        fields.skill = one(system.skill)
        cols.push(String(system.damage?.formula ?? ''), titleCase(String(system.weaponType ?? '')))
        break
      case 'equipment':
        fields.slot = one(system.slot)
        fields.shield = [system.isShield ? 'yes' : 'no']
        numbers.dr = num(system.armorDr)
        cols.push(titleCase(String(system.slot ?? '')), numbers.dr ? `DR ${numbers.dr}` : '')
        break
      case 'consumable':
        fields.subtype = [consumableKind(system.consumableType)]
        cols.push(String(system.damage?.formula || system.healing?.formula || ''))
        break
      case 'ammunition':
        fields.subtype = ['ammunition']
        fields.ammoType = one(system.ammoType)
        cols.push(String(system.ammoType ?? ''), String(system.damage?.formula ?? ''))
        break
      case 'material':
        fields.category = list(system.categories)
        break
      case 'craftingTable':
        fields.category = one(system.category)
        numbers.tier = num(system.tier)
        cols.push(titleCase(String(system.category ?? '')), numbers.tier ? `T${numbers.tier}` : '')
        break
      case 'lootBox':
        fields.tier = one(system.tier)
        fields.boxType = one(system.boxType)
        badge = String(system.tier ?? '')
        numbers.tier = LOOT_TIER_ORDER.indexOf(String(system.tier ?? '')) + 1 || null
        cols.push(String(system.boxType ?? ''))
        break
      case 'ability':
        fields.category = one(system.category)
        cols.push(String(system.category ?? ''))
        break
      case 'action':
        fields.kind = one(system.kind)
        cols.push(String(system.kind ?? ''))
        break
      case 'race':
        fields.origin = one(system.origin)
        cols.push(String(system.origin ?? ''))
        break
      case 'class':
        fields.classType = list(system.classTypes)
        fields.origin = [system.earthClass ? 'Earth' : 'Any']
        cols.push(String(system.classTypes ?? ''))
        break
      case 'background':
        fields.stage = one(system.stage)
        fields.species = one(system.species)
        cols.push(titleCase(String(system.stage ?? '')))
        break
      case 'achievement':
        fields.rewards = [(Array.isArray(system.rewards) && system.rewards.length) || String(system.reward ?? '').trim() ? 'yes' : 'no']
        cols.push(String(system.reward ?? ''))
        break
      case 'condition':
        fields.condition = one(system.conditionType)
        badge = String(system.conditionType ?? '')
        cols.push(String(system.durationText ?? ''))
        break
      case 'trap':
        fields.trapType = one(system.trapType)
        cols.push(String(system.damage?.formula ?? ''))
        break
    }
  } else if (documentName === 'Actor') {
    fields.kind = one(system.kind)
    fields.size = one(system.size)
    fields.creature = one(system.type)
    fields.bossTier = system.kind && system.kind !== 'mob' ? one(system.bossTier) : []
    numbers.level = num(system.level)
    numbers.floor = type === 'companion' ? null : num(system.floor)
    badge = system.elite ? 'Elite' : ''
    cols.push(String(system.race ?? system.type ?? ''), numbers.level !== null ? `Lv ${numbers.level}` : '')
  } else {
    fields.condition = one(system.conditionType)
    tags = list(raw.statuses instanceof Set ? [...raw.statuses] : raw.statuses)
    badge = String(system.conditionType ?? '')
  }

  return {
    uuid: raw.uuid,
    name: raw.name ?? '',
    img: raw.img ?? '',
    documentName,
    type,
    pack: pack.id,
    packLabel: pack.label,
    fields,
    numbers,
    tags,
    badge,
    cols: cols.map((col) => String(col ?? '').trim()),
    search: [raw.name ?? '', ...tags].join(' ').toLowerCase(),
  }
}

const LOOT_TIER_ORDER = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Legendary', 'Celestial']

export const emptyState = (): FilterState => ({ search: '', values: {}, ranges: {}, tags: [], tagMode: 'all', packs: [], sort: 'name', desc: false })

/** Whether an entry passes every filter. Checkbox groups are OR within a group and AND across groups. */
export function entryMatches(entry: BrowserEntry, state: FilterState) {
  const search = state.search.trim().toLowerCase()
  if (search && !search.split(/\s+/).every((word) => entry.search.includes(word))) return false
  if (state.packs.length && !state.packs.includes(entry.pack)) return false
  for (const [key, wanted] of Object.entries(state.values)) {
    if (!wanted?.length) continue
    const have = (entry.fields[key] ?? []).map((value) => value.toLowerCase())
    if (!wanted.some((value) => have.includes(value.toLowerCase()))) return false
  }
  for (const [key, range] of Object.entries(state.ranges)) {
    if (!range || (range.min === null && range.max === null)) continue
    const value = entry.numbers[key]
    if (value === null || value === undefined) return false
    if (range.min !== null && value < range.min) return false
    if (range.max !== null && value > range.max) return false
  }
  if (state.tags.length) {
    const have = entry.tags.map((tag) => tag.toLowerCase())
    const hit = (tag: string) => have.includes(tag.toLowerCase())
    if (state.tagMode === 'any' ? !state.tags.some(hit) : !state.tags.every(hit)) return false
  }
  return true
}

/** Sort by name, or by a number with name as the tiebreak; entries without the number go last either way. */
export function sortEntries(entries: BrowserEntry[], sort: string, desc: boolean) {
  const byName = (a: BrowserEntry, b: BrowserEntry) => a.name.localeCompare(b.name)
  const sign = desc ? -1 : 1
  return [...entries].sort((a, b) => {
    if (sort === 'name') return sign * byName(a, b)
    const x = a.numbers[sort]
    const y = b.numbers[sort]
    const xMissing = x === null || x === undefined
    const yMissing = y === null || y === undefined
    if (xMissing || yMissing) return xMissing === yMissing ? byName(a, b) : xMissing ? 1 : -1
    return x === y ? byName(a, b) : sign * (x - y)
  })
}

export const filterEntries = (entries: BrowserEntry[], state: FilterState) => sortEntries(entries.filter((entry) => entryMatches(entry, state)), state.sort, state.desc)

/** The values a checkbox group offers: the ones its entries have, with counts, sorted (fixed lists keep their order). */
export function groupOptions(entries: BrowserEntry[], key: string, fixed?: string[]) {
  const counts = new Map<string, number>()
  for (const entry of entries) for (const value of new Set(entry.fields[key] ?? [])) counts.set(value, (counts.get(value) ?? 0) + 1)
  const order = fixed ?? [...counts.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  return order.filter((value) => counts.has(value)).map((value) => ({ value, count: counts.get(value) as number }))
}

/** Every tag the entries carry, sorted. */
export const tagOptions = (entries: BrowserEntry[]) => [...new Set(entries.flatMap((entry) => entry.tags))].sort((a, b) => a.localeCompare(b))

/** The lowest and highest value of a number among the entries, for a range's placeholders. */
export function numberBounds(entries: BrowserEntry[], key: string) {
  let min: number | null = null
  let max: number | null = null
  for (const entry of entries) {
    const value = entry.numbers[key]
    if (value === null || value === undefined) continue
    min = min === null ? value : Math.min(min, value)
    max = max === null ? value : Math.max(max, value)
  }
  return { min, max }
}

/**
 * A preset written on a button: `type:weapon,equipment;subtype:melee`. `search:` sets the search text, `tags:`
 * the tags, `pack:` the compendiums, `level:1-5` (or `level:3-`) a range.
 */
export function parsePreset(text: string | undefined | null, tab?: TabSpec): Partial<FilterState> {
  const state: Partial<FilterState> = {}
  const rangeKeys = new Set((tab?.ranges ?? []).map((range) => range.key))
  for (const part of String(text ?? '').split(';')) {
    const at = part.indexOf(':')
    if (at < 0) continue
    const key = part.slice(0, at).trim()
    const value = part.slice(at + 1).trim()
    if (!key || !value) continue
    const values = value.split(',').map((entry) => entry.trim()).filter(Boolean)
    if (key === 'search') state.search = value
    else if (key === 'tags') state.tags = values
    else if (key === 'pack') state.packs = values
    else if (rangeKeys.has(key)) {
      const [low, high] = value.split('-')
      state.ranges = { ...state.ranges, [key]: { min: num(low), max: num(high) } }
    } else state.values = { ...state.values, [key]: values }
  }
  return state
}
