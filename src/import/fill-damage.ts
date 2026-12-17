/**
 * CrawlSpace character backups keep a skill's rank-up text but not its damage formulas, which live in the
 * skill database. Fill them from the compendium entry with the same name, so weapons and attack skills roll
 * the skill's damage at the current Rank (a weapon's own damage is only a bonus on top).
 *
 * A damage effect skill made before its compendium entry was complete (a multiplier, a target health condition, its
 * Rank upgrades' damage, the debuffs it gives) takes those too (rules/damage-effects.ts damageEffectFill).
 */
import { damageEffectFill } from '../rules/damage-effects.ts'

const DAMAGE_KEYS = ['rank5Damage', 'rank10Damage', 'rank15Damage'] as const

let index: Map<string, { pack: any; id: string }> | null = null
let loadingIndex: Promise<Map<string, { pack: any; id: string }>> | null = null

async function compendiumIndex() {
  if (index) return index
  if (loadingIndex) return loadingIndex
  loadingIndex = loadCompendiumIndex()
  try { return await loadingIndex } finally { loadingIndex = null }
}

async function loadCompendiumIndex() {
  const entriesByName = new Map<string, { pack: any; id: string }>()
  // Official content first, then homebrew and the rest.
  const packs = game.packs.filter((pack: any) => pack.documentName === 'Item').sort((a: any, b: any) => Number(b.collection.startsWith('crawlspace-content.')) - Number(a.collection.startsWith('crawlspace-content.')))
  for (const pack of packs) {
    const entries = await pack.getIndex({ fields: ['type'] })
    for (const entry of entries) {
      if (entry.type !== 'skill' && entry.type !== 'spell') continue
      const key = `${entry.type}:${entry.name.trim().toLowerCase()}`
      if (!entriesByName.has(key)) entriesByName.set(key, { pack, id: entry._id })
    }
  }
  index = entriesByName
  return entriesByName
}

/** The compendium skill or spell with this name (official packs first), as a document. */
export async function findCompendiumEntry(type: 'skill' | 'spell', name: string) {
  const found = (await compendiumIndex()).get(`${type}:${name.trim().toLowerCase()}`)
  return found ? found.pack.getDocument(found.id) : null
}

const missingDamage = (system: any) => !String(system?.damage?.formula ?? '').trim() && DAMAGE_KEYS.every((key) => !String(system?.upgrades?.[key] ?? '').trim())

const HEALING_KEYS = ['formula', 'rank5', 'rank10', 'rank15'] as const
const missingHealing = (system: any) => HEALING_KEYS.every((key) => !String(system?.healing?.[key] ?? '').trim())

/** Damage and healing fields for one skill/spell's data, or null when the compendium has nothing to add. */
async function damageFor(type: string, name: string, system: any) {
  const needsEffect = type === 'skill' && !!system?.damageEffect?.enabled
  const needsDamage = missingDamage(system)
  const needsHealing = missingHealing(system)
  if (!needsDamage && !needsHealing && !needsEffect) return null
  const found = (await compendiumIndex()).get(`${type}:${name.trim().toLowerCase()}`)
  if (!found) return null
  const source = (await found.pack.getDocument(found.id))?.system
  if (!source) return null
  const fill: Record<string, any> = {}
  if (needsDamage && !missingDamage(source)) {
    fill.damage = foundry.utils.deepClone(source.damage)
    fill.isAttack = system.isAttack || source.isAttack
    fill.upgrades = Object.fromEntries(DAMAGE_KEYS.map((key) => [key, source.upgrades?.[key] ?? '']))
  }
  if (needsHealing && !missingHealing(source)) fill.healing = Object.fromEntries(HEALING_KEYS.map((key) => [key, source.healing?.[key] ?? '']))
  if (!needsDamage && source.damage?.area && !system.damage?.area) fill['damage.area'] = true
  // Measured against the damage just filled, so the two don't both write it.
  const filled = fill.damage ? { ...system, damage: fill.damage, upgrades: { ...system.upgrades, ...fill.upgrades } } : system
  if (needsEffect) Object.assign(fill, damageEffectFill(filled, source?.toObject?.() ?? source) ?? {})
  return Object.keys(fill).length ? foundry.utils.expandObject(fill) : null
}

/** Fill raw item data before an actor is created (used by the importer). */
export async function fillDamageData(items: any[]) {
  for (const item of items) {
    if (item.type !== 'skill' && item.type !== 'spell') continue
    const fill = await damageFor(item.type, item.name, item.system)
    if (fill) item.system = foundry.utils.mergeObject(item.system ?? {}, fill, { inplace: false })
  }
  return items
}

/** Repair an existing actor's skills and spells. Returns how many were filled. */
export async function fillActorDamage(actor: any) {
  const updates: any[] = []
  for (const item of actor.items) {
    if (item.type !== 'skill' && item.type !== 'spell') continue
    const fill = await damageFor(item.type, item.name, item._source.system)
    if (fill) updates.push({ _id: item.id, system: fill })
  }
  if (updates.length) await actor.updateEmbeddedDocuments('Item', updates)
  return updates.length
}

/**
 * Once a world loads (GM): damage effect skills on actors that lack what their compendium entry now has (Smush's
 * target health condition and multiplier, Aiming's damage, Dirty Fighting's debuffs) take it.
 */
export async function repairDamageEffects() {
  let repaired = 0
  for (const actor of game.actors) {
    const updates: any[] = []
    for (const item of actor.items) {
      const system = item._source.system
      if (item.type !== 'skill' || !system?.damageEffect?.enabled) continue
      const source = (await findCompendiumEntry('skill', item.name))?.system
      const fill = damageEffectFill(system, source?.toObject?.() ?? source)
      if (fill) updates.push({ _id: item.id, system: foundry.utils.expandObject(fill) })
    }
    if (updates.length) await actor.updateEmbeddedDocuments('Item', updates)
    repaired += updates.length
  }
  if (repaired) console.log(`CrawlSpace | ${repaired} damage effect skills took their compendium rules`)
  return repaired
}
