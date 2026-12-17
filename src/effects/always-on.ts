/**
 * Always on rules: a spell's effects normally wait for a cast (applyCastEffects), but one flagged
 * `flags.crawlspace.alwaysOn` works while the spell is known (Soul Collector's kill bonus, a triggered rule that waits
 * for a killing blow). Copies of a skill or spell already on actors don't change when the compendium entry gains such
 * a rule, so the active GM gives them the compendium's always on effects they lack: once per content module version
 * for every actor, and whenever a skill or spell is added to an actor (a character import, a builder pick).
 */
import { missingAlwaysOn } from './always-on-rules.ts'

const SETTING = 'alwaysOnSync'

/** Skill and spell names (type:name) → their compendium always on effects' data. Loaded once. */
let catalog: Promise<Map<string, any[]>> | null = null

async function loadCatalog() {
  const found = new Map<string, any[]>()
  // Official content first, then homebrew and the rest: the first entry with a name wins.
  const packs = game.packs
    .filter((pack: any) => pack.documentName === 'Item')
    .sort((a: any, b: any) => Number(b.collection.startsWith('crawlspace-content.')) - Number(a.collection.startsWith('crawlspace-content.')))
  for (const pack of packs) {
    const index = await pack.getIndex({ fields: ['type'] })
    if (!index.some((entry: any) => entry.type === 'skill' || entry.type === 'spell')) continue
    for (const doc of await pack.getDocuments()) {
      if (doc.type !== 'skill' && doc.type !== 'spell') continue
      const key = `${doc.type}:${doc.name.trim().toLowerCase()}`
      if (found.has(key)) continue
      const effects = doc.effects.filter((effect: any) => effect.flags?.crawlspace?.alwaysOn).map((effect: any) => effect.toObject())
      found.set(key, effects)
    }
  }
  // Only the names that have any.
  for (const [key, effects] of found) if (!effects.length) found.delete(key)
  return found
}

const alwaysOnCatalog = () => (catalog ??= loadCatalog())

/** Give one actor's skills and spells the always on effects their compendium entries have. Returns how many. */
export async function syncAlwaysOn(actor: any, items: any[] = [...(actor?.items ?? [])]) {
  if (!actor || !game.user.isActiveGM) return 0
  const known = await alwaysOnCatalog()
  let added = 0
  for (const item of items) {
    if (item.type !== 'skill' && item.type !== 'spell') continue
    const source = known.get(`${item.type}:${item.name.trim().toLowerCase()}`)
    if (!source) continue
    const given: string[] = item.getFlag('crawlspace', 'alwaysOnGiven') ?? []
    const missing = missingAlwaysOn(source, item.effects.map((effect: any) => effect.toObject()), given)
    if (!missing.length) continue
    await item.createEmbeddedDocuments('ActiveEffect', missing)
    await item.setFlag('crawlspace', 'alwaysOnGiven', [...given, ...missing.map((effect: any) => effect.name)])
    added += missing.length
  }
  return added
}

/** Once per content module version: every actor's copies catch up. */
async function syncWorld() {
  const version = `${game.system.version}|${game.modules.get('crawlspace-content')?.version ?? ''}`
  if (game.settings.get('crawlspace', SETTING) === version) return
  let added = 0
  for (const actor of game.actors) added += await syncAlwaysOn(actor)
  await game.settings.set('crawlspace', SETTING, version)
  if (added) console.log(`CrawlSpace | ${added} always on rules given to skills and spells actors already had`)
}

export function registerAlwaysOnSetting() {
  game.settings.register('crawlspace', SETTING, { scope: 'world', config: false, type: String, default: '' })
}

export function registerAlwaysOn() {
  if (game.user.isActiveGM) void syncWorld().catch((error) => console.error('CrawlSpace | always on rules', error))
  Hooks.on('createItem', (item: any) => {
    if (!game.user.isActiveGM || !item.actor || (item.type !== 'skill' && item.type !== 'spell')) return
    void syncAlwaysOn(item.actor, [item]).catch((error) => console.error('CrawlSpace | always on rules', error))
  })
}
