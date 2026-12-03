/**
 * House rule: Mana Recovery. Replaces the standard hourly mana recovery with Calm Hours (20% of max mana, minimum 5),
 * adds Combat Recovery at Clean Up and adds Meditation to Party Upkeep (rules/mana-recovery.ts). Short, Long and Full
 * Rests already recover mana as the house rule describes.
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
