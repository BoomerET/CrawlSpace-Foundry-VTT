import { registerStandardDebuffRules } from './effects/standard-debuffs'
import { registerRace } from './apps/race'
import { registerVehicleExplosions } from './actors/vehicles'
import { registerLootTools } from './apps/loot-tools'
import { createAuraBehavior, registerAreas } from './effects/areas'
import { CrawlRoll } from './dice/crawl-roll'
import { openGrinding } from './apps/grinding'
import { openAwards, registerBossAwardsPrompt } from './apps/awards'
import { registerExamine } from './actors/examine'
import { registerJsonEditor } from './apps/json-editor'
import { registerItemCopies } from './apps/item-copies'
import { registerSuggestions } from './sheets/suggest'
import { registerAwardSounds } from './apps/award-sounds'
import { registerImmunity } from './effects/immunity'
import { registerGrantedSkills } from './actors/granted-skills'
import { registerPets } from './actors/pets'
import { registerClockwork } from './actors/clockwork'
import { registerRiding } from './actors/riding'
import { registerActionHud } from './apps/action-hud'
import { openTime, registerClock, registerTimePickers } from './apps/time'
import { registerFrames } from './apps/frames'
import { registerBossBattle, startBossBattle } from './apps/boss-battle'
import { encounterApi, registerEncounterTuner } from './apps/encounter-tuner'
import { registerSkillCreator, skillCreatorApi } from './apps/skill-creator'
import { importHomebrew, registerHomebrewImport } from './apps/homebrew-import'
import { CompendiumBrowser, registerCompendiumBrowser } from './apps/compendium-browser'
import { leaderboardApi, registerLeaderboard } from './apps/leaderboard'
import { registerRewardTables } from './loot/reward-tables'
import { registerLootTableSettings } from './loot/loot-tables'
import { LootBoxManager, openLootBoxManager, registerLootBoxManager } from './apps/loot-box-manager'
import { registerBossBar } from './apps/boss-bar'
import { markPartyInDirectory, openParties, registerParty } from './actors/party'
import { calibrateGrid, registerGridCalibration } from './apps/grid-calibration'
import { registerSceneConfigTweaks } from './apps/scene-config'
import { registerItemCreateGroups } from './apps/item-create'
import { registerAchievementRewards } from './actors/achievement-rewards'
import { registerCooldownIcons } from './effects/cooldowns'
import { registerConditionDrops } from './effects/use-conditions'
import { registerConditionItems } from './effects/condition-items'
import { registerTriggers } from './effects/triggers'
import { registerAlwaysOn, registerAlwaysOnSetting } from './effects/always-on'
import { registerKillMarks } from './effects/kill-marks'
import { registerGameStats, resetStats, statsOf } from './effects/game-stats'
import { registerLooting } from './apps/looting'
import { registerTableAids } from './effects/table-aids'
import { buffStatusEffects, registerBuffs } from './effects/buffs'
import { registerTableTools } from './apps/table-tools'
import { createTokenHUD } from './effects/stacks'
import { createCrawlToken } from './canvas/token-badges'
import { registerViewerVision } from './canvas/viewer-vision'
import { registerTableSorts } from './sheets/table-sort'
import { advanceTime, settleTime, registerTime } from './time'
import { exploreCheck } from './apps/explore-check'
import * as config from './config'
import { CompanionData, CrawlerData, MinionData, MobData, NpcData } from './data/actors'
import { registerMinions } from './actors/minions'
import { registerForms } from './actors/forms'
import { registerTodo } from './apps/todo'
import { registerLight } from './actors/light'
import { registerTorches, staysOffOnEquip } from './actors/torches'
import { registerSpellAutomation } from './actors/spell-automation'
import { registerTokenSize } from './actors/token-size'
import { registerCrawlerSight } from './actors/token-vision'
import { groupActorDirectory, registerCompanions } from './actors/companions'
import { openBuilder, registerBuilder } from './apps/builder'
import { registerDatabaseRows } from './loot/database'
import * as items from './data/items'
import { createEffectDataModel } from './data/effect'
import { CHANGE_TYPE_HANDLERS } from './effects/change-types'
import { CrawlActor } from './documents/actor'
import { CrawlItem } from './documents/item'
import { CrawlCombat } from './combat/combat'
import { DeclareSelectedApp, registerDeclareSelected } from './combat/declare-selected'
import { reviveSelected } from './combat/revive-selected'
import { registerDeclarationCards } from './chat/declaration-popout'
import { createCombatTracker } from './combat/tracker'
import { CrawlerSheet, MobSheet, NpcSheet } from './sheets/actor-sheets'
import { MerchantSheet } from './sheets/merchant-sheet'
import { setMerchantSheetClass } from './sheets/merchant-registry'
import { TokenMakerApp } from './apps/token-maker'
import { HeadshotMakerApp } from './apps/headshot-maker'
import { CrawlItemSheet } from './sheets/item-sheet'
import { CrawlEffectSheet } from './sheets/effect-sheet'
import { DEBUFFS, debuffImg } from './rules/debuffs'
import { registerSocket } from './socket'
import { registerCraftSettings, registerCrafting } from './actors/crafting'
import { registerElites } from './actors/elite'
import { minimapMarkerApi } from './canvas/minimap'
import { openCraftingFor, registerCraftingControls } from './apps/crafting'
import { registerChatHandlers } from './chat/cards'
import { createImportedFollowers, importedCrawlerData, postImportSummary } from './import/compendium-import'
import { fillActorDamage, fillDamageData, repairDamageEffects } from './import/fill-damage'
import { registerCarlControls } from './apps/carl-controls'
import { registerUpkeep, openUpkeep, rest, performUpkeep } from './apps/upkeep'
import { migrateShieldLoss } from './rules/repair'
import { cleanLootDescriptions } from './loot/clean-descriptions'
import { PersonalSpaceData, SpaceUpgradeData } from './data/personal-space'
import { registerItemValues, registerItemValueSettings } from './actors/item-value'
import { registerGearSets, registerGearSetSetting } from './actors/gear-sets'
import { registerTooltipDelay } from './settings/tooltips'
import { registerSettingsLinks } from './settings/links'
import { registerAnimationHooks } from './tokens/animations'
import { registerLittleDetailsCompat } from './tokens/mld-compat'
import { registerPotionLimitSetting } from './effects/potion-limit'
import { registerRankPotions } from './effects/rank-potions'
import { registerAnimationDefaults, syncAnimationDefaults } from './tokens/animation-defaults'
import { PersonalSpaceSheet } from './sheets/personal-space-sheet'
import { hideSpaceTypes, migrateLegacySpaces, registerPersonalSpaces, registerPersonalSpaceSetting } from './actors/personal-space'
import { actionRowsOf, runAction } from './apps/actions-config'
import { attackWithRow, findAttackRow } from './actors/attacks'
import { registerHotlistUpkeep } from './rules/hotlist-upkeep'
import { registerHomebrewSetting } from './settings/homebrew'
import { registerManaRecoverySetting } from './settings/mana'
import { registerItemEconomySetting } from './settings/item-economy'
import { itemEconomyApi, registerItemEconomy } from './actors/item-economy'
import { registerShop, shopApi } from './apps/shop'
import { registerCalmHours } from './apps/calm-hours'
import { registerSettingsLayout } from './settings/layout'
import { ECONOMY_TEMPLATE, registerEconomyHooks, registerEconomySettings } from './combat/economy'
import { registerMovementRuler } from './canvas/movement-ruler'
import { registerHomebrewMenu } from './settings/homebrew-menu'
import { registerHandRules } from './rules/hands-upkeep'
import { registerScrollPicker } from './actors/scrolls'
import { registerChatPopout } from './chat/popout'
import { registerAiFavorHooks } from './combat/ai-favor'
import { registerMessenger } from './apps/messenger'
import { registerFlavorTooltip } from './canvas/flavor-tooltip'
import { registerMinimap } from './canvas/minimap'
import { readImportFile } from './import/account-import'
import { openAccountImport } from './apps/account-import'
import { NeighborhoodBuilder, compileFieldGuide, createBlank, registerJournals } from './journals/register'
import { bestiaryApi, registerBestiary } from './apps/bestiary'
import { bestiaryArtApi, registerBestiaryArt } from './apps/bestiary-art'

const TEMPLATES = [
  'chat/card-footer',
  'dialogs/time',
  'apps/loot-box-manager/home',
  'apps/loot-box-manager/quick',
  'apps/loot-box-manager/boxes',
  'apps/loot-box-manager/bulk',
  'apps/loot-box-manager/sim',
  'apps/loot-box-manager/matrix',
  'dialogs/time-fields',
  'actor/crawler-sidebar',
  'actor/crawler-header',
  'actor/crawler-tabs',
  'actor/crawler-character',
  'actor/crawler-actions',
  'actor/crawler-skills',
  'actor/crawler-spells',
  'actor/crawler-inventory',
  'actor/crawler-abilities',
  'actor/crawler-biography',
  'actor/effects',
  'actor/item-row',
  'actor/paper-doll',
  'actor/crawler-examine',
  'apps/party-member',
  'actor/feature-row',
  'actor/feature-section',
  'actor/game-stats',
  'actor/filter-bar',
  'actor/mob-sidebar',
  'actor/mob-header',
  'actor/mob-main',
  'actor/mob-description',
  'actor/npc-sidebar',
  'actor/npc-header',
  'actor/npc',
  'actor/npc-notes',
  'sheets/pf-tabs',
  'sheets/ids',
  'effects/rules',
  'effects/effect-sheet',
  'dialogs/row-config',
  'item/header',
  'item/summary',
  'item/description',
  'item/details',
  'item/effects',
  'chat/check',
  'chat/attack',
  'chat/damage',
  'chat/declaration',
  'chat/health-change',
  'chat/item',
  'dialogs/roll-check',
  'combat/phases',
].map((path) => `systems/crawlspace/templates/${path}.hbs`)

Hooks.once('init', () => {
  console.log('CrawlSpace | Initializing')
  registerHomebrewSetting()
  registerManaRecoverySetting()
  registerCalmHours()
  registerPersonalSpaceSetting()
  registerItemValueSettings()
  registerItemEconomySetting()
  registerGearSetSetting()
  registerTooltipDelay()
  registerSettingsLinks()
  registerAnimationDefaults()
  registerAnimationHooks()
  registerLittleDetailsCompat()
  registerPotionLimitSetting()
  registerRankPotions()
  registerSettingsLayout()
  registerHomebrewMenu()
  registerVehicleExplosions()
  registerRace()
  registerStandardDebuffRules()
  registerRiding()
  registerActionHud()
  // The action economy: Actions, Interrupts, Step and Move each round, and the Step/Move ruler colours.
  registerEconomySettings()
  registerEconomyHooks()
  registerAiFavorHooks()
  registerMovementRuler()
  void foundry.applications.handlebars.loadTemplates([ECONOMY_TEMPLATE])
  CONFIG.CRAWLSPACE = config
  // A CrawlSpace round is 10 seconds of game time (regen effects count in it).
  CONFIG.time.roundTime = 10
  CONFIG.time.turnTime = 0
  CONFIG.time.worldCalendarConfig = foundry.utils.deepClone(CONFIG.time.worldCalendarConfig)
  CONFIG.time.worldCalendarConfig.days.hoursPerDay = 30

  // Documents and data models.
  CONFIG.Actor.documentClass = CrawlActor
  CONFIG.Item.documentClass = CrawlItem
  CONFIG.Combat.documentClass = CrawlCombat
  Object.assign(CONFIG.Actor.dataModels, { crawler: CrawlerData, mob: MobData, minion: MinionData, companion: CompanionData, npc: NpcData, personalSpace: PersonalSpaceData })
  Object.assign(CONFIG.Item.dataModels, {
    skill: items.SkillData,
    spell: items.SpellData,
    weapon: items.WeaponData,
    equipment: items.EquipmentData,
    consumable: items.ConsumableData,
    ammunition: items.AmmunitionData,
    tattoo: items.TattooData,
    loot: items.LootData,
    lootBox: items.LootBoxData,
    ability: items.AbilityData,
    action: items.ActionData,
    race: items.RaceData,
    class: items.ClassData,
    background: items.BackgroundData,
    achievement: items.AchievementData,
    trap: items.TrapData,
    condition: items.ConditionData,
    material: items.MaterialData,
    craftingTable: items.CraftingTableData,
    spaceUpgrade: SpaceUpgradeData,
    gearSet: items.GearSetData,
  })
  // Auras and dreads: a Region behavior handing conditions to the tokens inside.
  CONFIG.RegionBehavior.dataModels.aura = createAuraBehavior()
  CONFIG.RegionBehavior.typeLabels.aura = 'CRAWLSPACE.Aura.Label'
  CONFIG.RegionBehavior.typeIcons.aura = 'fa-solid fa-sun'
  Object.assign(CONFIG.Actor.trackableAttributes, {
    crawler: { bar: ['healthBar', 'mana'], value: ['evade.total', 'dr.total'] },
    mob: { bar: ['healthBar'], value: ['evade.total', 'dr.total'] },
    minion: { bar: ['healthBar'], value: ['evade.total', 'dr.total'] },
    companion: { bar: ['healthBar'], value: ['evade.total', 'dr.total'] },
  })

  // ActiveEffects: CrawlSpace condition fields on every effect, plus the crawlspace.* change types.
  CONFIG.ActiveEffect.dataModels.base = createEffectDataModel()
  Object.assign(CONFIG.ActiveEffect.changeTypes, CHANGE_TYPE_HANDLERS)
  CONFIG.ActiveEffect.expiryEvents.cleanUp = 'CRAWLSPACE.Combat.CleanUpExpiry'
  // A condition whose time runs out is removed (core only marks it expired).
  CONFIG.ActiveEffect.expiryAction = 'delete'
  for (const event of ['safeRoom', 'longRest', 'leaveFloor', 'healed']) CONFIG.ActiveEffect.expiryEvents[event] = `CRAWLSPACE.Time.Event.${event}`

  // The 27 standard debuffs replace core's status list; "dead" stays for defeated tokens.
  const dead = CONFIG.statusEffects.find((status: any) => status.id === 'dead')
  CONFIG.statusEffects.length = 0
  for (const debuff of DEBUFFS) {
    CONFIG.statusEffects.push({
      id: debuff.id,
      name: debuff.name,
      img: debuffImg(debuff.id),
      description: `<p>${debuff.effect}</p><p><em>${debuff.duration}</em></p>`,
      duration: debuff.durationSeconds ? { value: debuff.durationSeconds, units: 'seconds' } : undefined,
      system: {
        conditionType: 'debuff',
        stacks: 1,
        cleanup: debuff.cleanup ?? { formula: '', types: [] },
        durationText: debuff.duration,
      },
    })
  }
  // The standard buffs follow, each tagged Internal or External (rules/buffs.ts).
  CONFIG.statusEffects.push(...buffStatusEffects())
  if (dead) CONFIG.statusEffects.push(dead)

  // UI.
  CONFIG.ui.combat = createCombatTracker()
  CONFIG.Token.hudClass = createTokenHUD()
  // Effect icons as round badges around the token.
  CONFIG.Token.objectClass = createCrawlToken(CONFIG.Token.objectClass)
  // The status palette shows stacks, so it redraws when they change.
  Hooks.on('updateActiveEffect', (effect: any) => {
    const hud = canvas?.hud?.token
    if (hud?.rendered && hud.actor && hud.actor === effect.parent) hud.render()
  })
  const sheets = foundry.applications.apps.DocumentSheetConfig
  sheets.registerSheet(Actor, 'crawlspace', CrawlerSheet, { types: ['crawler'], makeDefault: true, label: 'CRAWLSPACE.Sheet.Crawler' })
  sheets.registerSheet(Actor, 'crawlspace', MobSheet, { types: ['mob', 'minion', 'companion'], makeDefault: true, label: 'CRAWLSPACE.Sheet.Mob' })
  sheets.registerSheet(Actor, 'crawlspace', NpcSheet, { types: ['npc'], makeDefault: true, label: 'CRAWLSPACE.Sheet.Npc' })
  // Merchant NPCs open on it without being picked (documents/actor.ts _getSheetClass).
  sheets.registerSheet(Actor, 'crawlspace', MerchantSheet, { types: ['npc'], makeDefault: false, label: 'CRAWLSPACE.Sheet.Merchant' })
  setMerchantSheetClass(MerchantSheet)
  sheets.registerSheet(Actor, 'crawlspace', PersonalSpaceSheet, { types: ['personalSpace'], makeDefault: true, label: 'CRAWLSPACE.Sheet.PersonalSpace' })
  hideSpaceTypes(CONFIG.Actor.documentClass, 'personalSpace')
  hideSpaceTypes(CONFIG.Item.documentClass, 'spaceUpgrade')
  sheets.registerSheet(Item, 'crawlspace', CrawlItemSheet, { makeDefault: true, label: 'CRAWLSPACE.Sheet.Item' })
  sheets.registerSheet(ActiveEffect, 'crawlspace', CrawlEffectSheet, { makeDefault: true, label: 'CRAWLSPACE.Sheet.Effect' })

  CONFIG.Combat.initiative = { formula: '1d20', decimals: 0 }

  game.settings.register('crawlspace', 'spellCastOptions', {
    name: 'CRAWLSPACE.Settings.CastOptions.Name',
    hint: 'CRAWLSPACE.Settings.CastOptions.Hint',
    scope: 'world',
    config: true,
    type: String,
    choices: { chat: 'CRAWLSPACE.Settings.CastOptions.chat', dialog: 'CRAWLSPACE.Settings.CastOptions.dialog' },
    default: 'chat',
  })

  // The Size rule's classes apart (rules/size.ts): the Core Rulebook says 4; 0 turns it off.
  game.settings.register('crawlspace', 'sizeRuleThreshold', {
    name: 'CRAWLSPACE.Settings.SizeRule.Name',
    hint: 'CRAWLSPACE.Settings.SizeRule.Hint',
    scope: 'world',
    config: true,
    type: Number,
    range: { min: 0, max: 7, step: 1 },
    default: 4,
  })

  game.settings.register('crawlspace', 'autoAdvancePhase', {
    name: 'CRAWLSPACE.Settings.AutoAdvance.Name',
    hint: 'CRAWLSPACE.Settings.AutoAdvance.Hint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
  })

  registerHandlebarsHelpers()
  foundry.applications.handlebars.loadTemplates(TEMPLATES)
  registerMinions()
  registerForms()
  registerTodo()
  registerLight()
  registerTorches()
  registerSpellAutomation()
  registerCompanions()
  registerBuilder()
  registerDatabaseRows()
  registerChatHandlers()
  CONFIG.Dice.rolls.unshift(CrawlRoll)
  registerClock()
  registerTimePickers()
  registerFrames()
  registerBossBattle()
  registerAwardSounds()
  registerSkillCreator()
  registerHomebrewImport()
  registerCompendiumBrowser()
  registerLeaderboard()
  registerEncounterTuner()
  registerBossBar()
  registerParty()
  registerViewerVision()
  registerTableSorts()
  registerTokenSize()
  registerCrawlerSight()
  registerCooldownIcons()
  registerConditionDrops()
  registerConditionItems()
  registerTriggers()
  registerAlwaysOnSetting()
  registerKillMarks()
  registerGameStats()
  registerLooting()
  registerBossAwardsPrompt()
  registerExamine()
  registerJsonEditor()
  registerItemCopies()
  registerSuggestions()
  registerTableAids()
  registerBuffs()
  registerTableTools()
  registerGridCalibration()
  registerSceneConfigTweaks()
  registerItemCreateGroups()
  registerAchievementRewards()
  registerAreas()
  registerUpkeep()
  registerCarlControls()
  registerLootTools()
  registerLootTableSettings(LootBoxManager)
  registerLootBoxManager()
  registerRewardTables()
  registerHotlistUpkeep()
  registerHandRules()
  registerScrollPicker()
  registerChatPopout()
  registerDeclarationCards()
  registerDeclareSelected()
  registerMessenger()
  registerFlavorTooltip()
  registerMinimap()
  registerJournals()
  registerBestiary()
  registerBestiaryArt()
  registerCraftSettings()
  registerCrafting()
  registerElites()
  registerPersonalSpaces()
  registerCraftingControls()
  registerItemValues()
  registerItemEconomy()
  registerShop()
  registerGearSets()

  game.crawlspace = { config, startBossBattle, openParties, openHeadshotMaker: (actor: any) => HeadshotMakerApp.open(actor), openGrinding, openAwards, openBuilder, performUpkeep, openTime, advanceTime, settleTime, rest, importCharacter, importFile, openUpkeep, fillActorDamage, calibrateGrid, useAttack: useAttackRow, useAction: useActionRow, declareAttack: () => DeclareSelectedApp.open(), declareSelected: () => DeclareSelectedApp.open(), declareAll: () => DeclareSelectedApp.open(), reviveSelected, openTokenMaker: (actor: any, options?: { source?: string; foreground?: string; pixelArt?: boolean }) => TokenMakerApp.open(actor, options), openNeighborhoodBuilder: () => new NeighborhoodBuilder().render({ force: true }), createBlankJournal: createBlank, compileFieldGuide, bestiary: bestiaryApi, bestiaryArt: bestiaryArtApi, openBestiary: bestiaryApi.open, openCrafting: (actor?: any) => openCraftingFor(actor), encounter: encounterApi, skillCreator: skillCreatorApi, importHomebrew, leaderboard: leaderboardApi, minimapMarker: minimapMarkerApi, priceItems: itemEconomyApi.priceItems, economy: itemEconomyApi, shop: shopApi, openCompendiumBrowser: (tab?: string, filter?: string) => CompendiumBrowser.open(tab, { filter }), openLootTables: openLootBoxManager, exploreCheck, stats: { get: statsOf, reset: resetStats } }
})

/** A new crawler's tokens are linked to it unless the creator said otherwise. */
Hooks.on('preCreateActor', (actor: any, data: any) => {
  if (actor.type === 'crawler' && data.prototypeToken?.actorLink === undefined) actor.updateSource({ 'prototypeToken.actorLink': true })
})

/** Equipping gear turns its effects back on for that actor (they may have been switched off while unequipped), except a torch's light. */
Hooks.on('updateItem', (item: any, changes: any) => {
  const actor = item.actor
  const off: string[] = actor?.flags?.crawlspace?.offEffects ?? []
  if (!actor?.isOwner || foundry.utils.getProperty(changes, 'system.equipped') !== true || !off.length) return
  // A torch stays unlit until it is lit (actors/torches.ts).
  const kept = off.filter((key) => !key.startsWith(`${item.id}.`) || staysOffOnEquip(actor, key))
  if (kept.length !== off.length) actor.setFlag('crawlspace', 'offEffects', kept)
})

Hooks.once('ready', () => {
  // Crawlers made before the link default: link their prototype tokens (placed tokens keep their own setting).
  if (game.user.isActiveGM) {
    const unlinked = game.actors.filter((actor: any) => actor.type === 'crawler' && !actor.prototypeToken.actorLink)
    for (const actor of unlinked) actor.update({ 'prototypeToken.actorLink': true })
    void migrateShieldLoss().catch((error) => console.error('CrawlSpace | shield DR migration', error))
    void migrateLegacySpaces().catch((error) => console.error('CrawlSpace | personal space migration', error))
    void repairDamageEffects().catch((error) => console.error('CrawlSpace | damage effect repair', error))
    void cleanLootDescriptions().catch((error) => console.error('CrawlSpace | loot description cleanup', error))
    void syncAnimationDefaults()
  }
  registerSocket()
  registerAlwaysOn()
  registerTime()
  registerImmunity()
  registerGrantedSkills()
  registerPets()
  registerClockwork()
})

/** Dragging an owned item to the hotbar makes a macro that uses it. */
Hooks.on('hotbarDrop', (_bar: any, data: any, slot: number) => {
  if (data.type === 'Item') createItemMacro(data, slot)
  else if (data.type === 'CrawlAttack' || data.type === 'CrawlAction') createRowMacro(data, slot)
  else return
  return false
})

/** An attack or action row from a crawler's sheet becomes a macro that uses it. */
async function createRowMacro(data: any, slot: number) {
  const use = data.type === 'CrawlAttack' ? 'useAttack' : 'useAction'
  const command = `game.crawlspace.${use}(${JSON.stringify(data.actorUuid)}, ${JSON.stringify(data.id)}, { fast: event?.shiftKey });`
  const macro = await hotbarMacro(command, { name: data.name, img: data.img || 'icons/svg/sword.svg', flags: { crawlspace: { rowMacro: true } } })
  if (macro) game.user.assignHotbarMacro(macro, slot)
}

/**
 * Reuses a macro with this command only when this user can run it; another user's macro (say, the GM's from testing
 * the same item) would sit on a player's hotbar and refuse to execute. Otherwise makes the user their own.
 */
async function hotbarMacro(command: string, data: { name: string; img: string; flags: object }) {
  const own = game.macros.find((entry: any) => entry.command === command && entry.canExecute)
  if (own) return own
  if (!game.user.can('MACRO_SCRIPT')) {
    ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.MacroScript'))
    return null
  }
  return foundry.documents.Macro.implementation.create({ ...data, type: 'script', command })
}

/** Hotbar macros: an Attacks row, or an Actions row, by the actor's UUID and the row's id. */
async function useAttackRow(actorUuid: string, id: string, options: { fast?: boolean } = {}) {
  const actor: any = await fromUuid(actorUuid)
  const row = actor ? findAttackRow(actor, id) : null
  if (!row) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.RowGone'))
  return attackWithRow(actor, row, options)
}

async function useActionRow(actorUuid: string, id: string, options: { fast?: boolean } = {}) {
  const actor: any = await fromUuid(actorUuid)
  const row = actor ? actionRowsOf(actor).find((entry: any) => entry.id === id) : null
  if (!row) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.RowGone'))
  return runAction(actor, row, options)
}

async function createItemMacro(data: any, slot: number) {
  const item = await fromUuid(data.uuid)
  if (!item?.actor) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.MacroOwned'))
  const command = `const item = await fromUuid(${JSON.stringify(item.uuid)});\nif (item) item.use({ fast: event?.shiftKey });`
  const macro = await hotbarMacro(command, { name: item.name, img: item.img, flags: { crawlspace: { itemMacro: true } } })
  if (macro) game.user.assignHotbarMacro(macro, slot)
}

/**
 * The Create Actor dialog gets a "Build a crawler" button; the actors directory gets "Import". Players who can't
 * create actors still get "Build a crawler" in the directory (the GM's client creates the crawler for them).
 */
Hooks.on('renderActorDirectory', (_app: any, html: HTMLElement) => {
  groupActorDirectory(html)
  markPartyInDirectory(html)
  const actions = html.querySelector('.header-actions')
  if (!game.user.can('ACTOR_CREATE')) {
    if (!html.querySelector('.crawlspace-builder')) actions?.append(builderButton())
    return
  }
  if (html.querySelector('.crawlspace-import')) return
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'crawlspace-import'
  button.innerHTML = `<i class="fa-solid fa-file-import"></i> ${game.i18n.localize('CRAWLSPACE.Import.Character')}`
  button.dataset.tooltip = game.i18n.localize('CRAWLSPACE.Import.CharacterHint')
  button.addEventListener('click', () => pickCharacterFile())
  actions?.append(button)
})

Hooks.on('renderDialogV2', (app: any, html: HTMLElement) => {
  if (!app.options.classes?.includes('crawl-create-actor') || html.querySelector('.crawlspace-builder')) return
  const button = builderButton(() => {
    const name = html.querySelector<HTMLInputElement>('input[name="name"]')?.value ?? ''
    app.close()
    return name
  })
  html.querySelector('.form-footer')?.prepend(button)
})

function builderButton(before?: () => string) {
  const build = document.createElement('button')
  build.type = 'button'
  build.className = 'crawlspace-builder'
  build.innerHTML = `<i class="fa-solid fa-user-plus"></i> ${game.i18n.localize('CRAWLSPACE.Builder.Button')}`
  build.addEventListener('click', () => {
    openBuilder(before?.() ?? '')
  })
  return build
}

/** A character backup, an account export (.json or .zip) or a party backup zip from the app. */
export async function importFile(file: Blob | Uint8Array) {
  const read = readImportFile(file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer()))
  return read.kind === 'account' ? openAccountImport(read.bundle) : importCharacter(read.json)
}

function pickCharacterFile() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json,.zip,application/json,application/zip'
  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    if (!file) return
    try {
      await importFile(file)
    } catch (error: any) {
      ui.notifications.error(game.i18n.format('CRAWLSPACE.Import.Failed', { error: error.message }))
    }
  })
  input.click()
}

/** Import a CrawlSpace character backup (one character, or the export wrapper with several). */
export async function importCharacter(json: any) {
  const entries = Array.isArray(json?.characters) ? json.characters : Array.isArray(json) ? json : [json]
  const created: any[] = []
  const summaries: any[] = []
  for (const entry of entries) {
    // Compendium first: the backup only says what the crawler has and what they did with it.
    const { data, summary } = await importedCrawlerData(entry)
    await fillDamageData(data.items ?? [])
    const actor = await Actor.implementation.create(data, { keepEmbeddedIds: true })
    if (!actor) continue
    created.push(actor)
    await createImportedFollowers(actor, entry.data ?? entry, summary)
    summaries.push(summary)
  }
  await postImportSummary(summaries)
  ui.notifications.info(game.i18n.format('CRAWLSPACE.Import.Done', { count: created.length }))
  if (created.length === 1) created[0].sheet.render(true)
  return created
}

function registerHandlebarsHelpers() {
  Handlebars.registerHelper('crawlSigned', (value: unknown) => {
    const number = Number(value) || 0
    return number >= 0 ? `+${number}` : `${number}`
  })
  Handlebars.registerHelper('crawlSub', (a: unknown, b: unknown) => (Number(a) || 0) - (Number(b) || 0))
  Handlebars.registerHelper('crawlEq', (a: unknown, b: unknown) => a === b)
  Handlebars.registerHelper('crawlJoin', (value: unknown, separator: unknown) =>
    Array.isArray(value) || value instanceof Set ? [...(value as any)].join(typeof separator === 'string' ? separator : ', ') : '',
  )
  Handlebars.registerHelper('crawlLower', (value: unknown) => String(value ?? '').toLowerCase())
  Handlebars.registerHelper('crawlNumberOrBlank', (value: unknown) => (value === null || value === undefined ? '' : value))
}
