/**
 * Kills counted on their own: when damage drops a boss, a crawler or a hunter/tourist to 0 health, the crawler who
 * dealt it (or whose pet or minion did) gets one more skull or dagger; a boss's star goes to every crawler in that
 * crawler's party (rules/crawler-marks.ts creditedFor). The victim is marked so it only ever counts once, and the
 * writes happen inside the damage card's action, so its Undo puts them back. The Kills window still edits the counts by hand.
 */
import { actorAction } from '../socket'
import { offerKillLevels } from '../apps/table-tools'
import { masterOf } from '../actors/pets'
import { membersOfParty, partyKeyFor } from '../actors/party'
import { cleanLeaderboard } from '../rules/leaderboard'
import { creditedFor, creditsKill, killKindOf, onLeaderboard } from '../rules/crawler-marks'
import { killingBlowCredit } from '../rules/game-stats'
import { addStats } from './game-stats'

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

/** The killer's party: its crawlers other than the killer ([] for a Solo crawler). A boss's star goes to them too. */
export function killerParty(killer: any): any[] {
  if (!killer) return []
  const id = (killer.isToken ? (killer.baseActor ?? killer) : killer).id
  return membersOfParty(partyKeyFor(killer)).filter((member: any) => member.id !== id)
}

/** A boss victim's star is shared by the killer's party, so the damage card's Undo snapshots them too. */
export const sharedKillActors = (victim: any, killer: any): any[] => (victim?.type === 'mob' && victim.system?.kind === 'boss' ? killerParty(killer) : [])

/** The victim just dropped to 0 health from this attacker's damage: count it on the killer's crawler. */
export async function countKill(victim: any, attackerUuid: string | undefined) {
  const killer = await killerCrawlerOf(attackerUuid)
  if (!killer) return
  // A boss healed and killed again counts once, but the GM is still offered Crawler Awards for the party that downed it.
  if (!creditsKill(killer.uuid, victim.uuid, !!victim.getFlag('crawlspace', 'killCounted'))) {
    if (victim.type === 'mob' && victim.system?.kind === 'boss' && killer.uuid !== victim.uuid) await offerKillLevels(killer, victim, [killer, ...killerParty(killer)], { again: true })
    return
  }
  // Marked counted for any victim, so a mob healed and killed again gives one killing blow, as a boss gives one star.
  await victim.setFlag('crawlspace', 'killCounted', killer.uuid)
  // The killing blow, in the killer's stats (and the pet's or minion's that struck it): written now, so Undo takes it back.
  const attacker: any = attackerUuid ? fromUuidSync(attackerUuid) : null
  const attackerActor = attacker?.documentName === 'Actor' ? attacker : attacker?.actor
  for (const uuid of killingBlowCredit(killer.uuid, attackerActor)) await addStats(uuid === killer.uuid ? killer : attackerActor, { 'kills.blows': 1 }, { now: true })
  const rows = cleanLeaderboard(game.settings.get('crawlspace', 'leaderboard')).rows
  const key = killKindOf({ type: victim.type, system: victim.system, onLeaderboard: onLeaderboard(rows, victim) })
  if (!key) return
  const party = killerParty(killer)
  const killerId = (killer.isToken ? (killer.baseActor ?? killer) : killer).id
  const credited = creditedFor(key, killerId, party.map((member: any) => member.id))
  for (const id of credited) await actorAction(id === killerId ? killer : party.find((member: any) => member.id === id), 'recordKill', key)
  // The book's level gains for a Boss (the killer's party) or a crawler (the killer): a card for the GM to award them.
  await offerKillLevels(killer, victim, [killer, ...party])
}

/** A crawler's health reached 0: the active GM counts it for whoever dealt its last blow. */
export function registerKillMarks() {
  Hooks.on('updateActor', (actor: any, changed: any) => {
    if (!game.user.isActiveGM || actor.type !== 'crawler' || foundry.utils.getProperty(changed, 'system.health.value') !== 0) return
    void countKill(actor, actor.getFlag('crawlspace', 'lastBlow')).catch((error) => console.error('CrawlSpace | kill count', error))
  })
}
