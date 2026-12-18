/**
 * Does an area cover a square? Any real overlap counts, however little: an area that reaches a quarter of a square
 * affects that square and everything in it. Pure geometry on the region's outline (a flat [x0, y0, x1, y1, ...] list).
 */

export type Rect = { x: number; y: number; width: number; height: number }

/** The area of a polygon (shoelace), from a flat points list. */
export function polygonArea(points: number[]) {
  let sum = 0
  const n = points.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    sum += points[2 * i] * points[2 * j + 1] - points[2 * j] * points[2 * i + 1]
  }
  return Math.abs(sum) / 2
}

/** The part of the polygon inside the rectangle (Sutherland–Hodgman, clipping by each of its four edges). */
export function clipToRect(points: number[], rect: Rect) {
  let poly: [number, number][] = []
  for (let i = 0; i + 1 < points.length; i += 2) poly.push([points[i], points[i + 1]])
  const edges: [(p: [number, number]) => boolean, (a: [number, number], b: [number, number]) => [number, number]][] = [
    [(p) => p[0] >= rect.x, (a, b) => at(a, b, (rect.x - a[0]) / (b[0] - a[0]))],
    [(p) => p[0] <= rect.x + rect.width, (a, b) => at(a, b, (rect.x + rect.width - a[0]) / (b[0] - a[0]))],
    [(p) => p[1] >= rect.y, (a, b) => at(a, b, (rect.y - a[1]) / (b[1] - a[1]))],
    [(p) => p[1] <= rect.y + rect.height, (a, b) => at(a, b, (rect.y + rect.height - a[1]) / (b[1] - a[1]))],
  ]
  for (const [inside, cross] of edges) {
    const out: [number, number][] = []
    for (let i = 0; i < poly.length; i++) {
      const current = poly[i]
      const previous = poly[(i + poly.length - 1) % poly.length]
      if (inside(current)) {
        if (!inside(previous)) out.push(cross(previous, current))
        out.push(current)
      } else if (inside(previous)) out.push(cross(previous, current))
    }
    poly = out
    if (!poly.length) break
  }
  return poly.flat()
}

const at = (a: [number, number], b: [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

/**
 * Whether any of the polygons covers part of the rectangle. A sliver under half a percent of the square doesn't
 * count, so an area that only touches a square's edge (or a curve's rounding) doesn't take it in.
 */
export function coversRect(polygons: number[][], rect: Rect, minShare = 0.005) {
  const least = rect.width * rect.height * minShare
  return polygons.some((points) => points.length >= 6 && polygonArea(clipToRect(points, rect)) > least)
}
