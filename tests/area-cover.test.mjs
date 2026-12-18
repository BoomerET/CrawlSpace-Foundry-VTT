import { test } from 'node:test'
import assert from 'node:assert/strict'
import { coversRect, polygonArea, clipToRect } from '../src/rules/area-cover.ts'

// A circle of radius r round (cx, cy), as Foundry would outline it.
const circle = (cx, cy, r, n = 64) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]).flat()
const square = (i, j, size = 100) => ({ x: i * size, y: j * size, width: size, height: size })

test('a square inside the area is covered', () => assert.ok(coversRect([circle(1050, 850, 200)], square(10, 8))))
test('a square only partly under the area is covered', () => {
  // The 10 ft circle reaches 0.5 ft into the square two over: about a sliver of it, well past the touch threshold.
  assert.ok(coversRect([circle(1050, 850, 200)], square(10, 6)))
  assert.ok(coversRect([circle(1050, 850, 200)], square(12, 7)))
})
test('a square the area does not reach is not covered', () => assert.ok(!coversRect([circle(1050, 850, 200)], square(10, 5))))
test('an area that only touches a square edge does not cover it', () => {
  const rect = [0, 0, 100, 0, 100, 100, 0, 100]
  assert.ok(!coversRect([rect], square(1, 0)))
  assert.ok(coversRect([rect], square(0, 0)))
})
test('clipping keeps only the part inside', () => assert.equal(polygonArea(clipToRect([0, 0, 200, 0, 200, 200, 0, 200], square(1, 1))), 10000))
