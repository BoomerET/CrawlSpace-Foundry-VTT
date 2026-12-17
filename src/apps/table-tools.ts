/**
 * GM table tools (the CarlRPG controls' Table Tools button): call for a check (each crawler, a Party Check, or an
 * Escalating Check with several Difficulties), Falling damage, and the travel pace and hours. Also the level
 * awards the book gives for Boss kills, crawler kills and quests, offered to the GM as cards. Nothing applies
 * itself: the GM clicks.
 */
import { gmTool, registerGmTool } from '../socket'
import { advanceTime } from '../time'
import { gameDay } from '../game-day'
import { partyCrawlers } from '../actors/party'
import { levelPetsWith } from '../actors/pets'
import { BOSS_KILL_CARD } from '../rules/crawler-awards'
import { naturalD20, penaltyModifiers, rollCheck, rollDamage, type Modifier } from '../dice/rolls'
import { STATS, type StatKey } from '../config'
import { floorCheckDc } from '../rules/floor-checks'
import { attackOutcome, outcomeLabel, SUCCESS_OUTCOMES, type AttackOutcome } from '../rules/core'
import { escalatingSteps, fallingDice, parseDifficulties, partyCheckResult, travelEnduranceChecks, bossLevels, crawlerKillLevels } from '../rules/crb-rules'

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Tools.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Tools.${key}`))
const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))
const { DialogV2 } = foundry.applications.api
const SYSTEM_SPEAKER = () => ({ alias: game.i18n.localize('CRAWLSPACE.Combat.SystemAI') })
const partyFloor = () => Math.floor(Number(partyCrawlers()[0]?.system?.details?.floor) || 1)

/* ------------------------------------------------------------------ */
/*  Call for a check                                                   */
/* ------------------------------------------------------------------ */

type GroupRoll = { uuid: string; name: string; total?: number; natural?: number; outcome?: AttackOutcome }
type GroupCheck = { check: string; stat?: StatKey; difficulties: number[]; party: boolean; failDebuff?: string; rolls: GroupRoll[] }

const statFor = (check: string): StatKey | undefined =>
  (Object.keys(STATS) as StatKey[]).find((key) => [STATS[key].code, STATS[key].label, key].some((name) => String(name).toLowerCase() === check.trim().toLowerCase()))

function groupCard(data: GroupCheck) {
  const rows = data.rolls.map((roll) => {
    const steps = roll.total !== undefined ? escalatingSteps(roll.total, data.difficulties, roll.natural) : []
    const result =
      roll.total === undefined
        ? `<button type="button" data-crawl-action="group-check-roll" data-actor="${esc(roll.uuid)}"><i class="fa-solid fa-dice-d20"></i> ${esc(t('Roll'))}</button>`
        : `<b>${roll.total}</b> · <span class="outcome ${SUCCESS_OUTCOMES.includes(roll.outcome as AttackOutcome) ? 'success' : 'failure'}">${esc(outcomeLabel(roll.outcome as AttackOutcome, true))}</span>${data.difficulties.length > 1 ? ` <small class="hint">${esc(t('Steps', { steps: steps.join(', ') || '—' }))}</small>` : ''}`
    return `<li><span class="target-name">${esc(roll.name)}</span> ${result}</li>`
  })
  let summary = ''
  if (data.party) {
    const tally = partyCheckResult(data.rolls.map((roll) => ({ name: roll.name, outcome: roll.outcome ?? null })))
    summary = `<p class="outcome ${tally.complete ? (tally.success ? 'success' : 'failure') : ''}">${esc(t(tally.complete ? (tally.success ? 'PartySuccess' : 'PartyFail') : 'PartyWaiting', { successes: tally.successes, needed: tally.needed }))}</p><p class="hint">${esc(t('PartyRule'))}</p>`
  }
  const dcs = data.difficulties.join(' / ')
  return `<div class="crawl-card group-check"><h4 class="card-title">${esc(t(data.party ? 'PartyCheck' : 'GroupCheck', { check: data.check }))}</h4><p class="damage-tags"><span class="tag" data-dc>DC ${esc(dcs)}</span>${data.failDebuff ? `<span class="tag">${esc(t('FailGives', { debuff: data.failDebuff }))}</span>` : ''}</p><ul class="attack-targets">${rows.join('')}</ul>${summary}</div>`
}

/** GM: post a Call for a Check card. */
export async function postGroupCheck(data: Omit<GroupCheck, 'rolls'>, actors: any[]) {
  const check: GroupCheck = { ...data, rolls: actors.map((actor) => ({ uuid: actor.uuid, name: actor.name })) }
  return ChatMessage.create({ content: groupCard(check), speaker: SYSTEM_SPEAKER(), flags: { crawlspace: { kind: 'groupCheck', groupCheck: check } } })
}

/** A crawler's owner: roll their part of a Call for a Check card. */
export async function rollGroupCheck(message: any, actorUuid: string) {
  const data: GroupCheck = message.flags?.crawlspace?.groupCheck
  const actor: any = await fromUuid(actorUuid)
  if (!data || !actor?.isOwner) return ui.notifications.warn(t('NotYours'))
  const skill = data.stat ? null : actor.items.find((item: any) => item.type === 'skill' && item.name.toLowerCase() === data.check.toLowerCase())
  const stat = data.stat
  const modifiers: Modifier[] = skill
    ? skill.checkModifiers()
    : stat
      ? [{ label: STATS[stat].label, value: Number(actor.system.attributes?.[stat]?.mod) || 0, stat }, ...penaltyModifiers(actor)]
      : penaltyModifiers(actor)
  const result = await rollCheck(actor, {
    label: data.check,
    kind: 'check',
    modifiers,
    sources: stat ? [STATS[stat].code, STATS[stat].label] : [skill?.name ?? data.check],
    difficulty: data.difficulties[0],
    flags: { partyCheck: data.party, ...(stat ? { statCheck: true } : {}) },
  })
  if (!result) return
  return gmTool('groupCheckRecord', message.id, actorUuid, result.roll.total, naturalD20(result.roll) ?? 0)
}

async function recordGroupCheck(userId: string, messageId: string, actorUuid: string, total: number, natural: number) {
  const message = game.messages.get(messageId)
  const data: GroupCheck = foundry.utils.deepClone(message?.flags?.crawlspace?.groupCheck)
  const actor: any = await fromUuid(actorUuid)
  const user = game.users.get(userId)
  if (!message || !data || !actor || !user || (!user.isGM && !actor.testUserPermission(user, 'OWNER'))) return
  const entry = data.rolls.find((roll) => roll.uuid === actorUuid)
  if (!entry || entry.total !== undefined) return
  entry.total = Math.floor(Number(total) || 0)
  entry.natural = Math.floor(Number(natural) || 0)
  entry.outcome = attackOutcome(entry.total, data.difficulties[0], entry.natural)
  await message.update({ content: groupCard(data), 'flags.crawlspace.groupCheck': data })
  // An Endurance check for travel that fails gives Fatigued (stackable).
  if (data.failDebuff && !SUCCESS_OUTCOMES.includes(entry.outcome)) await actor.addDebuff(data.failDebuff)
}

async function openGroupCheck() {
  const crawlers = partyCrawlers()
  const skills = [...new Set(crawlers.flatMap((actor: any) => actor.items.filter((item: any) => item.type === 'skill').map((item: any) => item.name)))].sort()
  const stats = Object.values(STATS).map((stat) => stat.code)
  const list = [...stats, ...skills].map((name) => `<option value="${esc(name)}"></option>`).join('')
  const people = crawlers.map((actor: any) => `<label><input type="checkbox" name="who" value="${esc(actor.uuid)}" checked> ${esc(actor.name)}</label>`).join('')
  const answer = await DialogV2.prompt({
    window: { title: t('CallCheck') },
    rejectClose: false,
    content: `<div class="form-group"><label>${esc(t('Check'))}</label><input type="text" name="check" list="crawl-group-checks" required><datalist id="crawl-group-checks">${list}</datalist></div>
      <div class="form-group"><label>${esc(t('Difficulty'))}</label><input type="text" name="dc" value="${floorCheckDc(partyFloor(), 'skill')}"></div>
      <p class="hint">${esc(t('DifficultyHint'))}</p>
      <label><input type="checkbox" name="party"> ${esc(t('AsParty'))}</label>
      <fieldset><legend>${esc(t('Who'))}</legend>${people}</fieldset>`,
    ok: {
      label: t('Post'),
      callback: (_event: Event, button: any) => {
        const form = button.form
        return { check: String(form.elements.check.value).trim(), dc: String(form.elements.dc.value), party: !!form.elements.party.checked, who: [...form.querySelectorAll('[name="who"]:checked')].map((input: any) => input.value) }
      },
    },
  })
  const difficulties = answer ? parseDifficulties(answer.dc) : []
  if (!answer?.check || !difficulties.length) return
  const actors = crawlers.filter((actor: any) => answer.who.includes(actor.uuid))
  return postGroupCheck({ check: answer.check, stat: statFor(answer.check), difficulties, party: answer.party }, actors)
}

/* ------------------------------------------------------------------ */
/*  Falling                                                            */
/* ------------------------------------------------------------------ */

async function openFalling() {
  const tokens = [...new Set([...(canvas?.tokens?.controlled ?? []), ...game.user.targets])].filter((token: any) => token.actor)
  if (!tokens.length) return ui.notifications.warn(t('FallingNoTokens'))
  const feet = await DialogV2.prompt({
    window: { title: t('Falling') },
    rejectClose: false,
    content: `<p class="hint">${esc(t('FallingHint', { names: tokens.map((token: any) => token.name).join(', ') }))}</p><div class="form-group"><label>${esc(t('Feet'))}</label><input type="number" name="feet" value="10" min="0" step="5"></div>`,
    ok: { label: t('Fall'), callback: (_event: Event, button: any) => Math.floor(Number(button.form.elements.feet.value) || 0) },
  })
  const dice = fallingDice(feet ?? 0)
  if (!dice) return
  // Safe Fall (External Buff): no damage, and they land on their feet.
  const safe = (actor: any) => actor?.effects?.some((effect: any) => !effect.disabled && (effect.statuses?.has('safe-fall') || /^safe fall\b/i.test(effect.name)))
  const caught = tokens.map((token: any) => token.actor).filter(safe)
  if (caught.length) ui.notifications.info(t('SafeFall', { names: caught.map((actor: any) => actor.name).join(', ') }))
  const actors = tokens.map((token: any) => token.actor).filter((actor: any) => !safe(actor))
  if (!actors.length) return
  await rollDamage(actors[0], { formula: `${dice}d6`, types: ['Bludgeoning'] }, { label: t('FallingCard', { feet }), targets: actors.map((actor: any) => actor.uuid), dieSize: false })
  // Landing knocks them prone.
  for (const actor of actors) await actor.addDebuff('take-down')
}

/* ------------------------------------------------------------------ */
/*  Travel                                                             */
/* ------------------------------------------------------------------ */

/** Today's travel log: the hours travelled on this game-clock day (a new day starts the count again). */
const travelToday = () => {
  const log: any = game.settings.get('crawlspace', 'travelLog') ?? {}
  return Number(log.day) === gameDay() ? Math.floor(Number(log.hours) || 0) : 0
}

async function openTravel() {
  const pace = String(game.settings.get('crawlspace', 'travelPace') ?? 'normal')
  const hours = travelToday()
  const option = (value: string) => `<option value="${value}" ${pace === value ? 'selected' : ''}>${esc(game.i18n.localize(`CRAWLSPACE.Aid.Pace.${value}`))}</option>`
  const answer = await DialogV2.prompt({
    window: { title: t('Travel') },
    rejectClose: false,
    content: `<div class="form-group"><label>${esc(game.i18n.localize('CRAWLSPACE.Aid.Pace.Name'))}</label><select name="pace">${option('fast')}${option('normal')}${option('slow')}</select></div>
      <p class="hint">${esc(game.i18n.localize('CRAWLSPACE.Aid.Pace.Hint'))}</p>
      <p>${esc(t('TravelSoFar', { hours }))}</p>
      <div class="form-group"><label>${esc(t('TravelAdd'))}</label><input type="number" name="add" value="0" min="0"></div>
      <p class="hint">${esc(t('TravelClockHint'))}</p>`,
    ok: { label: t('Save'), callback: (_event: Event, button: any) => ({ pace: button.form.elements.pace.value, add: Math.max(0, Math.floor(Number(button.form.elements.add.value) || 0)) }) },
  })
  if (!answer) return
  await game.settings.set('crawlspace', 'travelPace', answer.pace)
  if (!answer.add) return
  // The clock moves an hour at a time, like grinding: a new day on the clock starts the day's count again.
  let log = { day: gameDay(), hours: travelToday() }
  let checks = 0
  try {
    for (let hour = 0; hour < answer.add; hour++) {
      await advanceTime(3600)
      const day = gameDay()
      if (day !== log.day) log = { day, hours: 0 }
      // Each 2 hours past 10 in a day: an Endurance check, or Fatigued.
      checks += travelEnduranceChecks(log.hours, 1)
      log.hours += 1
    }
  } catch (error: any) {
    ui.notifications.error(error.message)
  } finally {
    await game.settings.set('crawlspace', 'travelLog', log)
  }
  for (let index = 0; index < checks; index++)
    await postGroupCheck({ check: game.i18n.localize('CRAWLSPACE.Tools.Endurance'), difficulties: [floorCheckDc(partyFloor(), 'skill')], party: false, failDebuff: 'fatigued' }, partyCrawlers())
}

/* ------------------------------------------------------------------ */
/*  Level awards                                                       */
/* ------------------------------------------------------------------ */

/**
 * GM: a card offering levels to some crawlers, with the button that gives them. A boss's card also offers Crawler
 * Awards for them (awards: the boss it was for), and the GM is asked about that when it arrives (apps/awards.ts).
 */
export async function offerLevels(title: string, actors: any[], amount: number, note = '', awards?: { victimUuid: string }) {
  if (!actors.length || (amount <= 0 && !awards)) return
  const uuids = esc(actors.map((actor) => actor.uuid).join(','))
  const levels = amount > 0 ? `<button type="button" data-crawl-action="award-levels" data-uuids="${uuids}" data-amount="${amount}"><i class="fa-solid fa-arrow-up"></i> ${esc(t('AwardLevels', { n: amount }))}</button>` : ''
  const prize = awards ? `<button type="button" data-crawl-action="open-awards" data-uuids="${uuids}"><i class="fa-solid fa-trophy"></i> ${esc(game.i18n.localize('CRAWLSPACE.Awards.Title'))}</button>` : ''
  await ChatMessage.create({
    speaker: SYSTEM_SPEAKER(),
    whisper: ChatMessage.getWhisperRecipients('GM'),
    content: `<div class="crawl-card level-award"><h4 class="card-title">${esc(title)}</h4>${note ? `<p class="hint">${esc(note)}</p>` : ''}<p>${esc(actors.map((actor) => actor.name).join(', '))}</p><div class="card-buttons">${levels}${prize}</div></div>`,
    ...(awards ? { flags: { crawlspace: { kind: BOSS_KILL_CARD, victimUuid: awards.victimUuid, actorUuids: actors.map((actor) => actor.uuid) } } } : {}),
  })
}

/** GM: the Award button. */
export async function awardLevels(button: HTMLElement) {
  if (!game.user.isGM) return ui.notifications.warn(t('GMOnly'))
  const amount = Math.floor(Number(button.dataset.amount) || 0)
  const names: string[] = []
  const pets: string[] = []
  for (const uuid of String(button.dataset.uuids ?? '').split(',').filter(Boolean)) {
    const actor: any = await fromUuid(uuid)
    if (actor?.type !== 'crawler') continue
    await actor.update({ 'system.details.level': (Number(actor.system.details.level) || 0) + amount })
    names.push(actor.name)
    // Awarded levels are level-ups like any other: the crawler's pets level with it.
    pets.push(...(await levelPetsWith(actor, amount)))
  }
  button.setAttribute('disabled', '')
  if (names.length) await ChatMessage.create({ speaker: SYSTEM_SPEAKER(), content: `<div class="crawl-card level-award"><p>${esc(t('Awarded', { names: names.join(', '), n: amount }))}</p>${pets.length ? `<ul>${pets.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>` : ''}</div>` })
}

/** A Boss or a crawler went down to a crawler's damage (effects/kill-marks.ts): offer the levels. */
export async function offerKillLevels(killer: any, victim: any, party: any[] = [killer], { again = false } = {}) {
  if (victim.type === 'mob' && victim.system?.kind === 'boss') {
    const tier = String(victim.system.bossTier ?? 'Neighborhood')
    // Killed again after it was counted: no more levels, only the awards.
    if (again) return offerLevels(t('BossAgain', { name: victim.name, tier }), party, 0, t('BossAgainNote'), { victimUuid: victim.uuid })
    return offerLevels(t('BossLevels', { name: victim.name, tier }), party, bossLevels(tier), '', { victimUuid: victim.uuid })
  }
  if (victim.type === 'crawler' || (victim.type === 'mob' && victim.system?.crawler)) {
    const roll = await Roll.create('1d6').evaluate()
    const killerLevel = Number(killer.system.details?.level) || 0
    const victimLevel = Number(victim.system.details?.level ?? victim.system.level) || 0
    return offerLevels(t('CrawlerLevels', { killer: killer.name, name: victim.name }), [killer], crawlerKillLevels(Number(roll.total) || 1, killerLevel, victimLevel), t('CrawlerLevelsNote', { roll: roll.total, killer: killerLevel, victim: victimLevel }))
  }
}

/* ------------------------------------------------------------------ */

export async function openTableTools() {
  if (!game.user.isGM) return
  const choice = await DialogV2.wait({
    window: { title: t('Title') },
    rejectClose: false,
    content: `<p class="hint">${esc(t('Hint'))}</p>`,
    buttons: [
      { action: 'check', label: t('CallCheck'), icon: 'fa-solid fa-dice-d20' },
      { action: 'falling', label: t('Falling'), icon: 'fa-solid fa-person-falling' },
      { action: 'travel', label: t('Travel'), icon: 'fa-solid fa-route' },
    ],
  })
  if (choice === 'check') return openGroupCheck()
  if (choice === 'falling') return openFalling()
  if (choice === 'travel') return openTravel()
}

export function registerTableTools() {
  registerGmTool('groupCheckRecord', recordGroupCheck)
  // A quest marked completed: offer the party its level (at least one; the GM can give more by hand).
  let known = new Map<string, string>()
  const snapshot = () => new Map<string, string>(((game.settings.get('crawlspace', 'quests') as any[]) ?? []).map((quest: any) => [quest.id, quest.status]))
  Hooks.once('ready', () => (known = snapshot()))
  Hooks.on('updateSetting', (setting: any) => {
    if (setting.key !== 'crawlspace.quests' || !game.user.isActiveGM) return
    const now = snapshot()
    for (const quest of (game.settings.get('crawlspace', 'quests') as any[]) ?? [])
      if (quest.status === 'completed' && known.get(quest.id) !== 'completed') void offerLevels(t('QuestLevels', { name: quest.name }), partyCrawlers(), 1, t('QuestLevelsNote'))
    known = now
  })
}
