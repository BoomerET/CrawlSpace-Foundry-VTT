/**
 * Calm time on the clock (apps/calm-hours.ts). Each crawler's `flags.crawlspace.calmSince` is when the clock started
 * counting calm time for them: when their combat ended or their last rest finished. Rests and grinding hold the count
 * while they move the clock, then start it again, so their own hours are never offered twice.
 */
let held = 0

/** Whether a rest or grinding is moving the clock right now. */
export const calmHeld = () => held > 0

/** Run `fn` (which moves the clock) without offering its hours as calm time. */
export async function holdCalm<T>(fn: () => Promise<T>): Promise<T> {
  held++
  try {
    return await fn()
  } finally {
    held--
  }
}

/** Start counting calm time again for these crawlers, from now. */
export async function restartCalm(actors: any[], at = game.time.worldTime) {
  if (!game.user.isGM) return
  for (const actor of actors) {
    if (actor?.type !== 'crawler') continue
    if (actor.getFlag('crawlspace', 'calmSince') !== at) await actor.setFlag('crawlspace', 'calmSince', at)
  }
}
