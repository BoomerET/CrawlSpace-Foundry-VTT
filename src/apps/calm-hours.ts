/**
 * Calm hours on the clock. Hourly Recovery otherwise only happens when someone runs it; with this setting, each whole
 * hour the clock passes with a party crawler out of combat, the GM is asked whether they rested through it, and the
 * crawlers the GM ticks get an Hourly Recovery for it without the clock moving again. Calm time is counted from each
 * crawler's `calmSince` (actors/calm.ts): when their combat ended or their last rest finished.
 */
import { calmHeld, restartCalm } from '../actors/calm'
import { partyCrawlers } from '../actors/party'
import { calmHoursDue, clockCalmHours } from '../rules/mana-recovery'
import { actorCombat } from '../settings/mana'
import { restParty } from './upkeep'

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Upkeep.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Upkeep.${key}`))

export const calmHourRecoveryOn = () => game.settings.get('crawlspace', 'calmHourRecovery') === true

type Due = { actor: any; since: number; hours: number }

/** One question at a time: hours that come due while it is open are asked about once it is answered. */
let asking = false

/** The active GM's check, run whenever the clock moves: ask about the calm hours now due, if any. */
export async function checkCalmHours() {
  if (asking || calmHeld() || !game.user.isActiveGM || !calmHourRecoveryOn()) return
  const now = game.time.worldTime
  const due: Due[] = []
  asking = true
  try {
    for (const actor of partyCrawlers()) {
      if (actor.type !== 'crawler') continue
      const since = actor.getFlag('crawlspace', 'calmSince')
      // Fighting isn't calm: the count starts again when the combat ends.
      if (actorCombat(actor)) {
        if (since !== undefined) await actor.unsetFlag('crawlspace', 'calmSince')
        continue
      }
      // Not counted yet, or the clock went back: count from now.
      if (typeof since !== 'number' || since > now) {
        await restartCalm([actor], now)
        continue
      }
      const hours = calmHoursDue(since, now)
      if (hours > 0) due.push({ actor, since, hours })
    }
    if (due.length) await settle(due, await askCalm(due))
  } finally {
    asking = false
  }
}

/** The GM's answer: hours allowed for each crawler's UUID (0 for no recovery). */
async function askCalm(due: Due[]): Promise<Map<string, number>> {
  const esc = foundry.utils.escapeHTML
  const rows = due
    .map(({ actor, hours }) => {
      const pick = hours > 1 ? `<input type="number" name="hours-${actor.id}" value="${hours}" min="0" max="${hours}" step="1" style="width:4em">` : ''
      return `<div style="display:flex;align-items:center;gap:0.5em;margin:0.25em 0"><label class="checkbox" style="flex:1"><input type="checkbox" name="calm-${actor.id}" checked> ${esc(actor.name)}</label><span class="hint">${t('CalmHours', { hours })}</span>${pick}</div>`
    })
    .join('')
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: t('CalmTitle'), icon: 'fa-solid fa-mug-hot' },
    content: `<p>${t('CalmPrompt')}</p>${rows}`,
    buttons: [
      {
        action: 'allow',
        label: t('CalmAllow'),
        icon: 'fa-solid fa-heart',
        default: true,
        callback: (_event: Event, button: any) => {
          const form = button.form
          return due.map(({ actor, hours }) => {
            if (!form.elements[`calm-${actor.id}`]?.checked) return [actor.uuid, 0]
            const picked = hours > 1 ? Math.floor(Number(form.elements[`hours-${actor.id}`]?.value)) : hours
            return [actor.uuid, Number.isFinite(picked) ? Math.max(0, Math.min(hours, picked)) : hours]
          })
        },
      },
      { action: 'deny', label: t('CalmDeny'), icon: 'fa-solid fa-xmark', callback: () => [] },
    ],
    rejectClose: false,
  })
  // Closing the window is the same as No recovery: those hours are not calm.
  return new Map(Array.isArray(answer) ? (answer as [string, number][]) : [])
}

/** Recover the allowed hours, then count calm time on from the end of the hours asked about. */
async function settle(due: Due[], allowed: Map<string, number>) {
  // A rest or a combat while the question was open has already restarted (or stopped) these crawlers' calm time.
  const current = due.filter(({ actor, since }) => actor.getFlag('crawlspace', 'calmSince') === since)
  const groups = new Map<number, Due[]>()
  for (const entry of current) {
    const hours = allowed.get(entry.actor.uuid) ?? 0
    if (hours > 0) groups.set(hours, [...(groups.get(hours) ?? []), entry])
  }
  for (const [hours, entries] of groups) {
    const byUuid = new Map(entries.map((entry) => [entry.actor.uuid, entry]))
    await restParty(
      entries.map(({ actor }) => actor),
      'hourly',
      hours,
      {
        advance: false,
        clock: true,
        // Mana Recovery house rule: a Meditation is its hour's mana.
        calmFor: (actor: any) => {
          const entry = byUuid.get(actor.uuid)!
          return clockCalmHours(entry.hours, hours, actor.getFlag('crawlspace', 'meditations') ?? [], entry.since, actor.getFlag('crawlspace', 'meditationsCounted') ?? -Infinity)
        },
      },
    )
  }
  for (const { actor, since, hours } of current) {
    const end = since + hours * 3600
    await actor.update({ 'flags.crawlspace.calmSince': end, 'flags.crawlspace.meditationsCounted': Math.max(end, actor.getFlag('crawlspace', 'meditationsCounted') ?? -Infinity) })
  }
}

export function registerCalmHours() {
  game.settings.register('crawlspace', 'calmHourRecovery', {
    name: 'CRAWLSPACE.Settings.CalmHourRecovery.Name',
    hint: 'CRAWLSPACE.Settings.CalmHourRecovery.Hint',
    scope: 'world',
    config: true,
    restricted: true,
    type: Boolean,
    default: true,
    // Turned on: count from now, not from whenever calm time was last recorded.
    onChange: (value: boolean) => {
      if (value && game.user.isActiveGM) void restartCalm(partyCrawlers())
    },
  })
  Hooks.on('updateWorldTime', () => {
    if (game.user.isActiveGM) void checkCalmHours()
  })
  // Combat over: calm time starts for the crawlers who fought.
  Hooks.on('deleteCombat', (combat: any) => {
    if (!game.user.isActiveGM || !combat.started) return
    void restartCalm(combat.combatants.map((combatant: any) => combatant.actor).filter(Boolean))
  })
}
