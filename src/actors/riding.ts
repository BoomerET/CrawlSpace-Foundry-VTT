/**
 * Riding a mount: with the rider's token selected, hover the mount and press M to get on or off. A rider sits on
 * its mount's token and they move together, whichever of the two is dragged. A mount must be at least one size
 * larger than its rider, and a pet can only be ridden with an equipped saddle. Getting on or off is a Move Action.
 */
import { canCarry, sizeValue } from '../rules/pets'
import { CREATURE_SIZES } from '../config'

const t = (key: string, data: Record<string, unknown> = {}) => game.i18n.format(`CRAWLSPACE.Riding.${key}`, data)

/** A size as a value: a number ("5") or a size name ("Large"). */
export function sizeOf(actor: any) {
  const text = String(actor?.system?.details?.size ?? actor?.system?.size ?? '').trim()
  const named = CREATURE_SIZES.find((size) => size.name.toLowerCase() === text.toLowerCase())
  return sizeValue(named ? named.value : text)
}

/** Can this actor carry a rider? A mount, or a pet with an equipped saddle. */
function rideable(actor: any) {
  if (actor?.type !== 'companion') return false
  if (actor.system.kind === 'mount') return true
  return actor.system.kind === 'pet' && actor.items.some((item: any) => item.system?.equipped && /saddle/i.test(item.name))
}

const riderOf = (mount: any) => mount?.flags?.crawlspace?.rider ?? ''
const mountOf = (rider: any) => rider?.flags?.crawlspace?.riding ?? ''

const card = (actor: any, text: string) =>
  ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content: `<div class="crawl-card"><p>${text}</p></div>` })

/** Get on or off: the selected token rides the hovered one. */
export async function toggleMount() {
  const rider = canvas.tokens?.controlled?.[0]?.document
  const mount = canvas.tokens?.hover?.document
  if (!rider || !mount || rider.id === mount.id) return ui.notifications.warn(t('HowTo'))
  const esc = foundry.utils.escapeHTML
  if (riderOf(mount) === rider.id) return dismount(rider, mount)
  if (!rideable(mount.actor)) return ui.notifications.warn(t('NotRideable', { name: mount.name }))
  if (!canCarry(sizeOf(mount.actor), sizeOf(rider.actor))) return ui.notifications.warn(t('TooSmall', { mount: mount.name, rider: rider.name }))
  if (riderOf(mount)) return ui.notifications.warn(t('Taken', { name: mount.name }))
  // Off another mount first.
  const previous = mountOf(rider) ? rider.parent.tokens.get(mountOf(rider)) : null
  if (previous) await dismount(rider, previous, { quiet: true })
  await mount.update({ 'flags.crawlspace.rider': rider.id })
  await rider.update({ sort: Math.max(rider.sort ?? 0, (mount.sort ?? 0) + 1), 'flags.crawlspace.riding': mount.id })
  await place(rider, seat(rider, mount))
  return card(rider.actor, t('Mounted', { rider: esc(rider.name), mount: esc(mount.name) }))
}

async function dismount(rider: any, mount: any, options: { quiet?: boolean } = {}) {
  await mount.update({ 'flags.crawlspace.-=rider': null })
  // Off to the side of the mount.
  await rider.update({ 'flags.crawlspace.-=riding': null })
  await place(rider, { x: pos(mount).x + mount.width * canvas.grid.size, y: pos(mount).y })
  if (!options.quiet) return card(rider.actor, t('Dismounted', { rider: foundry.utils.escapeHTML(rider.name), mount: foundry.utils.escapeHTML(mount.name) }))
}

/** Where a token is going: its saved position, not where its animation has got to. */
const pos = (token: any) => ({ x: Number(token._source?.x ?? token.x), y: Number(token._source?.y ?? token.y) })

/** Where a rider sits on its mount: centred on it. */
const seat = (rider: any, mount: any) => ({
  x: pos(mount).x + ((mount.width - rider.width) * canvas.grid.size) / 2,
  y: pos(mount).y + ((mount.height - rider.height) * canvas.grid.size) / 2,
})

/** Move a token as part of the ride: walls and movement cost don't stop a rider staying on its mount. */
async function place(token: any, target: { x: number; y: number }) {
  const at = pos(token)
  if (at.x === target.x && at.y === target.y) return
  return token.move([{ x: target.x, y: target.y }], { method: 'api', constrainOptions: { ignoreWalls: true, ignoreCost: true }, crawlspaceRide: true })
}

/** One of the pair moved: the other follows, so the rider stays in its seat. */
async function follow(token: any, changes: any, options: any, userId: string) {
  if (!('x' in changes || 'y' in changes)) return
  const isMount = !!riderOf(token)
  const partner = token.parent.tokens.get(riderOf(token) || mountOf(token))
  if (!partner) return
  // The mover's client moves the partner when it can; otherwise the active GM does.
  const mover = game.users.get(userId)
  const canMove = partner.testUserPermission?.(mover, 'OWNER')
  if (canMove ? userId !== game.user.id : !game.user.isActiveGM) return
  // Settles once the pair agree: the rider in its seat (no loop between the two).
  let target: { x: number; y: number }
  if (isMount) target = seat(partner, token)
  else {
    const offset = seat(token, partner)
    target = { x: pos(partner).x + (pos(token).x - offset.x), y: pos(partner).y + (pos(token).y - offset.y) }
  }
  await place(partner, target)
}

export function registerRiding() {
  game.keybindings.register('crawlspace', 'toggleMount', {
    name: 'CRAWLSPACE.Riding.Keybind',
    hint: 'CRAWLSPACE.Riding.KeybindHint',
    editable: [{ key: 'KeyM' }],
    onDown: () => {
      toggleMount().catch((error: any) => ui.notifications.error(error.message))
      return true
    },
  })
  Hooks.on('updateToken', (token: any, changes: any, options: any, userId: string) => {
    follow(token, changes, options, userId).catch((error: any) => console.error('CrawlSpace | riding', error))
  })
  // A deleted rider or mount ends the ride.
  Hooks.on('deleteToken', (token: any) => {
    if (!game.user.isActiveGM) return
    const partner = token.parent.tokens.get(riderOf(token) || mountOf(token))
    if (partner) partner.update({ 'flags.crawlspace.-=rider': null, 'flags.crawlspace.-=riding': null })
  })
}
