/**
 * Puddle Jumper: "You and up to 3 party members of your choice teleport to another location." The caster picks the
 * spot (where they appear) and who comes along; the card's button resolves the teleport once the delay is over.
 * This file holds the rules and the landing search; actors/puddle-jumper.ts does the canvas work.
 */

export const PUDDLE_JUMPER = 'puddle jumper'
/** "up to 3 party members of your choice" */
export const MAX_ALLIES = 3

export const isPuddleJumper = (name: unknown) => String(name ?? '').trim().toLowerCase() === PUDDLE_JUMPER

/** Seconds before the teleport takes place: 10, then 2 at Rank 5, 1 at Rank 10, none at Rank 15. */
export function teleportDelay(rank: number) {
  if (rank >= 15) return 0
  if (rank >= 10) return 1
  if (rank >= 5) return 2
  return 10
}

/**
 * Where the caster may go. Below Rank 10 the destination must be in sight ("Line of Sight"); Rank 10 reaches
 * 1,000 yards (3,000 ft) and Rank 15 1 mile (5,280 ft), seen or not.
 */
export function teleportReach(rank: number): { lineOfSight: boolean; maxFeet: number | null } {
  if (rank >= 15) return { lineOfSight: false, maxFeet: 5280 }
  if (rank >= 10) return { lineOfSight: false, maxFeet: 3000 }
  return { lineOfSight: true, maxFeet: null }
}

export type Cell = { i: number; j: number }
export const cellKey = (cell: Cell) => `${cell.i},${cell.j}`

export type LandingRules<T> = {
  /** The grid cells a traveller covers with its top-left on this cell. */
  footprint: (cell: Cell, traveller: T) => Cell[]
  /** False for cells off the map, crossed by a wall or door, or under a token that isn't travelling. */
  free: (cell: Cell) => boolean
  /** The cells next to this one. */
  neighbours: (cell: Cell) => Cell[]
  /** Whether one may step between neighbouring cells without passing a wall or closed door. */
  canStep: (from: Cell, to: Cell) => boolean
  /** How far the search spreads before giving up (cells visited). */
  limit?: number
}

/**
 * Where everyone lands: the caster on the chosen cell, then each ally on the nearest cells reachable from it
 * without crossing a wall, none overlapping each other, a wall or another token. Null when there isn't room.
 */
export function findLandings<T>(destination: Cell, caster: T, allies: T[], rules: LandingRules<T>): Cell[] | null {
  const taken = new Set<string>()
  const fits = (cell: Cell, traveller: T) => {
    const cells = rules.footprint(cell, traveller)
    return cells.length > 0 && cells.every((entry) => !taken.has(cellKey(entry)) && rules.free(entry))
  }
  const claim = (cell: Cell, traveller: T) => rules.footprint(cell, traveller).forEach((entry) => taken.add(cellKey(entry)))
  if (!fits(destination, caster)) return null
  claim(destination, caster)
  const landings: Cell[] = [destination]
  if (!allies.length) return landings

  // Nearest first: a breadth-first walk out from the caster through open cells.
  const order: Cell[] = []
  const seen = new Set([cellKey(destination)])
  const queue: Cell[] = [destination]
  const limit = rules.limit ?? 400
  while (queue.length && seen.size < limit) {
    const cell = queue.shift()!
    for (const next of rules.neighbours(cell)) {
      const key = cellKey(next)
      if (seen.has(key) || !rules.free(next) || !rules.canStep(cell, next)) continue
      seen.add(key)
      order.push(next)
      queue.push(next)
    }
  }
  for (const ally of allies) {
    const spot = order.find((cell) => fits(cell, ally))
    if (!spot) return null
    claim(spot, ally)
    landings.push(spot)
  }
  return landings
}
