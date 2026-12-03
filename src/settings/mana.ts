/**
 * House rule: Mana Recovery, by Taldak (Discord: Taldak1337), first coded by Rob (Discord: bobbo_w). Replaces the
 * standard hourly mana recovery with Calm Hours (20% of max mana, minimum 5), adds Combat Recovery at Clean Up and adds
 * Meditation to Party Upkeep (rules/mana-recovery.ts). Short, Long and Full Rests already recover mana as the house
 * rule describes.
 */
export const manaRecoveryHouseRuleOn = () => game.settings.get('crawlspace', 'manaRecoveryHouseRule') === true

export function registerManaRecoverySetting() {
  game.settings.register('crawlspace', 'manaRecoveryHouseRule', {
    name: 'CRAWLSPACE.Settings.ManaRecoveryHouseRule.Name',
    hint: 'CRAWLSPACE.Settings.ManaRecoveryHouseRule.Hint',
    scope: 'world',
    config: true,
    restricted: true,
    type: Boolean,
    default: false,
  })
}

/** The started combat this actor is fighting in, if any. */
export const actorCombat = (actor: any) =>
  game.combats?.find((combat: any) => combat.started && combat.combatants.some((combatant: any) => combatant.actorId === actor?.id)) ?? null

/**
 * A spell was cast: the caster gets no Combat Recovery at this round's Clean Up. Called wherever a spell is cast:
 * the spell's own use (documents/item.ts) and attack rows on the Actions tab, hotlist and Action HUD (actors/attacks.ts).
 */
export async function recordSpellCast(actor: any) {
  if (!manaRecoveryHouseRuleOn() || actor?.type !== 'crawler') return
  const combat = actorCombat(actor)
  if (combat) await actor.setFlag('crawlspace', 'lastSpellCast', { combat: combat.id, round: combat.round })
}
