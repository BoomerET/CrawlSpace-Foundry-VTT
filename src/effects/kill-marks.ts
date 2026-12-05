/**
 * Kills counted on their own: when damage drops a boss, a crawler or a hunter/tourist to 0 health, the crawler who
 * dealt it (or whose pet or minion did) gets one more star, skull or dagger (rules/crawler-marks.ts). The victim is
 * marked so it only ever counts once, and both writes happen inside the damage card's action, so its Undo puts
 * them back. The Kills window still edits the counts by hand.
 */
import { actorAction } from '../socket'
import { masterOf } from '../actors/pets'
import { cleanLeaderboard } from '../rules/leaderboard'
import { creditsKill, killKindOf, onLeaderboard } from '../rules/crawler-marks'

/** The crawler a kill belongs to: the attacker, or the master of an attacking pet, mount or minion. */
export function killerCrawler(attacker: any) {
  if (attacker?.documentName !== 'Actor') return null
  if (attacker.type === 'crawler') return attacker
  const master: any = masterOf(attacker)
  return master?.type === 'crawler' ? master : null
}

/** The crawler credited by an attack's attacker UUID, if any (the damage card's Undo snapshots it too). */
export async function killerCrawlerOf(attackerUuid: string | undefined) {
  if (!attackerUuid) return null
  const doc: any = await fromUuid(attackerUuid).catch(() => null)
  return killerCrawler(doc?.documentName === 'Actor' ? doc : doc?.actor)
}

/** The victim just dropped to 0 health from this attacker's damage: count it on the killer's crawler. */
export async function countKill(victim: any, attackerUuid: string | undefined) {
  const killer = await killerCrawlerOf(attackerUuid)
  if (!killer || !creditsKill(killer.uuid, victim.uuid, !!victim.getFlag('crawlspace', 'killCounted'))) return
  const rows = cleanLeaderboard(game.settings.get('crawlspace', 'leaderboard')).rows
  const key = killKindOf({ type: victim.type, system: victim.system, onLeaderboard: onLeaderboard(rows, victim) })
  if (!key) return
  await victim.setFlag('crawlspace', 'killCounted', killer.uuid)
  await actorAction(killer, 'recordKill', key)
}

/** A crawler's health reached 0: the active GM counts it for whoever dealt its last blow. */
export function registerKillMarks() {
  Hooks.on('updateActor', (actor: any, changed: any) => {
    if (!game.user.isActiveGM || actor.type !== 'crawler' || foundry.utils.getProperty(changed, 'system.health.value') !== 0) return
    void countKill(actor, actor.getFlag('crawlspace', 'lastBlow')).catch((error) => console.error('CrawlSpace | kill count', error))
  })
}
