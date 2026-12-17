/**
 * Triggered rules at the table: when a roll, an attack or damage sets off a rule's trigger, the active GM
 * carries it out. Apply condition puts a condition on the actor or on the other side of the roll, Note adds
 * its text to the chat card, and any other rule is given to the actor as a condition of its own (a cloak's
 * shield slots after a Critical Hit), timed by the source effect's Duration. Roll Check rolls a skill and gives
 * its reward on a good enough result (Gladiator: after a kill, Performance, Amazing Success for +1 Popularity);
 * Reward gives it outright. A rule limited to once per combat (or round, day, floor) counts its uses on the actor.
 */
import { debuffByName } from '../rules/debuffs'
import { floorCheckDc } from '../rules/floor-checks'
import { rollCheck } from '../dice/rolls'
import { giveCondition } from './use-conditions'
import { reduceCondition } from './stacks'
import { meetsTier, REWARD_PATHS, rewardAmount } from './benefit-rules'
import { defenseEvents, limitPeriod, matchTriggers, rollEvents, spendUse, TIER_OUTCOME, type Timing, type TriggerEntry } from './trigger-events'

const CHANNEL = 'system.crawlspace'

export type TriggerContext = {
  timing: Timing
  /** The event has a second moment (a hit's damage landing later). */
  afterPhase: boolean
  /** Who was on the other side: the target of your roll, or the attacker. */
  other?: any
  /** The skills, spells and weapon behind the roll. */
  sources?: string[]
  /** The card the event came from: notes are added to it. */
  message?: any
}

const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))
const json = (value: unknown): any => {
  try {
    return typeof value === 'string' ? JSON.parse(value) : (value ?? {})
  } catch {
    return {}
  }
}

/** The effect a triggered rule lives on. */
function sourceEffect(actor: any, entry: TriggerEntry) {
  const item = entry.itemId ? actor.items.get(entry.itemId) : null
  return item?.effects.get(entry.effectId) ?? actor.effects.get(entry.effectId) ?? null
}

/**
 * Carry out the actor's rules for these events. Runs on the active GM, who may write to every actor; other
 * clients send it there.
 */
export async function fireTriggers(actor: any, events: string[], context: TriggerContext) {
  if (!actor || !events.length) return
  const entries = matchTriggers(actor.system?.triggers ?? [], events, context)
  if (!entries.length) return
  if (!game.user.isActiveGM) {
    if (!game.users.activeGM) return
    game.socket.emit(CHANNEL, {
      type: 'trigger',
      actorUuid: actor.uuid,
      events,
      timing: context.timing,
      afterPhase: context.afterPhase,
      otherUuid: context.other?.uuid ?? '',
      sources: context.sources ?? [],
      messageId: context.message?.id ?? '',
    })
    return
  }
  const notes: string[] = []
  for (const entry of entries) {
    try {
      if (!(await spendLimitedUse(actor, entry))) continue
      const data = json(entry.change.value)
      if (entry.change.key === 'rollCheck') await rollTriggeredCheck(actor, entry, data)
      else if (entry.change.key === 'reward') await giveReward(actor, entry, data)
      else if (entry.change.key === 'note') {
        if (String(data.text ?? '').trim()) notes.push(`<p><i class="fa-solid fa-note-sticky"></i> <strong>${esc(entry.source)}:</strong> ${esc(data.text)}</p>`)
      } else if (entry.change.key === 'applyCondition') await applyTriggeredCondition(actor, entry, data, context)
      else if (entry.change.key === 'reduceCondition') await reduceCondition(data.target === 'other' ? context.other : actor, data.condition, data.stacks)
      else await grantTriggeredRule(actor, entry)
    } catch (error) {
      console.error('CrawlSpace | trigger', entry, error)
    }
  }
  if (!notes.length) return
  const html = `<div class="crawl-trigger-notes">${notes.join('')}</div>`
  if (context.message && game.messages.get(context.message.id)) await context.message.update({ flavor: `${context.message.flavor ?? ''}${html}` })
  else await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: html })
}

/** Where a limited rule's uses are kept on the actor (flag keys can't hold dots). */
const useKey = (entry: TriggerEntry) => `${entry.itemId || 'actor'}-${entry.effectId}-${entry.index}`

/** A limited rule (once per combat): false when its uses for this period are spent, else counts one. */
async function spendLimitedUse(actor: any, entry: TriggerEntry) {
  if (!entry.limit) return true
  const combat = game.combat?.started ? game.combat : null
  const period = limitPeriod(entry.limit, {
    combatId: combat?.id ?? null,
    round: combat?.round,
    worldTime: game.time.worldTime,
    floor: actor.system?.details?.floor ?? actor.system?.floor,
  })
  const key = useKey(entry)
  const { allowed, record } = spendUse(actor.getFlag('crawlspace', 'triggerUses')?.[key], period, entry.uses)
  if (allowed && record) await actor.setFlag('crawlspace', 'triggerUses', { [key]: record })
  return allowed
}

/** Roll Check: roll the named skill as an Unopposed Check against the floor's DC, and reward a good enough result. */
async function rollTriggeredCheck(actor: any, entry: TriggerEntry, data: any) {
  const name = String(data.skill ?? '').trim()
  if (!name) return
  const skill = actor.items.find((item: any) => ['skill', 'spell'].includes(item.type) && item.name.trim().toLowerCase() === name.toLowerCase())
  const floor = Number(actor.system?.details?.floor ?? actor.system?.floor) || 0
  const result = await rollCheck(actor, {
    label: `${entry.source}: ${skill?.name ?? name}`,
    kind: 'check',
    modifiers: skill ? skill.checkModifiers() : [],
    sources: [skill?.name ?? name],
    fast: true,
    difficulty: floorCheckDc(floor, 'skill'),
  })
  if (result && meetsTier(result.outcome, data.atLeast)) await giveReward(actor, entry, data)
}

/** Reward: Popularity, gold or AI Favor added, or Health Bar slots healed, with a line in chat; or Health Bar slots lost. */
async function giveReward(actor: any, entry: TriggerEntry, data: any) {
  const kind = String(data.award || 'popularity')
  const amount = rewardAmount(data.amount ?? '1', Number(actor.system?.details?.floor ?? actor.system?.floor) || 0)
  if (!amount) return
  if (kind === 'heal') await actor.applyHealing(amount, { source: entry.source })
  // A cost: the health card says it (with its own Undo), so no reward line.
  else if (kind === 'loseSlots') return void (await actor.loseHealthSlots(amount, { source: entry.source }))
  else {
    const path = REWARD_PATHS[kind as keyof typeof REWARD_PATHS]
    if (!path || foundry.utils.getProperty(actor, path) === undefined) return
    await actor.update({ [path]: (Number(foundry.utils.getProperty(actor, path)) || 0) + amount })
  }
  const label = game.i18n.format(`CRAWLSPACE.Rules.Reward.${kind}`, { amount })
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="crawl-trigger-notes"><p><i class="fa-solid fa-trophy"></i> <strong>${esc(entry.source)}:</strong> ${esc(label)}</p></div>`,
  })
}

/** Apply condition: a standard condition by name, or a dropped effect (by UUID), on the actor or the other side. */
async function applyTriggeredCondition(actor: any, entry: TriggerEntry, data: any, context: TriggerContext) {
  const target = data.target === 'other' ? context.other : actor
  const name = String(data.condition ?? '').trim()
  if (!target || !name) return
  const stacks = Math.max(1, Math.floor(Number(data.stacks) || 1))
  const debuff = debuffByName(name)
  if (debuff) return target.addDebuff(debuff.id, stacks)
  const effect: any = await fromUuid(name)
  if (effect?.documentName === 'ActiveEffect') return giveCondition(effect, target)
  console.warn(`CrawlSpace | ${entry.source}: no condition named "${name}"`)
}

/** Any other rule: the actor gets it as a condition of its own. Firing again refreshes it. */
async function grantTriggeredRule(actor: any, entry: TriggerEntry) {
  const effect = sourceEffect(actor, entry)
  const key = `${entry.itemId}.${entry.effectId}.${entry.index}`
  const old = actor.effects.filter((existing: any) => existing.flags?.crawlspace?.triggeredFrom === key)
  if (old.length) await actor.deleteEmbeddedDocuments('ActiveEffect', old.map((existing: any) => existing.id))
  await actor.createEmbeddedDocuments('ActiveEffect', [
    {
      name: entry.source,
      img: effect?.img ?? 'icons/svg/aura.svg',
      origin: effect?.uuid,
      system: { changes: [{ ...entry.change, phase: 'initial' }], conditionType: 'buff', durationText: effect?.system?.durationText ?? '' },
      flags: { crawlspace: { triggeredFrom: key } },
    },
  ])
}

/** An attack or check card: the roller's result triggers, and each target's defense triggers. */
async function fromCard(message: any) {
  const flags = message.flags?.crawlspace
  if (!flags) return
  const actor = ChatMessage.getSpeakerActor(message.speaker)
  if (flags.kind === 'attack') {
    for (const row of flags.targets ?? []) {
      const target: any = await fromUuid(row.uuid)
      const afterPhase = !!row.success
      if (actor) await fireTriggers(actor, rollEvents(row.outcome), { timing: 'before', afterPhase, other: target, sources: flags.sources, message })
      if (target) await fireTriggers(target, defenseEvents(row.outcome), { timing: 'before', afterPhase, other: actor, message })
    }
  } else if (flags.kind === 'check' && flags.outcome && actor) {
    await fireTriggers(actor, rollEvents(flags.outcome), { timing: 'before', afterPhase: false, sources: flags.sources, message })
  }
}

/** Damage from a hit landed: the "after" half of the hit's triggers, for both sides. */
export async function afterHit(target: any, options: { tier?: string; attacker?: string; sources?: string[] }) {
  const outcome = options.tier ? TIER_OUTCOME[options.tier] : null
  if (!outcome) return
  const attacker: any = options.attacker ? await fromUuid(options.attacker) : null
  await fireTriggers(target, defenseEvents(outcome), { timing: 'after', afterPhase: true, other: attacker })
  if (attacker) await fireTriggers(attacker, rollEvents(outcome), { timing: 'after', afterPhase: true, other: target, sources: options.sources })
}

/** A foe dropped to 0 health: the attacker's Kill rules, for the attack's sources. */
export async function afterKill(target: any, options: { attacker?: string; sources?: string[] }) {
  const attacker: any = options.attacker ? await fromUuid(options.attacker) : null
  if (!attacker || attacker === target) return
  await fireTriggers(attacker, ['kill'], { timing: 'before', afterPhase: false, other: target, sources: options.sources })
}

/** Damaged, healed, dying or Clean Up: one moment, so every timing fires. */
export const fireEvent = (actor: any, event: string) => fireTriggers(actor, [event], { timing: 'before', afterPhase: false })

/** A player's client asked the GM to carry out triggers it can't write. */
export async function triggerRequest(request: any) {
  const actor: any = await fromUuid(request.actorUuid)
  if (actor?.documentName !== 'Actor') return
  const other = request.otherUuid ? await fromUuid(request.otherUuid) : undefined
  const message = request.messageId ? game.messages.get(request.messageId) : undefined
  await fireTriggers(actor, Array.isArray(request.events) ? request.events.map(String) : [], {
    timing: request.timing === 'after' ? 'after' : 'before',
    afterPhase: !!request.afterPhase,
    other,
    sources: Array.isArray(request.sources) ? request.sources.map(String) : [],
    message,
  })
}

export function registerTriggers() {
  Hooks.on('createChatMessage', (message: any) => {
    if (game.user.isActiveGM) void fromCard(message).catch((error) => console.error('CrawlSpace | triggers', error))
  })
}
