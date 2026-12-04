/**
 * Where a teleport's animations play (tokens/teleport-animation.ts): the middle of each token where it stood and
 * where it lands, and how big to draw the effect. Pure module.
 */
export type TeleportSpot = { x: number; y: number; size: number }

/** Free JB2A (and Patreon) Sequencer entries: Misty Step 01 vanishes, 02 appears. */
export const TELEPORT_OUT = 'jb2a.misty_step.01.blue'
export const TELEPORT_IN = 'jb2a.misty_step.02.blue'

/** The effect is drawn a little larger than the token, in grid squares. */
export const TELEPORT_SCALE = 1.5

/**
 * The departure and arrival spots for each move. `token` is a token's source (x, y, width and height in grid squares),
 * `to` its new top-left corner, `gridSize` the scene's pixels per square.
 */
export function teleportSpots(moves: { token: { x: number; y: number; width: number; height: number }; to: { x: number; y: number } }[], gridSize: number) {
  return moves.map(({ token, to }) => {
    const halfWidth = Math.floor((token.width * gridSize) / 2)
    const halfHeight = Math.floor((token.height * gridSize) / 2)
    const size = Math.max(token.width, token.height) * TELEPORT_SCALE
    return {
      from: { x: token.x + halfWidth, y: token.y + halfHeight, size },
      to: { x: to.x + halfWidth, y: to.y + halfHeight, size },
    }
  })
}
