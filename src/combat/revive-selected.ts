/**
 * Revive Selected Mobs (GM Macros pack, `game.crawlspace.reviveSelected()`): every selected mob token goes back to
 * 1 health slot, its dead status comes off, and so does its defeated mark in every combat it is in.
 */
import { syncDead } from '../rules/defeat'

const t = (key: string, data?: Record<string, unknown>) => game.i18n.format(`CRAWLSPACE.Combat.ReviveSelected.${key}`, data ?? {})

export async function reviveSelected() {
  if (!game.user.isGM) return ui.notifications.warn(t('GmOnly'))
  const tokens = (canvas?.tokens?.controlled ?? []).filter((token: any) => token.actor?.type === 'mob')
  if (!tokens.length) return ui.notifications.warn(t('NoMobs'))
  for (const token of tokens) {
    const actor = token.actor
    const max = Math.max(1, Number(actor.system.health.max) || 1)
    await actor.update({ 'system.slotsLost': max - 1 })
    const combatants = game.combats.contents.flatMap((combat: any) => combat.combatants.filter((combatant: any) => combatant.tokenId === token.id))
    await syncDead(actor, combatants, false, CONFIG.specialStatusEffects.DEFEATED)
  }
  ui.notifications.info(t('Done', { count: tokens.length }))
}
