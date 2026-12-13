/**
 * Game database → build/crawlspace-content, a Foundry module with one compendium per content group.
 *
 * The output holds published book text, so it is built locally and never committed (build/ is ignored).
 * Link it into Foundry with `npm run link`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildEffect, convertRow, stableId } from '../src/import/convert.ts'
import { BUFFS, REFLECTION_MAX_STACKS, buffDescription } from '../src/rules/buffs.ts'
import { missingNamedChanges } from '../src/rules/debuffs.ts'
import { isRangedAttackText } from '../src/rules/damage-effects.ts'
import { potionKindFromName } from '../src/rules/potion-limit.ts'
import { overrideRuleEffects } from '../src/import/homebrew-format.ts'
import { priceDocuments } from '../src/rules/item-economy.ts'
import { ROOT, COLLECTION_FOR, ITEM_TYPE_LABELS, assertPacksClosed, compile, foldersFor, keyify, loadCrawlSpaceEnv, readContent, stamp, writeSource } from './lib.mjs'

const MODULE_ID = 'crawlspace-content'
const OUT = path.join(ROOT, 'build', MODULE_ID)
const SRC = path.join(ROOT, 'build', 'src')
const systemManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'system.json'), 'utf8'))

/** Pack name → label and document type. Order here is the order in the sidebar. */
const PACKS = {
  skills: { label: 'Skills', type: 'Item' },
  spells: { label: 'Spells', type: 'Item' },
  items: { label: 'Items & Gear', type: 'Item' },
  pets: { label: 'Pets, Mounts & Minions', type: 'Item' },
  'races-classes': { label: 'Races & Classes', type: 'Item' },
  backgrounds: { label: 'Backgrounds', type: 'Item' },
  achievements: { label: 'Achievements', type: 'Item' },
  'loot-boxes': { label: 'Loot Boxes', type: 'Item' },
  traps: { label: 'Traps', type: 'Item' },
  conditions: { label: 'Buffs & Conditions', type: 'ActiveEffect' },
  mobs: { label: 'Mobs & Bosses', type: 'Actor' },
  npcs: { label: 'NPCs', type: 'Actor' },
  companions: { label: 'Pets & Mounts', type: 'Actor' },
  adventures: { label: 'Quests & Neighborhoods', type: 'JournalEntry' },
  lore: { label: 'Dungeon Lore', type: 'JournalEntry' },
  reference: { label: 'Reference Tables', type: 'JournalEntry' },
  'reference-tables': { label: 'Rollable Tables', type: 'RollTable' },
}

const titleCase = (text) => String(text ?? '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

assertPacksClosed(OUT)
loadCrawlSpaceEnv()
const rows = await readContent(process.env.GAME_CONTENT_DATABASE_URL)
// The rulebooks' reference tables ship with the CrawlSpace app rather than its database.
const appSource = path.resolve(path.dirname(process.env.CRAWLSPACE_ENV ?? path.resolve(ROOT, '..', 'Dungeon Crawler Carl RPG', '.env')), 'src', 'data', 'referenceTables.ts')
if (fs.existsSync(appSource)) {
  const { referenceTables } = await import(pathToFileURL(appSource).href)
  for (const table of referenceTables) rows.push({ id: table.localId, content_type: 'reference_table', name: `${table.data.label ? `${table.data.label}: ` : ''}${table.name}`, data: table.data })
}
const byPack = Object.fromEntries(Object.keys(PACKS).map((pack) => [pack, []]))
const skipped = {}
for (const row of rows) {
  const converted = convertRow(row, 'game')
  if (!converted || !byPack[converted.pack]) {
    skipped[row.content_type] = (skipped[row.content_type] ?? 0) + 1
    continue
  }
  if (PACKS[converted.pack].type !== converted.documentName) throw new Error(`${row.content_type} produced ${converted.documentName} for pack ${converted.pack}`)
  if (row.data?.book) converted.data.flags.crawlspace.book = row.data.book
  byPack[converted.pack].push(stamp(converted.data, systemManifest.version))
}

// The rulebook backgrounds live in the CrawlSpace app's code (the character builder's list), not its database, so they
// join the Backgrounds pack here; one the database already has (same species and name) is left to it.
{
  const { build } = await import('esbuild')
  const entry = path.join(ROOT, 'src', 'crawlspace-shared', 'shared', 'characterBuilderCatalog.ts')
  const bundle = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' })
  const { bookBackgrounds } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
  const have = new Set(byPack.backgrounds.map((doc) => `${doc.system?.species}:${doc.name.toLowerCase()}`))
  let added = 0
  for (const background of bookBackgrounds) {
    if (have.has(`${background.species}:${background.name.toLowerCase()}`)) continue
    byPack.backgrounds.push(
      stamp(
        {
          _id: stableId(`book-background-${background.species}-${background.stage}-${background.name}`),
          name: background.name,
          type: 'background',
          img: 'icons/svg/house.svg',
          system: { description: '', notes: '', source: { database: 'game', id: null, book: '', pages: '' }, stage: background.stage, species: background.species, skills: background.skills },
          effects: [],
          flags: { crawlspace: { builderBackground: true } },
        },
        systemManifest.version,
      ),
    )
    added++
  }
  console.log(`backgrounds: ${added} from the rulebooks' builder list`)
}

// The standard buffs (src/rules/buffs.ts, our own summaries): one the database has is tagged Internal or External and
// linked to its status (so the token HUD shows it as on); one it lacks joins the Buffs & Conditions pack.
{
  const have = new Map(byPack.conditions.map((doc) => [String(doc.name).trim().toLowerCase(), doc]))
  let tagged = 0
  let added = 0
  for (const buff of BUFFS) {
    const doc = have.get(buff.name.toLowerCase())
    if (doc) {
      doc.flags = { ...doc.flags, crawlspace: { ...doc.flags?.crawlspace, buffKind: buff.kind } }
      doc.statuses = [...new Set([...(doc.statuses ?? []), buff.id])]
      const tag = buff.kind === 'external' ? 'External Buff.' : 'Internal Buff.'
      if (!String(doc.description ?? '').includes(tag)) doc.description = `<p><strong>${tag}</strong></p>${doc.description ?? ''}`
      tagged++
      continue
    }
    byPack.conditions.push(
      stamp(
        {
          _id: stableId(`standard-buff-${buff.id}`),
          name: buff.name,
          img: buff.img,
          type: 'base',
          description: buffDescription(buff),
          disabled: false,
          transfer: true,
          statuses: [buff.id],
          system: { changes: missingNamedChanges(buff.name), conditionType: 'buff', stacks: 1, maxStacks: buff.id === 'damage-reflection' ? REFLECTION_MAX_STACKS : null, durationText: buff.duration },
          ...(buff.durationSeconds ? { duration: { value: buff.durationSeconds, units: 'seconds' } } : {}),
          flags: { crawlspace: { buffKind: buff.kind, standardBuff: true } },
        },
        systemManifest.version,
      ),
    )
    added++
  }
  console.log(`conditions: ${tagged} standard buffs tagged, ${added} added`)
}

// Aiming modifies Ranged Attack skills; its text doesn't list them, so link every ranged attack skill.
const rangedSkills = byPack.skills.filter((skill) => skill.system?.isAttack && isRangedAttackText(skill.system.description)).map((skill) => skill.name)
for (const skill of byPack.skills) {
  if (!/^aim(ing)?$/i.test(skill.name.trim()) || skill.system.damageEffect?.skills?.length) continue
  skill.system.damageEffect = { ...skill.system.damageEffect, enabled: true, skills: rangedSkills }
}

// Skill potions are drunk: one the database files as loot ("+1 Skill Potion") becomes a potion, so Use drinks it and the
// potion limit counts it (rules/potion-limit.ts).
{
  let converted = 0
  for (const item of byPack.items ?? []) {
    if (item.type !== 'loot' || potionKindFromName(item.name) !== 'skill') continue
    item.type = 'consumable'
    item.system = { ...item.system, consumableType: 'potion' }
    converted++
  }
  if (converted) console.log(`items: ${converted} skill potions filed as loot made consumable`)
}

// Settings the database has no fields for (a damage effect's multiplier and condition, Rank cooldowns) come from a JSON
// file named by CONTENT_OVERRIDES: { "<pack>": { "<document name>": { fields merged into it } } }. It holds book
// numbers, so it lives in the private game modules repository, which sets it when it builds this module. A key ending in
// "+" adds to a list instead of replacing it ("effects+": an effect beside the document's own), with stable ids.
// "benefitRules" gives a race's or class's benefits their rules and choices, in the import format's short form, and
// "dropGrants" removes skill and spell grants the database misread.
if (process.env.CONTENT_OVERRIDES) {
  const overrides = JSON.parse(fs.readFileSync(process.env.CONTENT_OVERRIDES, 'utf8'))
  const merge = (target, patch, seed = '') => {
    for (const [key, value] of Object.entries(patch)) {
      if (key.endsWith('+') && Array.isArray(value)) {
        const list = key.slice(0, -1)
        const added = value.map((entry, index) => (entry && typeof entry === 'object' && !entry._id ? { _id: stableId(`override-${seed}-${list}-${index}`), ...entry } : entry))
        target[list] = [...(Array.isArray(target[list]) ? target[list] : []), ...added]
      } else if (value && typeof value === 'object' && !Array.isArray(value) && target[key] && typeof target[key] === 'object') merge(target[key], value)
      else target[key] = value
    }
  }
  const plainName = (name) => String(name).replace(/[‘’]/g, "'").trim().toLowerCase()
  // "additions": whole documents the database doesn't have (pet roles and abilities), by existing pack. Their ids, and their
  // effects' ids, are stable, so a rebuild keeps links to them.
  let added = 0
  for (const [pack, docs] of Object.entries(overrides.additions ?? {})) {
    if (!byPack[pack]) throw new Error(`CONTENT_OVERRIDES additions: unknown pack ${pack}`)
    for (const doc of docs) {
      const seed = `addition-${pack}-${doc.type}-${doc.name}`
      const effects = (doc.effects ?? []).map((effect, index) => ({ _id: stableId(`${seed}-effect-${index}`), disabled: false, transfer: true, ...effect }))
      byPack[pack].push(stamp({ _id: stableId(seed), img: 'icons/svg/paw.svg', system: {}, flags: {}, ...doc, effects }, systemManifest.version))
      added++
    }
  }
  if (added) console.log(`additions: ${added} documents`)
  let applied = 0
  for (const [pack, entries] of Object.entries(overrides).filter(([key]) => key !== 'additions')) {
    for (const [name, { benefitRules, dropGrants, ...patch }] of Object.entries(entries)) {
      const docs = (byPack[pack] ?? []).filter((doc) => plainName(doc.name) === plainName(name))
      if (!docs.length) console.warn(`CONTENT_OVERRIDES: no ${name} in ${pack}`)
      for (const doc of docs) merge(doc, patch, `${pack}-${doc.name}`)
      // Skill or spell grants the database misread ("+3 Rapier or Longsword Skill" as one skill): drop them, and
      // rebuild the Build effect without them. A choice in benefitRules gives the ranks instead.
      for (const doc of dropGrants ? docs : []) {
        const drop = new Set(dropGrants.map(plainName))
        for (const key of ['skillBonuses', 'spellBonuses']) doc.system[key] = (doc.system[key] ?? []).filter((entry) => !drop.has(plainName(entry.name)))
        const index = (doc.effects ?? []).findIndex((effect) => effect.flags?.crawlspace?.build)
        const rebuilt = buildEffect(doc.name, doc.img, doc.system)
        if (index >= 0) doc.effects[index] = rebuilt ? { ...rebuilt, _id: doc.effects[index]._id } : null
        doc.effects = (doc.effects ?? []).filter(Boolean)
      }
      // A race's or class's benefit rules, written as in the import format (docs/import-format.md).
      for (const doc of benefitRules ? docs : []) {
        // Keyed by the benefit's name as the database spells it (curly quotes and all), so the ability finds them.
        const named = new Map([...(doc.system?.benefits ?? []), ...(doc.system?.detriments ?? [])].map((entry) => [plainName(entry.name), String(entry.name).trim()]))
        const rules = {}
        for (const [benefit, value] of Object.entries(benefitRules)) {
          if (benefit && !named.has(plainName(benefit))) console.warn(`CONTENT_OVERRIDES: ${doc.name} has no benefit named ${benefit}`)
          rules[benefit ? (named.get(plainName(benefit)) ?? benefit) : ''] = value
        }
        doc.effects = [...(doc.effects ?? []), ...overrideRuleEffects(doc, rules)]
      }
      applied += docs.length
    }
  }
  console.log(`overrides: ${applied} documents from ${path.basename(process.env.CONTENT_OVERRIDES)}`)
}

// House rule: Item Economy. Item gold values: a price list named by ITEM_PRICES ({ "items": { "<name>": { price, tier, nfs } } },
// in the private game modules repository, since it names book items), then the rules (src/rules/item-economy.ts) for
// items it doesn't list. Players only see values when the world shows them.
if (process.env.ITEM_PRICES) {
  const { items: list = {} } = JSON.parse(fs.readFileSync(process.env.ITEM_PRICES, 'utf8'))
  const attackSpells = byPack.spells.filter((spell) => spell.system?.isAttack || spell.system?.damage?.formula || spell.system?.healing?.formula).map((spell) => spell.name)
  const skillDamage = Object.fromEntries(byPack.skills.filter((skill) => skill.system?.damage?.formula).map((skill) => [skill.name, skill.system.damage.formula]))
  const { listed, ruled, missing } = priceDocuments(Object.values(byPack).flat(), list, attackSpells, skillDamage)
  for (const name of missing) console.warn(`ITEM_PRICES: no item named ${name}`)
  console.log(`item prices: ${listed} from ${path.basename(process.env.ITEM_PRICES)}, ${ruled} by the rules`)
}

// A database achievement names its loot box by source key (lootBoxId, "game-2616"): link it as a reward, so a crawler
// who receives the achievement (Bog Bait) receives the box (a Silver Shoe Box).
const boxByKey = new Map((byPack['loot-boxes'] ?? []).map((box) => [box.flags?.crawlspace?.sourceId, box]))
for (const achievement of byPack.achievements ?? []) {
  const box = boxByKey.get(achievement.flags?.crawlspace?.data?.lootBoxId)
  if (!box || achievement.system.rewards?.length) continue
  achievement.system.rewards = [{ uuid: `Compendium.${MODULE_ID}.loot-boxes.Item.${box._id}`, name: box.name, img: box.img ?? '', quantity: 1 }]
}

// Each mob's and boss's race (what a Changeling learns by touch) comes from a JSON file named by MOB_RACES:
// { "mobs": { "<mob name>": "<race name>" } }. It names book mobs, so it lives in the private game modules repository,
// which sets it when it builds this module. "Goblin [Book; p.12]" also matches "Goblin".
if (process.env.MOB_RACES) {
  const { mobs: table = {} } = JSON.parse(fs.readFileSync(process.env.MOB_RACES, 'utf8'))
  const races = new Set(byPack['races-classes'].filter((doc) => doc.type === 'race').map((doc) => doc.name))
  const bare = (name) => String(name).replace(/\s*\[[^\]]*\]\s*/g, ' ').trim()
  const used = new Set()
  let set = 0
  for (const mob of byPack.mobs) {
    const name = table[mob.name] !== undefined ? mob.name : bare(mob.name)
    const race = table[name]
    if (!race) continue
    if (!races.has(race)) console.warn(`MOB_RACES: ${mob.name}'s race ${race} is not a race in the database`)
    mob.system.race = race
    used.add(name)
    set++
  }
  for (const name of Object.keys(table)) if (!used.has(name)) console.warn(`MOB_RACES: no mob named ${name}`)
  console.log(`mob races: ${set} of ${byPack.mobs.length} mobs from ${path.basename(process.env.MOB_RACES)}`)
}

// NPC stat blocks point at mobs by database seed; turn them into compendium UUIDs.
const mobIds = new Set(byPack.mobs.map((mob) => mob._id))
for (const npc of byPack.npcs) {
  const ref = npc.system?.statBlock
  if (typeof ref !== 'string' || !ref.startsWith('@mobRef:')) continue
  const id = stableId(ref.slice('@mobRef:'.length))
  npc.system.statBlock = mobIds.has(id) ? `Compendium.${MODULE_ID}.mobs.Actor.${id}` : ''
}

/** The Pets, Mounts & Minions pack's folders, by ability category, in the order they're listed. */
const PET_FOLDERS = { petRole: 'Roles', petSpecial: 'Level 1 Special Abilities', petMature: 'Level 15 Special Abilities' }
const PET_FOLDER_ORDER = ['Roles', 'Level 1 Special Abilities', 'Level 15 Special Abilities', 'Items', 'Other']
/** Folders listed in this order rather than by name (the system sets these packs to manual sorting). */
const folderOrder = { pets: PET_FOLDER_ORDER }

const folderLabel = {
  items: (doc) => ITEM_TYPE_LABELS[doc.type],
  pets: (doc) => PET_FOLDERS[doc.system?.category] ?? (['equipment', 'loot', 'consumable', 'weapon'].includes(doc.type) ? 'Items' : 'Other'),
  'races-classes': (doc) => ITEM_TYPE_LABELS[doc.type],
  backgrounds: (doc) => titleCase(doc.system?.stage),
  mobs: (doc) => (doc.system?.kind === 'boss' ? 'Bosses' : `Floor ${doc.system?.floor ?? '?'}`),
  adventures: (doc) => titleCase(doc.flags?.crawlspace?.contentType),
  lore: (doc) => titleCase(doc.flags?.crawlspace?.contentType),
  companions: (doc) => titleCase(doc.system?.kind),
  reference: (doc) => doc.flags?.crawlspace?.book,
  'reference-tables': (doc) => doc.flags?.crawlspace?.book,
}

fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
const packEntries = []
for (const [pack, { label, type }] of Object.entries(PACKS)) {
  const docs = byPack[pack].map((doc) => keyify(doc, COLLECTION_FOR[type]))
  if (!docs.length) continue
  const folders = folderLabel[pack] ? foldersFor(docs, type, folderLabel[pack], `${MODULE_ID}/${pack}`) : []
  if (folderOrder[pack]) for (const folder of folders) folder.sort = (folderOrder[pack].indexOf(folder.name) + 1) * 100000
  const src = path.join(SRC, pack)
  writeSource(src, [...folders, ...docs])
  await compile(src, path.join(OUT, 'packs', pack))
  packEntries.push({ name: pack, label, path: `packs/${pack}`, type, system: 'crawlspace', ownership: { PLAYER: 'OBSERVER', ASSISTANT: 'OWNER' } })
  console.log(`${pack}: ${docs.length} documents`)
}
if (Object.keys(skipped).length) console.log('Skipped content types:', skipped)

const manifest = {
  id: MODULE_ID,
  title: 'CrawlSpace: Game Content',
  description: 'Skills, spells, gear, mobs, NPCs and lore from the CrawlSpace game database. Built locally; not for distribution.',
  version: systemManifest.version,
  compatibility: systemManifest.compatibility,
  authors: systemManifest.authors,
  relationships: { systems: [{ id: 'crawlspace', type: 'system', compatibility: { minimum: systemManifest.version } }] },
  packs: packEntries,
  packFolders: [{ name: 'CrawlSpace', color: '#7a2e1d', packs: packEntries.map((entry) => entry.name) }],
}
fs.writeFileSync(path.join(OUT, 'module.json'), `${JSON.stringify(manifest, null, 2)}\n`)
fs.rmSync(SRC, { recursive: true, force: true })
console.log(`Built ${path.relative(ROOT, OUT)} with ${packEntries.length} packs.`)
