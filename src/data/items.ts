import { rankCap } from '../effects/rank-cap'
import { rankBenefitCap } from '../rules/crb-rules'
import { followerRank, ranksFollowFloor } from '../rules/pets'
import { GEAR_SLOTS } from '../config'
import { rankDie, splitRankDice } from '../rules/core'
import { damageTypesAtRank, rangeAt, stepsToTiers, tierValue } from '../rules/rank-values.ts'
import { healingFormulaAtRank, migrateHealingBlock } from '../rules/healing-block.ts'
import { normalizeCheckType } from '../rules/opposed.ts'
import { parseAiFavor } from '../rules/ai-favor.ts'

const f = () => foundry.data.fields
const text = (initial = '') => new (f().StringField)({ required: true, blank: true, initial })
const html = () => new (f().HTMLField)({ required: true, blank: true })
const integer = (initial = 0, options: Record<string, unknown> = {}) =>
  new (f().NumberField)({ required: true, nullable: false, integer: true, initial, ...options })
const optionalNumber = () => new (f().NumberField)({ required: false, nullable: true, integer: true, initial: null })
const stringList = () => new (f().ArrayField)(new (f().StringField)({ blank: false }))

/** Where an entry came from in CrawlSpace (game or homebrew database), for re-imports and links. */
const sourceSchema = () =>
  new (f().SchemaField)({
    database: text(),
    id: optionalNumber(),
    book: text(),
    pages: text(),
  })

const common = () => ({ description: html(), notes: text(), source: sourceSchema() })

const damageSchema = () =>
  new (f().SchemaField)({
    formula: text(),
    types: stringList(),
    armorPiercing: new (f().BooleanField)(),
    magic: new (f().BooleanField)(),
    /** Hits an area (areaDamageHalf halves it for some targets). */
    area: new (f().BooleanField)(),
    /** Skills and spells: the formula and its Rank upgrades restore health slots instead (rules/healing-block.ts). */
    healing: new (f().BooleanField)(),
  })

/**
 * A heal's slots, with formulas that replace it from Rank 5, 10 and 15 (healing.ts). Heals now use the Damage/Healing
 * block; this stays for an attack that also heals its caster (Drain Life).
 */
const healingSchema = () =>
  new (f().SchemaField)({
    formula: text(),
    rank5: text(),
    rank10: text(),
    rank15: text(),
  })

/** RANK and RANK_DIE filled in for one Rank; floor and stat tokens wait for the roll. */
export const withRank = (formula: string, rank: number) =>
  String(formula ?? '')
    .replace(/\bRANK_DIE\b/gi, `(${rankDie(rank)})`)
    .replace(/\bRANK\b/gi, String(rank))

/** Shared by skills and spells: ranks, rank upgrades and their damage formulas. */
const rankedSchema = () => {
  const fields = f()
  return {
    ...common(),
    stat: text('DEX'),
    rank: new fields.SchemaField({
      value: integer(0, { min: 0 }),
      override: optionalNumber(),
      modOverride: optionalNumber(),
    }),
    checkType: text('Unopposed'),
    cooldown: text(),
    /** How far it reaches ("60 ft", "Touch"); Rank upgrades can replace it and Range rules lengthen it (`rangeAtRank`). */
    range: text(),
    marked: new fields.BooleanField(),
    isAttack: new fields.BooleanField(),
    isUnarmed: new fields.BooleanField(),
    /** Which actions table a hotlisted spell (or skill) shows in; blank: both when its text mentions Interrupt. */
    actionKind: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', 'action', 'interrupt', 'both'] }),
    damage: damageSchema(),
    healing: healingSchema(),
    upgrades: new fields.SchemaField({
      rank5: text(),
      rank10: text(),
      rank15: text(),
      rank5Damage: text(),
      rank10Damage: text(),
      rank15Damage: text(),
      /**
       * Damage types that replace the item's from Rank 5, 10 and 15 (Magic Missile: Force, then Force and Fire from
       * Rank 10). Empty keeps the types of the tier below. Several types split the damage between them.
       */
      rank5DamageTypes: stringList(),
      rank10DamageTypes: stringList(),
      rank15DamageTypes: stringList(),
      /** Cooldowns that replace the item's from Rank 5, 10 and 15 (a cooldown that shortens as the Rank rises). */
      rank5Cooldown: text(),
      rank10Cooldown: text(),
      rank15Cooldown: text(),
      /** Ranges that replace the item's from Rank 5, 10 and 15 (blank keeps the one before). */
      rank5Range: text(),
      rank10Range: text(),
      rank15Range: text(),
    }),
    /** Area templates by Rank tier (abilityTemplates.ts); empty uses the published ones for the name. */
    areas: new fields.ObjectField(),
    /**
     * AI Favor earned by using it in most of a combat's rounds (rules/ai-favor.ts); `noDamageEffect`: only uses
     * without a Damage Effect count ("only if no Damage Effect is used").
     */
    aiFavor: new fields.SchemaField({
      value: integer(0, { min: 0 }),
      noDamageEffect: new fields.BooleanField(),
    }),
  }
}

/** Skills and spells from before the AI Favor field read their rating from their text (whole sources only). */
function migrateAiFavor(source: any) {
  if (!source || typeof source !== 'object' || 'aiFavor' in source || !('rank' in source) || !('notes' in source)) return
  const rating = parseAiFavor(source.notes, source.description)
  if (rating.value) source.aiFavor = rating
}

/** Effective rank and damage at that rank; the actor's rank bonuses come from ActiveEffects. */
/** A plain "Opposed" check names the stat its text opposes (Cha-Opposed), so it rolls against that Difficulty. */
function migrateCheckType(source: any) {
  if (typeof source?.checkType === 'string' && /opposed/i.test(source.checkType)) source.checkType = normalizeCheckType(source.checkType, source.description)
}

function prepareRanked(model: any, kind: 'skill' | 'spell') {
  const actor = model.parent?.actor
  const name = String(model.parent?.name ?? '').trim().toLowerCase()
  const bonuses = actor?.system?.bonuses
  const baseBonus = Number(bonuses?.[kind === 'skill' ? 'baseSkillRanks' : 'baseSpellRanks']?.[name]) || 0
  const bonus = Number(bonuses?.[kind === 'skill' ? 'skillRanks' : 'spellRanks']?.[name]) || 0
  model.rank.cap = rankCap(actor, model.parent?.name ?? '')
  model.rank.base = Math.floor(Math.min(model.rank.cap, model.rank.value + baseBonus))
  // Rank 16+ is kept but works only from the Sixth Floor (rules/crb-rules.ts rankBenefitCap).
  const benefitCap = actor?.type === 'crawler' ? rankBenefitCap(model.rank.cap, actor.system?.details?.floor) : model.rank.cap
  model.rank.total = Math.max(0, Math.floor(Math.min(benefitCap, model.rank.override ?? model.rank.base + bonus)))
  model.rank.dormant = Math.max(0, Math.floor(Math.min(model.rank.cap, model.rank.base + bonus)) - model.rank.total)
  // Pets, mounts and minions don't track Ranks: theirs are the floor number, raised by nothing else (an override still wins).
  if (ranksFollowFloor(actor)) {
    model.rank.base = followerRank(actor.system?.floor)
    model.rank.total = followerRank(actor.system?.floor, model.rank.override)
    model.rank.followsFloor = true
  }
  model.rank.mod = Math.floor(model.rank.modOverride ?? (actor?.system?.statMod?.(model.stat) ?? 0))
  const rank = model.rank.total
  const up = model.upgrades ?? {}
  const upgraded = tierValue(rank, { base: model.damage.formula, rank5: up.rank5Damage, rank10: up.rank10Damage, rank15: up.rank15Damage })
  // The formula as written for this Rank tier (a multiplying damage effect reads its multiplier from it).
  model.damage.tier = upgraded
  model.damage.atRank = withRank(upgraded, rank)
  const split = splitRankDice(upgraded, rank)
  model.damage.baseAtRank = withRank(split.base, rank)
  model.damage.rankDice = split.dice
  // The damage types at this Rank: the highest Rank upgrade reached that names any, else the item's own. Rolls,
  // cards and resistances read `damage.types`, so the prepared value is the one for this Rank (the sheet edits the source).
  model.damage.baseTypes = model.damage.types
  model.damage.types = damageTypesAtRank(model.damage.types, up, rank)
  // From the source: the owning actor prepares the item a second time, after the block below has cleared the damage.
  model.healing.atRank = withRank(healingFormulaAtRank(model._source ?? model, rank).trim(), rank)
  // A healing block is no damage: rolls, attack rows and summaries see none.
  if (model.damage.healing) Object.assign(model.damage, { formula: '', tier: '', atRank: '', baseAtRank: '', rankDice: '' })
  model.checkBonus = rank + model.rank.mod
  // The cooldown at this Rank: a Rank upgrade's, else the item's.
  model.cooldownAtRank = tierValue(rank, { base: model.cooldown, rank5: up.rank5Cooldown, rank10: up.rank10Cooldown, rank15: up.rank15Cooldown })
  // The range at this Rank (a Rank upgrade's, else the item's), lengthened by the actor's Range rules for it.
  model.rangeAtRank = rangeAt(model, rank, bonuses?.range, name)
  // An Attack check is an attack, flagged or not (compendium attack spells and skills often aren't), so its rolls
  // carry damage and hotlisted attack spells join the Attacks table.
  if (String(model.checkType ?? '').trim().toLowerCase() === 'attack') model.isAttack = true
}

export class SkillData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...rankedSchema(),
      /**
       * A damage effect skill (damageEffectSkills.ts): an optional toggle on attacks made with the skills it names,
       * adding its damage at its Rank, and its Rank to the attack roll or a roll mode. Null/blank use the defaults
       * (Aiming: its Rank, keep lower). `damageMode` says how it changes the damage (rules/damage-effects.ts): add its
       * damage (blank), or multiply the base dice (Powerful Strike) or the total (Choke Out); a multiplier is written
       * in the skill's damage formula and its Rank upgrades' damage. A `condition` (the target's health at or below
       * `value`%, replaced from Rank 5, 10 and 15 by `rank5`… like the upgrades) ticks it on its own when met and makes
       * it unavailable when not.
       */
      damageEffect: new fields.SchemaField({
        enabled: new fields.BooleanField(),
        skills: stringList(),
        addRank: new fields.BooleanField({ required: false, nullable: true, initial: null }),
        mode: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', 'normal', 'advantage', 'disadvantage'] }),
        damageMode: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', 'add', 'multiplyDice', 'multiplyTotal'] }),
        condition: new fields.SchemaField({
          type: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', 'targetHealthAtMost'] }),
          value: text(),
          rank5: text(),
          rank10: text(),
          rank15: text(),
        }),
        /**
         * Debuffs a hit with it ticked gives the target ("Woozy", "Woozy and The Taint"), each replaced from Rank 5, 10
         * and 15 by `rank5`… like the upgrades (blank keeps the tier below). The attack card offers them as buttons.
         */
        debuffs: new fields.SchemaField({
          value: text(),
          rank5: text(),
          rank10: text(),
          rank15: text(),
        }),
      }),
    }
  }
  /**
   * 0.9.8.43 kept a multiplier and threshold apart, as step text ("1: 2, 10: 4"): the multiplier moves into the damage
   * formula and its Rank upgrades, the threshold into the condition's Rank tiers.
   */
  static migrateData(source: any) {
    const effect = source?.damageEffect
    if (effect && 'multiplier' in effect) {
      const multiplier = String(effect.multiplier ?? '').trim()
      if (multiplier && ['multiplyDice', 'multiplyTotal'].includes(effect.damageMode)) {
        const tiers = stepsToTiers(multiplier) ?? { base: multiplier, rank5: '', rank10: '', rank15: '' }
        source.damage = { ...(source.damage ?? {}), formula: tiers.base }
        source.upgrades = { ...(source.upgrades ?? {}), rank5Damage: tiers.rank5, rank10Damage: tiers.rank10, rank15Damage: tiers.rank15 }
      }
      delete effect.multiplier
    }
    const steps = stepsToTiers(effect?.condition?.value)
    if (steps) effect.condition = { ...effect.condition, value: steps.base, rank5: steps.rank5, rank10: steps.rank10, rank15: steps.rank15 }
    migrateHealingBlock(source)
    migrateCheckType(source)
    migrateAiFavor(source)
    return super.migrateData(source)
  }
  prepareDerivedData() {
    prepareRanked(this, 'skill')
  }
  /** Re-run by the owning actor once its ActiveEffects (rank bonuses) have applied. */
  prepareActorData() {
    prepareRanked(this, 'skill')
  }
}

export class SpellData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...rankedSchema(),
      stat: text('INT'),
      mana: text(),
      duration: text(),
      cooldownUntil: optionalNumber(),
      killingBlowStacking: new fields.BooleanField(),
      killingBlowStacks: integer(0, { min: 0 }),
      killingBlowAt: optionalNumber(),
      killingBlowGameClock: optionalNumber(),
      killingBlowFloor: text(),
      usage: new fields.StringField({ required: true, initial: 'learned', choices: ['learned', 'inherent', 'scroll', 'tome'] }),
      /**
       * Other ways to cast it for more or less Mana (rules/cast-options.ts): each option's cost, the Rank it opens at,
       * and what it does instead: a change to the damage or healing ("−4", "+RANK_DIE") or a formula of its own, and
       * damage types. The caster picks one on a chat card or in a popup (the spellCastOptions setting).
       */
      castOptions: new fields.ArrayField(
        new fields.SchemaField({
          label: text(),
          mana: text(),
          minRank: integer(0, { min: 0 }),
          damage: text(),
          types: stringList(),
          healing: text(),
          details: text(),
        }),
      ),
    }
  }
  /** A heal's own healing formulas move into the Damage/Healing block. */
  static migrateData(source: any) {
    migrateHealingBlock(source)
    migrateCheckType(source)
    migrateAiFavor(source)
    return super.migrateData(source)
  }
  prepareActorData() {
    prepareRanked(this, 'spell')
  }
  prepareDerivedData() {
    prepareRanked(this, 'spell')
    const cost = Number(String(this.mana).replace(/[^\d.-]/g, ''))
    this.manaCost = Number.isFinite(cost) ? Math.floor(cost) : 0
  }
}

/** Fields every physical item has. */
const physical = () => {
  const fields = f()
  return {
    ...common(),
    quantity: integer(1, { min: 0 }),
    equipped: new fields.BooleanField(),
    /** Broken gear: a broken shield can't Shield Block. The Repair skill (or the sheet) mends it. */
    broken: new fields.BooleanField(),
    tags: stringList(),
    /** Crafting reads it for the GM-approval rule (rules/crafting.ts RARITIES); blank is unrated. */
    rarity: text(),
    /** Gold value of one unit (homebrew). Only the GM sees it unless shown to players (rules/item-value.ts). */
    goldValue: integer(0, { min: 0 }),
  }
}

/**
 * On-use abilities of a weapon or equipment (actors/gear-abilities.ts): while it is equipped, each is listed in the
 * Actions or Interrupt Actions table, with its cooldown. Using one posts it and can put one of the item's effects
 * on the user or their targets.
 */
const gearAbilities = () => {
  const fields = f()
  return new fields.ArrayField(
    new fields.SchemaField({
      id: text(),
      name: text(),
      kind: new fields.StringField({ required: true, initial: 'action', choices: ['action', 'interrupt', 'both'] }),
      cooldown: text(),
      effectId: text(),
      target: new fields.StringField({ required: true, initial: 'self', choices: ['self', 'targets'] }),
      description: text(),
    }),
  )
}

export class WeaponData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...physical(),
      weaponType: new fields.StringField({ required: true, initial: 'melee', choices: ['melee', 'ranged', 'thrown', 'ammunition', 'other'] }),
      hands: text(),
      twoHanded: new fields.BooleanField(),
      /** The hand it is held in while equipped (rules/hands.ts). */
      hand: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', 'main', 'off'] }),
      /** Name of the skill used to attack with this weapon. */
      skill: text(),
      /** The kind of ammunition it takes ("Arrow"): blank takes none (rules/ammunition.ts). */
      ammunition: text(),
      /** The id of the owner's ammunition item it has loaded (picked on the Actions tab). */
      loadedAmmo: text(),
      damage: damageSchema(),
      armorDr: integer(0),
      /** Has on-use abilities: shows the list on the sheet, and the abilities work only while it is on. */
      abilitiesOn: new fields.BooleanField(),
      abilities: gearAbilities(),
      /** Its area while its Damage block's Area box is ticked (a grenade launcher, a flail's sweep), placed from its attack card (effects/areas.ts). */
      areas: new fields.ObjectField(),
    }
  }
}

export class EquipmentData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...physical(),
      slot: new fields.StringField({ required: true, initial: 'torso', choices: Object.keys(GEAR_SLOTS) }),
      armorDr: integer(0),
      isShield: new fields.BooleanField(),
      /** A shield is held in the off hand (rules/hands.ts). */
      hand: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', 'main', 'off'] }),
      /** DR a shield has lost to failed Shield Blocks; Repair restores it. */
      drLost: integer(0, { min: 0 }),
      /** Has on-use abilities: shows the list on the sheet, and the abilities work only while it is on. */
      abilitiesOn: new fields.BooleanField(),
      abilities: gearAbilities(),
    }
  }
}

export class ConsumableData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...physical(),
      consumableType: text('other'),
      skill: text(),
      damage: damageSchema(),
      healing: new fields.SchemaField({ formula: text(), slots: new fields.BooleanField({ initial: true }) }),
      manaRestore: text(),
      /** Which potion limit it counts toward; auto goes by the name (rules/potion-limit.ts). */
      potionLimit: new fields.StringField({ required: true, initial: 'auto', choices: ['auto', 'none', 'skill', 'stat'] }),
      /**
       * What a skill or stat potion raises (effects/rank-potions.ts): a skill potion's mode (listed skills, chosen
       * when drunk, random from all, random from the crawler's) and its skills; a stat potion's stat. Amount: ranks or
       * points, blank for the "+N" in its name.
       */
      potionTarget: new fields.SchemaField({
        mode: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', 'listed', 'atUse', 'random', 'randomOwn'] }),
        skills: new fields.ArrayField(new fields.StringField({ blank: false })),
        stat: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', 'str', 'int', 'con', 'dex', 'cha'] }),
        amount: optionalNumber(),
      }),
      /**
       * A scroll's spell: using the consumable casts it at this Rank, free of Mana, and uses one up (actors/scrolls.ts).
       * With learn on it is a tome: using it teaches the spell at this Rank instead, and uses one up.
       */
      spell: new fields.SchemaField({ name: text(), rank: integer(1, { min: 1 }), learn: new fields.BooleanField({ initial: false }) }),
      /** A table upgrade: using it adds this named upgrade to one of the crawler's crafting tables (blank category: any). */
      tableUpgrade: new fields.SchemaField({ name: text(), category: text() }),
      /** A bomb's area, placed from its attack card while its Damage block's Area box is ticked (effects/areas.ts). */
      areas: new fields.ObjectField(),
    }
  }
}

/**
 * Ammunition: one item per round (a quantity, no magazines). Its kind matches what a weapon takes; special
 * ammunition adds damage, changes the damage types and gives its Rules tab's conditions on a hit (rules/ammunition.ts).
 */
export class AmmunitionData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...physical(),
      /** "Arrow", "Bolt", "Bullet"…; blank special ammunition fits any weapon that takes ammunition. */
      ammoType: text(),
      special: new fields.BooleanField(),
      /** An infinite source: firing it never spends one (rules/ammunition.ts isInfiniteAmmo). */
      infinite: new fields.BooleanField(),
      /** Special ammunition's extra damage and its types. */
      damage: damageSchema(),
      /** Its damage types replace the weapon's instead of joining them. */
      replaceTypes: new fields.BooleanField(),
      /** Special ammunition's area (explosive rounds), placed from the attack card like a spell's (effects/areas.ts). */
      areas: new fields.ObjectField(),
    }
  }
}

export class TattooData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    return { ...physical(), equipped: new (f().BooleanField)({ initial: true }), location: text() }
  }
}

export class LootData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    return { ...physical() }
  }
}

export class LootBoxData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...common(),
      quantity: integer(1, { min: 0 }),
      tier: text('Bronze'),
      boxType: text(),
      contents: text(),
      sealed: new fields.BooleanField({ initial: true }),
      /** Sealed contents (sealedLootBoxes.ts): gold and CrawlSpace inventory items, given out when opened. Empty boxes roll at opening. */
      loot: new fields.ObjectField({ required: false, nullable: true, initial: null }),
      /** Sealed contents' Gold isn't fixed: it rolls when the box is opened, for its tier and type on the opener's floor. */
      goldOnOpen: new fields.BooleanField({ initial: false }),
    }
  }
}

/** Racial, class and other abilities. Mechanics live on the item's ActiveEffects. */
export class AbilityData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...common(),
      /** Pet and mount abilities (actors/pets.ts): a pet's role, a level 1 special ability, a level 15 benefit, a mount upgrade. */
      category: new fields.StringField({ required: true, initial: 'other', choices: ['racial', 'class', 'other', 'petRole', 'petSpecial', 'petMature', 'mountUpgrade'] }),
      cooldown: text(),
      /** Special abilities picked when it lands on a pet (Tank 1, Utility 2, a treat that gives another). */
      petPicks: integer(0, { min: 0 }),
    }
  }
}

/** Something a benefit or detriment names (build-links.ts): an item, effect or actor by UUID, or a damage type. */
const linkSchema = () =>
  new (f().SchemaField)({
    kind: new (f().StringField)({ required: true, initial: 'skill', choices: ['skill', 'spell', 'item', 'effect', 'actor', 'damage'] }),
    name: text(),
    uuid: text(),
    ref: text(),
  })

/** A benefit or detriment bought with build points (raceClassRules.ts createBuildEntry). */
const benefitSchema = () =>
  new (f().SchemaField)({
    templateId: text(),
    name: text(),
    tier: text(),
    count: integer(1, { min: 0 }),
    target: text(),
    description: text(),
    links: new (f().ArrayField)(linkSchema()),
  })

/** Bonus ranks in a skill or spell: `ref` is its CrawlSpace record ("game-40"), `uuid` a Foundry item dropped on the build. */
const rankBonusSchema = () =>
  new (f().SchemaField)({
    name: text(),
    ref: text(),
    uuid: text(),
    ranks: integer(1, { min: 0 }),
    training: new (f().StringField)({ required: true, initial: 'standard', choices: ['standard', 'passive', 'unusual', 'unusualPassive'] }),
    notes: text(),
  })

/**
 * The race and class point-buy build (RaceClassEditor.tsx, raceClassRules.ts). Stat, skill, spell and DR bonuses
 * become the item's "Build" ActiveEffect; benefits and detriments are described for the GM.
 */
const buildSchema = () => {
  const fields = f()
  return {
    statBonuses: new fields.SchemaField(Object.fromEntries(['str', 'int', 'con', 'dex', 'cha'].map((stat) => [stat, integer(0)]))),
    drBonus: integer(0),
    skillBonuses: new fields.ArrayField(rankBonusSchema()),
    spellBonuses: new fields.ArrayField(rankBonusSchema()),
    benefits: new fields.ArrayField(benefitSchema()),
    detriments: new fields.ArrayField(benefitSchema()),
    skillDetriments: new fields.ArrayField(
      new fields.SchemaField({ name: text(), ref: text(), uuid: text(), currentRank: optionalNumber(), penalty: integer(0, { min: 0 }), notes: text() }),
    ),
    statSkillDetriments: new fields.ArrayField(
      new fields.SchemaField({
        stat: new fields.StringField({ required: true, initial: 'str', choices: ['str', 'int', 'con', 'dex', 'cha'] }),
        penalty: integer(1, { min: 0 }),
        notes: text(),
      }),
    ),
    tags: text(),
  }
}

/** Fields whose change rebuilds the "Build" effect. */
export const BUILD_EFFECT_FIELDS = ['statBonuses', 'drBonus', 'skillBonuses', 'spellBonuses', 'benefits', 'detriments']

export class RaceData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    return {
      ...common(),
      ...buildSchema(),
      origin: new (f().StringField)({ required: true, blank: true, initial: 'Earth' }),
      size: text(),
      sizeName: text(),
      /** Earth races: the skill their Hobby Potion grants 3 ranks in. */
      hobbySkill: text(),
      /** Alien races: how representing the race can earn popularity. */
      popularity: text(),
    }
  }
}

export class ClassData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    return {
      ...common(),
      ...buildSchema(),
      earthClass: new (f().BooleanField)(),
      classTypes: text(),
      prerequisites: text(),
    }
  }
}

export class BackgroundData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...common(),
      stage: new fields.StringField({ required: true, initial: 'childhood', choices: ['childhood', 'adolescence', 'career', 'hobby'] }),
      /** Human or animal crawlers (the builder's species). */
      species: new fields.StringField({ required: true, initial: 'human', choices: ['human', 'animal'] }),
      /** The three skills a crawler picks two of in the character builder. */
      skills: new fields.ArrayField(new fields.StringField({ required: true, blank: true }), { initial: ['', '', ''] }),
    }
  }
}

/** What using an action does beyond posting it (actions-config.ts runAction). */
export const ACTION_BEHAVIORS = ['', 'check', 'evade', 'hotlist', 'hotlistHealing', 'move', 'bumpFists', 'callPlay', 'help', 'intervene', 'taunt', 'catch'] as const

/** A common combat action or interrupt (the Actions packs), dropped onto a crawler's actions tables. */
export class ActionData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...common(),
      kind: new fields.StringField({ required: true, initial: 'action', choices: ['action', 'interrupt'] }),
      behavior: new fields.StringField({ required: true, blank: true, initial: '', choices: [...ACTION_BEHAVIORS] }),
      /** Skills the check uses, comma separated, in order of preference (Look for Clues: Perception, Investigation). */
      skills: text(),
      /** Rolled when used (Intervene: 1d6). */
      formula: text(),
    }
  }
}

export class AchievementData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...common(),
      reward: text(),
      contents: text(),
      /** Items and loot boxes the achievement gives: a crawler who receives it receives these (actors/achievement-rewards.ts). */
      rewards: new fields.ArrayField(
        new fields.SchemaField({
          uuid: text(),
          name: text(),
          img: text(),
          quantity: integer(1, { min: 1 }),
        }),
      ),
    }
  }
}

export class TrapData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    return { ...common(), trapType: text(), damage: damageSchema() }
  }
}

/**
 * A custom buff or debuff (effects/condition-items.ts). Its Rules tab holds what it does, on an effect that mirrors
 * the item's name, picture and fields. Dropped on an actor or a token it gives that condition, not an item.
 */
export class ConditionData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...common(),
      conditionType: new fields.StringField({ required: true, initial: 'debuff', choices: ['buff', 'debuff'] }),
      /** How long it lasts, as the importer reads it ("1 minute per Rank", "Until a Long Rest"). */
      durationText: text(),
      stacks: integer(1, { min: 1 }),
      maxStacks: optionalNumber(),
    }
  }
}

/** A crafting ingredient (Misc. Junk, monster parts, ores…). Liquids can't be salvaged from a failed craft. */
export class MaterialData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return { ...physical(), liquid: new fields.BooleanField(), categories: stringList() }
  }
}

/** A crafting table: its category, tier (its bonus to crafting checks) and named upgrades. */
export class CraftingTableData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...physical(),
      category: text('alchemy'),
      tier: integer(1, { min: 1, max: 10 }),
      upgrades: stringList(),
      /** It levels up by one each time its owner reaches a new floor (crafting.ts). */
      autoLevel: new fields.BooleanField({ initial: true }),
    }
  }
}

/**
 * A gear set (homebrew, rules/gear-sets.ts): its pieces, by name. Its ActiveEffects are the set bonuses, each needing
 * the number of pieces in its `crawlspace.setPieces` flag; a crawler with that many pieces equipped gets it.
 */
export class GearSetData extends foundry.abstract.TypeDataModel {
  [key: string]: any
  static defineSchema() {
    const fields = f()
    return {
      ...common(),
      members: new fields.ArrayField(new fields.SchemaField({ name: text(), uuid: text(), img: text() })),
    }
  }
}

export const EQUIPPABLE_TYPES = new Set(['weapon', 'equipment', 'tattoo'])
