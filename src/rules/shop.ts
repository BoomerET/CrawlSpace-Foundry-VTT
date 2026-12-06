/**
 * Merchants under the Item Economy house rule (from the fan supplement "Dungeon Crawler Carl RPG: Item Economy" by
 * flamepulse): who sells and buys what, at what price, how much gold a merchant has for buying, haggling with the
 * Negotiation skill, and the services a merchant can sell (safe room, lessons, repairs, appraisal).
 *
 * Pure module: no Foundry globals. The Foundry side is apps/shop.ts.
 */

export const MERCHANT_KINDS = ['specialty', 'general'] as const
export type MerchantKind = (typeof MERCHANT_KINDS)[number]
export const SHOP_CATEGORIES = ['weapons', 'armor', 'potions', 'magic', 'crafting', 'supplies'] as const
export type ShopCategory = (typeof SHOP_CATEGORIES)[number]

/** A specialty shop sells at list; a general store sells anything at triple. */
export const GENERAL_MARKUP = 3
/** What a merchant pays for an item, as a share of its list price. */
export const SELL_RATES: Record<MerchantKind, number> = { specialty: 0.5, general: 1 / 3 }
/** Haggling: 10% per success level, at most 30% either way, and never under 70% of list. */
export const HAGGLE_STEP = 0.1
export const HAGGLE_CAP = 0.3
export const PRICE_FLOOR = 0.7

/** Safe room services, in gold. */
export const SAFE_ROOM_SERVICES = { shower: 5, meal: 10, bed: 25 } as const
export type SafeRoomService = keyof typeof SAFE_ROOM_SERVICES
export const SERVICE_KINDS = ['safeRoom', 'lessons', 'repair', 'appraisal'] as const
export type ServiceKind = (typeof SERVICE_KINDS)[number]

/** The shop category an item belongs to, from its type and kind. */
export function categoryOf(item: { type: string; name?: string; system?: any }): ShopCategory {
  const system = item.system ?? {}
  switch (item.type) {
    case 'weapon':
    case 'ammunition':
      return 'weapons'
    case 'equipment':
    case 'tattoo':
      return 'armor'
    case 'material':
    case 'craftingTable':
      return 'crafting'
    case 'consumable': {
      const kind = String(system.consumableType ?? '').toLowerCase()
      if (kind === 'scroll' || String(system.spell?.name ?? '').trim() || /\b(scroll|tome|spell ?book)\b/i.test(String(item.name ?? ''))) return 'magic'
      if (kind === 'explosives') return 'weapons'
      if (kind === 'potion' || /potion|elixir|antidote/i.test(String(item.name ?? ''))) return 'potions'
      return 'supplies'
    }
    default:
      return 'supplies'
  }
}

/** A merchant's purse for buying from crawlers: 500 × Floor² gold a day. */
export const merchantPurse = (floor: number) => {
  const f = Math.max(1, Math.floor(Number(floor) || 1))
  return 500 * f * f
}

/** Gold the merchant has left today; a new day refills the purse. */
export function purseLeft(state: { day?: number; spent?: number } | null | undefined, today: number, floor: number) {
  const spent = state && Math.floor(Number(state.day)) === Math.floor(today) ? Math.max(0, Math.floor(Number(state.spent) || 0)) : 0
  return Math.max(0, merchantPurse(floor) - spent)
}

/** Success levels of a Negotiation check, by its outcome (rules/core.ts outcomeLabel's check names). */
export const SUCCESS_LEVELS: Record<string, number> = {
  'Critical Fail': -2,
  'Major Fail': -1,
  Fail: 0,
  Success: 1,
  'Amazing Success': 2,
  'Critical Success': 3,
  // rules/core.ts AttackOutcome names, for callers that have those.
  'Crit miss': -2,
  'Major miss': -1,
  Miss: 0,
  Hit: 1,
  'Amazing hit': 2,
  'Critical hit': 3,
}

/** The price shift a negotiation earns: +0.1 per success level (better for the crawler), within ±0.3. */
export const haggleShift = (levels: number) => clampShift(Math.floor(Number(levels) || 0) * HAGGLE_STEP)
/** A shift kept within ±0.3, in whole tenths. */
export const clampShift = (shift: number) => Math.round(Math.min(HAGGLE_CAP, Math.max(-HAGGLE_CAP, Number(shift) || 0)) * 10) / 10

/** What the merchant asks for one unit: list (or triple at a general store), less the haggle, never under 70% of list. */
export function buyPrice(list: number, kind: MerchantKind, shift = 0) {
  const base = Math.max(0, Math.floor(Number(list) || 0))
  const asked = base * (kind === 'general' ? GENERAL_MARKUP : 1) * (1 - clampShift(shift))
  return Math.floor(Math.max(asked, base * PRICE_FLOOR))
}

/** What the merchant pays for one unit: half (specialty) or a third (general) of list, plus the haggle. */
export function sellOffer(list: number, kind: MerchantKind, shift = 0) {
  const base = Math.max(0, Math.floor(Number(list) || 0))
  return Math.floor(base * SELL_RATES[kind] * (1 + clampShift(shift)))
}

/** Whether a merchant deals in this category: a general store takes anything, a specialty shop only its own. */
export const dealsIn = (merchant: { kind: MerchantKind; categories?: string[] }, category: ShopCategory) =>
  merchant.kind === 'general' || (merchant.categories ?? []).includes(category)

/** A trainer's lesson: 100 × the new Rank. */
export const lessonPrice = (newRank: number) => 100 * Math.max(1, Math.floor(Number(newRank) || 1))
/** Repairs: 10% of list per damage step (a broken item is one step, each point of a shield's lost DR another). */
export function repairSteps(system: { broken?: boolean; drLost?: number } | null | undefined) {
  return (system?.broken ? 1 : 0) + Math.max(0, Math.floor(Number(system?.drLost) || 0))
}
export const repairPrice = (list: number, steps: number) => (steps > 0 ? Math.max(1, Math.floor(Math.max(0, Number(list) || 0) * 0.1 * steps)) : 0)
/** Identify or appraise an item: 5% of list, at least 1. */
export const appraisalPrice = (list: number) => Math.max(1, Math.floor(Math.max(0, Number(list) || 0) * 0.05))

/** A merchant's settings, kept in the NPC's flags (flags.crawlspace.merchant). */
export type MerchantState = {
  enabled: boolean
  kind: MerchantKind
  categories: ShopCategory[]
  /** Its floor for the purse; 0 uses the buyer's floor. */
  floor: number
  /** Its stock never runs out. */
  unlimited: boolean
  services: Record<ServiceKind, boolean>
  /** Today's purse: the day it was last used and the gold spent that day. */
  purse: { day: number; spent: number }
  /** One negotiation a day per crawler (actor id): its shift and day. */
  haggles: Record<string, { shift: number; day: number; outcome?: string }>
}

export function merchantState(flag: any): MerchantState {
  const value = flag && typeof flag === 'object' ? flag : {}
  const kind: MerchantKind = MERCHANT_KINDS.includes(value.kind) ? value.kind : 'general'
  const services = Object.fromEntries(SERVICE_KINDS.map((service) => [service, !!value.services?.[service]])) as Record<ServiceKind, boolean>
  return {
    enabled: !!value.enabled,
    kind,
    categories: (Array.isArray(value.categories) ? value.categories : []).filter((category: string) => (SHOP_CATEGORIES as readonly string[]).includes(category)),
    floor: Math.max(0, Math.floor(Number(value.floor) || 0)),
    unlimited: !!value.unlimited,
    services,
    purse: { day: Math.floor(Number(value.purse?.day) || 0), spent: Math.max(0, Math.floor(Number(value.purse?.spent) || 0)) },
    haggles: value.haggles && typeof value.haggles === 'object' ? value.haggles : {},
  }
}

/** Today's haggle for a crawler with this merchant (0 if they haven't negotiated today). */
export function haggleFor(state: MerchantState, actorId: string, today: number) {
  const entry = state.haggles[actorId]
  return entry && Math.floor(Number(entry.day)) === Math.floor(today) ? clampShift(entry.shift) : 0
}
export const negotiatedToday = (state: MerchantState, actorId: string, today: number) => Math.floor(Number(state.haggles[actorId]?.day)) === Math.floor(today) && actorId in state.haggles
