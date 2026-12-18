/**
 * Which light a token shows for its actor's Light and Dark rules (actors/light.ts), and that light's token data.
 * Pure, so tests can import it.
 */

export type Orb = { bright: number; dim: number; range: number; dark: boolean }

export const ORB_LIGHT = { negative: false, color: '#fff2c2', alpha: 0.35, animation: { type: 'torch', speed: 2, intensity: 2 } }
/** A Dark rule's darkness: Foundry's own darkness colour and no flicker. */
export const ORB_DARK = { negative: true, color: null, alpha: 0.5, animation: { type: null } }

/** The token light for an orb: its radii, as light or darkness. */
export const orbLight = (orb: Orb | null) => ({ ...(orb?.dark ? ORB_DARK : ORB_LIGHT), bright: orb?.bright ?? 20, dim: orb?.dim ?? 40 })
export const sameLight = (light: any, orb: Orb) => light.bright === orb.bright && light.dim === orb.dim && !!light.negative === orb.dark
const ORB_KEYS = new Set(['lightOrb', 'darkOrb'])

const parse = (value: unknown) => {
  try {
    return typeof value === 'string' ? JSON.parse(value) : (value ?? {})
  } catch {
    return {}
  }
}

/**
 * The widest active light on the actor, or null; any active darkness (a Dark rule) wins over light. Doubled orbs
 * double their bright radius.
 */
export function actorOrb(actor: any): Orb | null {
  let best: Orb | null = null
  for (const effect of actor.appliedEffects ?? [])
    for (const change of effect.system?.changes ?? effect.changes ?? []) {
      if (change.type !== 'crawlspace.special' || !ORB_KEYS.has(change.key)) continue
      const dark = change.key === 'darkOrb'
      if (best?.dark && !dark) continue
      const data = parse(change.value)
      const bright = Math.max(0, Math.floor(Number(data.target) || 0)) * (data.doubled ? 2 : 1)
      const dim = Math.max(bright, Math.floor(Number(data.dimFeet) || 0))
      // How far the orb may be moved from its caster ("value"; Torch: 20 ft at Rank 5, 60 at 10, 100 at 15).
      const range = Math.max(0, Math.floor(Number(data.value) || 0))
      if (dim > 0 && (!best || (dark && !best.dark) || dim > best.dim || (dim === best.dim && bright > best.bright))) best = { bright, dim, range, dark }
    }
  return best
}

