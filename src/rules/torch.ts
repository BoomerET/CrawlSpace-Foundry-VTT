/**
 * Torch: "a magical orb of light that follows slightly above and behind you". From Rank 5 the orb can be moved up
 * to 20 ft away (60 ft at Rank 10, 100 ft at Rank 15). actors/torch.ts places the orb as a token and draws its
 * range line; the radii and range come from the spell's Light condition (lightOrb).
 */

export const isTorch = (name: unknown) => String(name ?? '').trim().toLowerCase() === 'torch'

/**
 * Whether the orb is where the spell lets it be. Below Rank 5 it stays with the caster, which on a grid means the
 * same or a neighbouring space, so the reach is never less than one grid space.
 */
export function orbInRange(distanceFeet: number, rangeFeet: number, gridFeet: number) {
  return Math.floor(distanceFeet) <= Math.max(Math.floor(rangeFeet) || 0, Math.floor(gridFeet) || 0)
}

/** Where the orb goes when its caster moves: along with them, keeping its place beside them. */
export function followPosition(orb: { x: number; y: number }, from: { x: number; y: number }, to: { x: number; y: number }) {
  return { x: Math.floor(orb.x + to.x - from.x), y: Math.floor(orb.y + to.y - from.y) }
}
