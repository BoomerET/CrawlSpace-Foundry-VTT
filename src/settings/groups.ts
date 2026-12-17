/**
 * The boxes the CrawlSpace settings are grouped into on the Configure Settings window (settings/layout.ts), in
 * order, each listing its settings in order. A setting no box names goes in Other. Pure module.
 */
export const SETTING_GROUPS: readonly { id: string; keys: readonly string[] }[] = [
  { id: 'frames', keys: ['crawlerFramePlayers', 'crawlerMarks'] },
  { id: 'combat', keys: ['autoAdvancePhase', 'chatAutoScroll', 'attackPopout', 'attackPopoutGm', 'rollsOnCard', 'actionEconomy', 'actionEconomyRuler', 'actionEconomyWarn', 'sizeRuleThreshold', 'spellCastOptions', 'encounterTuner'] },
  { id: 'bosses', keys: ['autoBossBattle', 'bossHealthBar', 'bossBattleSound', 'achievementSound', 'questSound', 'soundBites'] },
  { id: 'upkeep', keys: ['upkeepAutomation', 'playerUpkeep', 'dayLength'] },
  { id: 'crafting', keys: ['craftApproval', 'craftRules', 'craftCategories'] },
  // The Loot Box Manager button (apps/loot-box-manager.ts); it replaced the Homebrew "reward tables" switch.
  { id: 'loot', keys: ['lootTableBuilder', 'lootFirstPick', 'lootFirstPickSeconds'] },
  // The Homebrew button (settings/homebrew-menu.ts); its settings sit in its own window.
  { id: 'compendiums', keys: ['homebrewMenu', 'bestiaryArtMenu'] },
  { id: 'leaderboard', keys: ['leaderboardTools'] },
]

/**
 * The homebrew and house-rule settings, in the order the Homebrew window lists them. They leave the CrawlSpace list
 * (config: false) and keep their keys and values.
 */
export const HOMEBREW_SETTINGS: readonly string[] = [
  'homebrewCompendium',
  'builderHomebrew',
  'manaRecoveryHouseRule',
  'calmHourRecovery',
  'personalSpaces',
  'spaceTrainingLevels',
  'skillCreator',
  'gearSets',
  'determineValuePerks',
  'showItemValues',
  'itemEconomyHouseRule',
]

/** The boxes for the settings on show (a player sees fewer than the GM), without empty ones. */
export function groupSettings(shown: string[]) {
  const present = new Set(shown)
  const named = new Set(SETTING_GROUPS.flatMap((group) => group.keys))
  const groups = SETTING_GROUPS.map((group) => ({ id: group.id, keys: group.keys.filter((key) => present.has(key)) }))
  groups.push({ id: 'other', keys: shown.filter((key) => !named.has(key)) })
  return groups.filter((group) => group.keys.length)
}
