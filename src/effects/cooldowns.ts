/** Cooldowns (cooldowns.ts): actor-owned ActiveEffects use Foundry's clock and expiry. */
import { compactTime, durationEvent, durationSeconds } from '../rules/time'

const pending = new Set<string>()

export type CooldownUse = { key: string; name: string; duration: string; img?: string }

/** Find the running cooldown for an item or a stable inherent-spell grant. */
export function cooldownFor(actor: any, key: string) {
  return actor?.effects.find((effect: any) => {
    if (effect.getFlag('crawlspace', 'cooldownKey') !== key || effect.disabled || effect.duration.expired) return false
    const end = effect.getFlag('crawlspace', 'cooldownEnd')
    return end == null || game.time.worldTime < end
  }) ?? null
}

/** Remaining world time, or the original conditional text for a manual/event cooldown. */
export function cooldownLabel(effect: any) {
  const end = effect.getFlag('crawlspace', 'cooldownEnd')
  return end == null ? effect.system.durationText : compactTime(end - game.time.worldTime)
}

/**
 * How far a timed cooldown has run, 0 (just started) to 1 (up), for the hotlist's sweep; null for one that waits on
 * an event (a rest, the end of combat). Cooldowns made before they kept their start use the effect's own start.
 */
export function cooldownProgress(effect: any): number | null {
  const end = effect?.getFlag('crawlspace', 'cooldownEnd')
  if (end == null) return null
  const start = Number(effect.getFlag('crawlspace', 'cooldownStart') ?? effect.duration?.startTime ?? effect._source?.start?.time)
  const total = end - start
  if (!Number.isFinite(total) || total <= 0) return 0
  return Math.min(1, Math.max(0, (game.time.worldTime - start) / total))
}

/**
 * Running cooldowns keep up with Foundry's clock inside `root`: time-left labels ([data-cooldown-id]), the hover
 * text of the hourglass badges ([data-cooldown-tip]), and the hotlist buttons' sweep ([data-cooldown-sweep]).
 */
export function refreshCooldowns(root: HTMLElement, actor: any) {
  for (const label of root.querySelectorAll<HTMLElement>('[data-cooldown-id]')) {
    const effect = actor.effects.get(label.dataset.cooldownId)
    if (effect) label.textContent = cooldownLabel(effect)
  }
  for (const badge of root.querySelectorAll<HTMLElement>('[data-cooldown-tip]')) {
    const effect = actor.effects.get(badge.dataset.cooldownTip)
    if (effect) badge.dataset.tooltip = game.i18n.format('CRAWLSPACE.Hotlist.OnCooldown', { remaining: cooldownLabel(effect) })
  }
  for (const sweep of root.querySelectorAll<HTMLElement>('[data-cooldown-sweep]')) {
    const progress = cooldownProgress(actor.effects.get(sweep.dataset.cooldownSweep))
    if (progress != null) sweep.style.setProperty('--cooldown-done', `${Math.floor(progress * 360)}deg`)
  }
}

/** Item cooldowns and granted spells share the same gate and only start after a completed use. */
export async function withCooldowns(actor: any, uses: CooldownUse[], action: () => Promise<any>) {
  const entries = [...new Map(uses.filter((use) => use.duration?.trim()).map((use) => [use.key, use])).values()]
  for (const use of entries) {
    const effect = cooldownFor(actor, use.key)
    if (effect || pending.has(`${actor.uuid}:${use.key}`)) {
      ui.notifications.warn(game.i18n.format('CRAWLSPACE.Time.OnCooldown', { name: use.name, remaining: effect ? cooldownLabel(effect) : use.duration }))
      return null
    }
  }
  for (const use of entries) pending.add(`${actor.uuid}:${use.key}`)
  try {
    const result = await action()
    if (!result) return result
    await startCooldowns(actor, entries)
    return result
  } finally {
    for (const use of entries) pending.delete(`${actor.uuid}:${use.key}`)
  }
}

/** Start (or restart) cooldowns now: a timed one counts down on Foundry's clock, the rest end on an event. */
export async function startCooldowns(actor: any, uses: CooldownUse[]) {
  const entries = [...new Map(uses.filter((use) => use.duration?.trim()).map((use) => [use.key, use])).values()]
  for (const use of entries) {
    const seconds = durationSeconds(use.duration)
    if (seconds === 0) continue
    const expiry = durationEvent(use.duration)
    const old = actor.effects.filter((effect: any) => effect.getFlag('crawlspace', 'cooldownKey') === use.key)
    if (old.length) await actor.deleteEmbeddedDocuments('ActiveEffect', old.map((effect: any) => effect.id))
    await actor.createEmbeddedDocuments('ActiveEffect', [{
      name: game.i18n.format('CRAWLSPACE.Time.CooldownName', { name: use.name }),
      img: use.img || 'icons/svg/clockwork.svg',
      transfer: false,
      // Cooldowns are bookkeeping, not conditions: no icon on the token.
      showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER,
      duration: seconds === null ? { value: null, units: 'seconds', expiry } : { value: seconds, units: 'seconds' },
      system: { changes: [], durationText: use.duration },
      flags: { crawlspace: { cooldownKey: use.key, cooldownStart: game.time.worldTime, cooldownEnd: seconds === null ? null : game.time.worldTime + seconds } },
    }])
  }
}

/** Is this effect a skill, spell or granted spell's cooldown? */
export const isCooldown = (effect: any) => !!effect?.flags?.crawlspace?.cooldownKey

/** Cooldowns made before they hid their token icon: the active GM hides it once on load. */
export function registerCooldownIcons() {
  Hooks.once('ready', async () => {
    if (!game.user.isActiveGM) return
    const NONE = CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER
    const actors = [...game.actors, ...game.scenes.contents.flatMap((scene: any) => scene.tokens.contents.filter((token: any) => !token.actorLink && token.actor).map((token: any) => token.actor))]
    for (const actor of actors) {
      const updates = actor.effects.filter((effect: any) => isCooldown(effect) && effect.showIcon !== NONE).map((effect: any) => ({ _id: effect.id, showIcon: NONE }))
      if (updates.length) await actor.updateEmbeddedDocuments('ActiveEffect', updates)
    }
  })
}

/** Cooldown identity for an embedded skill or spell. */
export function itemCooldown(item: any): CooldownUse {
  // Its cooldown at its current Rank (Rank upgrades and step tables, data/items.ts).
  return { key: `item:${item.id}`, name: item.name, duration: item.system.cooldownAtRank ?? item.system.cooldown ?? '', img: item.img }
}
