/** Grinding: actual hours, overtime fatigue, daily checks and level progress (partyUpkeepActions.ts). */
import { normalizeGrinding, creditGrindingHour, creditGrindingAid, grindingOnDay, isUniqueLowestCrawler } from '../rules/grinding'
import { displayDayHours } from '../rules/time'
import { gameDay } from '../game-day'
import { floorCheckDc } from '../rules/floor-checks'
import { rankCap } from '../effects/rank-cap'
import { rollD20, naturalD20, penaltyModifiers } from '../dice/rolls'
import { advanceTime } from '../time'
import { holdCalm, restartCalm } from '../actors/calm'
import { askGrindingOwner, cancelGrindingAsks } from '../socket'
import { levelPetsWith } from '../actors/pets'

const t = (key: string, data?: any) => data ? game.i18n.format(`CRAWLSPACE.Grinding.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Grinding.${key}`)
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value))

/** What a crawler's chooser needs to assign its hours: plain data, so it can travel to the owning player's client. */
export type GrindingAsk = {
  actorName: string
  required: number
  banked: number
  skills: { id: string; name: string; progress: number; rank: number; capacity: number }[]
}
export type GrindingAnswer = Record<string, number> | null

/** The active player who owns this crawler (the one playing it as their character first), or none: then the GM chooses. */
function grindingOwner(actor: any) {
  const owners = game.users.filter((user: any) => user.active && !user.isGM && actor.testUserPermission(user, 'OWNER'))
  return owners.find((user: any) => user.character?.id === actor.id) ?? owners[0] ?? null
}

/** The hours add up to what's required, each within its skill's limit. */
export function allocationValid(ask: GrindingAsk, answer: GrindingAnswer) {
  if (!answer || typeof answer !== 'object') return false
  return ask.skills.every((skill) => Number.isSafeInteger(answer[skill.id]) && answer[skill.id] >= 0 && answer[skill.id] <= skill.capacity)
    && ask.skills.reduce((sum, skill) => sum + answer[skill.id], 0) === ask.required
}

/** Close this client's allocation windows: those for the given asks, or all of them (the session was cancelled). */
export function closeAllocationWindows(ids?: string[]) {
  for (const app of foundry.applications.instances.values()) {
    if (!app.options?.classes?.includes('grinding-allocate')) continue
    if (!ids || ids.some((id) => app.id === `crawlspace-grinding-${id}`)) app.close()
  }
}

/** The allocation window, on whichever client chooses: asks again until the hours add up, null if closed. */
export async function promptAllocation(ask: GrindingAsk, id?: string): Promise<GrindingAnswer> {
  while (true) {
    const answer = await foundry.applications.api.DialogV2.prompt({
      ...(id ? { id: `crawlspace-grinding-${id}` } : {}),
      window: { title: `${t('Title')} - ${ask.actorName}` }, position: { width: 560 }, classes: ['crawlspace', 'grinding-dialog', 'grinding-allocate'], rejectClose: false,
      content: `<p>${t('Allocate', { hours: ask.required, banked: ask.banked })}</p>${ask.skills.map((skill) => `<div class="form-group"><label>${esc(skill.name)} (${t('Progress', { hours: skill.progress, rank: skill.rank })})</label><input name="${esc(skill.id)}" type="number" min="0" max="${skill.capacity}" value="0"></div>`).join('')}`,
      ok: { callback: (_event: Event, button: any) => Object.fromEntries(ask.skills.map((skill) => [skill.id, Number(button.form.elements[skill.id].value)])) },
    })
    if (!answer) return null
    if (allocationValid(ask, answer)) return answer
    ui.notifications.warn(t('AllocateError', { hours: ask.required }))
  }
}

/** Run every chooser at once; the first refusal closes the rest and cancels the session. */
async function askAll(tasks: (() => Promise<GrindingAnswer>)[]) {
  let cancelled = false
  const results = await Promise.all(tasks.map((task) => task().then((answer) => {
    if (!answer && !cancelled) {
      cancelled = true
      cancelGrindingAsks()
      closeAllocationWindows()
    }
    return answer
  })))
  return cancelled ? null : results
}

/** The levels a crawler gains from grinding: 1d2 for the party's single lowest-level crawler, one otherwise. */
export async function grindingLevelsGained(level: number, otherLevels: number[]) {
  return isUniqueLowestCrawler(level, otherLevels) ? (await Roll.create('1d2').evaluate()).total : 1
}

/** The other crawlers' levels, for the lowest-crawler rule. */
export const otherCrawlerLevels = (actor: any) =>
  game.actors.filter((other: any) => other.type === 'crawler' && other.uuid !== actor.uuid).map((other: any) => other.system.details.level)

/** A skill's or spell's grinding check, once its banked hours reach its rank: the d20 total against the rank. */
export async function grindingSkillCheck(actor: any, item: any, fatigue = 0) {
  const rank = item.system.rank.base
  const result = await rollD20(actor, { label: item.name, kind: 'check', modifiers: [...penaltyModifiers(actor), { label: t('Fatigue'), value: -fatigue }], fast: true })
  const passed = result!.roll.total >= rank
  return { passed, line: t('CheckResult', { name: item.name, total: result!.roll.total, rank, result: t(passed ? 'Advanced' : 'NotAdvanced') }) }
}

export async function openGrinding(actors: any[], hours = 1, policy: { advance?: boolean } = {}) {
  if (!game.user.isGM) return
  // Grinding hours are the crawlers' alone: pets, mounts and minions never grind (their ranks follow the floor and
  // their levels follow their crawler's level-ups, actors/pets.ts levelPetsWith).
  actors = actors.filter((actor: any) => actor?.type === 'crawler')
  if (!actors.length) return
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > 30) throw new Error(t('HoursError'))
  // Modules may add their own sections to the window (CrawlSpace Atlas: the grinding areas used), and read them back
  // from `crawlspace.grindingComplete` once the session is done.
  const sections: string[] = []
  Hooks.callAll('crawlspace.grindingOptions', sections, { actors, hours })
  const options = await foundry.applications.api.DialogV2.prompt({
    window: { title: t('Title') }, position: { width: 560 }, classes: ['crawlspace', 'grinding-dialog'], rejectClose: false,
    content: `<p>${t('Hint')}</p><div class="form-group"><label>${t('Aid')}</label><select name="aid"><option value="none">${t('None')}</option><option value="neighborhood">${t('Neighborhood')}</option><option value="borough">${t('Borough')}</option></select></div>${sections.join('')}`,
    ok: { callback: (_event: Event, button: any) => ({ aid: button.form.elements.aid.value, values: new foundry.applications.ux.FormDataExtended(button.form).object }) },
  })
  if (!options) return
  const levels = game.actors.filter((actor: any) => actor.type === 'crawler').map((actor: any) => ({ uuid: actor.uuid, level: actor.system.details.level }))
  const prepared: any[] = []
  // Validate the entire party before rolling or changing time.
  for (const actor of actors) {
    // The grinding day is the game clock's day (the dayLength setting): a new day starts a fresh one.
    const state = grindingOnDay(normalizeGrinding(actor.getFlag('crawlspace', 'grinding')), gameDay())
    const endurance = actor.items.find((item: any) => item.type === 'skill' && /^endurance$/i.test(item.name.trim()))
    if (state.hoursToday + hours > displayDayHours()) throw new Error(t('DayError', { name: actor.name, hours: displayDayHours() }))
    if (state.hoursToday + hours > 5 && !endurance) throw new Error(t('EnduranceError', { name: actor.name }))
    prepared.push({ actor, base: JSON.stringify({ grinding: actor.getFlag('crawlspace', 'grinding'), level: actor.system.details.level, items: actor.items.map((item: any) => [item.id, item.system.rank?.value]) }), state, endurance, fatigue: 0, lines: [], updates: [] })
  }
  for (const entry of prepared) {
    const { actor, endurance } = entry
    let state = entry.state
    for (let hour = 0; hour < hours; hour++) {
      let productive = true
      if (state.hoursToday >= 5) {
        const result = await rollD20(actor, { label: t('Overtime'), kind: 'check', sources: ['Endurance'], modifiers: [...endurance.checkModifiers(), { label: t('Fatigue'), value: -entry.fatigue }], fast: true })
        const natural = naturalD20(result!.roll)
        const dc = floorCheckDc(actor.system.details.floor, 'skill')
        productive = natural === 20 || (natural !== 1 && result!.roll.total >= dc)
        if (!productive) entry.fatigue++
        entry.lines.push(t('HourResult', { hour: state.hoursToday + 1, total: result!.roll.total, dc, result: t(productive ? 'Productive' : 'Failed') }))
      }
      state = creditGrindingHour(state, productive)
    }
    state = creditGrindingAid(state, options.aid)
    const skills = actor.items.filter((item: any) => ['skill', 'spell'].includes(item.type) && item.name.trim())
    const capacity = (item: any) => Math.max(0, Math.max(1, item.system.rank.base) - (state.skillHours[item.id] ?? 0))
    entry.skills = skills
    entry.ask = {
      actorName: actor.name,
      required: Math.min(state.unassignedHours, skills.reduce((sum: number, item: any) => sum + capacity(item), 0)),
      banked: state.levelHours,
      skills: skills.map((item: any) => ({ id: item.id, name: item.name, progress: state.skillHours[item.id] ?? 0, rank: item.system.rank.base, capacity: capacity(item) })),
    } satisfies GrindingAsk
    entry.state = state
  }
  // Each crawler's owning player picks its skills on their own client, all at once; a crawler with no active
  // player owner is the GM's to choose, as before. One refusal cancels the whole session.
  const owners = prepared.map((entry) => grindingOwner(entry.actor))
  const waiting = prepared.flatMap((entry, index) => owners[index] ? [`${entry.actor.name} (${owners[index]!.name})`] : [])
  if (waiting.length) ui.notifications.info(t('Waiting', { names: waiting.join(', ') }))
  const answers = await askAll(prepared.map((entry, index) => async () => {
    const owner = owners[index]
    if (!owner) return promptAllocation(entry.ask)
    const answer = await askGrindingOwner(owner.id, entry.ask)
    // The player left before choosing: the GM chooses for them.
    if (answer === 'gone') return promptAllocation(entry.ask)
    if (answer === 'cancelled') return null
    if (answer) ui.notifications.info(t('Chose', { user: owner.name, name: entry.actor.name }))
    else ui.notifications.warn(t('Declined', { user: owner.name, name: entry.actor.name }))
    return answer
  }))
  if (!answers) return
  for (const [index, entry] of prepared.entries()) {
    const { actor, skills } = entry
    const state = entry.state
    // A player's answer is checked again here, as the GM's own would be.
    if (!allocationValid(entry.ask, answers[index])) throw new Error(t('AllocateError', { hours: entry.ask.required }))
    const allocations = answers[index]!
    for (const item of skills) {
      const rank = item.system.rank.base
      state.skillHours[item.id] = (state.skillHours[item.id] ?? 0) + allocations![item.id]
      if (state.skillHours[item.id] < Math.max(1, rank) || state.attempted[item.id] === state.day || rank >= rankCap(actor, item.name)) continue
      const check = await grindingSkillCheck(actor, item, entry.fatigue)
      if (check.passed) entry.updates.push({ _id: item.id, 'system.rank.value': item.system.rank.value + 1 })
      state.skillHours[item.id] -= Math.max(1, rank)
      state.attempted[item.id] = state.day
      entry.lines.push(check.line)
    }
    state.unassignedHours = 0
    entry.level = actor.system.details.level
    if (state.levelHours >= entry.level) {
      const others = levels.filter((other: any) => other.uuid !== actor.uuid).map((other: any) => other.level)
      const gained = await grindingLevelsGained(entry.level, others)
      entry.level += gained
      state.levelHours = 0
      entry.lines.push(t('LevelResult', { gained, level: entry.level }))
    }
    entry.state = state
  }
  for (const entry of prepared) if (entry.base !== JSON.stringify({ grinding: entry.actor.getFlag('crawlspace', 'grinding'), level: entry.actor.system.details.level, items: entry.actor.items.map((item: any) => [item.id, item.system.rank?.value]) })) throw new Error(t('Changed'))
  // Grinding isn't calm time: the clock starts counting it again for the grinders afterwards (apps/calm-hours.ts).
  if (policy.advance !== false) await holdCalm(() => advanceTime(hours * 3600))
  await restartCalm(prepared.map((entry) => entry.actor))
  for (const entry of prepared) {
    if (entry.updates.length) await entry.actor.updateEmbeddedDocuments('Item', entry.updates)
    const gained = entry.level - (Number(entry.actor.system.details.level) || 0)
    await entry.actor.update({ 'flags.crawlspace.grinding': entry.state, 'system.details.level': entry.level })
    // A level reached through grinding levels the crawler's pets as any level-up does; the hours stay the crawler's.
    if (gained > 0) entry.lines.push(...(await levelPetsWith(entry.actor, gained)))
    for (let index = 0; index < entry.fatigue; index++) await entry.actor.addDebuff('fatigued')
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: entry.actor }), content: `<div class="crawlspace chat-card"><h3>${t('Title')}</h3><p>${t('Summary', { hours, productive: entry.state.productiveToday, level: entry.state.levelHours })}</p><ul>${entry.lines.map((line: string) => `<li>${esc(line)}</li>`).join('')}</ul></div>` })
  }
  // The session is done (a cancelled one never gets here): modules act on what their sections asked for.
  Hooks.callAll('crawlspace.grindingComplete', { actors, hours, aid: options.aid, values: options.values ?? {} })
}
