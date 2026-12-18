/**
 * Effects that work "In area": rather than going on the caster or a target, they go on the placed Region, and the
 * tokens inside it that they affect carry them while they stay (a smoke cloud's Disadvantage, a fog's cover). The
 * Region stays where it was placed; tokens walking in get them and walking out lose them. Pure module.
 */

/** Who an area effect works on, by token disposition: friendly, hostile (mobs), neutral, or everyone. */
export type ZoneAffects = 'friendly' | 'hostile' | 'neutral' | 'all'
export const ZONE_AFFECTS: ZoneAffects[] = ['friendly', 'hostile', 'neutral', 'all']

/** Spells whose target conditions work in their area by default (their published effects say "on target"). */
export const AREA_ZONES: Record<string, ZoneAffects> = {
  // The mist hides the caster's side: mobs attack anyone of theirs inside with Disadvantage.
  'confusing fog': 'friendly',
}

const isAffects = (value: unknown): value is ZoneAffects => ZONE_AFFECTS.includes(value as ZoneAffects)

/**
 * Whom this effect works on in the item's area, or null if it isn't an area effect: its own setting
 * (flags.crawlspace.inArea.affects), else the item's default from AREA_ZONES for a target condition.
 */
export function zoneAffects(effect: { transfer?: boolean; flags?: any }, itemName = ''): ZoneAffects | null {
  if (effect.transfer) return null
  const own = effect.flags?.crawlspace?.inArea
  if (own) return isAffects(own.affects) ? own.affects : 'all'
  if (own === false) return null
  return AREA_ZONES[String(itemName).trim().toLowerCase()] ?? null
}

/** Does a token of this disposition (CONST.TOKEN_DISPOSITIONS: 1 friendly, 0 neutral, -1 hostile, -2 secret) count? */
export function zoneIncludes(affects: string, disposition: number) {
  if (affects === 'all' || affects === 'everyone') return true
  if (affects === 'friendly') return disposition === 1
  if (affects === 'hostile') return disposition === -1 || disposition === -2
  if (affects === 'neutral') return disposition === 0
  return false
}

export type ApplyState = 'self' | 'target' | 'area'

/** Where an item's effect applies now: on its owner (self), on a target, or in the item's area. */
export const applyStateOf = (effect: { transfer?: boolean; flags?: any }, itemName = ''): ApplyState =>
  effect.transfer ? 'self' : zoneAffects(effect, itemName) ? 'area' : 'target'

/** The effect update that makes it apply this way (in area: to `affects`, else the item's default, else everyone). */
export function applyUpdate(state: ApplyState, itemName = '', affects?: ZoneAffects) {
  if (state === 'self') return { transfer: true }
  if (state === 'target') return { transfer: false, 'flags.crawlspace.inArea': false }
  return { transfer: false, 'flags.crawlspace.inArea': { affects: affects ?? AREA_ZONES[String(itemName).trim().toLowerCase()] ?? 'all' } }
}

/** The "Applies" tag's next state when clicked: on self → on target → in area → on self. */
export function nextApplyState(state: { transfer: boolean; affects: ZoneAffects | null }): 'self' | 'target' | 'area' {
  if (state.transfer) return 'target'
  return state.affects ? 'self' : 'area'
}
