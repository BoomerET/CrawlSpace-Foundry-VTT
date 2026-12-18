import { endConditionsOn } from '../effects/end-triggers'
import { floorCheckDc } from '../rules/floor-checks'
import { coverApplies } from '../rules/proximity'
import { changesDice, dieChangeFor, itemRollName, resizeFormula } from '../rules/die-size'
import { attackOutcome, doubleDice, outcomeLabel, resolveFormulaTokens, SUCCESS_OUTCOMES, type AttackOutcome } from '../rules/core'
import { debuffById } from '../rules/debuffs'
import { isRepairSkill, shieldBlockSkill } from '../rules/shield-block'
import { damageRollFormula, joinFormula, toggledRollMode, type EffectNote } from '../rules/damage-effects'
import { mobDifficulty, netMode } from '../rules/mob-advantage'
import { actorSizeClass, sharedSizeDamage, SIZE_RULE_DEFAULT, sizeEffect, type SizeEffect } from '../rules/size'
import { modLostFor } from '../rules/mod-loss'
import { wearShields } from '../rules/repair'
import { opposedDifficulty } from '../rules/opposed'
import { STATS, type StatKey } from '../config'
import type { AttackDamage } from '../actors/attacks'
import { playItemAnimation } from '../tokens/animations'
import { hasEvadeEdge, spendEvadeEdge } from '../effects/crb-effects'
import { calledPlayUse, isNearMiss, isStatSources, mobPenalized } from '../rules/crb-rules'
import { attackRollOutcome } from '../rules/game-stats'
import { markDodgeOnEvade } from '../combat/linked-skills'
import { countRoll } from '../effects/game-stats'
import { afterHideCheck, consumePending, cureBloodTrail, firstAidPatients, isFirstAid, coverModifier, hostileInReach, targetsInReach, noteFailedRetry, paceEffect, pendingModifiers, retryWarning, pvpTarget, revealOnAttack, showOffAward, showOffModifier, spendClueEdge } from '../effects/table-aids'

export type RollModeName = 'normal' | 'advantage' | 'disadvantage'
export type Modifier = {
  label: string
  value: number
  enabled?: boolean
  /** A damage effect skill's option: when ticked, the roll mode it sets and the damage it adds to the attack. */
  rollMode?: RollModeName
  damage?: string
  undoubled?: string
  /** A damage effect option's skill Rank, for the attack card's tags. */
  skillRank?: number
  /** A damage effect that multiplies the base dice (Powerful Strike) or the total (Choke Out) when ticked. */
  diceMultiplier?: number
  totalMultiplier?: number
  /** Debuffs a damage effect gives the targets it hits ("Woozy and The Taint"): buttons on the attack card. */
  debuffs?: string
  /** A damage effect that can't be ticked now (its condition isn't met, or it is cooling down), and why. */
  unavailable?: EffectNote
  /** The damage effect skill's item id (its cooldown starts when it is used). */
  itemId?: string
  /** Shown beside the option in the roll dialog. */
  detail?: string
  /** The stat whose modifier this is (str, dex…), so a Modifier Loss (Woozy) can take it away. */
  stat?: string
  /** An ally's bonus waiting on the actor (effects/table-aids.ts): used up once rolled. `play`: a Called Play. */
  pendingId?: string
  play?: boolean
  /** Playing to the cameras: Disadvantage, and a success earns the GM's Popularity or AI Favor award. */
  showOff?: boolean
}

export type CheckOptions = {
  label: string
  /** attack | check | evade, used to read roll-mode effects. */
  kind: 'attack' | 'check' | 'evade'
  modifiers: Modifier[]
  /** Names the effect targets can match, e.g. the skill name, `Spells`, `Ranged`. */
  sources?: string[]
  floorDifficulty?: number
  /** Tick the Floor check by default (an Unopposed skill's check: rollCheck sets it). */
  floorDefault?: boolean
  difficulty?: number | null
  /** Skip the dialog (shift-click). */
  fast?: boolean
  flavor?: string
  flags?: Record<string, unknown>
  /** Spend resources only after the check dialog is accepted. */
  pay?: () => Promise<boolean>
  /** Attacked actors: their incomingAttackMode effects change an attack's mode. */
  targets?: any[]
  /** HTML under the title: a skill or spell's description, upgrades and conditions. */
  details?: string
  /** Rolled with Advantage by the rules (an infusion); effects with Disadvantage cancel it. */
  advantage?: boolean
  /** A Stat-Opposed check: the stat its targets resist with (one outcome each, as attacks have). */
  opposed?: StatKey | null
  /** More reasons for Advantage or Disadvantage (the Size rule), counted with the effects'. */
  extraModes?: string[]
  /** Why, shown in the dialog (the Size rule's lines). */
  notes?: string[]
}

/** The floor an actor is on: a crawler's, a mob's, a follower's (its master's). */
const floorOf = (actor: any) => Math.floor(Number(actor?.system?.details?.floor ?? actor?.system?.floor) || 0)

/** A target's Difficulty against a Stat-Opposed check: 10 + its stat modifier + its floor (else the roller's). */
export function opposedDifficultyOf(target: any, stat: StatKey, roller?: any) {
  return opposedDifficulty(target?.system?.attributes?.[stat]?.mod, floorOf(target) || floorOf(roller))
}

const MODE_FORMULA: Record<RollModeName, string> = { normal: '1d20', advantage: '2d20kh', disadvantage: '2d20kl' }

/** Advantage and Disadvantage cancel out, whatever their number (conditionEffects.ts effectRollMode). */
export function effectRollMode(actor: any, kind: CheckOptions['kind'], sources: string[] = [], targets: any[] = [], extra: string[] = []): RollModeName {
  const type = kind === 'attack' ? 'attackMode' : kind === 'evade' ? 'evadeMode' : 'checkMode'
  const lowered = sources.map((source) => source.toLowerCase())
  const modes = new Set<string>()
  for (const entry of actor?.system?.rollModes ?? []) {
    if (entry.kind !== type) continue
    const targets = String(entry.target || 'All')
      .split(',')
      .map((target) => target.trim().toLowerCase())
      .filter(Boolean)
    if (!targets.length || targets.includes('all') || lowered.some((source) => targets.includes(source)))
      modes.add(entry.value)
  }
  // A crawler's skill at Rank 0 (no Ranks learned or from effects) is rolled at Disadvantage.
  if (actor?.type === 'crawler')
    for (const item of actor.items ?? [])
      if (item.type === 'skill' && lowered.includes(item.name.toLowerCase()) && (Number(item.system?.rank?.total) || 0) <= 0) modes.add('disadvantage')
  // incomingAttackMode: attacks against the effect's owner. A crawler's attack on it rolls with the mode; a Mob's
  // attack on it moves that target's Difficulty instead (combat.ts declareAttack, rules/mob-advantage.ts).
  const incoming = (owner: any) => (owner?.system?.rollModes ?? []).filter((entry: any) => entry.kind === 'incomingAttackMode')
  if (kind === 'attack') for (const target of targets) for (const entry of incoming(target)) modes.add(entry.value)
  // Other reasons the caller found (the Size rule) count like an effect's.
  for (const mode of extra) if (mode === 'advantage' || mode === 'disadvantage') modes.add(mode)
  // Standard debuffs (Shit-Faced, Terrified, Woozy…) carry their roll modes as effect changes (rules/debuffs.ts).
  const advantage = modes.has('advantage')
  const disadvantage = modes.has('disadvantage')
  return advantage === disadvantage ? 'normal' : advantage ? 'advantage' : 'disadvantage'
}

/**
 * A Mob's own Advantage or Disadvantage on its attacks or its Evade, from its effects (debuffs included), counted one
 * for one (rules/mob-advantage.ts). Attackers' and targets' effects are left out: they change the crawler's roll.
 */
export function mobMode(actor: any, kind: 'attack' | 'evade', sources: string[] = []): RollModeName {
  return netMode(mobModes(actor, kind === 'attack' ? 'attackMode' : 'evadeMode', sources))
}

/** Every Advantage and Disadvantage of one kind on the actor's effects that applies to these sources, uncounted. */
export function mobModes(actor: any, type: 'attackMode' | 'evadeMode' | 'incomingAttackMode', sources: string[] = []): string[] {
  const lowered = sources.map((source) => source.toLowerCase())
  const modes: string[] = []
  for (const entry of actor?.system?.rollModes ?? []) {
    if (entry.kind !== type) continue
    const targets = String(entry.target || 'All').split(',').map((target) => target.trim().toLowerCase()).filter(Boolean)
    if (!targets.length || targets.includes('all') || lowered.some((source) => targets.includes(source))) modes.push(entry.value)
  }
  return modes
}

/** The general check penalty from debuffs, as a modifier row. */
export function penaltyModifiers(actor: any): Modifier[] {
  const penalty = Number(actor?.system?.checkPenalty) || 0
  return penalty ? [{ label: game.i18n.localize('CRAWLSPACE.Roll.DebuffPenalty'), value: penalty }] : []
}

async function promptCheck(options: CheckOptions, mode: RollModeName) {
  const content = await foundry.applications.handlebars.renderTemplate(
    'systems/crawlspace/templates/dialogs/roll-check.hbs',
    { modifiers: options.modifiers.map((modifier, index) => ({ ...modifier, index, enabled: modifier.enabled !== false })), mode, difficulty: options.difficulty, floorDifficulty: options.floorDifficulty, floorDefault: !!options.floorDefault && options.difficulty == null, notes: options.notes ?? [] },
  )
  return foundry.applications.api.DialogV2.wait({
    window: { title: options.label },
    content,
    rejectClose: false,
    // Ticking a damage effect that sets the roll mode (Aiming) shows that mode at once; unticking it gives back
    // the mode chosen before. Choosing a mode by hand makes that the one to give back.
    render: (_event: Event, dialog: any) => {
      const root = dialog.element as HTMLElement
      const select = root.querySelector<HTMLSelectElement>('select[name="mode"]')
      if (!select) return
      let chosen = select.value as RollModeName
      const sync = () => {
        const ticked = options.modifiers.filter((modifier, index) => modifier.rollMode && root.querySelector<HTMLInputElement>(`[name="mod-${index}"]`)?.checked)
        select.value = toggledRollMode(chosen, ticked)
      }
      select.addEventListener('change', () => {
        chosen = select.value as RollModeName
        sync()
      })
      root.querySelectorAll<HTMLInputElement>('input[name^="mod-"]').forEach((input) => input.addEventListener('change', sync))
    },
    buttons: [
      {
        action: 'roll',
        label: game.i18n.localize('CRAWLSPACE.Roll.Roll'),
        default: true,
        callback: (_event: Event, button: any) => {
          const form = button.form
          const enabled = options.modifiers.map((_m, index) => form.elements[`mod-${index}`]?.checked !== false)
          const extra = Number(form.elements.extra?.value) || 0
          const extraLabel = String(form.elements.extraLabel?.value || game.i18n.localize('CRAWLSPACE.Roll.Temporary'))
          return { enabled, extra, extraLabel, mode: form.elements.mode.value as RollModeName, difficulty: form.elements.floorCheck?.checked ? options.floorDifficulty : options.difficulty }
        },
      },
    ],
  })
}

/** Roll a d20 check with toggled modifiers. Returns the evaluated Roll and the chosen mode. */
export async function rollD20(actor: any, options: CheckOptions) {
  // CRB table aids: the travel pace's mode, the no-retry warning, and allies' Called Plays and Help.
  const pace = paceEffect(actor, options.kind, options.sources)
  const retry = retryWarning(actor, options.kind, options.sources)
  if (retry) ui.notifications.warn(retry)
  // Changed in place: the caller (rollCheck) reads the Difficulty the dialog picked off this same object.
  Object.assign(options, {
    extraModes: [...(options.extraModes ?? []), ...(pace.mode ? [pace.mode] : [])],
    notes: [...(options.notes ?? []), ...(pace.note ? [pace.note] : []), ...(retry ? [retry] : [])],
    modifiers: [...options.modifiers, ...pendingModifiers(actor, options), ...showOffModifier(actor, options.kind, options.sources)],
  })
  let mode = effectRollMode(actor, options.kind, options.sources, options.targets, options.extraModes)
  if (options.advantage) mode = mode === 'disadvantage' ? 'normal' : 'advantage'
  // A stat modifier lost for this kind of roll (Woozy: DEX on attacks) counts for nothing.
  const lostLabel = game.i18n.localize('CRAWLSPACE.Roll.ModLost')
  const kept = options.modifiers.map((modifier) =>
    modifier.stat && modifier.value && modLostFor(actor?.system?.attributes?.[modifier.stat], options.kind) ? { ...modifier, label: `${modifier.label} (${lostLabel})`, value: 0, enabled: false, detail: lostLabel } : modifier,
  )
  let modifiers = kept.filter((modifier) => modifier.value !== 0 || modifier.enabled === false || modifier.detail)
  if (!options.fast) {
    const answer = await promptCheck({ ...options, modifiers }, mode)
    if (!answer) return null
    modifiers = modifiers.filter((_modifier, index) => answer.enabled[index])
    if (answer.extra) modifiers.push({ label: answer.extraLabel, value: answer.extra })
    mode = answer.mode
    options.difficulty = answer.difficulty
  } else {
    modifiers = modifiers.filter((modifier) => modifier.enabled !== false)
    // Rolled without the dialog: an Unopposed skill's check is against the Floor's Difficulty, as the dialog would be.
    if (options.floorDefault && options.difficulty == null && options.floorDifficulty != null) options.difficulty = options.floorDifficulty
  }
  // Ticked damage effects can set the roll mode (Aiming: keep lower).
  mode = toggledRollMode(mode, modifiers)
  const terms = modifiers.filter((modifier) => modifier.value !== 0).map((modifier) => `${modifier.value >= 0 ? '+' : '-'} ${Math.abs(modifier.value)}[${modifier.label.replace(/[[\]]/g, '')}]`)
  const roll = Roll.create(`${MODE_FORMULA[mode]} ${terms.join(' ')}`.trim())
  await roll.evaluate()
  await consumePending(actor, modifiers.map((modifier) => modifier.pendingId).filter(Boolean) as string[])
  const playBonus = modifiers.filter((modifier) => modifier.play).reduce((sum, modifier) => sum + modifier.value, 0)
  // Any Evade check marks the crawler's Dodge until its Rank 5 (the skill's Limitations).
  if (options.kind === 'evade') await markDodgeOnEvade(actor)
  return { roll, mode, modifiers, playBonus, showOff: modifiers.some((modifier) => modifier.showOff) }
}

/** The natural d20 kept by a check roll. */
export function naturalD20(roll: any): number | undefined {
  const die = roll?.dice?.find((term: any) => term.faces === 20)
  return die?.results?.find((result: any) => result.active)?.result
}

export function outcomeFor(roll: any, difficulty: number) {
  return attackOutcome(roll.total, difficulty, naturalD20(roll))
}

const messageMode = () => game.settings.get('core', 'messageMode')

const joinParts = joinFormula

/** "Once you make a Check" and "the end of the next Action you take" conditions end once the roll is made. */
async function afterAction(actor: any) {
  await endConditionsOn(actor, 'check')
  await endConditionsOn(actor, 'action')
}

/** The check is with an Unopposed skill the actor has (its first source). */
function isUnopposedSkill(actor: any, sources: string[] = []) {
  const name = String(sources[0] ?? '').trim().toLowerCase()
  const skill = name && actor?.items?.find?.((item: any) => item.type === 'skill' && String(item.name).trim().toLowerCase() === name)
  return !!skill && String(skill.system?.checkType ?? '').trim().toLowerCase() === 'unopposed'
}

/** The worst of some check results ('Crit miss' first), or null when there are none. */
function worstOutcome(outcomes: (AttackOutcome | undefined)[]) {
  const order: AttackOutcome[] = ['Crit miss', 'Major miss', 'Miss', 'Hit', 'Amazing hit', 'Critical hit']
  const known = outcomes.filter((outcome): outcome is AttackOutcome => !!outcome && order.includes(outcome))
  return known.length ? known.reduce((worst, outcome) => (order.indexOf(outcome) < order.indexOf(worst) ? outcome : worst)) : null
}

/** A plain check (attribute, skill, spell): optional difficulty gives an outcome. */
export async function rollCheck(actor: any, options: CheckOptions) {
  options.floorDifficulty = floorCheckDc(actor.system.details?.floor ?? actor.system.floor, options.sources?.some((name) => /^(STR|INT|CON|DEX|CHA)$/.test(name)) ? 'stat' : 'skill')
  // An Unopposed skill's check is against the Floor's Difficulty unless the roller says otherwise.
  options.floorDefault ??= options.kind === 'check' && options.difficulty == null && !options.opposed && isUnopposedSkill(actor, options.sources)
  const result = await rollD20(actor, options)
  if (!result) return null
  if (options.pay && !(await options.pay())) return null
  const { roll, mode } = result
  const outcome = options.difficulty != null ? outcomeFor(roll, options.difficulty) : null
  const success = outcome ? SUCCESS_OUTCOMES.includes(outcome) : null
  // A successful Repair check can mend one broken item from its card.
  const repair = !!success && (options.sources ?? []).some((name) => isRepairSkill(name))
  // A Stat Check says so: no Intervene or Help on it.
  if (options.flags?.statCheck || isStatSources(options.sources))
    options.details = `${options.details ?? ''}<p class="hint stat-check-note">${foundry.utils.escapeHTML(game.i18n.localize('CRAWLSPACE.Roll.StatCheckNote'))}</p>`
  // A Called Play the check didn't need goes to the damage instead.
  if (result.playBonus && options.difficulty != null && success && calledPlayUse(roll.total, result.playBonus, options.difficulty, naturalD20(roll)) === 'damage')
    options.details = `${options.details ?? ''}<p class="hint">${foundry.utils.escapeHTML(game.i18n.format('CRAWLSPACE.Aid.PlayToDamage', { n: result.playBonus }))}</p>`
  // A Stat-Opposed check against targets: each target's Difficulty in that stat, and how the roll fared against it.
  const opposed = options.opposed ?? null
  const targets = opposed
    ? (options.targets ?? []).map((target: any) => {
        const difficulty = opposedDifficultyOf(target, opposed, actor)
        const result = outcomeFor(roll, difficulty)
        const label = isNearMiss(roll.total, difficulty, naturalD20(roll)) ? game.i18n.localize('CRAWLSPACE.Roll.NearMiss') : outcomeLabel(result, true)
        return { name: target.name, uuid: target.uuid, difficulty, outcome: label, grade: result, success: SUCCESS_OUTCOMES.includes(result) }
      })
    : []
  const flavor = await foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/chat/check.hbs', {
    label: options.label,
    flavor: options.flavor,
    mode: mode === 'normal' ? '' : game.i18n.localize(`CRAWLSPACE.Roll.Mode.${mode}`),
    outcome: outcome ? (isNearMiss(roll.total, options.difficulty, naturalD20(roll)) ? game.i18n.localize('CRAWLSPACE.Roll.NearMiss') : outcomeLabel(outcome, options.kind !== 'attack')) : null,
    success,
    difficulty: options.difficulty,
    details: options.details ?? '',
    repair,
    opposedStat: opposed ? STATS[opposed].code : '',
    targets,
  })
  const message: any = await roll.toMessage(
    { speaker: ChatMessage.getSpeaker({ actor }), flavor, flags: { crawlspace: { kind: 'check', outcome, difficulty: options.difficulty ?? null, sources: options.sources ?? [], ...(opposed ? { opposed, targets } : {}), ...options.flags } } },
    { messageMode: messageMode() },
  )
  // A Shield Block check that Major or Critically Fails wears the shield down.
  const blockSkill = shieldBlockSkill(actor)
  if (blockSkill && (options.sources ?? []).includes(blockSkill.name)) await wearShields(actor, outcome)
  // An opposed check (Hide in Shadows is INT-Opposed) is graded against its targets: its worst result counts for the
  // no-retry warning, and it succeeds only by beating every target. A Natural 1 is a Critical Fail either way.
  const natural = naturalD20(roll)
  const graded = outcome ?? (natural === 1 ? 'Crit miss' : worstOutcome(targets.map((target: any) => target.grade)))
  const gradedSuccess = success ?? (natural === 1 ? false : targets.length ? targets.every((target: any) => target.success) : null)
  await noteFailedRetry(actor, graded, options.sources)
  // Gameplay stats: the check by its result (an AI Favor reroll swaps it later, combat/ai-favor.ts).
  await countRoll(actor, 'checks', graded)
  if (result.showOff && success) await showOffAward(actor, options.label)
  await afterHideCheck(actor, options.sources, gradedSuccess, natural)
  if (gradedSuccess && isFirstAid(options.sources)) await cureBloodTrail(firstAidPatients(actor))
  await afterAction(actor)
  return { roll, outcome, message }
}

export type AttackSource = {
  label: string
  /** Shown under the name, e.g. the skill a weapon attacks with. */
  subtitle?: string
  img?: string
  modifiers: Modifier[]
  sources: string[]
  damage: AttackDamage
  /** Run before rolling: spend mana or ammunition; false cancels. */
  pay?: () => Promise<boolean>
  ranged?: boolean
  /** Made at range (a ranged weapon, a ranged spell), for the reach and Cover rules; else `ranged`. */
  atRange?: boolean
  /** HTML under the title (an attack's conditions). */
  details?: string
  /** The skill or spell the attack is made with, and its Rank, for the card's tags. */
  skills?: { name: string; rank: number }[]
  /** The item the attack is made with: animation modules key on it (tokens/animations.ts). */
  item?: any
}

/**
 * The speaker for an actor's card, with its token: the actor's own (unlinked) token, the one the user controls,
 * or its first on the scene. Modules that act from the card (Automated Animations) need the token.
 */
export function speakerFor(actor: any) {
  const token =
    actor?.token ??
    canvas?.tokens?.controlled?.find((placeable: any) => placeable.actor === actor)?.document ??
    actor?.getActiveTokens?.(false, true)?.[0] ??
    (game.scenes?.viewed ?? game.scenes?.active)?.tokens?.find((token: any) => token.actorLink && token.actorId === actor?.id) ??
    null
  return ChatMessage.getSpeaker(token ? { actor, token } : { actor })
}


/** The Size rule's classes apart (world setting); 0 turns it off. */
export function sizeRuleThreshold(): number {
  const value = Number(game.settings?.settings?.has('crawlspace.sizeRuleThreshold') ? game.settings.get('crawlspace', 'sizeRuleThreshold') : SIZE_RULE_DEFAULT)
  return Number.isFinite(value) ? Math.floor(value) : SIZE_RULE_DEFAULT
}

/**
 * The Size rule between an attacker and one target, with the line that explains it (empty when it doesn't apply).
 * `scope` picks the wording: a rolled attack (Advantage) or a Mob's declaration (Difficulty ±5).
 */
export function sizeFor(attacker: any, target: any, melee: boolean, scope: 'Attack' | 'Combat' = 'Attack'): SizeEffect & { note: string } {
  const effect = sizeEffect(actorSizeClass(attacker), actorSizeClass(target), sizeRuleThreshold(), melee)
  if (effect.mode === 'normal') return { ...effect, note: '' }
  const key = effect.mode === 'advantage' ? 'SizeLarger' : 'SizeSmaller'
  let note = game.i18n.format(`CRAWLSPACE.${scope}.${key}`, { target: target?.name ?? '', n: Math.abs(effect.difference) })
  if (effect.damage) note += ` · ${game.i18n.format('CRAWLSPACE.Combat.SizeDamage', { n: effect.damage })}`
  return { ...effect, note }
}

/**
 * A damage roll with the Size rule's melee damage added (not doubled by a Critical Hit) when every target it hit
 * qualifies, and the line saying so for the card.
 */
export function withSizeDamage<T extends { undoubled?: string }>(damage: T, hits: { sizeDamage?: number }[]): { damage: T; details?: string } {
  const bonus = sharedSizeDamage(hits)
  if (!bonus) return { damage }
  const note = foundry.utils.escapeHTML(game.i18n.format('CRAWLSPACE.Attack.SizeDamage', { n: bonus }))
  return { damage: { ...damage, undoubled: joinParts(damage.undoubled ?? '', String(bonus)) }, details: `<p class="hint size-note">${note}</p>` }
}

/** Target defense used against an attack: Evade for everyone in CrawlSpace, 5 up or down for a Mob with Advantage or Disadvantage. */
export function targetDefense(actor: any): number {
  const evade = Number(actor?.system?.evade?.total) || 0
  if (actor?.type !== 'mob') return evade
  // A Mob's debuff penalties lower its Evade Difficulty too.
  const penalized = mobPenalized(evade, actor.system?.checkPenalty) ?? evade
  return mobDifficulty(penalized, mobMode(actor, 'evade')) ?? penalized
}

/**
 * Attack every targeted token: one d20 roll, one outcome per target (vs. its Evade), and buttons for
 * Normal, Amazing (+Floor) and Critical (doubled dice) damage.
 */
export async function rollAttack(actor: any, attack: AttackSource, options: { fast?: boolean } = {}) {
  const targets = [...game.user.targets].map((token: any) => token.actor).filter(Boolean)
  // The Size rule, target by target: its Advantage or Disadvantage counts with the effects' (one roll for all of
  // them, as targets' conditions do), and a Melee hit it Disadvantaged adds the attacker's size to the damage.
  const melee = !attack.ranged && !attack.damage.magic
  const sizes = targets.map((target) => sizeFor(actor, target, melee))
  const sizeNotes = sizes.map((size) => size.note).filter(Boolean)
  // An Amazing or Critical Evade against these mobs earned Advantage on this Attack (CRB Degrees of Success in Combat).
  const edge = hasEvadeEdge(actor, targets)
  if (edge) sizeNotes.push(game.i18n.localize('CRAWLSPACE.Combat.EvadeEdgeUsed'))
  // A Ranged Attack or Ranged Spell Attack with a hostile within 5 ft has Disadvantage (rules/proximity.ts); a melee
  // spell (Melee, Touch) doesn't. Cover is the dialog's toggle, offered only when a target is beyond melee reach.
  const distant = attack.atRange ?? !!attack.ranged
  const reach = distant ? hostileInReach(actor) : null
  if (reach) sizeNotes.push(game.i18n.format('CRAWLSPACE.Aid.InReach', { name: reach.name }))
  const cover = coverApplies(distant, targetsInReach(actor, [...game.user.targets]))
  const result = await rollD20(actor, {
    label: attack.label,
    kind: 'attack',
    modifiers: cover ? [...attack.modifiers, coverModifier()] : attack.modifiers,
    sources: [...attack.sources, ...(attack.ranged ? ['Ranged'] : []), ...(attack.damage.magic ? ['Spells'] : [])],
    fast: options.fast,
    targets,
    extraModes: [...sizes.map((size) => size.mode), ...(edge ? ['advantage'] : []), ...(reach ? ['disadvantage'] : [])],
    notes: sizeNotes,
  })
  if (!result) return null
  if (attack.pay && !(await attack.pay())) return null
  if (edge) await spendEvadeEdge(actor, targets)
  await revealOnAttack(actor)
  await spendClueEdge(actor)
  const { roll, mode } = result
  // Damage effects ticked in the dialog add their damage (the base doubles on a Critical Hit, Rank dice don't) or
  // multiply the base dice or the total.
  const ticked = result.modifiers.filter((modifier) => modifier.damage || modifier.undoubled || modifier.diceMultiplier !== undefined || modifier.totalMultiplier !== undefined)
  const product = (key: 'diceMultiplier' | 'totalMultiplier') =>
    ticked.reduce((total, modifier) => total * (modifier[key] ?? 1), attack.damage[key] ?? 1)
  if (ticked.length)
    attack = {
      ...attack,
      damage: {
        ...attack.damage,
        formula: joinParts(attack.damage.formula, ...ticked.map((modifier) => modifier.damage ?? '')),
        rankDice: joinParts(attack.damage.rankDice ?? '', ...ticked.map((modifier) => modifier.undoubled ?? '')),
        diceMultiplier: product('diceMultiplier'),
        totalMultiplier: product('totalMultiplier'),
      },
    }
  const natural = naturalD20(roll)
  const floor = Number(actor?.system?.details?.floor ?? actor?.system?.floor) || 0
  const rows = targets.map((target, index) => {
    // PvP mode: a crawler target Evades against this attack's total instead (effects/table-aids.ts).
    if (pvpTarget(actor, target))
      return { name: target.name, uuid: target.uuid, difficulty: roll.total, outcome: game.i18n.format('CRAWLSPACE.Aid.PvpAwaiting', { total: roll.total }) as any, success: natural !== 1, pvpPending: natural !== 1, sizeDamage: mode === 'disadvantage' ? sizes[index].damage : 0 }
    const difficulty = targetDefense(target)
    const outcome: AttackOutcome = attackOutcome(roll.total, difficulty, natural)
    return {
      name: target.name,
      uuid: target.uuid,
      difficulty,
      outcome,
      success: SUCCESS_OUTCOMES.includes(outcome),
      // The Size rule's melee damage, if the roll ended up Disadvantaged (another reason for Advantage cancelling
      // it leaves the attack un-Disadvantaged, so no bonus).
      sizeDamage: mode === 'disadvantage' ? sizes[index].damage : 0,
    }
  })
  // A Called Play every hit didn't need goes to the damage (not doubled on a Critical Hit).
  const hits = rows.filter((row) => row.success)
  if (result.playBonus && hits.length && hits.every((row) => calledPlayUse(roll.total, result.playBonus, row.difficulty, natural) === 'damage')) {
    attack = { ...attack, damage: { ...attack.damage, rankDice: joinParts(attack.damage.rankDice ?? '', String(result.playBonus)) } }
    sizeNotes.push(game.i18n.format('CRAWLSPACE.Aid.PlayToDamage', { n: result.playBonus }))
  }
  const formula = resolveFormulaTokens(attack.damage.formula, { floor })
  // The card's tags name the skills behind the attack and their Ranks (the attack skill, then each ticked damage
  // effect), then the damage types and the rest. The damage itself is on the damage buttons.
  const rankTag = (name: string, rank: number) => game.i18n.format('CRAWLSPACE.Attack.SkillRank', { name, rank })
  const skillTags = [
    ...(attack.skills ?? []).map((skill) => rankTag(skill.name, skill.rank)),
    ...result.modifiers.filter((modifier) => modifier.skillRank !== undefined).map((modifier) => rankTag(modifier.label, modifier.skillRank ?? 0)),
  ]
  const flavor = await foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/chat/attack.hbs', {
    label: attack.label,
    subtitle: attack.subtitle,
    img: attack.img,
    mode: mode === 'normal' ? '' : game.i18n.localize(`CRAWLSPACE.Roll.Mode.${mode}`),
    tags: [...skillTags, ...damageTags(attack.damage)],
    details: attack.details ?? '',
    notes: sizeNotes,
  })
  const speaker = speakerFor(actor)
  await roll.toMessage(
    {
      speaker,
      flavor,
      flags: {
        crawlspace: {
          kind: 'attack',
          damage: { ...attack.damage, formula, floor },
          label: attack.label,
          subtitle: attack.subtitle ?? '',
          img: attack.img ?? '',
          targets: rows,
          // Debuffs the ticked damage effects give the targets hit (Dirty Fighting's Woozy): buttons on the card.
          effectDebuffs: result.modifiers.filter((modifier) => modifier.debuffs).map((modifier) => ({ label: modifier.label, debuffs: modifier.debuffs })),
          sources: attack.sources,
          itemId: attack.item?.id ?? '',
        },
      },
    },
    { messageMode: messageMode() },
  )
  // Gameplay stats: the attack once, by its natural 1 or 20 or its best result among its targets.
  await countRoll(actor, 'attacks', attackRollOutcome({ natural, outcomes: rows.map((row) => row.outcome) }))
  const hit = new Set(rows.filter((row) => row.success).map((row) => row.uuid))
  playItemAnimation(actor, attack.item, { hitTargets: [...game.user.targets].filter((token: any) => hit.has(token.actor?.uuid)) })
  await afterAction(actor)
  // Damage effect skills ticked for this attack: only one skill used may be marked for advancement.
  const effects = result.modifiers.filter((modifier) => modifier.skillRank !== undefined)
  return { roll, targets: rows, effectSkills: effects.map((modifier) => modifier.label), effectItemIds: effects.map((modifier) => modifier.itemId).filter(Boolean) as string[] }
}

/** Tags under a card's title: damage formula (attacks), types, Armor Piercing, Magic, Area. */
function damageTags(damage: AttackDamage, formula = '') {
  const tag = (key: string) => game.i18n.localize(key)
  return [
    ...(formula ? [formula] : []),
    ...((damage.diceMultiplier ?? 1) !== 1 ? [game.i18n.format('CRAWLSPACE.DamageEffect.DiceTimes', { n: damage.diceMultiplier })] : []),
    ...((damage.totalMultiplier ?? 1) !== 1 ? [game.i18n.format('CRAWLSPACE.DamageEffect.TotalTimes', { n: damage.totalMultiplier })] : []),
    ...damage.types,
    ...(damage.armorPiercing ? [tag('CRAWLSPACE.Item.ArmorPiercing')] : []),
    ...(damage.magic ? [tag('CRAWLSPACE.Item.Magic')] : []),
    ...(damage.area ? [tag('CRAWLSPACE.Item.Area')] : []),
    ...(damage.ignoreDr ? [tag('CRAWLSPACE.Damage.IgnoresDr')] : []),
  ]
}

/** Roll damage and post a card with Apply ×½/×1/×2 and Heal buttons. */
export async function rollDamage(
  actor: any,
  damage: AttackDamage & { floor?: number },
  options: {
    label?: string
    subtitle?: string
    img?: string
    tier?: 'normal' | 'amazing' | 'critical'
    targets?: string[]
    healing?: boolean
    /** Targets whose Shield Block succeeded: their Block toggle starts on. */
    blocked?: string[]
    /** HTML under the title: a healing spell's description and conditions. */
    details?: string
    /** The attack's skills, spells and weapon (for triggered rules). */
    sources?: string[]
    /** Per target (by actor UUID): a failed Evade's extra damage and multiplier, and the note shown on its row. */
    targetMods?: Record<string, { bonus?: number; multiplier?: number; note?: string; dr?: number }>
    /** False for damage the roller's Die Size effects don't touch (falling, explosions). */
    dieSize?: boolean
    /** The item rolled with: a Die Size rule targeting "This item" on it changes this roll. */
    itemId?: string
    /** Shown only on the declaration card it was rolled from: the damage card is hidden from the chat log. */
    onCard?: boolean
    /** Called with the damage card once it is posted (a declaration card shows its total and apply buttons). */
    onMessage?: (message: any) => unknown
  } = {},
) {
  const floor = damage.floor ?? (Number(actor?.system?.details?.floor ?? actor?.system?.floor) || 0)
  // Die Size effects (rules/die-size.ts) on Damage or Healing, the item's name, or the attack's skills and weapon.
  // A debuff's Clean Up damage is the effect's, not the actor's roll.
  if (options.dieSize !== false && !(damage as any).fromDebuff) {
    const names = [options.healing ? 'Healing' : 'Damage', ...String(options.label ?? '').split(':'), options.subtitle ?? '', ...(options.sources ?? []), ...(options.itemId ? [itemRollName(options.itemId)] : [])]
    const change = dieChangeFor(actor?.system?.dieSizes, names)
    if (changesDice(change)) {
      const resize = (formula: string | undefined) => (formula ? resizeFormula(formula, change) : formula)
      damage = { ...damage, formula: resize(damage.formula) ?? '', rankDice: resize(damage.rankDice), undoubled: resize(damage.undoubled) }
    }
  }
  const formula = damageRollFormula(damage, { floor, tier: options.tier })
  if (!formula) return null
  // A formula Foundry can't parse says which formula, rather than the parser's message alone.
  if (!Roll.validate(formula)) {
    ui.notifications.error(game.i18n.format('CRAWLSPACE.Damage.BadFormula', { formula }))
    return null
  }
  const rollData = actor?.getRollData?.() ?? {}
  const roll = Roll.create(formula, rollData)
  await roll.evaluate()
  // Wisp Armor: the spell's Rank 1 base damage, rolled once, caps what this card does to a protected target.
  let magicBase: number | null = null
  const base = damage.magic && !options.healing ? resolveFormulaTokens(damage.baseFormula ?? '', { floor, rank: 1 }) : ''
  if (base) {
    try {
      magicBase = (await Roll.create(base, rollData).evaluate()).total
    } catch {
      magicBase = null
    }
  }
  const tierLabel = options.tier && options.tier !== 'normal' ? game.i18n.localize(`CRAWLSPACE.Damage.Tier.${options.tier}`) : ''
  const flavor = await foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/chat/damage.hbs', {
    label: options.label ?? game.i18n.localize('CRAWLSPACE.Damage.Damage'),
    subtitle: options.subtitle,
    img: options.img,
    tier: tierLabel,
    healing: options.healing,
    tags: options.healing ? [] : damageTags(damage),
    details: options.details ?? '',
  })
  const message = await roll.toMessage(
    {
      speaker: ChatMessage.getSpeaker({ actor }),
      flavor,
      flags: {
        crawlspace: {
          kind: options.healing ? 'healing' : 'damage',
          types: damage.types,
          armorPiercing: !!damage.armorPiercing,
          magic: !!damage.magic,
          area: !!damage.area,
          ignoreDr: !!damage.ignoreDr,
          fromDebuff: damage.fromDebuff ?? '',
          // First Aid's healing also stops Blood Trail when it is applied (effects/table-aids.ts).
          firstAid: !!options.healing && isFirstAid([options.label ?? '']),
          targetMods: options.targetMods ?? {},
          damageKind: damage.kind ?? null,
          magicBase,
          killingBlowSpell: damage.killingBlowSpell,
          tier: options.tier ?? null,
          attacker: actor?.uuid ?? '',
          // The item that dealt it: an area's Splash halves it for tokens only in the splash (effects/areas.ts splashMultiplier).
          itemId: options.itemId ?? '',
          sources: options.sources ?? [],
          targets: options.targets ?? [],
          blocked: options.blocked ?? [],
          ...(options.onCard ? { onCard: true } : {}),
        },
      },
    },
    { messageMode: messageMode() },
  )
  if (message) await options.onMessage?.(message)
  return roll
}
