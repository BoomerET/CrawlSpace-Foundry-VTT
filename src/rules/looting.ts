/**
 * Looting the dead: a dead actor's whole inventory (equipped or not) can be taken by crawlers. With the
 * first-to-loot rule on, the crawler who dealt the killing blow (or whose pet or minion did) loots first: once they
 * open the loot window and close it again, or if they haven't opened it within the wait, everyone may loot. A body
 * with no killer (the GM placed it dead, or killed it by hand) is open to everyone at once. Pure module.
 */

/** The item types a body's inventory holds: what can be looted. Spells, skills, classes and the like stay. */
export const LOOT_TYPES: readonly string[] = ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'lootBox', 'material', 'craftingTable']

export const isLootType = (type: string | undefined) => LOOT_TYPES.includes(String(type))

/** A body's loot state, kept on the dead actor (flags.crawlspace.loot). */
export type LootState = {
  /** The killer crawler's actor UUID, or '' when nobody gets first pick. */
  killer: string
  /** When it died, in ms (the GM's clock). */
  diedAt: number
  /** The user who opened the loot window as the killer, while it is open. */
  openedBy?: string
  /** The killer's turn is over: they looked and closed the window. */
  done?: boolean
}

/** The first-to-loot setting: on or off, and how long the killer has to open the window. */
export type LootRule = { firstPick: boolean; seconds: number }

export const DEFAULT_LOOT_SECONDS = 60

/** The wait in whole seconds: 0 to an hour, 60 when unset or not a number. */
export function lootSeconds(value: unknown) {
  if (value === null || value === '' || value === undefined || !Number.isFinite(Number(value))) return DEFAULT_LOOT_SECONDS
  return Math.min(3600, Math.max(0, Math.floor(Number(value))))
}

/** A fresh state for a body that just died. */
export const newLootState = (killerUuid: string | null | undefined, now: number): LootState => ({ killer: killerUuid ?? '', diedAt: Math.floor(now) })

/** A saved state, or null when it isn't one. */
export function cleanLootState(value: unknown): LootState | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Record<string, unknown>
  const diedAt = Math.floor(Number(source.diedAt))
  if (!Number.isFinite(diedAt)) return null
  return {
    killer: typeof source.killer === 'string' ? source.killer : '',
    diedAt,
    ...(typeof source.openedBy === 'string' && source.openedBy ? { openedBy: source.openedBy } : {}),
    ...(source.done ? { done: true } : {}),
  }
}

/**
 * Whose turn it is. `all`: anyone may loot. `killer`: only the killer, with the seconds left before everyone may,
 * or null while the killer has the window open (the wait stops then; closing it ends their turn).
 */
export type LootTurn = { open: 'all' } | { open: 'killer'; killer: string; secondsLeft: number | null }

export function lootTurn(state: LootState | null | undefined, rule: LootRule, now: number): LootTurn {
  if (!rule.firstPick || !state || !state.killer || state.done) return { open: 'all' }
  if (state.openedBy) return { open: 'killer', killer: state.killer, secondsLeft: null }
  const left = lootSeconds(rule.seconds) - Math.floor(Math.max(0, now - state.diedAt) / 1000)
  return left > 0 ? { open: 'killer', killer: state.killer, secondsLeft: left } : { open: 'all' }
}

/** Whether this crawler (by actor UUID) may take from the body now. A GM always may. */
export function mayLoot(state: LootState | null | undefined, rule: LootRule, now: number, looterUuid: string, isGM = false) {
  if (isGM) return true
  const turn = lootTurn(state, rule, now)
  return turn.open === 'all' || (!!looterUuid && turn.killer === looterUuid)
}

/** The killer's user opened the window during their turn: the wait stops. Null when nothing changes. */
export function lootOpened(state: LootState | null | undefined, rule: LootRule, now: number, looterUuid: string, userId: string): LootState | null {
  const turn = lootTurn(state, rule, now)
  if (!state || turn.open !== 'killer' || turn.killer !== looterUuid || state.openedBy) return null
  return { ...state, openedBy: userId }
}

/** That user closed the window (or left the game): the killer's turn is over. Null when nothing changes. */
export function lootClosed(state: LootState | null | undefined, userId: string): LootState | null {
  if (!state || state.done || state.openedBy !== userId) return null
  const { openedBy: _openedBy, ...rest } = state
  return { ...rest, done: true }
}

/** How many to take: at least 1, at most what's there. */
export const takeCount = (requested: unknown, available: unknown) => {
  const have = Math.max(1, Math.floor(Number(available) || 1))
  return Math.min(have, Math.max(1, Math.floor(Number(requested) || have)))
}
