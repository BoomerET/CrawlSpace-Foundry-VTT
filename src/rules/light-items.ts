/**
 * Light gear (actors/torches.ts): a carried item with a Light rule (lightOrb) on its own effect, such as a torch or a
 * lantern. A light whose effect has a time limit burns: it counts down on the game clock only while it is lit, and
 * when it runs out the light goes out and one of the stack is used up. A burning light starts unlit until it is lit
 * from the token HUD or the sheet; a light with no time limit shines while it is equipped, as before.
 */

/** Item types that can carry a light (gear the actor holds, never a spell, skill or build). */
export const LIGHT_GEAR_TYPES = new Set(['weapon', 'equipment', 'tattoo', 'consumable', 'loot'])

type Change = { type?: string; key?: string }

/** Does this effect carry a Light rule? */
export const hasLightRule = (changes: Change[] | undefined) => (changes ?? []).some((change) => change?.type === 'crawlspace.special' && change.key === 'lightOrb')

/** How long a light burns in seconds, or null when it has no time limit. */
export function burnSeconds(seconds: unknown): number | null {
  const value = Math.floor(Number(seconds))
  return Number.isFinite(value) && value > 0 ? value : null
}

/** Seconds of burn time already spent: the paused total, plus the time since it was lit. Never more than it lasts. */
export function burnedSeconds({ total, startTime, burned, now }: { total: number; startTime?: number | null; burned?: number | null; now: number }) {
  const before = Math.max(0, Math.floor(Number(burned) || 0))
  const running = startTime === null || startTime === undefined || !Number.isFinite(Number(startTime)) ? 0 : Math.max(0, Math.floor(now - Number(startTime)))
  // A lit light's start already counts what burned before it was put out (litStartTime), so it is one or the other.
  return Math.min(total, startTime === null || startTime === undefined ? before : running)
}

/** Seconds left to burn. */
export const burnRemaining = (state: { total: number; startTime?: number | null; burned?: number | null; now: number }) =>
  Math.max(0, state.total - burnedSeconds(state))

/** The start time that makes a relit light carry on where it stopped: now, less what it already burned. */
export const litStartTime = (now: number, burned: unknown) => Math.floor(now) - Math.max(0, Math.floor(Number(burned) || 0))

/** What a burned-out light leaves: the stack less one, or nothing when it was the last. */
export function afterBurnOut(quantity: unknown): { remove: true } | { remove: false; quantity: number } {
  const count = Math.max(0, Math.floor(Number(quantity) || 0))
  return count > 1 ? { remove: false, quantity: count - 1 } : { remove: true }
}

export type LightChoice = { id: string; lit: boolean; usable: boolean; burned: number; burns: boolean }

/**
 * Which light the token HUD's torch button switches: a lit one goes out first; otherwise it lights one that can be
 * lit, a half-burned torch before a fresh one, a torch before a lantern. Null when there is none.
 */
export function pickLight(lights: LightChoice[]): { id: string; light: boolean } | null {
  const lit = lights.find((entry) => entry.lit)
  if (lit) return { id: lit.id, light: false }
  const usable = lights.filter((entry) => entry.usable)
  if (!usable.length) return null
  const best = [...usable].sort((a, b) => Number(b.burns) - Number(a.burns) || b.burned - a.burned)[0]
  return { id: best.id, light: true }
}
