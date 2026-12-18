/**
 * House rule: Item Economy, from the fan supplement "Dungeon Crawler Carl RPG: Item Economy" by flamepulse (Discord; unofficial). Prices
 * an item from what it is: gear by its tier (about one same-tier loot box of gold), consumables by what they do,
 * mundane weapons by damage die, scrolls and tomes by Rank squared. Prices round down to a clean step.
 *
 * Pure module: no Foundry globals. The Foundry side is actors/item-economy.ts.
 */
import { isExplosiveKind } from './explosives.ts'

export const ECONOMY_TIERS = ['Mundane', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Legendary', 'Celestial', 'Unique'] as const
export type EconomyTier = (typeof ECONOMY_TIERS)[number]

/** A permanent item's list price at power ×1. */
export const TIER_BASE: Partial<Record<EconomyTier, number>> = { Bronze: 50, Silver: 500, Gold: 3500, Platinum: 15000, Legendary: 60000 }

/** The highest price a tier's gear reaches (base ×1.5): what a priced item's value reads as. */
export const PRICE_BAND_CEILINGS: [EconomyTier, number][] = [
  ['Bronze', 75],
  ['Silver', 750],
  ['Gold', 5250],
  ['Platinum', 22500],
  ['Legendary', 90000],
]

/** Item rarity (rules/crafting.ts RARITIES) ↔ price tier. */
export const RARITY_TIER: Record<string, EconomyTier> = {
  mundane: 'Mundane',
  common: 'Bronze',
  uncommon: 'Silver',
  rare: 'Gold',
  epic: 'Platinum',
  legendary: 'Legendary',
  celestial: 'Celestial',
  unique: 'Unique',
}
export const TIER_RARITY = Object.fromEntries(Object.entries(RARITY_TIER).map(([rarity, tier]) => [tier, rarity])) as Record<EconomyTier, string>

export const tierOf = (rarity: unknown): EconomyTier | null => RARITY_TIER[String(rarity ?? '').trim().toLowerCase()] ?? null
/** A loot box tier name ("Gold") as a price tier. */
export const asTier = (name: unknown): EconomyTier | null => ECONOMY_TIERS.find((tier) => tier.toLowerCase() === String(name ?? '').trim().toLowerCase()) ?? null

export const POWER_MIN = 0.5
export const POWER_MAX = 1.5
export const clampPower = (power: number) => Math.min(POWER_MAX, Math.max(POWER_MIN, Number(power) || 1))

/**
 * Down to a clean number: steps of 5 under 100, 10 under 1,000, 100 under 10,000, 500 above. Under 20 stays exact
 * (a torch is 1, a club 12), as the supplement's own list does.
 */
export function cleanPrice(value: number) {
  const n = Math.max(0, Math.floor(Number(value) || 0))
  const step = n < 20 ? 1 : n < 100 ? 5 : n < 1000 ? 10 : n < 10000 ? 100 : 500
  return Math.floor(n / step) * step
}

/** Gear, permanent potions and upgrade scrolls: the tier base times a power adjustment (×0.5 to ×1.5). */
export const gearPrice = (tier: EconomyTier, power = 1) => cleanPrice((TIER_BASE[tier] ?? 0) * clampPower(power))

/** Mundane weapons by their largest damage die. */
export const DIE_PRICES: Record<number, number> = { 2: 5, 4: 10, 6: 25, 8: 40, 10: 60, 12: 80 }
export const FIREARM_PRICES = { handgun: 150, shotgun: 200 }
export const largestDie = (formula: unknown) => Math.max(0, ...[...String(formula ?? '').matchAll(/d(\d+)/gi)].map((match) => Number(match[1]) || 0))
export function mundaneWeaponPrice(formula: unknown, crude = false) {
  const die = largestDie(formula)
  const known = Object.keys(DIE_PRICES).map(Number).filter((size) => size <= Math.max(die, 2))
  const price = DIE_PRICES[die] ?? DIE_PRICES[Math.max(...known)] ?? DIE_PRICES[2]
  return Math.floor(price * (crude ? 0.5 : 1))
}

/** Per round. Other kinds of ammunition cost what an arrow does. */
export const AMMO_PRICES: Record<string, number> = { arrow: 1, bolt: 1, bullet: 2, shell: 3 }
export function ammoPrice(ammoType: unknown) {
  const text = String(ammoType ?? '').toLowerCase()
  return Object.entries(AMMO_PRICES).find(([kind]) => text.includes(kind))?.[1] ?? 1
}

export type Injury = 'none' | 'minor' | 'major' | 'all'
export const INJURY_CURE: Record<Injury, number> = { none: 0, minor: 100, major: 500, all: 2000 }
export const HEAL_PER_SLOT = 5
/** Healing: 5 gold per Health Bar slot, more for curing injuries. */
export const healingPrice = (slots: number, injury: Injury = 'none') => Math.floor(Math.max(0, Math.floor(Number(slots) || 0)) * HEAL_PER_SLOT + INJURY_CURE[injury])
/** The slots a healing formula heals on average, rounded down ("2d6" is 7, "6" is 6). */
export function averageOf(formula: unknown) {
  const text = String(formula ?? '').replace(/\s/g, '')
  if (!text) return 0
  let total = 0
  for (const match of text.matchAll(/([+-]?)(\d*)d(\d+)|([+-]?)(\d+)(?!d|\d)/gi)) {
    if (match[3]) total += (match[1] === '-' ? -1 : 1) * (Number(match[2]) || 1) * ((Number(match[3]) + 1) / 2)
    else if (match[5]) total += (match[4] === '-' ? -1 : 1) * Number(match[5])
  }
  return Math.max(0, Math.floor(total))
}

export const MANA_POTION_PRICE = 50
export const ANTIDOTE_PRICE = 20
/** Explosives and other one-shot magic. */
export const ONE_SHOT = 0.3
/** Reusable items with a cooldown (Scratchers). */
export const REUSABLE = 0.4

export type SpellKind = 'attack' | 'utility' | 'rare'
export const SPELL_KIND_MULTIPLIER: Record<SpellKind, number> = { attack: 1.5, utility: 1, rare: 5 }
/** Spellbook or tome: 250 × Rank²; a scroll is a tenth of that. Attack and healing spells ×1.5, rare ones ×5. */
export function spellPrice(rank: number, kind: SpellKind = 'utility', book = false) {
  const r = Math.max(1, Math.floor(Number(rank) || 1))
  return cleanPrice((book ? 250 : 25) * r * r * SPELL_KIND_MULTIPLIER[kind])
}

/** A permanent skill potion's tier by its bonus: +1 Silver, +2 Gold, +3 and +4 Platinum, +5 and more Legendary. */
export const skillPotionTier = (bonus: number): EconomyTier => (bonus <= 1 ? 'Silver' : bonus === 2 ? 'Gold' : bonus <= 4 ? 'Platinum' : 'Legendary')

/** A crafting table: 1,000 × its tier squared. */
export const tablePrice = (tier: number) => {
  const t = Math.max(1, Math.floor(Number(tier) || 1))
  return 1000 * t * t
}

/** Power from the number of separate bonuses: one is standard, two stack (×1.2), three or more are best in slot (×1.5). */
export const powerFromBonuses = (count: number) => (count >= 3 ? 1.5 : count === 2 ? 1.2 : 1)

/** What pricing needs to know about an item, read from its data by the caller. */
export type PriceFacts = {
  type: string
  name: string
  rarity?: string
  tags?: string[]
  /** A tier from elsewhere (the loot box it came from) when the item has no rarity. */
  tier?: string
  /** Power adjustment; without it, from bonusCount. */
  power?: number
  bonusCount?: number
  damageFormula?: string
  weaponType?: string
  ammunition?: string
  consumableType?: string
  healingFormula?: string
  manaRestore?: string
  cures?: Injury
  spell?: { name?: string; rank?: number; learn?: boolean }
  spellKind?: SpellKind
  reusable?: boolean
  ammoType?: string
  special?: boolean
  tableTier?: number
}

/** `price` is 0 when not for sale; `basis` says why, as a CRAWLSPACE.Economy.Basis key and its data. */
export type PriceSuggestion = { price: number; tier: EconomyTier | null; nfs: boolean; basis: string; data: Record<string, string | number> }

const NFS_TAGS = ['nfs', 'not for sale', 'cursed', 'bound']
const CRUDE = /\b(club|staff|quarterstaff|improvised|stick|rock)\b/i
const FIREARM = /\b(gun|handgun|pistol|revolver|rifle|shotgun|firearm)\b/i

/** Whether merchants won't trade it: boxes, Celestial and Unique items, and anything tagged cursed, bound or NFS. */
export function notForSale(facts: Pick<PriceFacts, 'type' | 'rarity' | 'tags' | 'tier'>) {
  if (facts.type === 'lootBox') return true
  const tier = tierOf(facts.rarity) ?? asTier(facts.tier)
  if (tier === 'Celestial' || tier === 'Unique') return true
  return (facts.tags ?? []).some((tag) => NFS_TAGS.includes(String(tag).trim().toLowerCase()))
}

/** A list price for the item, by the supplement's rules. */
export function suggestPrice(facts: PriceFacts): PriceSuggestion {
  const tier = tierOf(facts.rarity) ?? asTier(facts.tier)
  const name = String(facts.name ?? '')
  const done = (price: number, basis: string, data: Record<string, string | number> = {}): PriceSuggestion => ({ price: Math.max(0, Math.floor(price)), tier, nfs: false, basis, data: { tier: tier ?? '', ...data } })
  if (notForSale(facts)) return { price: 0, tier, nfs: true, basis: 'NotForSale', data: { tier: tier ?? '' } }
  const power = facts.power ?? powerFromBonuses(Math.floor(Number(facts.bonusCount) || 0))

  if (facts.type === 'craftingTable') return done(tablePrice(facts.tableTier ?? 1), 'Table', { level: Math.max(1, Math.floor(Number(facts.tableTier) || 1)) })

  if (facts.type === 'ammunition') {
    if (facts.special && tier && TIER_BASE[tier]) return done(cleanPrice((TIER_BASE[tier] ?? 0) * ONE_SHOT * 0.1), 'SpecialAmmo')
    return done(ammoPrice(facts.ammoType || name), 'Ammo')
  }

  if (facts.type === 'weapon') {
    if (!tier || tier === 'Mundane') {
      if (FIREARM.test(name) || /bullet|shell/i.test(String(facts.ammunition ?? ''))) {
        const shotgun = /shotgun/i.test(name) || /shell/i.test(String(facts.ammunition ?? ''))
        return done(shotgun ? FIREARM_PRICES.shotgun : FIREARM_PRICES.handgun, 'Firearm')
      }
      const crude = CRUDE.test(name)
      return done(mundaneWeaponPrice(facts.damageFormula, crude), crude ? 'MundaneCrude' : 'Mundane', { die: largestDie(facts.damageFormula) || 2 })
    }
    return done(gearPrice(tier, power), 'Gear', { power: clampPower(power) })
  }

  if (facts.type === 'consumable') {
    const spellName = String(facts.spell?.name ?? '')
    const isTome = !!facts.spell?.learn || /\btome\b|spell ?book/i.test(name)
    const isScroll = facts.consumableType === 'scroll' || /\bscroll\b/i.test(name)
    if (/scroll of upgrade/i.test(name)) return done(gearPrice('Gold'), 'Permanent', { tier: 'Gold' })
    if ((isTome || isScroll) && (spellName || /\b(weak|standard|rare)\b/i.test(name))) {
      const kind: SpellKind = facts.spellKind ?? (/\brare\b/i.test(name) ? 'rare' : 'utility')
      const rank = Math.max(1, Math.floor(Number(facts.spell?.rank) || 1))
      return done(spellPrice(rank, kind, isTome), isTome ? 'Tome' : 'Scroll', { rank, kind })
    }
    const skillBonus = /\+(\d+)\s*skill/i.exec(name)
    if (skillBonus) {
      const potionTier = skillPotionTier(Number(skillBonus[1]))
      return done(gearPrice(potionTier), 'Permanent', { tier: potionTier })
    }
    const slots = averageOf(facts.healingFormula)
    if (slots > 0 && !facts.reusable) return done(healingPrice(slots, facts.cures ?? 'none'), 'Healing', { slots })
    if (String(facts.manaRestore ?? '').trim()) return done(MANA_POTION_PRICE, 'Mana')
    if (/antidote|cure/i.test(name)) return done(ANTIDOTE_PRICE, 'Cure')
    const base = TIER_BASE[tier ?? 'Bronze'] ?? TIER_BASE.Bronze!
    if (facts.reusable) return done(cleanPrice(base * REUSABLE), 'Reusable', { tier: tier ?? 'Bronze' })
    if (isExplosiveKind(facts.consumableType) || String(facts.damageFormula ?? '').trim()) return done(cleanPrice(base * ONE_SHOT), 'Explosive', { tier: tier ?? 'Bronze' })
    if (tier && TIER_BASE[tier]) return done(cleanPrice(base * ONE_SHOT), 'Consumable')
    return done(0, 'Unknown')
  }

  // Crafting materials aren't gear: only a price list prices them (Misc. Junk is 1).
  if (facts.type === 'material') return done(0, 'Unknown')
  // Equipment, tattoos and loot: by tier, or unknown without one.
  if (tier && TIER_BASE[tier]) return done(gearPrice(tier, power), 'Gear', { power: clampPower(power) })
  return done(0, 'Unknown')
}

/** The injuries a healing item's name says it cures. */
export function curesFrom(name: string): Injury {
  if (/severe injur|all injur/i.test(name)) return 'all'
  if (/major injur/i.test(name)) return 'major'
  if (/minor injur/i.test(name)) return 'minor'
  return 'none'
}

/**
 * Pricing facts from Foundry item data (a document or its source object); the box tier comes from its lootOrigin flag.
 * `skillDamage`: a weapon whose damage is on its attack skill ("Demolition Maul Training") has it looked up there.
 */
export function factsFromData(data: any, spellKind?: SpellKind, skillDamage?: (skill: string) => string | undefined): PriceFacts {
  const system = data?.system ?? {}
  const flags = data?.flags?.crawlspace ?? {}
  const effects: any[] = Array.isArray(data?.effects) ? data.effects : [...(data?.effects ?? [])]
  const bonusCount = effects
    .filter((effect) => effect && !effect.disabled && effect.transfer !== false)
    .reduce((sum, effect) => sum + Math.max(1, (effect.system?.changes ?? effect.changes ?? []).length), 0)
  const tags: string[] = Array.isArray(system.tags) ? system.tags : []
  const name = String(data?.name ?? '')
  return {
    type: String(data?.type ?? ''),
    name,
    rarity: system.rarity,
    tags,
    tier: flags.lootOrigin?.tier,
    bonusCount,
    damageFormula: String(system.damage?.formula ?? '').trim() || (system.skill ? skillDamage?.(String(system.skill)) : undefined),
    weaponType: system.weaponType,
    ammunition: system.ammunition,
    consumableType: system.consumableType,
    healingFormula: system.healing?.formula,
    manaRestore: system.manaRestore,
    cures: curesFrom(name),
    spell: system.spell,
    spellKind,
    reusable: /scratcher/i.test(name) || tags.some((tag) => /reusable/i.test(String(tag))),
    ammoType: system.ammoType,
    special: !!system.special,
    tableTier: system.tier,
  }
}

/** The tier a priced item's value reads as (the top of each price band), for Determine Value's guess. */
export function tierForPrice(value: number): EconomyTier {
  return (PRICE_BAND_CEILINGS.find(([, ceiling]) => value <= ceiling) ?? PRICE_BAND_CEILINGS[PRICE_BAND_CEILINGS.length - 1])[0]
}

/** One entry of a price list: a price, or not for sale; a tier sets the item's rarity. */
export type PriceListEntry = { price?: number; nfs?: boolean; tier?: string }

/** Item data with a price list entry applied: value, rarity from tier (only when blank), and an NFS tag. */
export function applyPriceEntry<T extends { system?: any }>(data: T, entry: PriceListEntry): T {
  const system = (data.system ??= {})
  const tier = asTier(entry.tier)
  if (tier && !system.rarity) system.rarity = TIER_RARITY[tier]
  if (entry.nfs) {
    system.goldValue = 0
    const tags = Array.isArray(system.tags) ? system.tags : []
    if (!tags.some((tag: string) => String(tag).toLowerCase() === 'nfs')) system.tags = [...tags, 'nfs']
  } else if (Number.isFinite(Number(entry.price))) system.goldValue = Math.max(0, Math.floor(Number(entry.price)))
  return data
}

/** Name matching for price lists: case, curly quotes and spacing don't matter. */
export const priceKey = (name: unknown) => String(name ?? '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase()

/** Rules confident enough to price an item with no tier of its own (a build pricing a whole compendium). */
export const UNTIERED_BASES = new Set(['Mundane', 'MundaneCrude', 'Firearm', 'Ammo', 'Healing', 'Mana', 'Cure', 'Tome', 'Scroll', 'Permanent', 'Table', 'NotForSale'])
export const PHYSICAL_ITEM_TYPES = ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'material', 'craftingTable']

/**
 * Prices item documents for a compendium build: a price list entry (by name) wins; otherwise the rules price an item
 * that has a tier, or whose rule needs none (a mundane weapon, healing, a scroll). A value already set is kept.
 * `attackSpells`: names of spells that attack or heal, for scrolls and tomes; `skillDamage`: attack skills' damage
 * formulas by name, for weapons that take theirs from a skill. Returns what it did.
 */
export function priceDocuments(docs: any[], list: Record<string, PriceListEntry> = {}, attackSpells: Iterable<string> = [], skillDamage: Record<string, string> = {}) {
  const damageBySkill = new Map(Object.entries(skillDamage).map(([name, formula]) => [priceKey(name), formula]))
  const byName = new Map(Object.entries(list).map(([name, entry]) => [priceKey(name), entry]))
  const attack = new Set([...attackSpells].map(priceKey))
  const used = new Set<string>()
  let listed = 0
  let ruled = 0
  for (const doc of docs) {
    if (!PHYSICAL_ITEM_TYPES.includes(doc?.type)) continue
    const entry = byName.get(priceKey(doc.name))
    if (entry) {
      applyPriceEntry(doc, entry)
      used.add(priceKey(doc.name))
      listed++
      continue
    }
    if (Math.floor(Number(doc.system?.goldValue) || 0) > 0) continue
    const spellName = String(doc.system?.spell?.name ?? '')
    const facts = factsFromData(doc, spellName ? (attack.has(priceKey(spellName)) ? 'attack' : 'utility') : undefined, (skill) => damageBySkill.get(priceKey(skill)))
    const suggestion = suggestPrice(facts)
    if (suggestion.price <= 0 || (!suggestion.tier && !UNTIERED_BASES.has(suggestion.basis))) continue
    doc.system.goldValue = suggestion.price
    ruled++
  }
  const missing = [...byName.keys()].filter((key) => !used.has(key))
  return { listed, ruled, missing }
}
