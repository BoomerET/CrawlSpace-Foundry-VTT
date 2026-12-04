import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TELEPORT_IN, TELEPORT_OUT, teleportSpots } from '../src/tokens/teleport-spots.ts'

test('a teleport plays at the middle of where each token stood and where it lands', () => {
  const spots = teleportSpots(
    [
      { token: { x: 100, y: 200, width: 1, height: 1 }, to: { x: 500, y: 600 } },
      { token: { x: 0, y: 0, width: 2, height: 2 }, to: { x: 1000, y: 1000 } },
    ],
    100,
  )
  assert.deepEqual(spots, [
    { from: { x: 150, y: 250, size: 1.5 }, to: { x: 550, y: 650, size: 1.5 } },
    { from: { x: 100, y: 100, size: 3 }, to: { x: 1100, y: 1100, size: 3 } },
  ])
})

test('the teleport effects are the free JB2A Misty Step vanish and appear', () => {
  assert.equal(TELEPORT_OUT, 'jb2a.misty_step.01.blue')
  assert.equal(TELEPORT_IN, 'jb2a.misty_step.02.blue')
})
