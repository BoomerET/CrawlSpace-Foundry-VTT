/**
 * Character imports, compendium first (import/resolve.ts): every skill, spell, item, ability, achievement, loot
 * box, background, race and class the backup names is taken from the game content compendium, then homebrew, then
 * the system's packs, then the world, with the crawler's own values from the backup on top. Only what matches
 * nothing is built from the backup. Backgrounds the backup only names in skill notes are added too. The GM gets a
 * summary of what was matched, built from the backup, and skipped.
 */
import { benefitOf, buildAbilities } from '../apps/build-drop'
import { characterToActor, followersFromCharacter } from './convert'
import { linkFollower } from '../actors/companions'
import { STARTING_KIT, bareKitItem } from '../rules/starting-kit'
import {
  backgroundsFromNotes,
  buildLookup,
  emptySummary,
  findMatch,
  humanBeforeFloorThree,
  looseKey,
  nameKey,
  overlayImported,
  sourceRank,
  SOURCE_LABELS,
  type ImportInfo,
  type ImportSummary,
  type Lookup,
  type LookupEntry,
} from './resolve'

/** The rank a background's skills start at, by stage (as apps/build-drop.ts applyBackground). */
const STAGE_RANKS: Record<string, number> = { childhood: 1, adolescence: 1, career: 3, hobby: 2 }

let cached: { lookup: Lookup; entries: LookupEntry[] } | null = null

/** Every Item in the compendiums and the world, by name (indexes only; documents load when matched). */
async function loadLookup() {
  if (cached) return cached
  const entries: LookupEntry[] = []
  for (const pack of game.packs.filter((pack: any) => pack.documentName === 'Item')) {
    const index = await pack.getIndex({ fields: ['type', 'system.stage'] })
    for (const row of index) entries.push({ name: row.name, type: row.type, uuid: row.uuid ?? `Compendium.${pack.collection}.Item.${row._id}`, collection: pack.collection, stage: row.system?.stage })
  }
  for (const item of game.items ?? []) entries.push({ name: item.name, type: item.type, uuid: item.uuid, collection: null, stage: item.system?.stage })
  cached = { lookup: buildLookup(entries), entries }
  // A later import sees compendiums and world items made since.
  setTimeout(() => (cached = null), 60_000)
  return cached
}

const label = (entry: LookupEntry) => {
  const pack = entry.collection ? game.packs.get(entry.collection) : null
  return pack?.metadata?.label ?? pack?.title ?? game.i18n.localize(`CRAWLSPACE.Import.Source.${SOURCE_LABELS[sourceRank(entry.collection)]}`)
}

/** Compendium data for a matched entry, ready to embed (no _id; Foundry records where it came from). */
async function sourceData(entry: LookupEntry) {
  const document: any = await fromUuid(entry.uuid)
  if (!document) return null
  return entry.collection ? game.items.fromCompendium(document) : document.toObject()
}

const typeLabel = (type: string) => game.i18n.localize(`TYPES.Item.${type}`)

/**
 * Fill an imported crawler's items from the compendiums. `data` is characterToActor's output made with
 * `importInfo`; `json` the backup's character data. Returns what happened, for the summary.
 */
export async function resolveCrawlerImport(data: any, json: Record<string, any>): Promise<ImportSummary> {
  const summary = emptySummary(data.name)
  const { lookup, entries } = await loadLookup()
  const items: any[] = data.items ?? []
  const record = (item: any, matched: { entry: LookupEntry; fuzzy: boolean } | null, from?: string) => {
    const row = { name: item.name, type: typeLabel(item.type), from }
    if (!matched) summary.created.push(row)
    else (matched.fuzzy ? summary.fuzzy : summary.matched).push({ ...row, source: label(matched.entry) })
  }

  // Race and class: their items carry the bonuses the app wrote into base values (convert.ts withoutRaceClass).
  const builds: Record<string, any> = {}
  for (const [type, name] of [
    ['race', data.system?.details?.race],
    ['class', data.system?.details?.className],
  ] as const) {
    if (!String(name ?? '').trim()) continue
    // Crawlers pick a race on floor 3: a human below that is just "Human" on the sheet, with no race item.
    if (type === 'race' && humanBeforeFloorThree(name, data.system?.details?.floor)) {
      data.system.details.race = 'Human'
      continue
    }
    const section = type === 'race' ? 'racial' : 'class'
    const match = findMatch(lookup, type, name)
    const document: any = match ? await fromUuid(match.entry.uuid) : null
    if (!match || !document) {
      summary.skipped.push({ name, type: typeLabel(type), reason: game.i18n.localize('CRAWLSPACE.Import.Summary.NoBuild') })
      continue
    }
    const build: any = match.entry.collection ? game.items.fromCompendium(document) : document.toObject()
    // A benefit's rules go on its ability (as applyBuildItem).
    build.effects = (build.effects ?? []).filter((effect: any) => !benefitOf(effect))
    const summaryAbility = items.find((item) => item._import?.raceClass === 'summary' && item._import.section === section)
    if (summaryAbility) items.splice(items.indexOf(summaryAbility), 1)
    // Without the app's race rules, the sheet's numbers were typed by hand: the race's own bonuses stay off.
    else for (const effect of build.effects) if (effect.flags?.crawlspace?.build) effect.disabled = true
    build._id = foundry.utils.randomID()
    items.push(build)
    builds[section] = { document, abilities: buildAbilities(document) }
    record(build, match)
    if (data.system.details) data.system.details[type === 'race' ? 'race' : 'className'] = build.name
  }

  for (const [index, item] of [...items.entries()]) {
    const info: (ImportInfo & { raceClass?: string; section?: string }) | undefined = item._import
    if (!info) continue
    // A race's or class's benefit: the race's own ability for it, with the app's picks if the compendium's needs one.
    const build = info.raceClass ? builds[info.section ?? ''] : null
    const own = build?.abilities?.find((ability: any) => looseKey(ability.name) === looseKey(item.name))
    if (own) {
      const ability = { ...own, _id: item._id }
      if (!ability.effects.length && item.effects?.length) ability.effects = item.effects
      items[index] = ability
      summary.matched.push({ name: item.name, type: typeLabel('ability'), source: build.document.name })
      continue
    }
    const stage = info.kind === 'background' ? item.system?.stage : undefined
    const match = findMatch(lookup, item.type, item.name, { stage })
    const base = match ? await sourceData(match.entry) : null
    if (match && base) {
      items[index] = overlayImported(base, item, info)
      record(items[index], match, match.fuzzy ? item.name : undefined)
    } else record(item, null)
  }
  for (const item of items) delete item._import

  // Backgrounds named only in skill notes (or the backup's background fields).
  const known = entries.filter((entry) => entry.type === 'background').map((entry) => ({ name: entry.name, stage: entry.stage }))
  const skills = (json.skills ?? []).map((skill: any) => ({ name: String(skill.name ?? ''), notes: String(skill.notes ?? '') }))
  for (const found of backgroundsFromNotes(skills, known)) {
    const match = findMatch(lookup, 'background', found.name, { stage: found.stage || undefined })
    const name = match?.entry.name ?? found.name
    const have = items.find((item) => item.type === 'background' && nameKey(item.name) === nameKey(name))
    let stage = have?.system?.stage ?? match?.entry.stage ?? found.stage
    if (!have) {
      const base = match ? await sourceData(match.entry) : null
      if (!base && !stage) {
        summary.skipped.push({ name: found.name, type: typeLabel('background'), reason: game.i18n.localize('CRAWLSPACE.Import.Summary.NoStage') })
        continue
      }
      const background = base ?? { name: found.name, type: 'background', img: 'icons/svg/house.svg', system: { description: '', notes: '', stage } }
      stage = background.system?.stage || stage
      background._id = foundry.utils.randomID()
      items.push(background)
      record(background, match, game.i18n.format('CRAWLSPACE.Import.Summary.FromNotes', { skills: found.skills.join(', ') }))
    }
    if (stage && data.system?.background && !data.system.background[stage]) data.system.background[stage] = name
    // Its skills are the ones already on the sheet: mark them as the background's, nothing is added twice.
    for (const skill of items)
      if (skill.type === 'skill' && found.skills.some((entry) => nameKey(entry) === nameKey(skill.name) || looseKey(entry) === looseKey(skill.name)))
        foundry.utils.mergeObject(skill, { flags: { crawlspace: { grantedBy: name, ...(stage ? { backgroundStage: stage, backgroundRank: STAGE_RANKS[stage] ?? 1 } : {}) } } })
  }

  // The same skill or spell twice (a duplicate row, or two names that now match one entry): the higher Rank stays.
  const seen = new Map<string, any>()
  for (const item of [...items]) {
    if (!['skill', 'spell'].includes(item.type)) continue
    const key = `${item.type}:${nameKey(item.name)}`
    const other = seen.get(key)
    if (!other) {
      seen.set(key, item)
      continue
    }
    const [keep, drop] = (Number(item.system?.rank?.value) || 0) > (Number(other.system?.rank?.value) || 0) ? [item, other] : [other, item]
    items.splice(items.indexOf(drop), 1)
    seen.set(key, keep)
    // Attacks, actions and the hotlist that pointed at the dropped one point at the one kept.
    const swap = (id: string) => (id === drop._id ? keep._id : id)
    for (const row of data.system?.attacks ?? []) for (const field of ['sourceId', 'skillId']) row[field] = swap(row[field])
    for (const row of data.system?.sheetActions ?? []) for (const field of ['sourceId', 'skillId']) row[field] = swap(row[field])
    if (data.system?.hotlist?.items) data.system.hotlist.items = [...new Set(data.system.hotlist.items.map(swap))]
    summary.skipped.push({ name: drop.name, type: typeLabel(drop.type), reason: game.i18n.localize('CRAWLSPACE.Import.Summary.Duplicate') })
  }
  // Every crawler has the starting kit (Unarmed Combat at Rank 3, Heal on the hotlist): a backup without them gets them.
  for (const entry of STARTING_KIT) {
    const owned = items.find((item) => item.type === entry.type && looseKey(item.name) === looseKey(entry.name))
    // One the app left with a blank Rank starts at the kit's.
    if (owned && !(Number(owned.system?.rank?.value) > 0) && owned.system?.rank?.override == null) foundry.utils.setProperty(owned, 'system.rank.value', entry.rank)
    if (owned) continue
    const match = findMatch(lookup, entry.type, entry.name)
    const kit: any = (match && (await sourceData(match.entry))) ?? bareKitItem(entry)
    kit._id = foundry.utils.randomID()
    foundry.utils.setProperty(kit, 'system.rank.value', entry.rank)
    items.push(kit)
    if (entry.hotlist && data.system?.hotlist && (data.system.hotlist.items ?? []).length < 10) data.system.hotlist.items = [...(data.system.hotlist.items ?? []), kit._id]
    record(kit, match, game.i18n.localize('CRAWLSPACE.Import.Summary.StartingKit'))
  }
  data.items = items
  return summary
}

/** The backup's pet and mount, made and linked to the crawler. */
export async function createImportedFollowers(crawler: any, json: Record<string, any>, summary?: ImportSummary) {
  const created: any[] = []
  for (const follower of followersFromCharacter(json, crawler.name)) {
    const actor = await Actor.implementation.create({ ...follower, folder: crawler.folder?.id ?? null })
    if (!actor) continue
    await linkFollower(actor, crawler)
    created.push(actor)
    summary?.created.push({ name: actor.name, type: game.i18n.localize(`CRAWLSPACE.Companion.${actor.system.kind}`) })
  }
  return created
}

/** characterToActor, compendium first: the actor data and what happened. */
export async function importedCrawlerData(json: Record<string, any>, name?: string) {
  const data: any = characterToActor(name ? { ...json, name } : json, { importInfo: true })
  const summary = await resolveCrawlerImport(data, json.data ?? json)
  return { data, summary }
}

const escape = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))

/** The summary as a chat card whispered to whoever imported. */
export async function postImportSummary(summaries: ImportSummary[]) {
  const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Import.Summary.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Import.Summary.${key}`))
  const section = (key: string, rows: ImportSummary['matched'], line: (row: ImportSummary['matched'][number]) => string, open = false) =>
    rows.length ? `<details ${open ? 'open' : ''}><summary><strong>${t(key)}</strong> (${rows.length})</summary><ul>${rows.map((row) => `<li>${line(row)}</li>`).join('')}</ul></details>` : ''
  const content = summaries
    .map(
      (summary) => `<div class="crawl-import-summary"><h3>${escape(t('Title', { name: summary.actor }))}</h3>
        ${section('Fuzzy', summary.fuzzy, (row) => `${escape(row.from)} → <strong>${escape(row.name)}</strong> <em>(${escape(row.type)}, ${escape(row.source)})</em>`, true)}
        ${section('Created', summary.created, (row) => `${escape(row.name)} <em>(${escape(row.type)}${row.from ? `; ${escape(row.from)}` : ''})</em>`, true)}
        ${section('Skipped', summary.skipped, (row) => `${escape(row.name)} <em>(${escape(row.type)}): ${escape(row.reason)}</em>`, true)}
        ${section('Matched', summary.matched, (row) => `${escape(row.name)} <em>(${escape(row.type)}, ${escape(row.source)}${row.from ? `; ${escape(row.from)}` : ''})</em>`)}</div>`,
    )
    .join('')
  if (!content) return null
  return ChatMessage.implementation.create({ content, whisper: [game.user.id], speaker: { alias: game.i18n.localize('CRAWLSPACE.Import.Summary.Speaker') } })
}
