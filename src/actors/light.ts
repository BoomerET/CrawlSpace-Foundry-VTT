/**
 * Light orbs (effectValues.ts conditionAtRank lightOrb, PartySceneCanvas orbs). CrawlSpace places a separate
 * orb that follows its caster; Foundry already lights tokens, so while an actor has an active Light condition
 * its tokens shine with the orb's bright and dim radii. The token's own light is saved and comes back when the
 * condition ends. Where the caster has placed an orb token on a scene (Torch, actors/torch.ts), the orb shines
 * there instead of the caster, and it goes away with the condition. Gear with a Light rule shines while it is
 * equipped, and a torch (a Light rule with a time limit) once it is lit (actors/torches.ts). The active GM's client
 * makes the change, since players can't always update every token.
 */
import { CUSTOM_CHANGE_TYPES } from '../effects/mapping'

type Orb = { bright: number; dim: number; range: number }

export const ORB_LIGHT = { color: '#fff2c2', alpha: 0.35, animation: { type: 'torch', speed: 2, intensity: 2 } }

const parse = (value: unknown) => {
  try {
    return typeof value === 'string' ? JSON.parse(value) : (value ?? {})
  } catch {
    return {}
  }
}

/** The brightest active light on the actor, or null. Doubled orbs double their bright radius. */
export function actorOrb(actor: any): Orb | null {
  let best: Orb | null = null
  for (const effect of actor.appliedEffects ?? [])
    for (const change of effect.system?.changes ?? effect.changes ?? []) {
      if (change.type !== CUSTOM_CHANGE_TYPES.special || change.key !== 'lightOrb') continue
      const data = parse(change.value)
      const bright = Math.max(0, Math.floor(Number(data.target) || 0)) * (data.doubled ? 2 : 1)
      const dim = Math.max(bright, Math.floor(Number(data.dimFeet) || 0))
      // How far the orb may be moved from its caster ("value"; Torch: 20 ft at Rank 5, 60 at 10, 100 at 15).
      const range = Math.max(0, Math.floor(Number(data.value) || 0))
      if (dim > 0 && (!best || dim > best.dim || (dim === best.dim && bright > best.bright))) best = { bright, dim, range }
    }
  return best
}

/** Every placed token showing this actor: its own synthetic token, or every linked token in every scene. */
const tokensOf = (actor: any): any[] =>
  actor.isToken ? [actor.token].filter(Boolean) : game.scenes.contents.flatMap((scene: any) => scene.tokens.filter((token: any) => token.actorLink && token.actorId === actor.id))

/** The orb tokens placed for this actor (flags.crawlspace.torchOrb.actor), on one scene or all of them. */
export const orbTokensOf = (actorUuid: string, scene?: any): any[] =>
  (scene ? [scene] : game.scenes.contents).flatMap((entry: any) => entry.tokens.filter((token: any) => token.flags?.crawlspace?.torchOrb?.actor === actorUuid))

/** The orb token's light, matched to the caster's orb. */
async function lightOrbToken(token: any, orb: Orb) {
  if (token.light.bright === orb.bright && token.light.dim === orb.dim) return
  await token.update({ light: { ...ORB_LIGHT, bright: orb.bright, dim: orb.dim } })
}

/** Match a token's light to its actor's orb: light it, change it, or put back the light it had. */
async function refreshToken(token: any, orb: Orb | null) {
  const saved = token.flags?.crawlspace?.light
  if (orb) {
    const current = token.light
    if (saved && current.bright === orb.bright && current.dim === orb.dim) return
    await token.update({
      light: { ...ORB_LIGHT, bright: orb.bright, dim: orb.dim },
      ...(saved ? {} : { 'flags.crawlspace.light': token.light.toObject() }),
    })
  } else if (saved) await token.update({ light: saved, 'flags.crawlspace.-=light': null })
}

export async function refreshLight(actor: any) {
  const orb = actorOrb(actor)
  const orbs = orbTokensOf(actor.uuid)
  // The Light condition ended: its orb tokens go with it.
  if (!orb && orbs.length) {
    for (const scene of new Set(orbs.map((token: any) => token.parent)))
      await scene.deleteEmbeddedDocuments('Token', orbs.filter((token: any) => token.parent === scene).map((token: any) => token.id))
  }
  const orbScenes = new Set(orbs.map((token: any) => token.parent?.id))
  for (const token of tokensOf(actor)) await refreshToken(token, orb && !orbScenes.has(token.parent?.id) ? orb : null)
  if (orb) for (const token of orbs) await lightOrbToken(token, orb)
}

/** An orb token placed or removed: its caster shines again, or stops shining where the orb now does. */
const fromOrbToken = (token: any) => {
  const uuid = token.flags?.crawlspace?.torchOrb?.actor
  const actor = uuid ? fromUuidSync(uuid) : null
  if (actor) refreshLight(actor).catch((error: any) => console.error('CrawlSpace | light', error))
}

export function registerLight() {
  const fromEffect = (effect: any) => {
    const parent = effect.parent
    const actor = parent?.documentName === 'Actor' ? parent : parent?.parent
    if (!game.user.isActiveGM || actor?.documentName !== 'Actor') return
    refreshLight(actor).catch((error: any) => console.error('CrawlSpace | light', error))
  }
  Hooks.on('createActiveEffect', fromEffect)
  Hooks.on('updateActiveEffect', fromEffect)
  Hooks.on('deleteActiveEffect', fromEffect)
  // Gear with a Light rule: adding, equipping, breaking, ranking up or removing the item fires no effect hook.
  const fromItem = (item: any) => {
    const actor = item.parent
    if (!game.user.isActiveGM || actor?.documentName !== 'Actor') return
    refreshLight(actor).catch((error: any) => console.error('CrawlSpace | light', error))
  }
  Hooks.on('createItem', fromItem)
  Hooks.on('updateItem', fromItem)
  Hooks.on('deleteItem', fromItem)
  // The actor switched one of its items' effects off or on for itself (flags.crawlspace.offEffects).
  Hooks.on('updateActor', (actor: any, change: any) => {
    if (game.user.isActiveGM && foundry.utils.hasProperty(change, 'flags.crawlspace.offEffects')) refreshLight(actor).catch((error: any) => console.error('CrawlSpace | light', error))
  })
  // A token placed while its actor already carries a light shines at once.
  Hooks.on('createToken', (token: any) => {
    if (!game.user.isActiveGM) return
    if (token.flags?.crawlspace?.torchOrb) return fromOrbToken(token)
    if (!token.actor) return
    const orb = actorOrb(token.actor)
    // Not where the actor's orb token already shines.
    if (orb && !orbTokensOf(token.actor.uuid, token.parent).length) refreshToken(token, orb).catch((error: any) => console.error('CrawlSpace | light', error))
  })
  Hooks.on('deleteToken', (token: any) => {
    if (game.user.isActiveGM && token.flags?.crawlspace?.torchOrb) fromOrbToken(token)
  })
}
