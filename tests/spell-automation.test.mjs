import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_ALLIES, cellKey, findLandings, isPuddleJumper, teleportDelay, teleportReach } from '../src/rules/puddle-jumper.ts'
import { isTorch, orbInRange, orbReach, trailPosition } from '../src/rules/torch.ts'

/** A square grid of 1×1 tokens with blocked cells and walls between cells. */
function grid({ width = 10, height = 10, blocked = [], walls = [] } = {}) {
  const blockedSet = new Set(blocked.map(([i, j]) => `${i},${j}`))
  const wallSet = new Set(walls.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]))
  return {
    footprint: (cell) => [cell],
    free: (cell) => cell.i >= 0 && cell.j >= 0 && cell.i < height && cell.j < width && !blockedSet.has(cellKey(cell)),
    neighbours: (cell) => [
      { i: cell.i - 1, j: cell.j },
      { i: cell.i + 1, j: cell.j },
      { i: cell.i, j: cell.j - 1 },
      { i: cell.i, j: cell.j + 1 },
    ],
    canStep: (from, to) => !wallSet.has(`${cellKey(from)}|${cellKey(to)}`),
  }
}

test('Puddle Jumper is found by name, and its delay and reach follow its Rank', () => {
  assert.ok(isPuddleJumper(' Puddle Jumper '))
  assert.ok(!isPuddleJumper('Puddle'))
  assert.deepEqual([0, 4, 5, 9, 10, 14, 15].map(teleportDelay), [10, 10, 2, 2, 1, 1, 0])
  assert.deepEqual(teleportReach(1), { lineOfSight: true, maxFeet: null })
  assert.deepEqual(teleportReach(10), { lineOfSight: false, maxFeet: 3000 })
  assert.deepEqual(teleportReach(15), { lineOfSight: false, maxFeet: 5280 })
  assert.equal(MAX_ALLIES, 3)
})

test('The caster lands on the spot and allies on the nearest free cells, never overlapping', () => {
  const landings = findLandings({ i: 5, j: 5 }, 'caster', ['a', 'b', 'c'], grid({ blocked: [[5, 4]] }))
  assert.deepEqual(landings[0], { i: 5, j: 5 })
  const keys = landings.map(cellKey)
  assert.equal(new Set(keys).size, 4)
  assert.ok(!keys.includes('5,4'))
  for (const cell of landings.slice(1)) assert.equal(Math.abs(cell.i - 5) + Math.abs(cell.j - 5), 1)
})

test('Allies stay on the caster side of a wall', () => {
  // A wall all along the right of column 0: the caster in the corner pocket at (0,0) has only (1,0) below.
  const walls = Array.from({ length: 10 }, (_, i) => [`${i},0`, `${i},1`])
  const landings = findLandings({ i: 0, j: 0 }, 'caster', ['a', 'b'], grid({ walls }))
  assert.deepEqual(landings, [{ i: 0, j: 0 }, { i: 1, j: 0 }, { i: 2, j: 0 }])
})

test('No room: an occupied spot, or too few free cells for the allies', () => {
  assert.equal(findLandings({ i: 2, j: 2 }, 'caster', [], grid({ blocked: [[2, 2]] })), null)
  // A one-cell closet: walled on every side.
  const walls = [['1,1', '0,1'], ['1,1', '2,1'], ['1,1', '1,0'], ['1,1', '1,2']]
  assert.deepEqual(findLandings({ i: 1, j: 1 }, 'caster', [], grid({ walls })), [{ i: 1, j: 1 }])
  assert.equal(findLandings({ i: 1, j: 1 }, 'caster', ['a'], grid({ walls })), null)
})

test('Torch: the orb may be 20 ft away at any Rank, or further when its range says so', () => {
  assert.ok(isTorch('torch'))
  assert.equal(orbReach(0), 20)
  assert.equal(orbReach(60), 60)
  assert.ok(orbInRange(20, 0))
  assert.ok(!orbInRange(25, 0))
  assert.ok(orbInRange(100, 100))
})

// 1 px = 1 ft, straight-line distance, no walls unless given.
const euclid = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const open = { reach: 20, distance: euclid, blocked: () => false, step: 1 }

test('Torch: the orb stays put while its caster ends within reach of it', () => {
  // Orb 5 ft left of the caster, who moves 10 ft up: 11 ft apart, so it stays.
  assert.equal(trailPosition({ x: -5, y: 0 }, [{ x: 0, y: 0 }, { x: 0, y: -10 }], open), null)
})

test('Torch: out of reach, the orb trails along the caster path to just inside reach', () => {
  // Caster walks 40 ft right then 30 ft down; the orb started 5 ft left of them.
  const trail = trailPosition({ x: -5, y: 0 }, [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }], open)
  // 20 ft back up their path, not shifted in parallel beside them.
  assert.deepEqual(trail.point, { x: 40, y: 10 })
  assert.deepEqual(trail.via, [{ x: 0, y: 0 }, { x: 40, y: 0 }])
})

test('Torch: the orb never ends with a wall between it and its caster', () => {
  // A wall along y = 15 from x = 30 to 50 hides the path above it from the caster's end at (40, 30).
  const blocked = (a, b) => (a.y - 15) * (b.y - 15) < 0 && Math.min(a.x, b.x) <= 50 && Math.max(a.x, b.x) >= 30
  const trail = trailPosition({ x: -5, y: 0 }, [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }], { ...open, blocked })
  assert.deepEqual(trail.point, { x: 40, y: 15 })
  assert.deepEqual(trail.via, [{ x: 0, y: 0 }, { x: 40, y: 0 }])
})

test('Torch: a trailing orb joins the caster path where it is nearest, not back at their start', () => {
  // The orb sat ahead of the caster's start, near the middle of their 100 ft walk right.
  const trail = trailPosition({ x: 40, y: -10 }, [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }], open)
  assert.deepEqual(trail.point, { x: 80, y: 0 })
  // Straight down onto the nearest point of their path, then along it: never back to (0, 0).
  assert.deepEqual(trail.via, [{ x: 40, y: 0 }, { x: 50, y: 0 }])
})

test('Torch: a wall coming between the orb and its caster sends it trailing, even within reach', () => {
  // The caster rounds the end of a wall along x = 5 (y below 10); the orb, 15 ft from where they stop, is behind it.
  const blocked = (a, b) => (a.x - 5) * (b.x - 5) < 0 && a.y + ((5 - a.x) / (b.x - a.x)) * (b.y - a.y) < 10
  const trail = trailPosition({ x: 0, y: 12 }, [{ x: 0, y: 12 }, { x: 10, y: 12 }, { x: 10, y: 0 }], { ...open, blocked })
  // Back along their path to the last point the caster still sees round the wall's end.
  assert.deepEqual(trail.point, { x: 4, y: 12 })
  assert.equal(trailPosition({ x: 0, y: 12 }, [{ x: 0, y: 12 }, { x: 10, y: 12 }, { x: 10, y: 0 }], open), null)
})
