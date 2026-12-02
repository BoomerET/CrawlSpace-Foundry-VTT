/**
 * Torch on the canvas (rules/torch.ts). Casting places a light orb: a small token with no actor, flagged with its
 * caster (flags.crawlspace.torchOrb), which light.ts lights with the caster's Light condition and removes when the
 * condition ends. The cast card keeps a button to place it again. Only the caster's owners (and GMs) may move or
 * remove it, and they see a line from their token to the orb: green within the spell's range at its Rank, red
 * beyond it, redrawn live while either is dragged. With the "orb follows" setting on, moving the caster moves the
 * orb along with them.
 */
import { isTorch, orbInRange, orbReach, trailPosition } from '../rules/torch'
import { actorOrb, orbTokensOf, ORB_LIGHT } from './light'
import { casterTokenOn } from './puddle-jumper'
import { giveCondition, useConditions } from '../effects/use-conditions'

const CHANNEL = 'system.crawlspace'
const ORB_ICON = 'systems/crawlspace/assets/spells/torch-orb.svg'
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))
const t = (key: string, data?: Record<string, unknown>) =>
  data ? game.i18n.format(`CRAWLSPACE.SpellAuto.Torch.${key}`, data) : game.i18n.localize(`CRAWLSPACE.SpellAuto.Torch.${key}`)

const orbInfo = (token: any): { actor: string; token: string; locked?: boolean } | null => token?.flags?.crawlspace?.torchOrb ?? null

/** The orb's token data, beside the caster's token at (x, y). */
function orbData(actor: any, caster: any, x: number, y: number) {
  const orb = actorOrb(actor)
  return {
    name: t('OrbName', { name: actor.name }),
    texture: { src: ORB_ICON },
    ring: { enabled: false },
    width: 0.5,
    height: 0.5,
    x: Math.floor(x),
    y: Math.floor(y),
    elevation: caster.elevation,
    ...(caster.level ? { level: caster.level } : {}),
    disposition: caster.disposition,
    lockRotation: true,
    displayName: CONST.TOKEN_DISPLAY_MODES.HOVER,
    displayBars: CONST.TOKEN_DISPLAY_MODES.NONE,
    sight: { enabled: false },
    light: { ...ORB_LIGHT, bright: orb?.bright ?? 20, dim: orb?.dim ?? 40 },
    flags: { crawlspace: { torchOrb: { actor: actor.uuid, token: caster.id } } },
  }
}

/**
 * Replace the actor's orb on the scene (one orb per caster per scene). The new orb's id comes with the request,
 * so a GM signed in twice makes it once: the second window's copy is refused as a duplicate.
 */
async function createOrb(scene: any, actor: any, caster: any, x: number, y: number, id: string) {
  if (scene.tokens.has(id)) return
  const old = orbTokensOf(actor.uuid, scene).filter((token: any) => token.id !== id)
  if (old.length) await scene.deleteEmbeddedDocuments('Token', old.map((token: any) => token.id)).catch(() => null)
  await scene.createEmbeddedDocuments('Token', [{ ...orbData(actor, caster, x, y), _id: id }], { keepId: true }).catch((error: any) => {
    if (!scene.tokens.has(id)) throw error
  })
}

/** Place the caster's orb by hand with Foundry's token placement; players without token creation ask the GM. */
export async function placeOrb(actor: any, speakerToken = '') {
  if (!canvas.ready || !actor) return
  const caster = casterTokenOn(actor, speakerToken)
  if (!caster) return ui.notifications.warn(t('NoToken', { name: actor.name }))
  if (!actorOrb(actor)) return ui.notifications.warn(t('NoLight', { name: actor.name }))
  ui.notifications.info(t('PlaceHint'))
  // Foundry places only tokens the user owns, and a player owns no actorless token: the preview borrows the
  // caster's actor for that. Only its spot is kept; the orb itself is made without an actor.
  const actorId = actor.isToken ? actor.token?.actorId : actor.id
  const preview = { ...orbData(actor, caster, caster.x, caster.y), _id: foundry.utils.randomID(), actorId, actorLink: false }
  const placed: any[] = await canvas.tokens.placeTokens([preview], { create: false, allowRotation: false })
  const spot = placed?.[0]
  if (!spot) return
  const id = foundry.utils.randomID()
  if (game.user.can('TOKEN_CREATE')) return createOrb(canvas.scene, actor, caster, spot.x, spot.y, id)
  if (!game.users.activeGM) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.NeedGM'))
  game.socket.emit(CHANNEL, { type: 'torchOrb', userId: game.user.id, actorUuid: actor.uuid, sceneId: canvas.scene.id, casterId: caster.id, x: spot.x, y: spot.y, orbId: id })
}

const givesLight = (effect: any) => (effect.system?.changes ?? []).some((change: any) => change.key === 'lightOrb')

/** The first Rank its band names ("Ranks 1–4"), or 0. */
const bandStart = (effect: any) => Number(effect.flags?.crawlspace?.useRanks?.min ?? String(effect.description ?? '').match(/Ranks?\s*(\d+)/)?.[1]) || 0

/**
 * The spell's Light conditions at its Rank. A Torch below its first band (Rank 0: learned, not yet ranked up)
 * still makes the orb, so it takes the first band's light.
 */
function lightConditions(spell: any) {
  const atRank = useConditions(spell).filter(givesLight)
  if (atRank.length) return atRank
  const all = spell.effects.filter((effect: any) => !effect.transfer && givesLight(effect))
  const first = Math.min(...all.map(bandStart))
  return all.filter((effect: any) => bandStart(effect) === first)
}

/** Give the caster the spell's Light condition, replacing the last cast's. */
async function giveLight(spell: any) {
  const actor = spell.actor
  const conditions = lightConditions(spell)
  if (!conditions.length || !actor?.isOwner) return
  const names = new Set(spell.effects.filter(givesLight).map((effect: any) => effect.name))
  const old = actor.effects.filter((effect: any) => names.has(effect.name) && givesLight(effect))
  if (old.length) await actor.deleteEmbeddedDocuments('ActiveEffect', old.map((effect: any) => effect.id))
  for (const effect of conditions) await giveCondition(effect, actor)
}

/**
 * After the cast: the caster gets the Light condition for the spell's Rank (Torch is "you create an orb", so it
 * goes on the caster rather than waiting on the card's apply button; a recast replaces the last one), the card is
 * marked for its Place button, and the orb is placed.
 */
export async function castTorch(spell: any, message: any) {
  const actor = spell.actor
  await giveLight(spell)
  if (message?.documentName === 'ChatMessage' && message.isOwner) await message.update({ 'flags.crawlspace.torch': { actor: actor.uuid } })
  await placeOrb(actor, message?.speaker?.token ?? '')
}

/** The card's Place button: the light comes back first if it has ended or never landed. */
async function placeAgain(actor: any, speakerToken: string) {
  if (!actorOrb(actor)) {
    const spell = actor.items.find((item: any) => item.type === 'spell' && isTorch(item.name))
    if (spell) await giveLight(spell)
  }
  await placeOrb(actor, speakerToken)
}

/* -------------------------------------------- */
/*  Range line                                  */
/* -------------------------------------------- */

let lines: any = null

/** Whoever owns the caster sees the line, GMs included (a GM hid it for player-owned casters before). */
const seesLine = (actor: any) => actor.isOwner

/** The token being dragged shows where it would go. */
const shownCenter = (object: any) => (object?._preview ?? object)?.center

function drawLines() {
  if (!canvas.ready) return
  if (!lines || lines.destroyed) {
    lines = new PIXI.Container()
    lines.eventMode = 'none'
    canvas.controls.addChild(lines)
  }
  for (const child of lines.removeChildren()) child.destroy()
  for (const orb of canvas.scene.tokens) {
    const info = orbInfo(orb)
    if (!info || !orb.object) continue
    const actor: any = fromUuidSync(info.actor)
    if (!actor || !seesLine(actor)) continue
    const caster = canvas.scene.tokens.get(info.token) ?? casterTokenOn(actor)
    const from = shownCenter(caster?.object)
    const to = shownCenter(orb.object)
    if (!from || !to) continue
    const distance = canvas.grid.measurePath([from, to]).distance
    const ok = orbInRange(distance, actorOrb(actor)?.range ?? 0)
    const line = new PIXI.Graphics()
    line.name = ok ? 'in-range' : 'out-of-range'
    line.lineStyle({ width: 3, color: ok ? 0x3ccf5a : 0xe0413a, alpha: 0.85, cap: PIXI.LINE_CAP.ROUND })
    line.moveTo(from.x, from.y).lineTo(to.x, to.y)
    lines.addChild(line)
  }
}

/** A refresh of an orb or a caster with an orb (or of either one's drag preview) moves a line. */
function onRefresh(token: any) {
  const doc = (token?._original ?? token)?.document
  if (!doc?.parent || doc.parent !== canvas.scene) return
  if (orbInfo(doc) || canvas.scene.tokens.some((orb: any) => orbInfo(orb)?.token === doc.id)) drawLines()
}

/* -------------------------------------------- */
/*  Following and locking                       */
/* -------------------------------------------- */

/** Move the orb after its caster's move: only when it fell out of reach, trailing along their path. */
async function trailCaster(orb: any, caster: any, movement: any) {
  const actor: any = fromUuidSync(orbInfo(orb)!.actor)
  const reach = orbReach(actorOrb(actor)?.range ?? 0)
  const center = (position: any) => caster.getCenterPoint({ ...position, width: position.width ?? caster.width, height: position.height ?? caster.height })
  const path = [movement.origin, ...movement.passed.waypoints].map(center)
  const size = orb.object?.bounds ?? { width: orb.width * canvas.grid.size, height: orb.height * canvas.grid.size }
  const orbCenter = { x: orb._source.x + size.width / 2, y: orb._source.y + size.height / 2 }
  const backend: any = CONFIG.Canvas.polygonBackends.move
  const trail = trailPosition(orbCenter, path, {
    reach,
    distance: (a, b) => canvas.grid.measurePath([a, b]).distance,
    blocked: (a, b) => !!backend.testCollision(a, b, { type: 'move', mode: 'any' }),
    step: Math.max(1, Math.floor(canvas.grid.size / 4)),
  })
  if (!trail) return
  const corner = (point: { x: number; y: number }) => ({ x: Math.floor(point.x - size.width / 2), y: Math.floor(point.y - size.height / 2) })
  const waypoints = [...trail.via, trail.point].map(corner).filter((point, i, all) => i === 0 || point.x !== all[i - 1].x || point.y !== all[i - 1].y)
  // The orb flies; walls were already checked between it and its caster, and its way here followed theirs.
  await orb.move(
    waypoints.map((point) => ({ ...point, action: 'fly' })),
    { autoRotate: false, showRuler: false, constrainOptions: { ignoreWalls: true, ignoreCost: true } },
  )
}

/** Lock the orb in place, or let it follow again. */
function toggleLock(orb: any) {
  const locked = !orbInfo(orb)?.locked
  orb.update({ 'flags.crawlspace.torchOrb.locked': locked }).then(
    () => ui.notifications.info(t(locked ? 'Locked' : 'Unlocked')),
    (error: any) => console.error('CrawlSpace | Torch', error),
  )
}

/** A small padlock on a locked orb's corner. */
function drawLock(token: any) {
  if (token._original || !orbInfo(token.document)) return
  let badge = token.children.find((child: any) => child.name === 'torch-lock')
  if (!orbInfo(token.document)?.locked) return badge?.destroy()
  if (!badge) {
    const size = 14
    badge = new PIXI.Graphics()
    badge.name = 'torch-lock'
    badge.eventMode = 'none'
    // Shackle, then body, in white with a dark outline.
    badge.lineStyle({ width: 2.5, color: 0x1b1d2b, alpha: 0.9 })
    badge.arc(size / 2, size * 0.45, size * 0.28, Math.PI, 0)
    badge.lineStyle({ width: 1.5, color: 0xffffff, alpha: 1 })
    badge.arc(size / 2, size * 0.45, size * 0.28, Math.PI, 0)
    badge.lineStyle({ width: 1, color: 0x1b1d2b, alpha: 0.9 })
    badge.beginFill(0xffffff, 1).drawRoundedRect(size * 0.12, size * 0.45, size * 0.76, size * 0.55, 2).endFill()
    token.addChild(badge)
  }
  badge.position.set(token.w - 10, -4)
}

/* -------------------------------------------- */
/*  Card, follow, ownership                     */
/* -------------------------------------------- */

export function registerTorch() {
  game.settings.register('crawlspace', 'torchOrbFollows', {
    name: 'CRAWLSPACE.SpellAuto.Torch.FollowSetting.Name',
    hint: 'CRAWLSPACE.SpellAuto.Torch.FollowSetting.Hint',
    // Each player's taste for their own orb; the client that moves the caster moves the orb.
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
  })

  Hooks.on('renderChatMessageHTML', (message: any, html: HTMLElement) => {
    const actorUuid = message.flags?.crawlspace?.torch?.actor
    if (!actorUuid) return
    html.querySelector('.message-content')?.insertAdjacentHTML(
      'beforeend',
      `<div class="torch-card"><button type="button" data-spell-action="torch-place"><i class="fa-solid fa-lightbulb"></i> ${esc(t('Place'))}</button></div>`,
    )
    html.querySelector<HTMLElement>('[data-spell-action="torch-place"]')?.addEventListener('click', async (event) => {
      event.preventDefault()
      event.stopPropagation()
      const actor: any = await fromUuid(actorUuid)
      if (!actor?.isOwner) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.NotYours'))
      placeAgain(actor, message.speaker?.token ?? '').catch((error: any) => {
        console.error('CrawlSpace | Torch', error)
        ui.notifications.error(error.message)
      })
    })
  })

  // The orb has no actor, so Foundry lets anyone move it: only the caster's owners and GMs may.
  const mayHandle = (token: any) => {
    const info = orbInfo(token)
    if (!info || game.user.isGM) return true
    const actor: any = fromUuidSync(info.actor)
    if (actor?.isOwner) return true
    ui.notifications.warn(t('NotYourOrb'))
    return false
  }
  Hooks.on('preUpdateToken', (token: any) => mayHandle(token))
  Hooks.on('preDeleteToken', (token: any) => mayHandle(token))

  // The orb trails its caster: the client that moved the caster moves the orb, unless it is locked in place.
  // preMoveToken runs only where the move began, so another window signed in as the same user leaves it alone.
  const startedHere = new Set<string>()
  Hooks.on('preMoveToken', (_token: any, movement: any) => {
    if (movement?.id) startedHere.add(movement.id)
  })
  Hooks.on('moveToken', (token: any, movement: any) => {
    if (!startedHere.has(movement?.id)) return
    if (movement.pending?.waypoints?.length === 0) startedHere.delete(movement.id)
    // Walls and the grid come from the canvas, so the caster's scene must be the one on view.
    if (orbInfo(token) || token.parent !== canvas.scene || !game.settings.get('crawlspace', 'torchOrbFollows')) return
    if (!movement?.origin || !movement?.passed?.waypoints?.length) return
    for (const orb of token.parent.tokens.filter((orb: any) => orbInfo(orb)?.token === token.id && !orbInfo(orb)?.locked))
      trailCaster(orb, token, movement).catch((error: any) => console.error('CrawlSpace | Torch', error))
  })

  // Right-clicking an orb locks it in place (or frees it) instead of opening the token HUD.
  const Token: any = CONFIG.Token.objectClass
  // Players always see their own tokens, but an orb has no actor: its caster's owners see it wherever it is, as
  // they would see their own torch, even where their token's sight doesn't reach.
  let owner: any = Token.prototype
  while (owner && !Object.getOwnPropertyDescriptor(owner, 'isVisible')) owner = Object.getPrototypeOf(owner)
  const isVisible = owner && Object.getOwnPropertyDescriptor(owner, 'isVisible')?.get
  if (isVisible)
    Object.defineProperty(Token.prototype, 'isVisible', {
      configurable: true,
      get(this: any) {
        const info = orbInfo(this.document)
        if (info && !this.document.hidden && !this.isPreview && (fromUuidSync(info.actor) as any)?.isOwner) {
          this.detectionFilter = null
          return true
        }
        return isVisible.call(this)
      },
    })
  const canHUD = Token.prototype._canHUD
  const onClickRight = Token.prototype._onClickRight
  // Foundry lets only an actor's owners right-click a token; an orb has no actor, so its caster's owners may.
  Token.prototype._canHUD = function (this: any, user: any, event: any) {
    const info = orbInfo(this.document)
    if (!info) return canHUD.call(this, user, event)
    if (!this.layer.active || this.layer._draggedToken) return false
    return user.isGM || !!(fromUuidSync(info.actor) as any)?.testUserPermission(user, 'OWNER')
  }
  Token.prototype._onClickRight = function (this: any, event: any) {
    if (!orbInfo(this.document)) return onClickRight.call(this, event)
    event.stopPropagation()
    toggleLock(this.document)
  }
  Hooks.on('refreshToken', drawLock)

  Hooks.on('refreshToken', onRefresh)
  for (const hook of ['canvasReady', 'createToken', 'deleteToken', 'createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect']) Hooks.on(hook, () => drawLines())
  Hooks.on('canvasTearDown', () => {
    lines = null
  })

  Hooks.once('ready', () =>
    game.socket.on(CHANNEL, async (request: any) => {
      if (request?.type !== 'torchOrb' || !game.user.isActiveGM) return
      try {
        const user = game.users.get(request.userId)
        const actor: any = await fromUuid(request.actorUuid)
        const scene = game.scenes.get(request.sceneId)
        const caster = scene?.tokens.get(request.casterId)
        if (!user || !actor?.testUserPermission(user, 'OWNER') || !caster || !actorOrb(actor)) return
        const id = /^[a-zA-Z0-9]{16}$/.test(String(request.orbId)) ? String(request.orbId) : foundry.utils.randomID()
        await createOrb(scene, actor, caster, Number(request.x) || 0, Number(request.y) || 0, id)
      } catch (error) {
        console.error('CrawlSpace | Torch', error)
      }
    }),
  )
}
