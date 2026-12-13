/**
 * Monk's Little Details: its Token HUD "Clear All" calls Token#toggleEffect, which Foundry 14 no longer has, so it
 * does nothing outside D&D 5e. A click on it is caught first here (capture phase, before the module's own handler)
 * and removes every status effect on the token's actor, stacks and all.
 */
export function registerLittleDetailsCompat() {
  document.addEventListener(
    'click',
    (event) => {
      const button = (event.target as HTMLElement | null)?.closest?.('#token-hud .clear-all')
      if (!button) return
      event.preventDefault()
      event.stopImmediatePropagation()
      void clearStatuses(canvas?.tokens?.hud?.actor)
    },
    true,
  )
}

async function clearStatuses(actor: any) {
  if (!actor?.isOwner) return
  const statusIds = new Set((CONFIG.statusEffects as any[]).map((status) => status.id))
  const ids = actor.effects.filter((effect: any) => [...(effect.statuses ?? [])].some((id) => statusIds.has(id))).map((effect: any) => effect.id)
  if (ids.length) await actor.deleteEmbeddedDocuments('ActiveEffect', ids)
}
