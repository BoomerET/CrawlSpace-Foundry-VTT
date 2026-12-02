/**
 * Torch: "a magical orb of light that follows slightly above and behind you". From Rank 5 the orb can be moved up
 * to 20 ft away (60 ft at Rank 10, 100 ft at Rank 15). actors/torch.ts places the orb as a token and draws its
 * range line; the radii and range come from the spell's Light condition (lightOrb).
 */

export const isTorch = (name: unknown) => String(name ?? '').trim().toLowerCase() === 'torch'

/** The orb trails within 20 ft of its caster at any Rank; from Rank 10 it may be sent further. */
export const FOLLOW_FEET = 20

/** How far the orb may be from its caster: the spell's range, never less than the 20 ft it trails within. */
export const orbReach = (rangeFeet: number) => Math.max(Math.floor(rangeFeet) || 0, FOLLOW_FEET)

/** Whether the orb is where the spell lets it be. */
export function orbInRange(distanceFeet: number, rangeFeet: number) {
  return Math.floor(distanceFeet) <= orbReach(rangeFeet)
}

type Point = { x: number; y: number }

/**
 * Where the orb goes when its caster moves along `path` (their centres, start to end). It stays put while it is
 * still within `reach` of where they stopped with no wall between. Otherwise it trails them: it follows its own way to their start, then
 * their path, and stops at the last point that is within reach of them with no wall between (walking back from
 * where they stopped, in `step` increments). A wall coming between them sends it trailing too. The answer carries the waypoints it travels on the way there: it joins
 * their path at the point of it nearest to the orb.
 */
export function trailPosition(
  orb: Point,
  path: Point[],
  { reach, distance, blocked, step }: { reach: number; distance: (a: Point, b: Point) => number; blocked: (a: Point, b: Point) => boolean; step: number },
): { point: Point; via: Point[] } | null {
  const end = path.at(-1)
  if (!end || (distance(orb, end) <= reach && !blocked(end, orb))) return null
  const trail = [orb, ...path].filter((point, i, all) => i === 0 || point.x !== all[i - 1].x || point.y !== all[i - 1].y)
  let best: { point: Point; segment: number } = { point: end, segment: trail.length - 1 }
  // Walk back from the caster, one segment of the trail at a time.
  outer: for (let segment = trail.length - 1; segment > 0; segment--) {
    const from = trail[segment]
    const to = trail[segment - 1]
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    const steps = Math.max(1, Math.ceil(length / step))
    for (let k = 1; k <= steps; k++) {
      const f = Math.min(1, (k * step) / length)
      const point = { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f }
      if (distance(point, end) > reach || blocked(end, point)) break outer
      best = { point, segment: segment - 1 }
    }
  }
  const point = { x: Math.floor(best.point.x), y: Math.floor(best.point.y) }
  // The orb joins their path where it is nearest to it (not back at their start), then follows it to that point.
  const stops = [...trail.slice(1, best.segment + 1), best.point]
  let join = { point: stops[0], next: 1, gap: Infinity }
  for (let i = 0; i < stops.length - 1; i++) {
    const near = nearestOnSegment(orb, stops[i], stops[i + 1])
    const gap = Math.hypot(near.x - orb.x, near.y - orb.y)
    if (gap < join.gap) join = { point: near, next: i + 1, gap }
  }
  const via = [join.point, ...stops.slice(join.next, -1)].filter((p) => p.x !== point.x || p.y !== point.y)
  return { point, via: via.map((p) => ({ x: Math.floor(p.x), y: Math.floor(p.y) })) }
}

/** The point of segment a–b nearest to p. */
function nearestOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = dx * dx + dy * dy
  const f = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
  return { x: a.x + dx * f, y: a.y + dy * f }
}
