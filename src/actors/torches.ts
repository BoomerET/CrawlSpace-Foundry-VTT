/**
 * Torches and other light gear (rules/light-items.ts). Lighting one switches its light effect on for the actor (the
 * same switch as the sheet's Effects tab, flags.crawlspace.offEffects) and equips it; actors/light.ts then lights the
 * actor's tokens. A light with a time limit burns on the game clock while it is lit: its effect's start is set when
 * it is lit (less what it burned before), and when the time runs out the light goes out and one of the stack is used
 * up, instead of core deleting the stack's light effect. The active GM's client keeps the burn times.
 */
import { actorTurnedOff, itemEffectKey } from '../data/effect'
import { EQUIPPABLE_TYPES } from '../data/items'
import { speakerFor } from '../dice/rolls'
import { timedActors } from '../time'
import { durationText } from '../rules/time'
import { LIGHT_GEAR_TYPES, afterBurnOut, burnRemaining, burnSeconds, burnedSeconds, hasLightRule, litStartTime, pickLight } from '../rules/light-items'

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Torch.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Torch.${key}`))
const report = (error: any) => console.error('CrawlSpace | torches', error)

/** The item's own effect with a Light rule, if it is light gear. */
export function lightEffectOf(item: any): any | null {
  if (!item || !LIGHT_GEAR_TYPES.has(item.type)) return null
  return item.effects?.find((effect: any) => effect.transfer && hasLightRule(effect.system?.changes ?? effect.changes)) ?? null
}

/** How long the light burns in seconds, or null when it has no time limit. */
export const burnTotal = (effect: any) => burnSeconds(effect?.duration?.seconds)

/** The actor's light gear. */
export const lightItemsOf = (actor: any): any[] => (actor?.items?.contents ?? [...(actor?.items ?? [])]).filter((item: any) => lightEffectOf(item))

/** Is this light shining (its effect switched on, the gear equipped and whole)? */
export const isLit = (item: any) => !!lightEffectOf(item)?.active

const startTime = (effect: any) => {
  const time = effect?.start?.time
  return time === null || time === undefined ? null : Number(time)
}

/** Seconds of burn left on a light with a time limit (null without one). */
export function burnLeft(item: any): number | null {
  const effect = lightEffectOf(item)
  const total = burnTotal(effect)
  if (!effect || total === null) return null
  return burnRemaining({ total, startTime: startTime(effect), burned: effect.flags?.crawlspace?.burned, now: game.time.worldTime })
}

/** Equipping a burning light (a torch) leaves it unlit: only lighting it from the HUD or the sheet does. */
export function staysOffOnEquip(actor: any, key: string) {
  const [itemId, effectId] = key.split('.')
  const effect = actor?.items?.get(itemId)?.effects?.get(effectId)
  return !!effect && effect === lightEffectOf(effect.parent) && burnTotal(effect) !== null
}

async function setOff(actor: any, key: string, off: boolean) {
  const keys = new Set<string>(actor.flags?.crawlspace?.offEffects ?? [])
  if (keys.has(key) === off) return
  if (off) keys.add(key)
  else keys.delete(key)
  await actor.setFlag('crawlspace', 'offEffects', [...keys])
}

/** Light or put out one piece of light gear. Lighting equips it; the burn clock follows (syncBurn). */
export async function setLit(item: any, lit: boolean) {
  const actor = item.actor
  const effect = lightEffectOf(item)
  if (!actor || !effect) return
  if (lit) {
    if (item.system?.broken) return ui.notifications.warn(t('Broken', { name: item.name }))
    if (effect.disabled) await effect.update({ disabled: false })
    if (EQUIPPABLE_TYPES.has(item.type) && !item.system.equipped) await item.update({ 'system.equipped': true })
  }
  await setOff(actor, itemEffectKey(effect), !lit)
}

/** The token HUD's torch button: put out the lit light, or light one. */
export async function toggleTorch(actor: any) {
  const now = game.time.worldTime
  const choice = pickLight(
    lightItemsOf(actor).map((item: any) => {
      const effect = lightEffectOf(item)
      const total = burnTotal(effect)
      return {
        id: item.id,
        lit: !!effect.active,
        usable: !item.system?.broken && (total === null || burnRemaining({ total, startTime: startTime(effect), burned: effect.flags?.crawlspace?.burned, now }) > 0),
        burned: Number(effect.flags?.crawlspace?.burned) || 0,
        burns: total !== null,
      }
    }),
  )
  const item = choice && actor.items.get(choice.id)
  if (item) await setLit(item, choice.light)
}

// One queue per actor, so a burn-out and the hooks its updates fire never interleave.
const queues = new Map<string, Promise<unknown>>()
function queue(actor: any, task: () => Promise<unknown>) {
  const next = (queues.get(actor.uuid) ?? Promise.resolve()).then(task, task).catch(report)
  queues.set(actor.uuid, next)
  return next
}

/**
 * Keep each burning light's clock in step with whether it is lit: a newly lit one starts (less what it burned
 * before), a put-out one keeps what it burned. Unequipping or breaking a lit torch puts it out. One that has run
 * out burns out.
 */
async function syncBurn(actor: any) {
  const now = game.time.worldTime
  for (const item of lightItemsOf(actor)) {
    const effect = lightEffectOf(item)
    const total = burnTotal(effect)
    if (total === null) continue
    const started = startTime(effect)
    const burned = Number(effect.flags?.crawlspace?.burned) || 0
    if (effect.active && started === null) {
      await effect.update({ start: { ...foundry.documents.ActiveEffect.getEffectStart(), time: litStartTime(now, burned) }, 'duration.expired': false, 'flags.crawlspace.-=burned': null })
    } else if (!effect.active && started !== null) {
      await effect.update({ start: null, 'flags.crawlspace.burned': burnedSeconds({ total, startTime: started, now }) })
      // Gear that stopped working (unequipped, broken) puts its torch out, so equipping it again doesn't relight it.
      if (!effect.disabled && !actorTurnedOff(effect)) await setOff(actor, itemEffectKey(effect), true)
    }
    if (effect.active && burnRemaining({ total, startTime: startTime(effect), burned, now }) <= 0) await burnOut(item)
  }
}

/** A light ran out: it goes out, and one of the stack is used up (the item goes when it was the last). */
async function burnOut(item: any) {
  const actor = item.actor
  const effect = lightEffectOf(item)
  if (!actor || !effect) return
  const plan = afterBurnOut(item.system?.quantity)
  if (plan.remove) await item.delete()
  else {
    await effect.update({ start: null, 'duration.expired': false, 'flags.crawlspace.-=burned': null })
    await setOff(actor, itemEffectKey(effect), true)
    await item.update({ 'system.quantity': plan.quantity })
  }
  await ChatMessage.create({
    content: `<p>${t(plan.remove ? 'BurnedOutLast' : 'BurnedOut', { name: foundry.utils.escapeHTML(item.name), left: plan.remove ? 0 : plan.quantity })}</p>`,
    speaker: speakerFor(actor),
    flags: { crawlspace: { kind: 'torch' } },
  })
}

const sync = (actor: any) => {
  if (game.user.isActiveGM && actor?.documentName === 'Actor' && lightItemsOf(actor).some((item: any) => burnTotal(lightEffectOf(item)) !== null)) queue(actor, () => syncBurn(actor))
}

/** The token HUD's torch button, at the top of the left column. */
function addHudButton(hud: any, html: HTMLElement) {
  const root = html instanceof HTMLElement ? html : (html as any)?.[0]
  const actor = hud.actor ?? hud.document?.actor
  const column = root?.querySelector?.('.col.left')
  if (!column || !actor?.isOwner || column.querySelector('[data-crawl-torch]')) return
  const lights = lightItemsOf(actor)
  if (!lights.length) return
  const lit = lights.find((item: any) => isLit(item))
  const button = document.createElement('button')
  button.type = 'button'
  button.className = `control-icon crawl-torch${lit ? ' active' : ''}`
  button.dataset.crawlTorch = ''
  const named = lit ?? lights[0]
  const left = burnLeft(named)
  const label = lit ? t('PutOut', { name: lit.name }) : t('Light', { name: named.name })
  button.dataset.tooltip = left === null ? label : `${label} (${t('Left', { time: durationText(left) || '0 seconds' })})`
  button.setAttribute('aria-label', label)
  button.innerHTML = '<i class="fa-solid fa-fire-flame-curved" inert></i>'
  button.addEventListener('click', async (event) => {
    event.preventDefault()
    event.stopPropagation()
    await toggleTorch(actor)
    hud.render?.()
  })
  column.prepend(button)
}

export function registerTorches() {
  Hooks.on('renderTokenHUD', addHudButton)
  // A torch comes unlit: it only burns once lit.
  Hooks.on('createItem', (item: any) => {
    const actor = item.parent
    const effect = lightEffectOf(item)
    if (!game.user.isActiveGM || actor?.documentName !== 'Actor' || !effect || burnTotal(effect) === null) return
    if (!effect.disabled && !actorTurnedOff(effect)) queue(actor, () => setOff(actor, itemEffectKey(effect), true))
  })
  Hooks.on('updateItem', (item: any) => sync(item.parent))
  Hooks.on('updateActor', (actor: any, change: any) => {
    if (foundry.utils.hasProperty(change, 'flags.crawlspace.offEffects')) sync(actor)
  })
  Hooks.on('updateActiveEffect', (effect: any) => {
    if (effect.parent?.documentName === 'Item' && lightEffectOf(effect.parent) === effect) sync(effect.actor)
  })
  // Core deletes a timed effect when it runs out; a torch's light instead burns out one torch of the stack.
  Hooks.on('preDeleteActiveEffect', (effect: any) => {
    const item = effect.parent
    if (item?.documentName !== 'Item' || !item.actor || lightEffectOf(item) !== effect) return
    const total = burnTotal(effect)
    if (total === null || startTime(effect) === null) return
    if (burnRemaining({ total, startTime: startTime(effect), now: game.time.worldTime }) > 0) return
    if (game.user.isActiveGM) sync(item.actor)
    return false
  })
  Hooks.on('updateWorldTime', () => {
    if (game.user.isActiveGM) for (const actor of timedActors()) sync(actor)
  })
  // Torches lit before burn times were kept start burning now.
  Hooks.once('ready', () => {
    if (game.user.isActiveGM) for (const actor of timedActors()) sync(actor)
  })
}
