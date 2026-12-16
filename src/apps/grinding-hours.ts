/**
 * The Grinding Hours window, from the crawler sheet: a crawler's grinding progress (hours toward the next level, hours
 * ground today, the hours banked on each skill and spell), which its owners and the GM can set by hand. Others with
 * the sheet open see it read-only.
 */
import { editGrindingHours, grindingOnDay, normalizeGrinding } from '../rules/grinding'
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
  const next = editGrindingHours(grindingToday(actor), { levelHours: (values as any).levelHours, hoursToday: (values as any).hoursToday, skillHours }, { dayHours, skillLimits })
  return actor.update({ 'flags.crawlspace.grinding': next })
}
