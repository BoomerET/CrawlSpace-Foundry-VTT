import { spellCastChoices } from './cast-options'
import { countUse } from '../effects/game-stats'
import { useAction } from '../combat/economy'
import { noteFavorUse } from '../combat/ai-favor'
import { loadedAmmo, withAmmoDamage } from '../rules/ammunition'
import { recordUse } from './item-value'
import { applyCastEffects, itemCardDetails } from '../effects/use-conditions'
import { recordSpellCast } from '../settings/mana'
import { orderRows } from '../rules/row-order'
import { markAttackAdvancement } from '../documents/item'
import { spellKillBonus } from '../effects/killing-blows'
import { handlingSkillNames, isExplosive } from '../rules/explosives'
/**
 * Crawler attacks: rows in `system.attacks`, plus automatic rows for equipped weapons, attack skills and
 * spells, and the unarmed strike. Every row resolves to the same AttackSource that rollAttack/rollDamage use.
 */
import { cooldownFor, cooldownLabel, itemCooldown, startCooldowns, withCooldowns } from '../effects/cooldowns'
import { penaltyModifiers, rollAttack, rollDamage, type AttackSource, type Modifier } from '../dice/rolls'
import { resolveFormulaTokens } from '../rules/core'
import { damageBonuses, piercesArmor, type DamageKind } from '../effects/specials'
import { scrollSpell, scrollSpellItem } from './scrolls'
import { handItem, heldItems, planEquip } from '../rules/hands'
import { attackAtRange } from '../rules/proximity'
import { itemArea } from '../effects/areas'
import { automaticAttackItems, healthPercent, isRangedAttackText, joinFormula, linkedDamageEffects, spaceDataMinus, usableAlone } from '../rules/damage-effects'

export type AttackRow = {
  id: string
  name: string
  img?: string
  sourceId?: string
  skillId?: string
  ammunitionId?: string
  hitBonus?: number
  damage?: string
  damageBonus?: string
  damageTypes?: string[]
  armorPiercing?: boolean
  magic?: boolean
  ranged?: boolean
  area?: boolean
  notes?: string
}

export const UNARMED_ID = 'unarmed'


export type AttackDamage = {
  formula: string
  /** Added once, not doubled on a Critical Hit: effect damage bonuses (undoubledDamage.ts). */
  undoubled?: string
  /** Rank dice: added once like `undoubled`, but they are base dice a damage effect can multiply. */
  rankDice?: string
  /** Ticked damage effects: the base dice (and Rank dice) multiplied, then the total (rolls.ts rollDamage). */
  diceMultiplier?: number
  totalMultiplier?: number
  types: string[]; armorPiercing?: boolean; magic?: boolean; area?: boolean; baseFormula?: string; kind?: DamageKind; killingBlowSpell?: string
  /** Debuff damage from Clean Up: bypasses DR, and names the condition dealing it (its fatal-damage save). */
  ignoreDr?: boolean
  fromDebuff?: string }

/**
 * Add what the actor's effects give an attack: Damage Modifier bonuses (with their damage types) and Armor
 * Piercing (conditionEffects.ts conditionDamageBonuses / passiveDamageBonuses / damageModifierPiercesArmor).
 */
export function withEffectBonuses(actor: any, damage: AttackDamage, context: { names: string[]; itemIds: string[]; weapon: boolean; kind: DamageKind; rank?: number; ranged?: boolean }): AttackDamage {
  const names = [...new Set(context.names.filter(Boolean))]
  const bonuses = damage.formula ? damageBonuses(actor, names, context.weapon, context.kind, context.rank ?? 0, context.ranged) : []
  const spell = context.kind === 'spell' ? actor.items.get(context.itemIds[0]) : null
  const killBonus = spell ? spellKillBonus(spell, context.rank ?? 0) : 0
  return {
    ...damage,
    killingBlowSpell: spell?.system.killingBlowStacking ? spell.uuid : undefined,
    formula: joinFormula(damage.formula, killBonus ? String(killBonus) : ''),
    undoubled: joinFormula(damage.undoubled, ...bonuses.map((bonus) => bonus.formula)),
    types: [...new Set([...damage.types, ...bonuses.flatMap((bonus) => bonus.types)])],
    armorPiercing: !!damage.armorPiercing || piercesArmor(actor, context.itemIds.filter(Boolean), names, context.weapon, context.kind, context.ranged),
    kind: context.kind,
  }
}

/** A skill's damage at its Rank without its Rank dice (those are added once, apart). */
const skillBase = (skill: any) => {
  const damage = skill?.system?.damage
  return damage?.atRank ? damage.baseAtRank || damage.atRank : damage?.formula
}

/** A weapon's own damage is a bonus on top of its skill's damage at the current Rank. */
export function weaponDamage(weapon: any, skill: any) {
  return joinFormula(skillBase(skill), weapon?.system?.damage?.formula)
}

/** The automatic row for an item, used until the crawler edits it into a row of their own. */
export function rowForItem(item: any): AttackRow {
  return { id: `item:${item.id}`, name: item.name, img: item.img, sourceId: item.id }
}

export function unarmedRow(): AttackRow {
  return { id: UNARMED_ID, name: game.i18n.localize('CRAWLSPACE.Attack.Unarmed'), img: 'icons/skills/melee/unarmed-punch-fist.webp', damage: '1d4', damageTypes: ['Bludgeoning'] }
}

/**
 * Saved rows, then items that attack but have no row yet, then Unarmed. A weapon is listed only while equipped,
 * unbroken and linked to a skill in its details, and then stands in for that skill (automaticAttackItems).
 */
export function attackRows(actor: any): AttackRow[] {
  // A crawler's attack spells are the ones on their hotlist (ready to cast).
  const hotlisted = actor.system.hotlist ? new Set<string>((actor.system.hotlist.items ?? []).filter(Boolean)) : undefined
  // Rows you saved follow the same rules: no broken or unequipped weapons, and a weapon skill only through its weapon.
  const usable = (row: AttackRow) => {
    const source = row.sourceId ? actor.items.get(row.sourceId) : null
    if (!source) return true
    if (source.system?.broken) return false
    // A hotlisted weapon can be swapped in as part of its attack.
    if (source.type === 'weapon') return !!source.system.equipped || !!hotlisted?.has(source.id)
    if (source.type === 'skill') return usableAlone(source)
    if (source.type === 'spell' && hotlisted) return hotlisted.has(source.id)
    return true
  }
  const saved: AttackRow[] = (actor.system.attacks ?? []).filter(usable)
  const used = new Set((actor.system.attacks ?? []).map((row: AttackRow) => row.sourceId).filter(Boolean))
  const automatic = automaticAttackItems([...actor.items], (item: any) => item.weaponSkill(), hotlisted, (item: any) => !!scrollSpellItem(actor, item)?.system?.isAttack)
    .filter((item: any) => !used.has(item.id))
    .sort((a: any, b: any) => (a.sort || 0) - (b.sort || 0))
    .map(rowForItem)
  // Unarmed attacks use the Unarmed Combat skill (or any skill flagged unarmed) when the crawler has one.
  const unarmedSkill = [...actor.items].find((item: any) => item.type === 'skill' && (item.system.isUnarmed || /^unarmed( combat)?$/i.test(item.name)))
  const listed = new Set([...saved, ...automatic].map((row) => row.sourceId))
  const unarmed = saved.some((row) => row.id === UNARMED_ID || row.name === unarmedRow().name) || (unarmedSkill && listed.has(unarmedSkill.id))
    ? []
    : [unarmedSkill ? { ...unarmedRow(), damage: '', damageTypes: [], skillId: unarmedSkill.id } : unarmedRow()]
  return orderRows([...saved, ...automatic, ...unarmed], actor.flags?.crawlspace?.rowOrder?.attacks)
}

export function findAttackRow(actor: any, id: string): AttackRow | null {
  return attackRows(actor).find((row) => row.id === id) ?? null
}

/**
 * The actor's damage effect skills that modify attacks made with `attackSkill`, as roll dialog options (off until
 * ticked).
 */
function damageEffectModifiers(actor: any, attackSkill: string): Modifier[] {
  const skills = [...actor.items]
    .filter((item: any) => item.type === 'skill' && item.system.damageEffect?.enabled)
    .map((item: any) => {
      const running = cooldownFor(actor, itemCooldown(item).key)
      return {
        name: item.name,
        id: item.id,
        rank: Number(item.system.rank?.total) || 0,
        effect: item.system.damageEffect,
        damage: { base: skillBase(item) ?? '', dice: item.system.damage?.atRank ? (item.system.damage.rankDice ?? '') : '', tier: item.system.damage?.tier ?? item.system.damage?.formula ?? '' },
        cooldown: running ? cooldownLabel(running) || game.i18n.localize('CRAWLSPACE.DamageEffect.Cooling') : null,
      }
    })
  // Conditions read the user's current targets.
  const targets = [...(game.user?.targets ?? [])].filter((token: any) => token.actor).map((token: any) => ({ name: token.name ?? token.actor.name, health: healthPercent(token.actor.system) }))
  const t = (key: string, data: Record<string, unknown> = {}) => game.i18n.format(`CRAWLSPACE.DamageEffect.${key}`, data)
  return linkedDamageEffects(skills, attackSkill, targets).map((option) => {
    const parts = [
      ...(option.value ? [t('RankToHit', { rank: option.value })] : []),
      ...(option.rollMode ? [game.i18n.localize(`CRAWLSPACE.Roll.Mode.${option.rollMode}`)] : []),
      ...(option.damage || option.undoubled ? [t('Damage', { formula: joinFormula(option.damage, option.undoubled) })] : []),
      ...(option.diceMultiplier !== undefined ? [t('DiceTimes', { n: option.diceMultiplier })] : []),
      ...(option.totalMultiplier !== undefined ? [t('TotalTimes', { n: option.totalMultiplier })] : []),
      ...(option.debuffs ? [t('Debuffs', { debuffs: option.debuffs })] : []),
      ...(option.conditionNote ? [t(option.conditionNote.key, option.conditionNote.data)] : []),
    ]
    const detail = option.unavailable
      ? t('Unavailable', { reason: t(option.unavailable.key, option.unavailable.data) })
      : parts.join(', ') || game.i18n.localize('CRAWLSPACE.DamageEffect.ByHand')
    return { ...option, detail }
  })
}

/**
 * Turn a row into what the dice code needs: modifiers, damage, and how to pay (mana, ammunition, uses).
 * `sourceItem` is the item itself when it isn't in the actor's items, such as an inherent spell's temporary copy.
 */
export function resolveAttack(actor: any, row: AttackRow, sourceItem?: any): AttackSource & { toHit: number; img: string } {
  const items = actor.items
  const owned = row.sourceId ? items.get(row.sourceId) : null
  // A scroll attacks with its spell (a temporary copy at the scroll's Rank).
  const source = sourceItem ?? scrollSpellItem(actor, owned) ?? owned
  const linkedSkill = row.skillId ? items.get(row.skillId) : null
  const skill =
    linkedSkill ??
    (['weapon', 'consumable'].includes(source?.type) ? source.weaponSkill() : source && (source.type === 'skill' || source.type === 'spell') ? source : null)
  const ranged =
    row.ranged ||
    (source?.type === 'weapon' && ['ranged', 'thrown'].includes(source.system.weaponType)) ||
    // A bomb is thrown.
    isExplosive(source) ||
    // A skill's own attack (Bow, Tongue Lashing) says it is ranged in its text.
    (source?.type !== 'weapon' && skill?.type === 'skill' && isRangedAttackText(skill.system?.description))
  const statLabel = ranged ? 'Dexterity' : 'Strength'
  const modifiers: Modifier[] = skill
    ? skill.checkModifiers()
    : [{ label: statLabel, value: actor.system.statMod?.(ranged ? 'DEX' : 'STR') ?? 0, stat: ranged ? 'dex' : 'str' }, ...penaltyModifiers(actor)]
  if (row.hitBonus) modifiers.push({ label: game.i18n.localize('CRAWLSPACE.Attack.HitBonus'), value: Number(row.hitBonus) })
  modifiers.push(...damageEffectModifiers(actor, skill?.name ?? ''))

  const spell = source?.type === 'spell' ? source : skill?.type === 'spell' ? skill : null
  const weapon = !source || source.type === 'weapon'
  const kind: DamageKind = source?.type === 'spell' ? 'spell' : source?.type === 'skill' ? 'skill' : undefined
  let formula = String(row.damage ?? '').trim()
  let rankDice = ''
  if (!formula && source?.type === 'consumable') formula = source.system.damage?.formula ?? ''
  if (!formula && source?.type === 'weapon') {
    formula = weaponDamage(source, skill)
    rankDice = skill?.system?.damage?.atRank ? skill.system.damage.rankDice ?? '' : ''
  }
  if (!formula && skill) {
    formula = skillBase(skill) || ''
    rankDice = skill.system.damage?.atRank ? skill.system.damage.rankDice ?? '' : ''
  }
  if (!formula && source) formula = source.system.damage?.formula ?? ''
  formula = joinFormula(formula, row.damageBonus)
  const sourceDamage = source?.system?.damage ?? skill?.system?.damage ?? {}
  const types = row.damageTypes?.length ? row.damageTypes : sourceDamage.types?.length ? sourceDamage.types : (skill?.system?.damage?.types ?? [])

  const ammunition = rowAmmunition(actor, row)
  const pay = async () => {
    if (spell && !(await spell.payMana())) return false
    if (ammunition && !(await ammunition.spendOne())) return false
    if (source?.type === 'consumable' && !(await source.spendOne())) return false
    return true
  }
  return {
    label: row.name,
    // The skill, and the ammunition spent (special ammunition changes the attack).
    subtitle: [skill && skill.name !== row.name ? skill.name : '', ammunition?.name ?? ''].filter(Boolean).join(' · '),
    img: row.img || source?.img || 'icons/svg/sword.svg',
    modifiers,
    toHit: modifiers.filter((modifier) => modifier.enabled !== false).reduce((total, modifier) => total + (Number(modifier.value) || 0), 0),
    // The ammunition spent counts too: its roll triggers fire for attacks with it.
    // "Melee" or "Ranged" too, for rules about one kind of attack ("killed with a melee weapon").
    sources: [...(weapon ? ['Weapon'] : []), ...(spell ? [] : [ranged ? 'Ranged' : 'Melee']), row.name, ...(source ? [source.name] : []), ...(skill ? [skill.name] : []), ...(ammunition ? [ammunition.name] : []), ...(row.id === UNARMED_ID ? ['Unarmed'] : [])],
    ranged,
    // Made at range, for the reach and Cover rules: a ranged weapon, or a spell whose Range is beyond melee.
    // An area from the caster (a cone, line, burst or aura) is not at range.
    atRange: attackAtRange({ ranged, spell: !!spell, spellRange: spell?.system?.range, areas: spell ? (itemArea(spell)?.areas ?? []) : [] }),
    skills: skill ? [{ name: skill.name, rank: Number(skill.system?.rank?.total) || 0 }] : [],
    // The weapon, spell or consumable used (or the skill for an unarmed attack): animation modules key on its name.
    item: source ?? skill ?? null,
    damage: withEffectBonuses(
      actor,
      withAmmoDamage(
        {
          formula,
          rankDice,
          types: [...types],
          armorPiercing: !!(row.armorPiercing || sourceDamage.armorPiercing),
          magic: !!(row.magic || sourceDamage.magic || spell),
          area: !!(row.area || sourceDamage.area),
          // Wisp Armor caps magic damage at the spell's Rank 1 base damage.
          baseFormula: spell?.system?.damage?.formula ?? '',
        },
        ammunition,
      ),
      {
        names: [row.name, source?.name, skill?.name, ammunition?.name, ...(row.id === UNARMED_ID ? ['Unarmed'] : [])],
        itemIds: [source?.id, skill?.id],
        weapon,
        kind,
        rank: Number(skill?.system?.rank?.total) || 0,
        ranged: !!ranged,
      },
    ),
    pay,
  }
}

/**
 * The ammunition a row's attack spends: the one its row names (set in the row's settings), else the one its weapon
 * has loaded, else the first of the weapon's kind that is left (rules/ammunition.ts).
 */
export function rowAmmunition(actor: any, row: AttackRow) {
  const items = actor.items
  const source = row.sourceId ? items.get(row.sourceId) : null
  const named = row.ammunitionId ? items.get(row.ammunitionId) : null
  if (named) return named
  return source?.type === 'weapon' ? loadedAmmo(source, [...items], source.system.loadedAmmo) : null
}

/** The damage formula with the attacker's numbers filled in, for display on buttons. */
export function displayFormula(actor: any, formula: string) {
  if (!formula) return ''
  const floor = Number(actor.system.details?.floor ?? actor.system.floor) || 0
  const resolved = resolveFormulaTokens(formula, { floor })
  try {
    return Roll.replaceFormulaData(spaceDataMinus(resolved), actor.getRollData(), { missing: '0' }).replace(/\+\s*-/g, '-')
  } catch {
    return resolved
  }
}

/**
 * Swap a hotlisted, unequipped weapon in for an attack: it is equipped in the hand of the weapon it replaces (the
 * main-hand one first), and what it puts away takes its hotlist slot. Returns how to undo it, or null when there
 * was nothing to do.
 */
export async function swapInWeapon(actor: any, weapon: any) {
  const slots: string[] = [...(actor._source.system.hotlist?.items ?? [])]
  if (weapon?.type !== 'weapon' || weapon.system.equipped || !slots.includes(weapon.id)) return null
  const held = heldItems([...actor.items])
  const weapons = held.filter((entry) => actor.items.get(entry.id)?.type === 'weapon')
  const partner = weapons.find((entry) => entry.hand === 'main') ?? weapons[0]
  const plan = planEquip(held, handItem(weapon), partner?.hand)
  const before = held.map((entry) => ({ _id: entry.id, 'system.equipped': true, 'system.hand': entry.hand }))
  await actor.updateEmbeddedDocuments('Item', [
    ...plan.unequip.map((id) => ({ _id: id, 'system.equipped': false })),
    ...plan.move.map((entry) => ({ _id: entry.id, 'system.hand': entry.hand })),
  ])
  await weapon.update({ 'system.equipped': true, 'system.hand': plan.hand })
  // The weapons put away go on the hotlist: the first in the swapped-in weapon's slot, the rest in empty slots.
  const putAway = plan.unequip.filter((id) => actor.items.get(id)?.type === 'weapon' && !slots.includes(id))
  const next = [...slots]
  if (putAway.length) {
    next[next.indexOf(weapon.id)] = putAway[0]
    for (const id of putAway.slice(1)) {
      const empty = next.indexOf('')
      if (empty >= 0) next[empty] = id
    }
  }
  if (putAway.length) await actor.update({ 'system.hotlist.items': next })
  if (plan.unequip.length) ui.notifications.info(game.i18n.format('CRAWLSPACE.Hands.Swapped', { name: weapon.name, names: plan.unequip.map((id) => actor.items.get(id)?.name).filter(Boolean).join(', ') }))
  return async () => {
    await weapon.update({ 'system.equipped': false })
    await actor.updateEmbeddedDocuments('Item', before)
    await actor.update({ 'system.hotlist.items': slots })
  }
}

/**
 * A hotlisted, unequipped weapon's attack as it will be once swapped in: worked out on an in-memory copy of the
 * actor with the swap made, so its equipped bonuses show on the sheet without applying to the real crawler.
 */
export function previewAttack(actor: any, row: AttackRow) {
  const weapon = row.sourceId ? actor.items.get(row.sourceId) : null
  const slots: string[] = actor._source.system.hotlist?.items ?? []
  if (weapon?.type !== 'weapon' || weapon.system.equipped || !slots.includes(weapon.id)) return resolveAttack(actor, row)
  try {
    const held = heldItems([...actor.items])
    const weapons = held.filter((entry) => actor.items.get(entry.id)?.type === 'weapon')
    const partner = weapons.find((entry) => entry.hand === 'main') ?? weapons[0]
    const plan = planEquip(held, handItem(weapon), partner?.hand)
    const copy = actor.clone({}, { keepId: true })
    for (const id of plan.unequip) copy.items.get(id)?.updateSource({ 'system.equipped': false })
    for (const entry of plan.move) copy.items.get(entry.id)?.updateSource({ 'system.hand': entry.hand })
    copy.items.get(weapon.id)?.updateSource({ 'system.equipped': true, 'system.hand': plan.hand })
    copy.reset()
    return resolveAttack(copy, row)
  } catch (error) {
    console.warn('CrawlSpace | attack preview failed', error)
    return resolveAttack(actor, row)
  }
}

/** Roll an Attacks row. In combat it is an Action, unless the caller counts it (`noAction`: an action row). */
export async function attackWithRow(actor: any, row: AttackRow, options: { fast?: boolean; noAction?: boolean } = {}) {
  const source = actor.items.get(row.sourceId)
  if (source?.system?.broken) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.Broken', { name: source.name }))
  // A scroll casts its spell (which rolls this attack) and is used up.
  if (scrollSpell(source)) {
    const cast = await source.use({ ...options, noAction: true })
    if (cast && !options.noAction) await useAction(actor, { kind: 'action', label: String(row.name ?? '') })
    return cast
  }
  // A hotlisted weapon is swapped in for the one in hand as part of the attack; cancelling the roll swaps back.
  // A bomb asks each throw whether to roll its handling check first (documents/item.ts handle).
  if (isExplosive(source)) {
    const handleFirst = await askHandleFirst(source)
    if (handleFirst === null) return null
    if (handleFirst && !(await source.handle(options))) return null
  }
  const undoSwap = await swapInWeapon(actor, source)
  const result = await attackWithSource(actor, row, source, options)
  if (!result && undoSwap) await undoSwap()
  // The last thrown explosive leaves the inventory.
  if (result) await source?.removeIfUsedUp?.()
  // In combat an attack is an Action (combat/economy.ts).
  if (result && !options.noAction) await useAction(actor, { kind: 'action', label: String(row.name ?? '') })
  return result
}

/** "Roll an Explosives Handling check first?": true, false, or null when the window is closed (no throw). */
async function askHandleFirst(bomb: any): Promise<boolean | null> {
  const skill = bomb.handlingSkill?.()?.name ?? handlingSkillNames(bomb)[0]
  const esc = foundry.utils.escapeHTML
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: bomb.name, icon: 'fa-solid fa-bomb' },
    content: `<p>${esc(game.i18n.format('CRAWLSPACE.Explosive.AskHandle', { skill }))}</p>`,
    buttons: [
      { action: 'yes', label: game.i18n.localize('Yes'), icon: 'fa-solid fa-hand-holding', default: true },
      { action: 'no', label: game.i18n.localize('No'), icon: 'fa-solid fa-bomb' },
    ],
    rejectClose: false,
  })
  return answer === 'yes' ? true : answer === 'no' ? false : null
}

async function attackWithSource(actor: any, row: AttackRow, source: any, options: { fast?: boolean }) {
  // A spell with cast options open at its Rank asks which to use; casting it does that and rolls this same attack.
  if (source?.type === 'spell' && spellCastChoices(source).length > 1) return source.use({ ...options, noAction: true })
  const skill = actor.items.get(row.skillId) ?? (['weapon', 'consumable'].includes(source?.type) ? source.weaponSkill() : null)
  const uses = [source, skill].filter((item) => item && ['skill', 'spell'].includes(item.type)).map(itemCooldown)
  // The card offers what the weapon and its skill give at their Rank (a Rank 5 poison), as using the skill does.
  const givers = [...new Set([source, skill, rowAmmunition(actor, row)].filter(Boolean))]
  const details = (await Promise.all(givers.map((item: any) => itemCardDetails(item, { attack: true })))).filter(Boolean).join('')
  return withCooldowns(actor, uses, async () => {
    const result = await rollAttack(actor, { ...resolveAttack(actor, row), details }, options)
    // The skill or spell behind the attack counts as rolled, for advancement.
    // A ticked damage effect skill with a cooldown (Powerful Strike) starts cooling down (before any advancement prompt).
    if (result?.effectItemIds?.length) await startCooldowns(actor, result.effectItemIds.map((id: string) => actor.items.get(id)).filter(Boolean).map(itemCooldown))
    if (result) await markAttackAdvancement(actor, [source, skill], result.effectSkills)
    // In combat, the skill or spell behind it counts toward the combat's AI Favor (combat/ai-favor.ts).
    if (result) await noteFavorUse(actor, [source, skill], { damageEffectUsed: !!result.effectSkills?.length })
    // A weapon (or thrown explosive) used: its History counts it.
    if (result && source) await recordUse(source)
    // Gameplay stats: the skill or spell behind the attack, and any damage effect skill ticked for it, used once each.
    if (result) await countUse(actor, [source, skill, ...(result.effectItemIds ?? []).map((id: string) => actor.items.get(id))])
    if (result && source?.type === 'spell') await applyCastEffects(source)
    // Mana Recovery house rule: an attack spell cast from a row counts as casting a spell this round.
    if (result && [source, skill].some((item) => item?.type === 'spell')) await recordSpellCast(actor)
    return result
  })
}

export async function damageWithRow(actor: any, row: AttackRow, tier: 'normal' | 'amazing' | 'critical') {
  const attack = resolveAttack(actor, row)
  if (!attack.damage.formula) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.NoDamage', { name: row.name }))
  const targets = [...game.user.targets].map((token: any) => token.actor?.uuid).filter(Boolean)
  return rollDamage(actor, attack.damage, { label: attack.label, subtitle: attack.subtitle, img: attack.img, tier, targets })
}
