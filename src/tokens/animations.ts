/**
 * Automated Animations (autoanimations) support. The module's generic chat-message path finds the acting token by the
 * item's id across every token on the scene; copied crawlers share item ids, so it picks the wrong token or throws
 * when none is selected. CrawlSpace hands it the token, item and targets itself instead, and its cards carry no item
 * reference for that path to find (so nothing plays twice).
 */
import { speakerFor } from '../dice/rolls'
import { mobAttackAnimationItem, mobAttackFlagSource } from './mob-attack-animation'

export { mobAttackAnimationItem }

/** The acting token on the viewed scene: the card's speaker token, else any of the actor's tokens here. */
function actingToken(actor: any) {
  const speaker = speakerFor(actor)
  if (speaker.scene && speaker.scene !== canvas?.scene?.id) return null
  return (speaker.token && canvas?.tokens?.get(speaker.token)) || actor?.getActiveTokens?.()?.[0] || null
}

/**
 * Play the item's animation from the actor's token at the user's targets. `hitTargets` (token placeables) marks
 * which targets were hit, for animations set to show misses.
 */
export function playItemAnimation(actor: any, item: any, options: { hitTargets?: any[]; token?: any; targets?: any[] } = {}) {
  const api = animationsApi()
  if (!item || !api?.playAnimation || !canvas?.ready) return
  const token = options.token ?? actingToken(actor)
  if (!token) return
  const targets = options.targets ?? [...game.user.targets]
  // With hit targets given, the others play as misses (Automated Animations only does that by itself for D&D 5e,
  // PF2e and Midi-QOL).
  Promise.resolve(api.playAnimation(token, item, { targets, ...(options.hitTargets ? { hitTargets: options.hitTargets, playOnMiss: true } : {}) })).catch((error: unknown) =>
    console.warn('CrawlSpace | Automated Animations', error),
  )
}

/** The module's API, while it's active. */
function animationsApi() {
  return game.modules.get('autoanimations')?.active ? (globalThis as any).AutomatedAnimations : null
}

/** Mob attacks: the module keeps each one's settings on its mob. */
export function registerAnimationHooks() {
  Hooks.on('aa.flagSource', mobAttackFlagSource)
}

/** Whether the GM can set a mob attack's animation here (the module is active and lets this user configure). */
export function canConfigureAnimations() {
  const api = animationsApi()
  if (!api?.openAnimationMenu) return false
  return game.user.isGM || !game.settings.get('autoanimations', 'hideFromPlayers')
}

/** Open the module's own animation settings for one mob attack. */
export function openMobAttackAnimation(actor: any, attack: any) {
  const api = animationsApi()
  if (attack && api?.openAnimationMenu) return api.openAnimationMenu(mobAttackAnimationItem(actor, attack))
}
