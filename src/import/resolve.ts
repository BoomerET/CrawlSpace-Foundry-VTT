/**
 * Character imports fill every entry from the compendiums first (game content, then homebrew, then the system's
 * packs, then the world) and only build one from the backup's own data when nothing matches. Pure, so it can be
 * tested in Node; import/compendium-import.ts reads the compendiums and creates the documents.
 *
 * The backup's format is fixed. What a crawler did with an entry (its Rank, quantity, equipped state, notes…) comes
 * from the backup; everything else (rules, damage by Rank, prices, text) comes from the compendium entry.
 */

/* ------------------------------------------------------------------ */
/*  Names                                                              */
/* ------------------------------------------------------------------ */

/**
 * Names that changed since characters were saved: old name → current name, both as written. Matched as loose keys,
 * so case, punctuation, plurals and a trailing "Skill"/"Spell" already don't matter; add a rename here when an
 * entry's name itself changed.
 */
export const RENAMES: Record<string, string> = {}

const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, '-')

/** The exact lookup key: case, accents, quote styles and spacing ignored. */
export const nameKey = (name: unknown) => fold(String(name ?? '')).trim().toLowerCase().replace(/\s+/g, ' ')

const singular = (word: string) => {
  if (word.length <= 3 || /(ss|us|is)$/.test(word)) return word
  if (/ies$/.test(word) && word.length > 4) return `${word.slice(0, -3)}y`
  if (/(ches|shes|xes|sses|zes)$/.test(word)) return word.slice(0, -2)
  return word.endsWith('s') ? word.slice(0, -1) : word
}

/**
 * The tolerant key: punctuation, a trailing "(…)" note, a leading article, a trailing "Skill"/"Spell" and plurals
 * ignored ("The Arrows (x20)" and "arrow" match).
 */
export function looseKey(name: unknown) {
  const text = nameKey(name)
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^(a|an|the) /, '')
    .replace(/ (skill|spell)$/, '')
  return text.split(' ').filter(Boolean).map(singular).join(' ')
}

const RENAME_KEYS = new Map(Object.entries(RENAMES).map(([from, to]) => [looseKey(from), to]))

/** A human crawler on floor 1 or 2 hasn't picked a race yet: the race field stays plain text. */
export const humanBeforeFloorThree = (race: unknown, floor: unknown) => looseKey(race) === 'human' && (Math.floor(Number(floor)) || 1) <= 2

/* ------------------------------------------------------------------ */
/*  Where entries come from                                            */
/* ------------------------------------------------------------------ */

export type SourceRank = 0 | 1 | 2 | 3 | 4
/** Lower wins: game content, homebrew, the system's own packs, other compendiums, the world. */
export function sourceRank(collection: string | null): SourceRank {
  if (!collection) return 4
  if (collection.startsWith('crawlspace-content.')) return 0
  if (collection.startsWith('crawlspace-homebrew.') || /^crawlspace\.homebrew-/.test(collection) || collection.startsWith('world.crawlspace-buffs')) return 1
  if (collection.startsWith('crawlspace.')) return 2
  return 3
}

export const SOURCE_LABELS = ['content', 'homebrew', 'system', 'compendium', 'world'] as const

/** One compendium or world entry the import can use. */
export type LookupEntry = { name: string; type: string; uuid: string; collection: string | null; stage?: string }
export type Lookup = { exact: Map<string, LookupEntry[]>; loose: Map<string, LookupEntry[]> }

/** Item types that are things a crawler carries: an inventory row may be any of them in the compendium. */
export const PHYSICAL_TYPES = ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'lootBox'] as const

/** The compendium item types an imported item of this type may match. */
export function typesFor(type: string): string[] {
  return (PHYSICAL_TYPES as readonly string[]).includes(type) ? [...PHYSICAL_TYPES] : [type]
}

/** Index entries by name, best source first (sorted once, so a lookup takes the first that fits). */
export function buildLookup(entries: LookupEntry[]): Lookup {
  const lookup: Lookup = { exact: new Map(), loose: new Map() }
  const ordered = [...entries].sort((a, b) => sourceRank(a.collection) - sourceRank(b.collection))
  for (const entry of ordered) {
    for (const [map, key] of [
      [lookup.exact, nameKey(entry.name)],
      [lookup.loose, looseKey(entry.name)],
    ] as const) {
      if (!key) continue
      const list = map.get(key) ?? []
      list.push(entry)
      map.set(key, list)
    }
  }
  return lookup
}

export type Match = { entry: LookupEntry; fuzzy: boolean }

/**
 * The entry for this name and type: an exact name first (best source), then a tolerant match, then a known rename.
 * A preferred type (the one the backup says) wins among equally good matches.
 */
export function findMatch(lookup: Lookup, type: string, name: string, options: { stage?: string } = {}): Match | null {
  const allowed = typesFor(type)
  const pick = (list: LookupEntry[] | undefined) => {
    const fits = (list ?? []).filter((entry) => allowed.includes(entry.type) && (!options.stage || !entry.stage || entry.stage === options.stage))
    return fits.find((entry) => entry.type === type) ?? fits[0] ?? null
  }
  const exact = pick(lookup.exact.get(nameKey(name)))
  if (exact) return { entry: exact, fuzzy: false }
  const loose = pick(lookup.loose.get(looseKey(name)))
  if (loose) return { entry: loose, fuzzy: true }
  const renamed = RENAME_KEYS.get(looseKey(name))
  const viaRename = renamed ? (pick(lookup.exact.get(nameKey(renamed))) ?? pick(lookup.loose.get(looseKey(renamed)))) : null
  return viaRename ? { entry: viaRename, fuzzy: true } : null
}

/* ------------------------------------------------------------------ */
/*  What the backup keeps                                              */
/* ------------------------------------------------------------------ */

/** What a crawler did with an entry, kept from the backup when the rest comes from a compendium. */
export type ImportInfo = { kind: 'skill' | 'spell' | 'inventory' | 'ability' | 'achievement' | 'lootBox' | 'background'; notes?: string; customImage?: boolean }

const plain = (html: unknown) =>
  String(html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

const DEFAULT_ICON = /^icons\/svg\//

/**
 * The compendium entry's data with the crawler's own values from the backup on top. `base` is compendium item data
 * (no _id), `imported` the item the backup converted to; the result keeps the imported item's _id, so attacks,
 * actions and the hotlist still point at it.
 */
export function overlayImported(base: Record<string, any>, imported: Record<string, any>, info: ImportInfo) {
  const out: Record<string, any> = { ...structuredClone(base), _id: imported._id }
  const system = (out.system ??= {})
  const from = imported.system ?? {}
  if (info.customImage && imported.img && !DEFAULT_ICON.test(imported.img)) out.img = imported.img
  // Rules the compendium entry lacks (a homebrew tweak on a book entry) stay.
  if (!(out.effects ?? []).length && (imported.effects ?? []).length) out.effects = structuredClone(imported.effects)
  const keepNotes = (notes: unknown) => {
    const text = String(notes ?? '').trim()
    if (text && plain(text) !== plain(system.notes) && plain(text) !== plain(system.description)) system.notes = text
  }
  switch (info.kind) {
    case 'skill':
    case 'spell':
      system.rank = { ...(system.rank ?? {}), value: from.rank?.value ?? 0, override: from.rank?.override ?? null, modOverride: from.rank?.modOverride ?? null }
      system.marked = !!from.marked
      if (info.kind === 'spell') {
        for (const key of ['killingBlowStacking', 'killingBlowStacks', 'killingBlowAt', 'killingBlowGameClock', 'killingBlowFloor'])
          if (from[key] !== undefined) system[key] = from[key]
        // A spell an effect grants stays inherent; everything else is as the compendium has it (learned).
        if (from.usage === 'inherent') system.usage = 'inherent'
      }
      keepNotes(from.notes)
      break
    case 'inventory':
      system.quantity = from.quantity ?? system.quantity ?? 1
      system.equipped = out.type === 'tattoo' ? (system.equipped ?? true) : !!from.equipped
      if (from.tags?.length) system.tags = [...new Set([...(system.tags ?? []), ...from.tags])]
      // A scroll or tome the backup names a spell for; a weapon the backup ties to a skill.
      if (from.spell?.name && !system.spell?.name) system.spell = from.spell
      if (from.skill && !system.skill) system.skill = from.skill
      keepNotes(info.notes)
      break
    case 'ability':
      if (from.category) system.category = from.category
      if (!plain(system.description) && plain(from.description)) system.description = from.description
      break
    case 'achievement':
      if (!String(system.reward ?? '').trim() && from.reward) system.reward = from.reward
      if (!plain(system.description) && plain(from.description)) system.description = from.description
      break
    case 'lootBox':
      system.quantity = from.quantity ?? 1
      if (from.tier) system.tier = from.tier
      break
    case 'background':
      break
  }
  out.flags = { ...(out.flags ?? {}), crawlspace: { ...(out.flags?.crawlspace ?? {}), ...(imported.flags?.crawlspace ?? {}) } }
  return out
}

/* ------------------------------------------------------------------ */
/*  Backgrounds from skill notes                                       */
/* ------------------------------------------------------------------ */

export const STAGES = ['childhood', 'adolescence', 'career', 'hobby'] as const
export type Stage = (typeof STAGES)[number]
const STAGE_WORDS: Record<string, Stage> = { childhood: 'childhood', youth: 'childhood', adolescence: 'adolescence', adolescent: 'adolescence', training: 'adolescence', career: 'career', adult: 'career', job: 'career', hobby: 'hobby', quirk: 'hobby' }

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The backgrounds a crawler's skill notes name ("Background: Farm Kid", "Childhood – Farm Kid", "(from Farm Kid)").
 * A known background counts when the note talks about backgrounds or a stage, or is just its name; a background
 * named after a stage word ("Career: Something New") counts too, though no compendium has it.
 */
export function backgroundsFromNotes(skills: { name: string; notes?: string }[], known: { name: string; stage?: string }[]) {
  const found = new Map<string, { name: string; stage: Stage | ''; skills: string[]; known: boolean }>()
  const add = (name: string, stage: Stage | '', skill: string, isKnown: boolean) => {
    const key = nameKey(name)
    const entry = found.get(key) ?? { name, stage, skills: [], known: isKnown }
    if (!entry.stage && stage) entry.stage = stage
    if (!entry.skills.includes(skill)) entry.skills.push(skill)
    found.set(key, entry)
  }
  const byLength = [...known].filter((entry) => entry.name.trim()).sort((a, b) => b.name.length - a.name.length)
  for (const skill of skills) {
    const notes = fold(String(skill.notes ?? '').replace(/<[^>]*>/g, ' '))
    if (!notes.trim()) continue
    const talks = /background|childhood|adolescen|career|hobby|youth|quirk/i.test(notes)
    const stageWord = (notes.match(/\b(childhood|youth|adolescence|adolescent|training|career|adult|job|hobby|quirk)\b/i)?.[1] ?? '').toLowerCase()
    const stage = STAGE_WORDS[stageWord] ?? ''
    let matched = false
    for (const entry of byLength) {
      const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(fold(entry.name).toLowerCase())}($|[^a-z0-9])`, 'i')
      if (!pattern.test(notes)) continue
      if (!talks && nameKey(notes) !== nameKey(entry.name)) continue
      add(entry.name, (entry.stage as Stage) || stage, skill.name, true)
      matched = true
      break
    }
    if (matched) continue
    // "Background: X" / "Childhood Background - X" / "X Background" with no compendium entry.
    const labelled =
      notes.match(/\b(?:childhood|youth|adolescence|adolescent|career|adult|hobby|quirk)?\s*background\s*(?:[:\-–—]|from|is)\s*([^.;,\n()]+)/i)?.[1] ??
      notes.match(/\b(?:childhood|adolescence|career|hobby)\s*[:\-–—]\s*([^.;,\n()]+)/i)?.[1] ??
      notes.match(/\(?\bfrom (?:the )?([^.;,\n()]+?) background\b/i)?.[1]
    const name = labelled?.trim().replace(/\s+/g, ' ')
    if (name && name.length <= 60 && !/^(skill|the|a|an)$/i.test(name)) add(name, stage, skill.name, false)
  }
  return [...found.values()]
}

/* ------------------------------------------------------------------ */
/*  Import summary                                                     */
/* ------------------------------------------------------------------ */

export type SummaryRow = { name: string; type: string; source?: string; from?: string; reason?: string }
export type ImportSummary = { actor: string; matched: SummaryRow[]; fuzzy: SummaryRow[]; created: SummaryRow[]; skipped: SummaryRow[] }

export const emptySummary = (actor: string): ImportSummary => ({ actor, matched: [], fuzzy: [], created: [], skipped: [] })
