import { areaEditorContext, bindAreaEditor, hasAreas } from '../effects/areas'
import { CHECK_TYPES, DAMAGE_TYPES, GEAR_SLOTS, STATS } from '../config'
import { prepareLootBox } from '../apps/awards'
import { boxSummary, databaseRows, inventoryFromFoundry, rowKey } from '../loot/database'
import { addedQuantity, enteredQuantity, fitsInBox, isRolledQuantity } from '../rules/box-contents'
import { lootTiers, lootTypes } from '../crawlspace-shared/shared/lootData'
import { REWARD_TYPES } from '../actors/achievement-rewards'
import { linkSpec, type BuildLink, type LinkKind } from '../rules/build-links'
import { benefitTemplates, benefitTiers, createBuildEntry, detrimentTemplates, detrimentTiers, getRaceClassBuild } from '../crawlspace-shared/shared/raceClassRules'
import { bindRulesEditor, rulesContext, rulesDatalists, ruleTypeChoices, skillItemNames, spellNames } from '../effects/rules'
import { isEmptyScroll, pickedSpellUpdate, pickScrollSpell } from '../actors/scrolls'
import { documentIds } from './ids'
import { bindRecipeEditor, recipeEditorContext } from './recipe-editor'
import { craftCategories } from '../actors/crafting'
import { RARITIES } from '../rules/crafting'
import { TRAINING_SKILLS, UPGRADE_KINDS, USE_KINDS } from '../rules/personal-space'
import { historyContext, originLine, seesValue, valuePerk } from '../actors/item-value'
import { PIECES_FLAG, setsFor } from '../actors/gear-sets'
import { addMember, piecesFor } from '../rules/gear-sets'
import { unitValue } from '../rules/item-value'

const { HandlebarsApplicationMixin } = foundry.applications.api
const { ItemSheetV2 } = foundry.applications.sheets

import { CONDITION_TYPES, DAMAGE_MODES, damageEffectSettings, damageModeOf, effectDebuffsAtRank, effectMultiplier, multiplierPart } from '../rules/damage-effects'
import { rankNumber, tierValue } from '../rules/rank-values'
import { AMMO_TYPES } from '../rules/ammunition'
import { suggestOnSheet } from '../actors/item-economy'
import { itemEconomyOn } from '../settings/item-economy'
import { potionLimitChoices, potionLimitOn } from '../effects/potion-limit'
import { rankPotionContext } from '../effects/rank-potions'
import { examineRoleOf } from '../actors/examine'
import { ZONE_AFFECTS, applyUpdate, nextApplyState, zoneAffects } from '../rules/area-zones'

/** The Compendium Browser tab a benefit's link search opens, by the first kind it links (apps/compendium-browser.ts). */
const LINK_BROWSE_TABS: Record<string, string> = { skill: 'skills', spell: 'spells', item: 'items', effect: 'effects', actor: 'bestiary' }

const PHYSICAL = ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'material', 'craftingTable']

/** An item's History tab: the GM, or an owner with Determine Value 5 (actors/item-value.ts). */
const hasHistory = (item: any) => PHYSICAL.includes(item.type) && valuePerk(item, 'history')

/** Only the GM edits recipes, on things that can be crafted (or taught: books are loot). */
const hasCrafting = (item: any) => game.user.isGM && PHYSICAL.includes(item.type)

/** Array fields edited row by row on the sheet; the form sends them as index-keyed objects. */
const ROW_LISTS = ['benefits', 'detriments', 'skillBonuses', 'spellBonuses', 'skillDetriments', 'statSkillDetriments', 'skills', 'castOptions', 'abilities']

/** A new row for each build list. */
const NEW_ROWS: Record<string, () => Record<string, unknown>> = {
  skillBonuses: () => ({ name: '', ranks: 1, training: 'standard' }),
  spellBonuses: () => ({ name: '', ranks: 1, training: 'standard' }),
  skillDetriments: () => ({ name: '', currentRank: null, penalty: 1 }),
  statSkillDetriments: () => ({ stat: 'str', penalty: 1 }),
  castOptions: () => ({ label: '', mana: '', minRank: 0, damage: '', types: [], healing: '', details: '' }),
  abilities: () => ({ id: foundry.utils.randomID(), name: '', kind: 'action', cooldown: '', effectId: '', target: 'self', description: '' }),
}

const isBuild = (item: any) => item.type === 'race' || item.type === 'class'

/** A list field shown as "a, b, c"; anything that isn't a list (a class's text tags, a skill's rank upgrades) shows blank. */
const listText = (value: unknown) => (Array.isArray(value) ? value.join(', ') : '')

/** CrawlSpace's build totals for a race or class item (raceClassRules.ts). */
export const itemBuild = (item: any) => getRaceClassBuild(item.type === 'race' ? 'races' : 'classes', item._source.system)

/**
 * One sheet for every item type, laid out like PF2e's item sheet: a header with the name, type and tag chips,
 * a summary column on the left, and Description / Details / Rules tabs. Rules shows each ActiveEffect as a
 * block with its changes edited through the shared rules editor.
 */
export class CrawlItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static DEFAULT_OPTIONS: any = {
    classes: ['crawlspace', 'item', 'pf-sheet'],
    position: { width: 640, height: 640 },
    form: { submitOnChange: true },
    window: { resizable: true },
    actions: {
      createEffect: CrawlItemSheet.#onCreateEffect,
      editEffect: CrawlItemSheet.#onEditEffect,
      deleteEffect: CrawlItemSheet.#onDeleteEffect,
      toggleEffect: CrawlItemSheet.#onToggleEffect,
      toggleTransfer: CrawlItemSheet.#onToggleTransfer,
      addBuildRow: CrawlItemSheet.#onAddBuildRow,
      deleteBuildRow: CrawlItemSheet.#onDeleteBuildRow,
      removeBuildLink: CrawlItemSheet.#onRemoveBuildLink,
      addDamageLink: CrawlItemSheet.#onAddDamageLink,
      copyId: CrawlItemSheet.#onCopyId,
      prepareLoot: CrawlItemSheet.#onPrepareLoot,
      removeLootItem: CrawlItemSheet.#onRemoveLootItem,
      removeReward: CrawlItemSheet.#onRemoveReward,
      openBox: CrawlItemSheet.#onOpenBox,
      removeSetMember: CrawlItemSheet.#onRemoveSetMember,
      suggestPrice: CrawlItemSheet.#onSuggestPrice,
    },
  }

  /** An item on a crawler opens only for those who see the whole crawler: examining it shows the gear, not what it does (actors/examine.ts). */
  get isVisible() {
    const parent = this.document.parent
    if (parent && examineRoleOf(parent) !== 'full') return false
    return super.isVisible
  }

  static PARTS = {
    header: { template: 'systems/crawlspace/templates/item/header.hbs' },
    tabs: { template: 'systems/crawlspace/templates/sheets/pf-tabs.hbs' },
    summary: { template: 'systems/crawlspace/templates/item/summary.hbs' },
    description: { template: 'systems/crawlspace/templates/item/description.hbs', scrollable: [''] },
    details: { template: 'systems/crawlspace/templates/item/details.hbs', scrollable: [''] },
    build: { template: 'systems/crawlspace/templates/item/build.hbs', scrollable: [''] },
    rules: { template: 'systems/crawlspace/templates/item/effects.hbs', scrollable: [''] },
    crafting: { template: 'systems/crawlspace/templates/item/crafting.hbs', scrollable: [''] },
    history: { template: 'systems/crawlspace/templates/item/history.hbs', scrollable: [''] },
  }

  static TABS = {
    primary: {
      tabs: [{ id: 'description' }, { id: 'details' }, { id: 'build' }, { id: 'rules' }, { id: 'crafting' }, { id: 'history' }],
      initial: 'description',
      labelPrefix: 'CRAWLSPACE.Tab',
    },
  }

  get item() {
    return this.document
  }

  /** Only races and classes have a Build tab. */
  _configureRenderParts(options: any) {
    const parts = super._configureRenderParts(options)
    if (!isBuild(this.item)) delete parts.build
    if (!hasCrafting(this.item)) delete parts.crafting
    if (!hasHistory(this.item)) delete parts.history
    return parts
  }

  _getTabsConfig(group: string) {
    const config = super._getTabsConfig(group)
    if (!config) return config
    const drop = new Set([...(isBuild(this.item) ? [] : ['build']), ...(hasCrafting(this.item) ? [] : ['crafting']), ...(hasHistory(this.item) ? [] : ['history'])])
    return { ...config, tabs: config.tabs.filter((tab: any) => !drop.has(tab.id)) }
  }

  async _prepareContext(options: any) {
    const context = await super._prepareContext(options)
    const item = this.item
    const system = item.system
    const actorItems = item.actor ? [...item.actor.items].sort((a: any, b: any) => a.name.localeCompare(b.name)) : []
    // Skill and spell names from the compendiums, offered while typing a background's or build's skills.
    const rows = ['background', 'race', 'class', 'skill'].includes(item.type) ? await databaseRows() : []
    const names = (type: string) => [...new Set(rows.filter((row) => row.content_type === type).map((row) => row.name))].sort()
    Object.assign(context, {
      item,
      system,
      isGM: game.user.isGM,
      skillNames: names('skill'),
      spellNames: names('spell'),
      damageEffect: item.type === 'skill' ? this.#damageEffectContext(names('skill')) : null,
      lootSummary: item.type === 'lootBox' && system.loot ? [...boxSummary(system.goldOnOpen ? { ...system.loot, gold: 0 } : system.loot), ...(system.goldOnOpen ? [game.i18n.localize('CRAWLSPACE.Loot.GoldOnOpenShort')] : [])] : [],
      achievementRewards:
        item.type === 'achievement'
          ? (item._source.system.rewards ?? []).map((reward: any, index: number) => ({ ...reward, index, img: reward.img || 'icons/svg/item-bag.svg', missing: !!reward.uuid && !fromUuidSync(reward.uuid) }))
          : [],
      // The GM edits a box's sealed contents right here: drop items in, change counts, remove them.
      lootEdit: item.type === 'lootBox' && game.user.isGM && this.isEditable,
      lootContents:
        item.type === 'lootBox' && Array.isArray(system.loot?.items)
          ? { gold: Math.max(0, Math.floor(Number(system.loot.gold) || 0)), items: system.loot.items.map((entry: any, index: number) => ({ index, name: entry.name, quantity: isRolledQuantity(entry.quantity) ? String(entry.quantity).trim() : Math.max(1, Math.floor(Number(entry.quantity)) || 1) })) }
          : null,
      systemSource: item._source.system,
      systemFields: system.schema.fields,
      type: item.type,
      typeLabel: game.i18n.localize(`TYPES.Item.${item.type}`),
      isRanked: item.type === 'skill' || item.type === 'spell',
      // A skill or spell shows its Area block only while its Damage/Healing block's Area box is ticked.
      // A bomb's likewise; special ammunition always has one.
      area: hasAreas(item) && (item.type === 'ammunition' || item._source.system.damage?.area) ? areaEditorContext(item) : null,
      // The Damage/Healing block heals with its Healing box ticked; the old Healing block stays only for an item that
      // still uses it (an attack that also heals its caster).
      healsBlock: ['skill', 'spell'].includes(item.type) && !!item._source.system.damage?.healing,
      legacyHealing: ['skill', 'spell'].includes(item.type) && ['formula', 'rank5', 'rank10', 'rank15'].some((key) => String(item._source.system.healing?.[key] ?? '').trim()),
      areaTypes: { circle: 'CRAWLSPACE.Area.Type.circle', cone: 'CRAWLSPACE.Area.Type.cone', rectangle: 'CRAWLSPACE.Area.Type.rectangle', ray: 'CRAWLSPACE.Area.Type.ray' },
      auraKinds: { '': 'CRAWLSPACE.Aura.Kind.none', aura: 'CRAWLSPACE.Aura.Kind.aura', dread: 'CRAWLSPACE.Aura.Kind.dread' },
      auraTargets: { allies: 'CRAWLSPACE.Aura.Targets.allies', enemies: 'CRAWLSPACE.Aura.Targets.enemies', everyone: 'CRAWLSPACE.Aura.Targets.everyone' },
      isPhysical: PHYSICAL.includes(item.type),
      // Ammunition has damage only when it is special: it adds to the weapon's.
      hasDamage: ['skill', 'spell', 'weapon', 'consumable', 'trap'].includes(item.type) || (item.type === 'ammunition' && !!system.special),
      damageLegend: item.type === 'weapon' ? 'CRAWLSPACE.Item.DamageBonus' : item.type === 'ammunition' ? 'CRAWLSPACE.Ammo.Damage' : ['skill', 'spell'].includes(item.type) ? 'CRAWLSPACE.Item.DamageHealing' : 'CRAWLSPACE.Item.Damage',
      hasBenefits: item.type === 'race' || item.type === 'class',
      statChoices: Object.fromEntries(Object.values(STATS).map((stat) => [stat.code, stat.label])),
      // A check type the list doesn't have (the database's "Special") stays shown, not swapped for the first.
      checkTypes: Object.fromEntries([...new Set([...CHECK_TYPES, ...(item._source.system?.checkType ? [item._source.system.checkType] : [])])].map((type) => [type, type])),
      slotChoices: GEAR_SLOTS,
      damageTypeList: DAMAGE_TYPES.join(', '),
      damageTypesText: (system.damage?.types ?? []).join(', '),
      actionKindChoices: { '': 'CRAWLSPACE.Actions.KindAuto', action: 'CRAWLSPACE.Actions.action', interrupt: 'CRAWLSPACE.Actions.interrupt', both: 'CRAWLSPACE.Actions.KindBoth' },
      actionTypeChoices: { action: 'CRAWLSPACE.Actions.action', interrupt: 'CRAWLSPACE.Actions.interrupt' },
      actionBehaviorChoices: { '': 'CRAWLSPACE.Actions.Behavior.none', check: 'CRAWLSPACE.Actions.Behavior.check', evade: 'CRAWLSPACE.Actions.Behavior.evade', hotlist: 'CRAWLSPACE.Actions.Behavior.hotlist', hotlistHealing: 'CRAWLSPACE.Actions.Behavior.hotlistHealing', move: 'CRAWLSPACE.Actions.Behavior.move', bumpFists: 'CRAWLSPACE.Actions.Behavior.bumpFists', taunt: 'CRAWLSPACE.Actions.Behavior.taunt', catch: 'CRAWLSPACE.Actions.Behavior.catch' },
      usageChoices: { learned: 'CRAWLSPACE.Usage.learned', inherent: 'CRAWLSPACE.Usage.inherent', scroll: 'CRAWLSPACE.Usage.scroll', tome: 'CRAWLSPACE.Usage.tome' },
      weaponTypeChoices: Object.fromEntries(['melee', 'ranged', 'thrown', 'ammunition', 'other'].map((t) => [t, `CRAWLSPACE.WeaponType.${t}`])),
      abilityCategories: Object.fromEntries(['racial', 'class', 'other', 'petRole', 'petSpecial', 'petMature', 'mountUpgrade'].map((c) => [c, `CRAWLSPACE.Ability.${c}`])),
      // Animals name the stages Youth, Training, Quirk and Adult Skills (same order as the book lists them).
      stageChoices:
        item._source.system.species === 'animal'
          ? Object.fromEntries(['childhood', 'adolescence', 'hobby', 'career'].map((s) => [s, `CRAWLSPACE.Build.AnimalStage.${s}`]))
          : Object.fromEntries(['childhood', 'adolescence', 'career', 'hobby'].map((s) => [s, `CRAWLSPACE.Crawler.${s[0].toUpperCase()}${s.slice(1)}`])),
      // Weapon and consumable Skill / Ammunition: free text, with the owner's skills first, then every skill in the world
      // and the compendia, offered as suggestions.
      skillSuggestions: ['weapon', 'consumable'].includes(item.type) ? [...new Set([...actorItems.filter((i: any) => i.type === 'skill').map((i: any) => i.name), ...skillItemNames()])] : [],
      spellSuggestions: item.type === 'consumable' ? spellNames() : [],
      // Kinds of ammunition: the usual ones and any the world's or the owner's ammunition names.
      ammoSuggestions: [
        ...new Set(
          [...AMMO_TYPES, ...[...game.items, ...actorItems].filter((i: any) => i.type === 'ammunition').map((i: any) => String(i.system.ammoType ?? '').trim())].filter(Boolean),
        ),
      ].sort(),
      tags: this.#tags(),
      upgradeRows: ['rank5', 'rank10', 'rank15'].map((key) => ({
        key,
        label: game.i18n.format('CRAWLSPACE.Effect.AtRank', { rank: key.slice(4) }),
        text: item._source.system.upgrades?.[key] ?? '',
        damage: item._source.system.upgrades?.[`${key}Damage`] ?? '',
        cooldown: item._source.system.upgrades?.[`${key}Cooldown`] ?? '',
        range: item._source.system.upgrades?.[`${key}Range`] ?? '',
        types: item._source.system.upgrades?.[`${key}DamageTypes`] ?? [],
        trigger: item._source.system.damageEffect?.condition?.[key] ?? '',
      })),
      castOptions: item.type === 'spell' ? (item._source.system.castOptions ?? []).map((option: any, index: number) => ({ ...option, index })) : [],
      gearAbilities: ['weapon', 'equipment'].includes(item.type) ? { list: (item._source.system.abilities ?? []).map((ability: any, index: number) => ({ ...ability, index })) } : null,
      abilityKindChoices: { action: 'CRAWLSPACE.Actions.action', interrupt: 'CRAWLSPACE.Actions.interrupt', both: 'CRAWLSPACE.GearAbility.Both' },
      abilityTargetChoices: { self: 'CRAWLSPACE.GearAbility.Self', targets: 'CRAWLSPACE.GearAbility.Targets' },
      abilityEffectChoices: Object.fromEntries([['', 'CRAWLSPACE.GearAbility.NoEffect'], ...item.effects.map((effect: any) => [effect.id, effect.name])]),
      damageTypeChoices: Object.fromEntries(DAMAGE_TYPES.map((type) => [type, type])),
      statChoicesLower: Object.fromEntries(Object.values(STATS).map((stat) => [stat.code.toLowerCase(), stat.label])),
      originChoices: { Earth: 'CRAWLSPACE.Build.Earth', Alien: 'CRAWLSPACE.Build.Alien' },
      speciesChoices: { human: 'CRAWLSPACE.Builder.Human', animal: 'CRAWLSPACE.Builder.Animal' },
      backgroundSkills: [0, 1, 2].map((index) => ({ index, value: item._source.system.skills?.[index] ?? '' })),
      rankPotion: rankPotionContext(item),
      potionLimitChoices: item.type === 'consumable' && potionLimitOn() ? potionLimitChoices(item) : null,
      rarityChoices: Object.fromEntries([['', 'CRAWLSPACE.Craft.Rarity.none'], ...RARITIES.map((rarity) => [rarity, `CRAWLSPACE.Craft.Rarity.${rarity}`])]),
      craftCategoryChoices: Object.fromEntries(craftCategories().map((category) => [category.id, category.label])),
      spaceKindChoices: Object.fromEntries(UPGRADE_KINDS.map((kind) => [kind, game.i18n.localize(`CRAWLSPACE.Space.KindChoice.${kind}`)])),
      trainingSkillChoices: Object.fromEntries(TRAINING_SKILLS.map((kind) => [kind, game.i18n.localize(`CRAWLSPACE.Space.TrainSkills.${kind}`)])),
      spaceUseChoices: Object.fromEntries(USE_KINDS.map((kind) => [kind, game.i18n.localize(`CRAWLSPACE.Space.UseKind.${kind || 'none'}`)])),
      spaceStatusChoices: { canon: game.i18n.localize('CRAWLSPACE.Space.StatusChoice.canon'), homebrew: game.i18n.localize('CRAWLSPACE.Space.StatusChoice.homebrew') },
      // Lists on physical items only: a class's tags are text and a skill's upgrades are rank fields.
      physicalTags: listText(item._source.system.tags),
      // Gold value: the GM edits it; others see it only when shown to them (or at Determine Value 15).
      valueShown: PHYSICAL.includes(item.type) && seesValue(item),
      goldValue: unitValue(system),
      // House rule: Item Economy: the GM's Suggest button beside the value.
      suggestPrice: itemEconomyOn() && game.user.isGM && PHYSICAL.includes(item.type),
      origin: PHYSICAL.includes(item.type) && valuePerk(item, 'origin') ? originLine(item) : '',
      gearSets: PHYSICAL.includes(item.type) ? setsFor(item) : [],
      setMembers: item.type === 'gearSet' ? (system.members ?? []).map((member: any, index: number) => ({ ...member, index })) : [],
      upgradesText: listText(item._source.system.upgrades),
    })
    return context
  }

  /** Chips under the name, like PF2e's traits. */
  #tags() {
    const item = this.item
    const system = item.system
    const tags: string[] = []
    const add = (value: unknown) => {
      const text = String(value ?? '').trim()
      if (text) tags.push(text)
    }
    if (item.type === 'weapon') {
      add(game.i18n.localize(`CRAWLSPACE.WeaponType.${system.weaponType}`))
      if (system.twoHanded) add(game.i18n.localize('CRAWLSPACE.Item.TwoHanded'))
    }
    if (item.type === 'equipment') {
      add(GEAR_SLOTS[system.slot as keyof typeof GEAR_SLOTS])
      if (system.isShield) add(game.i18n.localize('CRAWLSPACE.Item.IsShield'))
    }
    if (item.type === 'consumable') add(system.consumableType)
    if (item.type === 'ammunition') {
      add(system.ammoType || (system.special ? game.i18n.localize('CRAWLSPACE.Ammo.Any') : ''))
      if (system.special) add(game.i18n.localize('CRAWLSPACE.Ammo.Special'))
    }
    if (item.type === 'material' && system.liquid) add(game.i18n.localize('CRAWLSPACE.Craft.Liquid'))
    if (item.type === 'spell') add(game.i18n.localize(`CRAWLSPACE.Usage.${system.usage}`))
    if (item.type === 'skill' || item.type === 'spell') {
      add(system.checkType)
      if (system.isAttack) add(game.i18n.localize('CRAWLSPACE.Item.IsAttack'))
    }
    if (item.type === 'ability') add(game.i18n.localize(`CRAWLSPACE.Ability.${system.category}`))
    if (item.type === 'action') add(game.i18n.localize(`CRAWLSPACE.Actions.${system.kind}`))
    for (const type of system.damage?.types ?? []) add(type)
    if (system.damage?.magic) add(game.i18n.localize('CRAWLSPACE.Item.Magic'))
    if (system.damage?.armorPiercing) add(game.i18n.localize('CRAWLSPACE.Item.ArmorPiercing'))
    const tagList = typeof system.tags === 'string' ? system.tags.split(',') : (system.tags ?? [])
    for (const tag of tagList) add(tag)
    if (item.type === 'race') add(game.i18n.localize(`CRAWLSPACE.Build.${system.origin === 'Alien' ? 'Alien' : 'Earth'}`))
    if (item.type === 'class' && system.earthClass) add(game.i18n.localize('CRAWLSPACE.Build.EarthClass'))
    if (item.type === 'background') add(game.i18n.localize(`CRAWLSPACE.Builder.${system.species === 'animal' ? 'Animal' : 'Human'}`))
    return [...new Set(tags)]
  }

  async _preparePartContext(partId: string, context: any, options: any) {
    context = await super._preparePartContext(partId, context, options)
    if (context.tabs?.[partId]) context.tab = context.tabs[partId]
    const item = this.item
    switch (partId) {
      case 'tabs':
        context.tabList = Object.values(context.tabs ?? {})
        break
      case 'summary': {
        const system = item.system
        const rows: { label: string; value: unknown }[] = []
        const row = (label: string, value: unknown) => {
          if (value !== undefined && value !== null && value !== '') rows.push({ label: game.i18n.localize(label), value })
        }
        if (context.isRanked) {
          row('CRAWLSPACE.Item.Rank', system.rank.total)
          row('CRAWLSPACE.Item.Stat', system.stat)
          if (item.actor) row('CRAWLSPACE.Item.Check', Handlebars.helpers.crawlSigned(system.checkBonus))
          row('CRAWLSPACE.Item.Cooldown', system.cooldownAtRank ?? system.cooldown)
          row('CRAWLSPACE.Item.Range', system.rangeAtRank ?? system.range)
          if (system.aiFavor?.value)
            row('CRAWLSPACE.AiFavor.Label', game.i18n.format(system.aiFavor.noDamageEffect ? 'CRAWLSPACE.AiFavor.RatingNoEffect' : 'CRAWLSPACE.AiFavor.Rating', { value: system.aiFavor.value }))
          if (item.type === 'spell') {
            row('CRAWLSPACE.Stat.Mana', system.mana)
            row('CRAWLSPACE.Item.Duration', system.duration)
          }
        }
        const multiplier = effectMultiplier(system)
        if (multiplier !== null) row('CRAWLSPACE.DamageEffect.Multiplier', `×${multiplier}`)
        else if (system.damage?.formula || system.damage?.atRank)
          row(item.type === 'ammunition' ? 'CRAWLSPACE.Item.Damage' : context.damageLegend, system.damage.atRank || system.damage.formula)
        if (context.isRanked) row('CRAWLSPACE.Item.Healing', system.healing?.atRank)
        if (item.type === 'consumable') {
          row('CRAWLSPACE.Item.Healing', system.healing?.formula)
          row('CRAWLSPACE.Item.ManaRestore', system.manaRestore)
        }
        // A shield shows the DR it has left after failed blocks.
        if (item.type === 'equipment')
          row('CRAWLSPACE.Item.ArmorDr', system.isShield && Number(system.drLost) > 0 ? `${Math.max(0, system.armorDr - system.drLost)} / ${system.armorDr}` : system.armorDr)
        if (item.type === 'weapon') {
          row('CRAWLSPACE.Item.Skill', system.skill)
          row('CRAWLSPACE.Item.Ammunition', system.ammunition)
          const loaded = system.ammunition && item.actor ? item.actor.items.get(system.loadedAmmo) : null
          row('CRAWLSPACE.Ammo.LoadedShort', loaded?.name)
        }
        if (item.type === 'ammunition') row('CRAWLSPACE.Ammo.Kind', system.ammoType || (system.special ? game.i18n.localize('CRAWLSPACE.Ammo.Any') : ''))
        if (item.type === 'ability') row('CRAWLSPACE.Item.Cooldown', system.cooldown)
        if (item.type === 'lootBox') row('CRAWLSPACE.Item.Tier', system.tier)
        if (item.type === 'craftingTable') {
          row('CRAWLSPACE.Craft.Category', context.craftCategoryChoices?.[system.category] ?? system.category)
          row('CRAWLSPACE.Craft.Tier', system.tier)
        }
        if (item.type === 'spaceUpgrade') {
          row('CRAWLSPACE.Space.Category', system.category)
          row('CRAWLSPACE.Space.Tier', system.tier || '')
          row('CRAWLSPACE.Space.Floor', system.floor || '')
          row('CRAWLSPACE.Space.Price', system.price ? Math.floor(system.price).toLocaleString() : '')
          row('CRAWLSPACE.Space.Status', game.i18n.localize(`CRAWLSPACE.Space.StatusChoice.${system.status}`))
          row('CRAWLSPACE.Space.Summary', system.summary)
        }
        if (system.rarity) row('CRAWLSPACE.Craft.RarityLabel', game.i18n.localize(`CRAWLSPACE.Craft.Rarity.${system.rarity}`))
        if (isBuild(item)) {
          const build = itemBuild(item)
          row('CRAWLSPACE.Build.Remaining', `${build.remaining} / ${build.base + build.extra}`)
          row('CRAWLSPACE.Item.DrBonus', system.drBonus || '')
          for (const stat of Object.values(STATS)) row(stat.code, Number(system.statBonuses?.[stat.code.toLowerCase()]) ? Handlebars.helpers.crawlSigned(system.statBonuses[stat.code.toLowerCase()]) : '')
        }
        if (item.type === 'background') row('CRAWLSPACE.Item.Skills', (system.skills ?? []).filter(Boolean).join(', '))
        context.summaryRows = rows
        break
      }
      case 'description':
        context.enrichedDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(item.system.description ?? '', {
          relativeTo: item,
          secrets: item.isOwner,
        })
        // What the loot generator left for the GM (lootDescriptions.ts), never shown to players.
        context.lootGmNotes = game.user.isGM ? (item.getFlag('crawlspace', 'lootNotes')?.gm ?? []) : []
        break
      case 'build':
        Object.assign(context, await this.#buildContext())
        break
      case 'crafting':
        context.craft = recipeEditorContext(item)
        break
      case 'history':
        context.history = historyContext(item)
        context.lootRolls = game.user.isGM ? (item.getFlag('crawlspace', 'lootNotes')?.rolls ?? []) : []
        break
      case 'rules':
        context.ids = documentIds(item)
        context.ruleTypes = ruleTypeChoices()
        context.datalists = rulesDatalists()
        context.effects = item.effects.map((effect: any) => ({
          id: effect.id,
          name: effect.name,
          img: effect.img,
          disabled: effect.disabled,
          transfer: effect.transfer,
          // "In area": the effect goes on the item's placed area, for the tokens inside it of this kind.
          inArea: zoneAffects(effect, item.name),
          areaChoices: ZONE_AFFECTS.map((value) => ({ value, label: game.i18n.localize(`CRAWLSPACE.Aura.Targets.${value}`), selected: value === zoneAffects(effect, item.name) })),
          requiredRank: effect.system?.requiredRank,
          untilRank: effect.system?.untilRank,
          // A gear set's bonus needs this many pieces equipped.
          setPieces: item.type === 'gearSet' ? piecesFor(effect.getFlag('crawlspace', PIECES_FLAG)) : null,
          rules: rulesContext(effect),
        }))
        break
    }
    return context
  }

  async _onRender(context: any, options: any) {
    await super._onRender(context, options)
    bindRulesEditor(this.element, (id) => this.item.effects.get(id), this.isEditable)
    bindAreaEditor(this.element as HTMLElement, this.item, this.isEditable)
    bindRecipeEditor(this, this.element as HTMLElement)
    if (this.isEditable)
      for (const zone of this.element.querySelectorAll('[data-drop-list]')) {
        zone.addEventListener('dragover', (event) => event.preventDefault())
        zone.addEventListener('drop', (event) => this.#onBuildDrop(event, (zone as HTMLElement).dataset.dropList as string))
      }
    // Whom an In area effect works on.
    if (this.isEditable)
      for (const select of (this.element as HTMLElement).querySelectorAll<HTMLSelectElement>('select[data-area-affects]'))
        select.addEventListener('change', (event) => {
          event.stopPropagation()
          const effect = this.item.effects.get((select.closest('[data-effect-id]') as HTMLElement | null)?.dataset.effectId)
          effect?.update(applyUpdate('area', this.item.name, select.value as any))
        })
    if (this.isEditable && this.item.type === 'gearSet') {
      const zone = this.element.querySelector('[data-set-members]')
      zone?.addEventListener('dragover', (event) => event.preventDefault())
      zone?.addEventListener('drop', (event) => this.#onSetMemberDrop(event as DragEvent))
      for (const input of (this.element as HTMLElement).querySelectorAll<HTMLInputElement>('input[data-set-pieces]'))
        input.addEventListener('change', (event) => {
          event.stopPropagation()
          const effect = this.item.effects.get((input.closest('[data-effect-id]') as HTMLElement | null)?.dataset.effectId)
          effect?.setFlag('crawlspace', PIECES_FLAG, piecesFor(input.value))
        })
    }
    if (this.isEditable && this.item.type === 'lootBox' && game.user.isGM) this.#bindLootContents(this.element as HTMLElement)
    if (this.isEditable && this.item.type === 'achievement') this.#bindRewards(this.element as HTMLElement)
    // A spell dropped on a scroll's Spell field, or a skill on a Skill field (or added from the browser), fills it in.
    for (const input of this.isEditable ? (this.element as HTMLElement).querySelectorAll<HTMLInputElement>('input[data-item-drop]') : []) {
      const kind = input.dataset.itemDrop
      input.addEventListener('dragover', (event) => event.preventDefault())
      input.addEventListener('drop', async (event) => {
        const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event as DragEvent)
        if (data?.type !== 'Item') return
        event.preventDefault()
        event.stopPropagation()
        const dropped: any = await fromUuid(data.uuid)
        if (dropped?.type !== kind) return ui.notifications.warn(game.i18n.localize(kind === 'spell' ? 'CRAWLSPACE.Scroll.DropSpell' : 'CRAWLSPACE.Item.DropSkill'))
        await this.item.update({ [input.name]: dropped.name })
      })
    }
    if (this.isEditable)
      for (const zone of this.element.querySelectorAll('[data-link-list]')) {
        const { linkList, index } = (zone as HTMLElement).dataset
        zone.addEventListener('dragover', (event) => event.preventDefault())
        zone.addEventListener('drop', (event) => this.#onLinkDrop(event as DragEvent, linkList as 'benefits' | 'detriments', Number(index)))
      }
  }

  /** The skills a damage effect skill links to, as listed (ticked) on the sheet; unticking one removes it. */
  #effectCandidates: string[] = []

  #damageEffectContext(compendiumSkills: string[]) {
    const source = this.item._source.system.damageEffect ?? {}
    const linked: string[] = source.skills ?? []
    const owned = this.item.actor ? [...this.item.actor.items].filter((other: any) => other.type === 'skill' && other.id !== this.item.id) : []
    const lower = (name: string) => name.trim().toLowerCase()
    const candidates: string[] = []
    for (const name of linked) if (!candidates.some((entry) => lower(entry) === lower(name))) candidates.push(name)
    this.#effectCandidates = candidates
    const settings = damageEffectSettings({ name: this.item.name, addRank: source.addRank, mode: source.mode })
    const damageMode = damageModeOf(source.damageMode)
    const condition = { type: String(source.condition?.type ?? ''), value: String(source.condition?.value ?? '') }
    // A multiplier is written in the Damage section and the Rank upgrades' damage; a condition's trigger beside them.
    const enabled = !!source.enabled
    const multiplies = enabled && damageMode !== 'add'
    const trigger = enabled && !!condition.type
    // What they come to at the item's current Rank, shown in the Damage section's title.
    const rank = Number(this.item.system.rank?.total) || 0
    const atRank = [
      ...(multiplies ? [game.i18n.format(`CRAWLSPACE.DamageEffect.${damageMode === 'multiplyDice' ? 'DiceTimes' : 'TotalTimes'}`, { n: rankNumber(multiplierPart(this.item.system.damage?.tier) ?? this.item.system.damage?.tier, rank, 1) })] : []),
      ...(trigger ? [game.i18n.format('CRAWLSPACE.DamageEffect.Condition.HealthMet', { threshold: rankNumber(tierValue(rank, { base: condition.value, ...source.condition }), rank, 0) })] : []),
      ...(enabled && effectDebuffsAtRank(source.debuffs, rank) ? [game.i18n.format('CRAWLSPACE.DamageEffect.Debuffs', { debuffs: effectDebuffsAtRank(source.debuffs, rank) })] : []),
    ]
    return {
      damageMode,
      damageModes: Object.fromEntries(DAMAGE_MODES.map((mode) => [mode, `CRAWLSPACE.DamageEffect.DamageModes.${mode}`])),
      multiplies,
      trigger,
      condition,
      // The debuffs a hit gives, then what replaces them from Rank 5, 10 and 15.
      debuffRows: ['value', 'rank5', 'rank10', 'rank15'].map((key) => ({
        key,
        value: source.debuffs?.[key] ?? '',
        label: key === 'value' ? game.i18n.localize('CRAWLSPACE.DamageEffect.DebuffsPlaceholder') : game.i18n.format('CRAWLSPACE.Effect.AtRank', { rank: key.slice(4) }),
      })),
      conditions: Object.fromEntries([['', 'CRAWLSPACE.DamageEffect.Conditions.none'], ...CONDITION_TYPES.map((type) => [type, `CRAWLSPACE.DamageEffect.Conditions.${type}`])]),
      atRank: atRank.length ? game.i18n.format('CRAWLSPACE.DamageEffect.AtRank', { rank, values: atRank.join(', ') }) : '',
      enabled,
      links: candidates.map((name, index) => ({ index, name, checked: linked.some((entry) => lower(entry) === lower(name)) })),
      suggestions: [...new Set([...owned.map((other: any) => other.name), ...compendiumSkills])].sort(),
      addRank: settings.addRank,
      mode: settings.mode,
      modes: { normal: 'CRAWLSPACE.Roll.Mode.normal', advantage: 'CRAWLSPACE.Roll.Mode.advantage', disadvantage: 'CRAWLSPACE.Roll.Mode.disadvantage' },
    }
  }

  /** Damage types come from a multi-select; older sheets sent them as comma-separated text. */
  _processFormData(event: any, form: any, formData: any) {
    const data = super._processFormData(event, form, formData)
    // A damage effect skill's links: the ticked candidates, plus one typed in.
    if ('damageEffectLink' in data || 'damageEffectAdd' in data) {
      const ticked = Object.entries(data.damageEffectLink ?? {})
        .filter(([, on]) => on)
        .map(([index]) => this.#effectCandidates[Number(index)])
        .filter(Boolean)
      const added = String(data.damageEffectAdd ?? '').trim()
      const skills = [...ticked, ...(added && !ticked.some((name) => name.toLowerCase() === added.toLowerCase()) ? [added] : [])]
      foundry.utils.setProperty(data, 'system.damageEffect.skills', skills)
      delete data.damageEffectLink
      delete data.damageEffectAdd
    }
    // Comma lists typed on the sheet: tags, a table's upgrades, a material's crafting categories.
    const list = (value: unknown) => String(value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean)
    if ('physicalTags' in data) {
      foundry.utils.setProperty(data, 'system.tags', list(data.physicalTags))
      delete data.physicalTags
    }
    if ('upgradesText' in data) {
      foundry.utils.setProperty(data, 'system.upgrades', list(data.upgradesText))
      delete data.upgradesText
    }
    const types = data.system?.damage?.typesText
    if (typeof types === 'string') {
      data.system.damage.types = types.split(',').map((type: string) => type.trim()).filter(Boolean)
      delete data.system.damage.typesText
    }
    for (const key of ROW_LISTS) {
      const list = data.system?.[key]
      if (list && !Array.isArray(list)) {
        const current = this.item.system.toObject()[key]
        for (const [index, changes] of Object.entries(list))
          current[Number(index)] = changes && typeof changes === 'object' ? { ...(current[Number(index)] ?? {}), ...(changes as object) } : changes
        data.system[key] = current
      }
    }
    return data
  }

  /**
   * A loot box's sealed contents, edited in place: counts and Gold save on their own (not with the rest of the form),
   * and items dropped on the list are sealed in with the count they carry.
   */
  #bindLootContents(root: HTMLElement) {
    const zone = root.querySelector<HTMLElement>('[data-loot-drop]')
    if (!zone) return
    zone.addEventListener('dragover', (event) => event.preventDefault())
    zone.addEventListener('drop', (event) => this.#onLootDrop(event as DragEvent))
    for (const input of zone.querySelectorAll<HTMLInputElement>('input[data-loot-quantity]'))
      input.addEventListener('change', (event) => {
        event.stopPropagation()
        const index = Number(input.closest<HTMLElement>('[data-loot-index]')?.dataset.lootIndex)
        const loot = this.#lootSource()
        if (!loot.items[index]) return
        // A number or a roll formula ("1d4", "2d6+1"), rolled when the box is opened. Anything else is refused.
        const quantity = enteredQuantity(input.value, (formula) => Roll.validate(formula))
        if (quantity === null) {
          ui.notifications.warn(game.i18n.format('CRAWLSPACE.Loot.BadQuantity', { value: input.value }))
          return this.render()
        }
        loot.items[index].quantity = quantity
        this.#saveLoot(loot)
      })
    zone.querySelector<HTMLInputElement>('input[data-loot-gold]')?.addEventListener('change', (event) => {
      event.stopPropagation()
      const loot = this.#lootSource()
      loot.gold = Math.max(0, Math.floor(Number((event.currentTarget as HTMLInputElement).value)) || 0)
      this.#saveLoot(loot)
    })
  }

  /**
   * A copy of the box's sealed contents to edit. A box with none yet starts an empty prepared box for its tier and
   * type, the shape the Awards window's prepared boxes read.
   */
  #lootSource() {
    const system = this.item.system
    const loot = foundry.utils.deepClone(this.item._source.system.loot ?? {})
    const tier = lootTiers.find((known) => known.toLowerCase() === String(loot.tier ?? system.tier).toLowerCase()) ?? 'Bronze'
    const type = lootTypes.find((known) => known.toLowerCase() === String(loot.type ?? system.boxType).toLowerCase()) ?? 'Adventurer'
    return { ...loot, tier, type, floor: Math.max(1, Math.floor(Number(loot.floor)) || 1), gold: Math.max(0, Math.floor(Number(loot.gold) || 0)), items: Array.isArray(loot.items) ? loot.items : [] }
  }

  /** Nothing left (no items, no Gold) means nothing prepared: the box rolls its contents when opened. */
  #saveLoot(loot: any) {
    return this.item.update({ 'system.loot': loot.items.length || loot.gold ? loot : null })
  }

  async #onLootDrop(event: DragEvent) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    if (data?.type !== 'Item') return
    event.preventDefault()
    event.stopPropagation()
    const dropped: any = await fromUuid(data.uuid)
    if (!dropped || dropped.uuid === this.item.uuid) return
    if (!fitsInBox(dropped.type)) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Loot.WrongDrop'))
    // A blank scroll ("Spell Scroll (Standard)") gets its spell and Rank picked first.
    let source = dropped
    if (isEmptyScroll(dropped)) {
      const picked = await pickScrollSpell(dropped)
      if (!picked) return
      const data = foundry.utils.mergeObject(dropped.toObject(), pickedSpellUpdate(dropped, picked))
      if (data.flags?.crawlspace) delete data.flags.crawlspace.data
      source = new CONFIG.Item.documentClass(data)
    }
    const loot = this.#lootSource()
    const entry: any = inventoryFromFoundry(source)
    const quantity = Math.max(1, Math.floor(Number(dropped.system?.quantity)) || 1)
    // The same item again adds to its count rather than listing it twice.
    const same = loot.items.find((item: any) => item.name === entry.name && !!item.foundry === !!entry.foundry)
    if (same) same.quantity = addedQuantity(same.quantity, quantity)
    else loot.items.push({ ...entry, quantity: String(quantity) })
    await this.#saveLoot(loot)
  }

  static async #onRemoveLootItem(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    const index = Number(target.closest<HTMLElement>('[data-loot-index]')?.dataset.lootIndex)
    const loot = this.#lootSource()
    if (!Number.isInteger(index) || !loot.items[index]) return
    loot.items.splice(index, 1)
    await this.#saveLoot(loot)
  }

  /**
   * An achievement's linked rewards: items and loot boxes dropped on its Reward, Contains or Rewards boxes are linked
   * (dropping one already linked adds to its count), and a crawler who receives the achievement receives them.
   */
  #bindRewards(root: HTMLElement) {
    for (const zone of root.querySelectorAll<HTMLElement>('[data-reward-drop]')) {
      zone.addEventListener('dragover', (event) => event.preventDefault())
      zone.addEventListener('drop', (event) => this.#onRewardDrop(event as DragEvent))
    }
    for (const input of root.querySelectorAll<HTMLInputElement>('input[data-reward-quantity]'))
      input.addEventListener('change', (event) => {
        event.stopPropagation()
        const index = Number(input.closest<HTMLElement>('[data-reward-index]')?.dataset.rewardIndex)
        const rewards = this.item.system.toObject().rewards
        if (!rewards[index]) return
        rewards[index].quantity = Math.max(1, Math.floor(Number(input.value)) || 1)
        this.item.update({ 'system.rewards': rewards })
      })
  }

  async #onRewardDrop(event: DragEvent) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    if (data?.type !== 'Item') return
    event.preventDefault()
    event.stopPropagation()
    const dropped: any = await fromUuid(data.uuid)
    if (!dropped || dropped.uuid === this.item.uuid) return
    if (!REWARD_TYPES.includes(dropped.type)) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Achievement.WrongReward'))
    // An item on an actor would vanish with it: link where it came from when it has a source.
    const uuid = dropped.parent ? (dropped._stats?.compendiumSource ?? dropped.uuid) : dropped.uuid
    const rewards = this.item.system.toObject().rewards
    const quantity = Math.max(1, Math.floor(Number(dropped.system?.quantity)) || 1)
    const same = rewards.find((reward: any) => reward.uuid === uuid)
    if (same) same.quantity += quantity
    else rewards.push({ uuid, name: dropped.name, img: dropped.img, quantity })
    await this.item.update({ 'system.rewards': rewards })
  }

  static async #onRemoveReward(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    const index = Number(target.closest<HTMLElement>('[data-reward-index]')?.dataset.rewardIndex)
    const rewards = this.item.system.toObject().rewards
    if (!Number.isInteger(index) || !rewards[index]) return
    rewards.splice(index, 1)
    await this.item.update({ 'system.rewards': rewards })
  }

  /** An item dropped on a gear set becomes one of its pieces. */
  async #onSetMemberDrop(event: DragEvent) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    if (data?.type !== 'Item') return
    event.preventDefault()
    event.stopPropagation()
    const dropped: any = await fromUuid(data.uuid)
    if (!dropped || !PHYSICAL.includes(dropped.type)) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.GearSet.WrongDrop'))
    const members = this.item.system.toObject().members
    const next = addMember(members, { name: dropped.name, uuid: dropped.uuid, img: dropped.img })
    if (next === members) return ui.notifications.info(game.i18n.format('CRAWLSPACE.Build.AlreadyListed', { name: dropped.name }))
    await this.item.update({ 'system.members': next })
  }

  static async #onRemoveSetMember(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    const index = Number(target.closest<HTMLElement>('[data-member-index]')?.dataset.memberIndex)
    const members = this.item.system.toObject().members
    if (!Number.isInteger(index) || !members[index]) return
    members.splice(index, 1)
    await this.item.update({ 'system.members': members })
  }

  static async #onCreateEffect(this: CrawlItemSheet) {
    await this.item.createEmbeddedDocuments('ActiveEffect', [{ name: this.item.name, img: this.item.img, transfer: true }])
  }
  static #effect(sheet: CrawlItemSheet, target: HTMLElement) {
    return sheet.item.effects.get(target.closest<HTMLElement>('[data-effect-id]')?.dataset.effectId)
  }
  static async #onEditEffect(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    return CrawlItemSheet.#effect(this, target)?.sheet.render(true)
  }
  static async #onDeleteEffect(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    return CrawlItemSheet.#effect(this, target)?.deleteDialog()
  }
  static async #onToggleEffect(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    const effect = CrawlItemSheet.#effect(this, target)
    if (effect) await effect.update({ disabled: !effect.disabled })
  }
  static async #onToggleTransfer(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    const effect = CrawlItemSheet.#effect(this, target)
    if (!effect) return
    // On self → on target → in area → on self.
    await effect.update(applyUpdate(nextApplyState({ transfer: effect.transfer, affects: zoneAffects(effect, this.item.name) }), this.item.name))
  }
  /** Everything the Build tab shows: the point budget, rule checks and each build list. */
  async #buildContext() {
    const item = this.item
    const source = item._source.system
    const build = itemBuild(item)
    const rows = await databaseRows()
    const link = (entry: any, type: string) =>
      entry.uuid || rows.find((row) => rowKey(row) === entry.ref && row.content_type === type)?.uuid || ''
    const localize = (key: string) => game.i18n.localize(`CRAWLSPACE.Build.${key}`)
    const training = (spell: boolean) =>
      Object.fromEntries(
        (spell ? ['standard', 'passive'] : ['standard', 'passive', 'unusual', 'unusualPassive']).map((key) => [
          key,
          `CRAWLSPACE.Build.Training.${key}`,
        ]),
      )
    const rankList = (key: string, type: 'skill' | 'spell', penalty = false) => ({
      key,
      type,
      penalty,
      label: localize(`List.${key}`),
      hint: localize(`Hint.${key}`),
      empty: localize(type === 'spell' ? 'DropSpell' : 'DropSkill'),
      nameLabel: game.i18n.localize(`TYPES.Item.${type}`),
      browseTab: type === 'spell' ? 'spells' : 'skills',
      trainingChoices: training(type === 'spell'),
      entries: (source[key] ?? []).map((entry: any, index: number) => ({ ...entry, index, link: link(entry, type) })),
    })
    const groups = (templates: typeof benefitTemplates, tiers: readonly { value: string; label: string }[]) =>
      tiers.map((tier) => ({ label: tier.label, options: templates.filter((preset) => preset.tier === tier.value) }))
    const tierChoices = (tiers: readonly { value: string; label: string }[]) =>
      Object.fromEntries(tiers.map((tier) => [tier.value, tier.label]))
    const entries = (key: string) => (source[key] ?? []).map((entry: any, index: number) => ({ ...entry, index }))
    const linkIcons: Record<LinkKind, string> = {
      skill: 'fa-solid fa-book',
      spell: 'fa-solid fa-wand-sparkles',
      item: 'fa-solid fa-suitcase',
      effect: 'fa-solid fa-person-rays',
      actor: 'fa-solid fa-paw',
      damage: 'fa-solid fa-burst',
    }
    /** A benefit or detriment row, with what it can link and what its links do. */
    const linkedEntries = (key: 'benefits' | 'detriments') =>
      entries(key).map((entry: any) => {
        const spec = linkSpec(key, entry.templateId)
        const kinds = (spec?.accepts ?? []).filter((kind) => kind !== 'damage')
        const kindNames = kinds.map((kind) => game.i18n.localize(`CRAWLSPACE.Build.LinkKind.${kind}`))
        return {
          ...entry,
          canLink: !!spec?.accepts.length,
          acceptsDamage: !!spec?.accepts.includes('damage'),
          links: (entry.links ?? []).map((link: BuildLink, index: number) => ({
            ...link,
            index,
            uuid: link.uuid || rows.find((row) => rowKey(row) === link.ref)?.uuid || '',
            icon: linkIcons[link.kind] ?? 'fa-solid fa-link',
          })),
          dropHint: kindNames.length
            ? game.i18n.format(spec?.multiple ? 'CRAWLSPACE.Build.DropMany' : 'CRAWLSPACE.Build.DropOne', { kinds: kindNames.join(', ') })
            : '',
          mechanicHint: spec?.mechanic ? localize(`Mechanic.${spec.mechanic}`) : '',
          browseTab: LINK_BROWSE_TABS[kinds[0] as string] ?? '',
        }
      })
    const typeChoices = (templates: typeof benefitTemplates, tiers: readonly { value: string; label: string }[]) =>
      tiers.flatMap((tier) => templates.filter((preset) => preset.tier === tier.value).map((preset) => ({ value: preset.id, label: preset.name, group: tier.label })))
    return {
      build: { ...build, isClass: item.type === 'class', over: build.remaining < 0, capped: build.earned > 5 },
      statRows: Object.values(STATS).map((stat) => ({
        key: stat.code.toLowerCase(),
        label: stat.code,
        value: source.statBonuses?.[stat.code.toLowerCase()] ?? 0,
      })),
      rankLists: [rankList('skillBonuses', 'skill'), rankList('spellBonuses', 'spell')],
      entryLists: [
        {
          key: 'benefits',
          label: localize('List.benefits'),
          hint: localize('Hint.benefits'),
          templateLabel: localize('BenefitTemplate'),
          addLabel: localize('AddBenefit'),
          tierLabel: localize('PointCost'),
          groups: groups(benefitTemplates, benefitTiers),
          tierChoices: tierChoices(benefitTiers),
          entries: linkedEntries('benefits'),
          typeChoices: typeChoices(benefitTemplates, benefitTiers),
          unlisted: localize('Unlisted'),
        },
        {
          key: 'detriments',
          isDetriments: true,
          label: localize('List.detriments'),
          hint: localize('Hint.detriments'),
          templateLabel: localize('DetrimentTemplate'),
          addLabel: localize('AddDetriment'),
          tierLabel: localize('PointsEarned'),
          groups: groups(detrimentTemplates, detrimentTiers),
          tierChoices: tierChoices(detrimentTiers),
          entries: linkedEntries('detriments'),
          typeChoices: typeChoices(detrimentTemplates, detrimentTiers),
          unlisted: localize('Unlisted'),
          skillPenalties: rankList('skillDetriments', 'skill', true),
          statPenalties: entries('statSkillDetriments'),
        },
      ],
    }
  }

  static async #onAddBuildRow(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    const key = target.dataset.list as string
    const list = this.item.system.toObject()[key]
    if (!Array.isArray(list)) return
    if (key === 'benefits' || key === 'detriments') {
      const choice = (this.element.querySelector(`select[data-template-for="${key}"]`) as HTMLSelectElement | null)?.value
      const preset = (key === 'benefits' ? benefitTemplates : detrimentTemplates).find((entry) => entry.id === choice)
      if (!preset) return
      const { id: _id, ...entry } = createBuildEntry(preset)
      list.push({ ...entry, links: foundry.utils.deepClone(linkSpec(key, preset.id)?.preset ?? []) })
    } else list.push(NEW_ROWS[key]?.() ?? {})
    await this.item.update({ [`system.${key}`]: list })
  }

  /** Add a link to a benefit or detriment; an entry that takes one link swaps it. */
  async #addBuildLink(key: 'benefits' | 'detriments', index: number, link: BuildLink) {
    const list = this.item.system.toObject()[key]
    const entry = list[index]
    if (!entry) return
    const spec = linkSpec(key, entry.templateId)
    if (!spec?.accepts.includes(link.kind)) {
      const kinds = (spec?.accepts ?? []).map((kind) => game.i18n.localize(`CRAWLSPACE.Build.LinkKind.${kind}`)).join(', ')
      return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Build.WrongLink', { name: entry.name, kinds: kinds || '—' }))
    }
    const links: BuildLink[] = entry.links ?? []
    const same = (other: BuildLink) => (link.uuid && other.uuid === link.uuid) || (other.kind === link.kind && other.name.toLowerCase() === link.name.toLowerCase())
    if (links.some(same)) return ui.notifications.info(game.i18n.format('CRAWLSPACE.Build.AlreadyListed', { name: link.name }))
    entry.links = spec.multiple ? [...links, link] : [link]
    await this.item.update({ [`system.${key}`]: list })
  }

  /** Dropping an item, buff/condition or actor on a benefit or detriment links it. */
  async #onLinkDrop(event: DragEvent, key: 'benefits' | 'detriments', index: number) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    if (!['Item', 'ActiveEffect', 'Actor'].includes(data?.type)) return
    event.preventDefault()
    event.stopPropagation()
    const dropped: any = await fromUuid(data.uuid)
    if (!dropped) return
    const kind: LinkKind =
      data.type === 'ActiveEffect' ? 'effect' : data.type === 'Actor' ? 'actor' : dropped.type === 'skill' || dropped.type === 'spell' ? dropped.type : 'item'
    return this.#addBuildLink(key, index, { kind, name: dropped.name, uuid: dropped.uuid, ref: String(dropped.flags?.crawlspace?.sourceId ?? '') })
  }

  static async #onAddDamageLink(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    const { list, index } = target.dataset
    const type = (this.element.querySelector(`select[data-damage-for="${list}.${index}"]`) as HTMLSelectElement | null)?.value
    if (type) return this.#addBuildLink(list as 'benefits' | 'detriments', Number(index), { kind: 'damage', name: type, uuid: '', ref: '' })
  }

  static async #onRemoveBuildLink(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    const key = target.dataset.list as string
    const list = this.item.system.toObject()[key]
    const entry = list?.[Number(target.dataset.index)]
    if (!entry?.links) return
    entry.links.splice(Number(target.dataset.link), 1)
    await this.item.update({ [`system.${key}`]: list })
  }

  static async #onDeleteBuildRow(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    const key = target.dataset.list as string
    const list = this.item.system.toObject()[key]
    if (!Array.isArray(list)) return
    list.splice(Number(target.dataset.index), 1)
    await this.item.update({ [`system.${key}`]: list })
  }

  /** Dropping a skill or spell item on a build list links it there. */
  async #onBuildDrop(event: DragEvent, key: string) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    if (data?.type !== 'Item') return
    event.preventDefault()
    event.stopPropagation()
    const dropped: any = await fromUuid(data.uuid)
    const wanted = key === 'spellBonuses' ? 'spell' : 'skill'
    if (!dropped || dropped.type !== wanted)
      return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Build.WrongDrop', { type: game.i18n.localize(`TYPES.Item.${wanted}`) }))
    const list = this.item.system.toObject()[key]
    if (list.some((entry: any) => entry.uuid === dropped.uuid || entry.name.toLowerCase() === dropped.name.toLowerCase()))
      return ui.notifications.info(game.i18n.format('CRAWLSPACE.Build.AlreadyListed', { name: dropped.name }))
    const passive = /passive/i.test(String(dropped.system?.checkType ?? ''))
    const ref = String(dropped.flags?.crawlspace?.sourceId ?? '')
    list.push({
      ...NEW_ROWS[key](),
      name: dropped.name,
      uuid: dropped.uuid,
      ref,
      ...(key !== 'skillDetriments' && passive ? { training: 'passive' } : {}),
      ...(key === 'skillDetriments' ? { currentRank: dropped.system?.rank?.value ?? null } : {}),
    })
    await this.item.update({ [`system.${key}`]: list })
  }

  static #onSuggestPrice(this: CrawlItemSheet) {
    return suggestOnSheet(this.item)
  }

  static async #onCopyId(this: CrawlItemSheet, _event: PointerEvent, target: HTMLElement) {
    game.clipboard.copyPlainText(target.dataset.value ?? '')
    ui.notifications.info(game.i18n.format('CRAWLSPACE.Ids.Copied', { value: target.dataset.value }))
  }

  static #onPrepareLoot(this: CrawlItemSheet) {
    return prepareLootBox(this.item)
  }

  static #onOpenBox(this: CrawlItemSheet) {
    return this.item.use()
  }
}
