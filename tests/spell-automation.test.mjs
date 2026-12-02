import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_ALLIES, cellKey, findLandings, isPuddleJumper, teleportDelay, teleportReach } from '../src/rules/puddle-jumper.ts'
import { followPosition, isTorch, orbInRange } from '../src/rules/torch.ts'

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

test('Torch: the orb stays within its Rank range, never less than one grid space', () => {
  assert.ok(isTorch('torch'))
  assert.ok(orbInRange(5, 0, 5))
  assert.ok(!orbInRange(10, 0, 5))
  assert.ok(orbInRange(20, 20, 5))
  assert.ok(!orbInRange(25, 20, 5))
  assert.ok(orbInRange(100, 100, 5))
  assert.deepEqual(followPosition({ x: 150, y: 100 }, { x: 100, y: 100 }, { x: 300, y: 50 }), { x: 350, y: 50 })
})
