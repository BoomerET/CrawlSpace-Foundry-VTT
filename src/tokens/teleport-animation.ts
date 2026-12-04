/**
 * Teleport animations: a token vanishes where it stood and appears where it lands. Used by Puddle Jumper
 * (actors/puddle-jumper.ts); anything else that teleports tokens can call teleportTokens too. With Sequencer and
 * JB2A (free or Patreon) active the effects play for everyone (Sequencer shares them); without them the tokens just
 * move, as before.
 */
import { TELEPORT_IN, TELEPORT_OUT, teleportSpots, type TeleportSpot } from './teleport-spots'

/** How long the vanish plays before the tokens move (ms). */
const VANISH_LEAD = 700

/** Sequencer, if it and a JB2A database with both effects are ready. */
function sequencer(): any {
  const api = (globalThis as any).Sequencer
  if (!game.modules.get('sequencer')?.active || !api?.Database || !(globalThis as any).Sequence) return null
  const jb2a = ['JB2A_DnD5e', 'jb2a_patreon'].some((id) => game.modules.get(id)?.active)
  if (!jb2a || !api.Database.entryExists(TELEPORT_OUT) || !api.Database.entryExists(TELEPORT_IN)) return null
  return api
}

function play(file: string, spots: TeleportSpot[]) {
  const Sequence = (globalThis as any).Sequence
  const sequence = new Sequence({ moduleName: 'crawlspace', softFail: true })
  for (const spot of spots) sequence.effect().file(file).atLocation({ x: spot.x, y: spot.y }).size(spot.size, { gridUnits: true }).aboveLighting()
  return Promise.resolve(sequence.play()).catch((error: unknown) => console.warn('CrawlSpace | teleport animation', error))
}

/**
 * Teleport tokens on a scene: each `move` names a token by id and its new top-left corner. `move` does the moving
 * (so callers keep their own movement options); the vanish plays first, the appear once they have moved.
 */
export async function teleportTokens(scene: any, moves: { _id: string; x: number; y: number }[], move: () => Promise<unknown>) {
  if (!sequencer() || scene?.id !== canvas?.scene?.id) return move()
  const gridSize = scene.grid?.size ?? canvas.grid?.size ?? 100
  const spots = teleportSpots(
    moves.map((entry) => ({ token: scene.tokens.get(entry._id), to: { x: entry.x, y: entry.y } })).filter((entry) => entry.token),
    gridSize,
  )
  void play(TELEPORT_OUT, spots.map((spot) => spot.from))
  await new Promise((resolve) => setTimeout(resolve, VANISH_LEAD))
  const result = await move()
  void play(TELEPORT_IN, spots.map((spot) => spot.to))
  return result
}
