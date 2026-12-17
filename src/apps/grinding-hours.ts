/**
 * The Grinding Hours window, from the crawler sheet: a crawler's grinding progress (hours toward the next level, hours
 * ground today, the hours banked on each skill and spell), which its owners and the GM can set by hand. Others with
 * the sheet open see it read-only.
 */
import { editGrindingHours, grindingOnDay, grindingThresholds, normalizeGrinding, spendGrindingCheck, type GrindingState } from '../rules/grinding'
import { grindingLevelsGained, grindingSkillCheck, otherCrawlerLevels } from './grinding'
import { rankCap } from '../effects/rank-cap'
import { levelPetsWith } from '../actors/pets'
import { displayDayHours } from '../rules/time'
import { gameDay } from '../game-day'

const t = (key: string, data?: any) => (data ? game.i18n.format(`CRAWLSPACE.GrindingHours.${key}`, data) : game.i18n.localize(`CRAWLSPACE.GrindingHours.${key}`))
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value))

/** Today's grinding state: a new day on the game clock clears the day's hours, as grinding itself does. */
export const grindingToday = (actor: any) => grindingOnDay(normalizeGrinding(actor.getFlag('crawlspace', 'grinding')), gameDay())

/** The sheet's badge: hours toward the next level, out of the level (what it takes to gain one). */
export function grindingBadge(actor: any) {
  const state = grindingToday(actor)
  const level = Math.max(0, Math.floor(Number(actor.system.details?.level) || 0))
  return { hours: state.levelHours, needed: level, tooltip: t('Badge', { hours: state.levelHours, needed: level, today: state.hoursToday }) }
}

const grindable = (actor: any) =>
  actor.items
    .filter((item: any) => ['skill', 'spell'].includes(item.type) && item.name.trim())
    .sort((a: any, b: any) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'skill' ? -1 : 1))

export async function openGrindingHours(actor: any) {
  if (actor?.type !== 'crawler') return
  const editable = actor.isOwner
  const state = grindingToday(actor)
  const level = Math.max(0, Math.floor(Number(actor.system.details?.level) || 0))
  const dayHours = displayDayHours()
  const disabled = editable ? '' : 'disabled'
  const skills = grindable(actor)
  const required = (item: any) => Math.max(1, Math.floor(Number(item.system.rank?.base) || 0))
  const hours = (name: string, value: number, max: number | null, label: string, hint = '') =>
    `<tr><td>${label}${hint ? `<small class="hint">${hint}</small>` : ''}</td><td class="hours"><input type="number" name="${esc(name)}" value="${value}" min="0" ${max === null ? '' : `max="${max}"`} step="1" ${disabled}> <span>/ ${max ?? level}</span></td></tr>`
  const rows = skills
    .map((item: any) => {
      const notes = [t(item.type === 'spell' ? 'Spell' : 'Skill'), t('Rank', { rank: Math.floor(Number(item.system.rank?.base) || 0) }), state.attempted[item.id] === state.day && t('Checked')].filter(Boolean)
      return hours(`skill.${item.id}`, state.skillHours[item.id] ?? 0, required(item), esc(item.name), esc(notes.join(' · ')))
    })
    .join('')
  const content = `<p class="hint">${esc(t(editable ? 'Hint' : 'ReadOnly'))}</p>
    <table class="grinding-hours-table"><tbody>
      ${hours('levelHours', state.levelHours, null, esc(t('LevelHours')), esc(t('LevelHint', { level })))}
      ${hours('hoursToday', state.hoursToday, dayHours, esc(t('HoursToday')), esc(t('TodayHint', { productive: state.productiveToday, day: state.day })))}
    </tbody></table>
    <h4>${esc(t('Banked'))}</h4>${rows ? `<table class="grinding-hours-table"><tbody>${rows}</tbody></table>` : `<p class="hint">${esc(t('NoSkills'))}</p>`}`
  const window = { title: t('Title', { name: actor.name }) }
  const options = { position: { width: 460 }, classes: ['crawlspace', 'grinding-dialog', 'grinding-hours'], rejectClose: false, content, window }
  if (!editable) return foundry.applications.api.DialogV2.prompt({ ...options, ok: { label: t('Close') } })
  const values = await foundry.applications.api.DialogV2.prompt({
    ...options,
    ok: { label: t('Save'), callback: (_event: Event, button: any) => new foundry.applications.ux.FormDataExtended(button.form).object },
  })
  if (!values) return
  const skillHours: Record<string, unknown> = {}
  const skillLimits: Record<string, number> = {}
  for (const item of skills) {
    skillHours[item.id] = (values as any)[`skill.${item.id}`] ?? foundry.utils.getProperty(values, `skill.${item.id}`)
    skillLimits[item.id] = required(item)
  }
  // Read again: a grinding session may have finished while the window was open.
  const before = grindingToday(actor)
  const next = editGrindingHours(before, { levelHours: (values as any).levelHours, hoursToday: (values as any).hoursToday, skillHours }, { dayHours, skillLimits })
  await actor.update({ 'flags.crawlspace.grinding': next })
  return offerThresholds(actor, before, next)
}

/**
 * Hours set by hand that now reach a level or a skill's rank: ask (one window, one line each) whether to level up or
 * make the advancement check now, and run what's ticked as grinding would. Unticked, the hours stay banked.
 */
async function offerThresholds(actor: any, before: GrindingState, after: GrindingState) {
  const level = Math.max(0, Math.floor(Number(actor.system.details?.level) || 0))
  const skills = grindable(actor)
  const found = grindingThresholds(before, after, level, skills.map((item: any) => ({ id: item.id, rank: Math.floor(Number(item.system.rank?.base) || 0), capped: item.system.rank?.base >= rankCap(actor, item.name) })))
  const offers = [
    ...(found.level ? [{ key: 'level', label: t('LevelUpAsk') }] : []),
    ...found.skills.map((id) => ({ key: id, label: t('AdvanceAsk', { name: actor.items.get(id)?.name ?? id }) })),
  ]
  if (!offers.length) return
  const content = `<p class="hint">${esc(t('ReadyHint'))}</p>${offers.map((offer) => `<label class="checkbox"><input type="checkbox" name="${esc(offer.key)}" checked> ${esc(offer.label)}</label>`).join('')}`
  const chosen: string[] | null = await foundry.applications.api.DialogV2.wait({
    window: { title: offers.length === 1 ? offers[0].label : t('ReadyTitle', { name: actor.name }) },
    position: { width: 420 },
    classes: ['crawlspace', 'grinding-dialog', 'grinding-ready'],
    content,
    rejectClose: false,
    buttons: [
      { action: 'yes', label: t('Yes'), default: true, callback: (_event: Event, button: any) => offers.filter((offer) => button.form.elements[offer.key]?.checked).map((offer) => offer.key) },
      { action: 'no', label: t('No') },
    ],
  })
  if (!Array.isArray(chosen) || !chosen.length) return
  // Read again: the actor may have changed while the window was open.
  let state = grindingToday(actor)
  const lines: string[] = []
  const updates: any[] = []
  for (const item of skills) {
    if (!chosen.includes(item.id)) continue
    const rank = Math.floor(Number(item.system.rank?.base) || 0)
    if ((state.skillHours[item.id] ?? 0) < Math.max(1, rank) || state.attempted[item.id] === state.day) continue
    const check = await grindingSkillCheck(actor, item)
    if (check.passed) updates.push({ _id: item.id, 'system.rank.value': item.system.rank.value + 1 })
    state = spendGrindingCheck(state, item.id, rank)
    lines.push(check.line)
  }
  const current = Math.max(0, Math.floor(Number(actor.system.details?.level) || 0))
  let gained = 0
  if (chosen.includes('level') && state.levelHours >= current) {
    gained = await grindingLevelsGained(current, otherCrawlerLevels(actor))
    state = { ...state, levelHours: 0 }
    lines.push(game.i18n.format('CRAWLSPACE.Grinding.LevelResult', { gained, level: current + gained }))
  }
  if (!lines.length) return
  if (updates.length) await actor.updateEmbeddedDocuments('Item', updates)
  await actor.update({ 'flags.crawlspace.grinding': state, ...(gained ? { 'system.details.level': current + gained } : {}) })
  // A level from banked hours levels the crawler's pets as grinding's does.
  if (gained) lines.push(...(await levelPetsWith(actor, gained)))
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="crawlspace chat-card"><h3>${esc(t('Button'))}</h3><ul>${lines.map((line) => `<li>${esc(line)}</li>`).join('')}</ul></div>` })
}
