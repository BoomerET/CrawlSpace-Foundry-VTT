/**
 * Puddle Jumper on the canvas (rules/puddle-jumper.ts). Casting asks for the spot (Foundry's token placement, with
 * the caster's own token as the preview), then which party members come along. The delay isn't timed: the cast
 * card gets a "Resolve teleport" button. Only allies the caster can see may come, and each ally's player is asked
 * first (the GM for an ally no player is on for). Resolving moves the caster to the spot and the allies who agreed onto
 * the nearest free grid spaces beside them; with no room it says so and asks for a new spot. Tokens the user doesn't
 * own move on the active GM's client.
 */
import { MAX_ALLIES, cellKey, findLandings, teleportDelay, teleportReach, type Cell } from '../rules/puddle-jumper'
import { teleportTokens } from '../tokens/teleport-animation'

const CHANNEL = 'system.crawlspace'
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))
const t = (key: string, data?: Record<string, unknown>) =>
  data ? game.i18n.format(`CRAWLSPACE.SpellAuto.PuddleJumper.${key}`, data) : game.i18n.localize(`CRAWLSPACE.SpellAuto.PuddleJumper.${key}`)

type Jump = { scene: string; actor: string; caster: string; allies: string[]; dest: { x: number; y: number } | null; rank: number; resolved?: boolean }
type Move = { _id: string; x: number; y: number }

const jumpOf = (message: any): Jump | null => message?.flags?.crawlspace?.puddleJumper ?? null
const isOrb = (token: any) => !!token?.flags?.crawlspace?.torchOrb

/** The caster's token on the viewed scene: the controlled one, then the card's speaker, then any. */
export function casterTokenOn(actor: any, speakerToken = ''): any {
  if (!canvas.ready || !actor) return null
  const tokens: any[] = (actor.getActiveTokens?.(false, true) ?? []).filter((token: any) => token.parent === canvas.scene && !isOrb(token))
  return tokens.find((token) => token.object?.controlled) ?? tokens.find((token) => token.id === speakerToken) ?? tokens[0] ?? null
}

/* -------------------------------------------- */
/*  Choosing                                    */
/* -------------------------------------------- */

/** Step 1: where the caster appears. Null when the placement is cancelled. */
async function pickDestination(caster: any, rank: number): Promise<{ x: number; y: number } | null> {
  const reach = teleportReach(rank)
  const data = caster.toObject()
  delete data._movementHistory
  data._id = foundry.utils.randomID()
  data.alpha = 0.6
  ui.notifications.info(t('PickSpot'))
  const placed: any[] = await canvas.tokens.placeTokens([data], {
    create: false,
    allowRotation: false,
    preConfirm: ({ document }: any) => {
      const to = document.getCenterPoint()
      const object = caster.object
      if (reach.lineOfSight && object?.checkCollision(to, { type: 'sight', mode: 'any' })) {
        ui.notifications.warn(t('NotInSight'))
        return false
      }
      if (reach.maxFeet !== null && object && canvas.grid.measurePath([object.center, to]).distance > reach.maxFeet) {
        ui.notifications.warn(t('TooFar', { feet: reach.maxFeet }))
        return false
      }
    },
  })
  const spot = placed?.[0]
  return spot ? { x: Math.floor(spot.x), y: Math.floor(spot.y) } : null
}

/**
 * Whether a player owns the token's actor. A token whose actor delta says "inherit" ownership makes Foundry's
 * token and synthetic actor defer to each other forever, so fall back to the world actor's ownership.
 */
function playerOwned(token: any): boolean {
  try {
    return !!token.actor?.hasPlayerOwner
  } catch {
    return !!game.actors.get(token.actorId)?.hasPlayerOwner
  }
}

/** Whether the caster can see the token: no sight-blocking wall between their centres. */
function inSight(caster: any, token: any): boolean {
  const from = caster.object
  const to = token.object
  if (!from || !to) return false
  return !from.checkCollision(to.center, { type: 'sight', mode: 'any' })
}

/** Step 2: up to three party members on the scene, in the caster's sight, to bring along. */
async function pickAllies(caster: any): Promise<string[] | null> {
  const from = caster.object?.center
  const distance = (token: any) => (from && token.object ? canvas.grid.measurePath([from, token.object.center]).distance : 0)
  const candidates = caster.parent.tokens
    .filter((token: any) => token.id !== caster.id && token.actor && !isOrb(token) && token.level === caster.level && (playerOwned(token) || token.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY) && inSight(caster, token))
    .sort((a: any, b: any) => distance(a) - distance(b))
  if (!candidates.length) return []
  const targeted = new Set([...game.user.targets].map((token: any) => token.id))
  const rows = candidates
    .map(
      (token: any) =>
        `<label class="pj-ally"><input type="checkbox" name="ally" value="${esc(token.id)}" ${targeted.has(token.id) ? 'checked' : ''}><img src="${esc(token.texture.src)}" alt=""><span>${esc(token.name)}</span><small>${Math.floor(distance(token))} ${esc(canvas.scene.grid.units)}</small></label>`,
    )
    .join('')
  const limit = (root: HTMLElement) => {
    const boxes = [...root.querySelectorAll<HTMLInputElement>('input[name="ally"]')]
    const full = boxes.filter((box) => box.checked).length >= MAX_ALLIES
    for (const box of boxes) box.disabled = full && !box.checked
  }
  return foundry.applications.api.DialogV2.wait({
    classes: ['crawlspace', 'puddle-jumper-dialog'],
    window: { title: t('AlliesTitle'), icon: 'fa-solid fa-water' },
    content: `<p class="hint">${esc(t('AlliesHint', { max: MAX_ALLIES }))}</p><div class="pj-allies">${rows}</div>`,
    buttons: [
      {
        action: 'go',
        label: t('AlliesConfirm'),
        default: true,
        callback: (_event: any, button: any) => [...button.form.querySelectorAll('input[name="ally"]:checked')].map((box: any) => box.value).slice(0, MAX_ALLIES),
      },
    ],
    render: (_event: any, dialog: any) => {
      const root = dialog.element as HTMLElement
      limit(root)
      root.addEventListener('change', () => limit(root))
    },
    rejectClose: false,
  })
}

/** After the cast: choose the spot and the allies, and keep them on the cast card for its Resolve button. */
export async function castPuddleJumper(spell: any, message: any) {
  const actor = spell.actor
  const caster = casterTokenOn(actor, message?.speaker?.token ?? '')
  if (!caster) return ui.notifications.warn(t('NoToken', { name: actor?.name ?? '' }))
  if (canvas.grid.isGridless) return ui.notifications.warn(t('NeedGrid'))
  const rank = Math.floor(Number(spell.system.rank?.total) || 0)
  const dest = await pickDestination(caster, rank)
  const allies = dest ? ((await pickAllies(caster)) ?? []) : []
  const jump: Jump = { scene: caster.parent.id, actor: actor.uuid, caster: caster.id, allies, dest, rank, resolved: false }
  if (message?.documentName === 'ChatMessage' && message.isOwner) await message.update({ 'flags.crawlspace.puddleJumper': jump })
  else await ChatMessage.create({ content: `<div class="crawl-card item-card"><header class="card-header"><img src="${esc(spell.img)}" alt=""><h4 class="card-title">${esc(spell.name)}</h4></header></div>`, speaker: message?.speaker ?? ChatMessage.getSpeaker({ actor }), flags: { crawlspace: { kind: 'item', puddleJumper: jump } } })
}

/* -------------------------------------------- */
/*  Landing                                     */
/* -------------------------------------------- */

/** Every movement-blocking wall or door that runs through the inside of this cell. */
function wallInside(cell: Cell) {
  const grid = canvas.grid
  const corner = grid.getTopLeftPoint(cell)
  const inset = Math.max(2, Math.floor(grid.size / 10))
  const rect = new PIXI.Rectangle(corner.x + inset, corner.y + inset, grid.sizeX - 2 * inset, grid.sizeY - 2 * inset)
  return [...canvas.walls.quadtree.getObjects(rect)].some((wall: any) => {
    const doc = wall.document
    if (doc.move === CONST.WALL_MOVEMENT_TYPES.NONE && doc.door === CONST.WALL_DOOR_TYPES.NONE) return false
    const [x1, y1, x2, y2] = doc.c
    return rect.lineSegmentIntersects({ x: x1, y: y1 }, { x: x2, y: y2 }, { inside: true })
  })
}

/** Where the caster and each ally land, as token positions; null when there isn't room. */
export function planLanding(caster: any, allies: any[], dest: { x: number; y: number }): Move[] | null {
  const grid = canvas.grid
  const scene = caster.parent
  const travelling = new Set([caster.id, ...allies.map((token) => token.id)])
  const occupied = new Set<string>()
  for (const token of scene.tokens) {
    if (travelling.has(token.id) || isOrb(token) || token.level !== caster.level) continue
    // Where the token is (its source), not where its movement animation has got to.
    for (const offset of token.getOccupiedGridSpaceOffsets({ x: token._source.x, y: token._source.y })) occupied.add(cellKey(offset))
  }
  const rect = canvas.dimensions.sceneRect
  const walls = new Map<string, boolean>()
  const free = (cell: Cell) => {
    const key = cellKey(cell)
    if (occupied.has(key)) return false
    const center = grid.getCenterPoint(cell)
    if (!rect.contains(center.x, center.y)) return false
    if (!walls.has(key)) walls.set(key, wallInside(cell))
    return !walls.get(key)
  }
  const footprint = (cell: Cell, token: any): Cell[] => {
    const corner = grid.getTopLeftPoint(cell)
    return token.getOccupiedGridSpaceOffsets({ x: corner.x, y: corner.y })
  }
  const object = caster.object
  const canStep = (from: Cell, to: Cell) => !object?.checkCollision(grid.getCenterPoint(to), { origin: grid.getCenterPoint(from), type: 'move', mode: 'any' })
  const start = grid.getOffset({ x: dest.x + grid.sizeX / 2, y: dest.y + grid.sizeY / 2 })
  const cells = findLandings(start, caster, allies, { footprint, free, neighbours: (cell) => grid.getAdjacentOffsets(cell), canStep })
  if (!cells) return null
  return [caster, ...allies].map((token, index) => {
    const corner = grid.getTopLeftPoint(cells[index])
    return { _id: token.id, x: Math.floor(corner.x), y: Math.floor(corner.y) }
  })
}

/* -------------------------------------------- */
/*  Asking the allies                           */
/* -------------------------------------------- */

/** How long an ally has to answer before they're left behind. */
const ASK_SECONDS = 60
const pendingAsks = new Map<string, (yes: boolean) => void>()

/** Whether the user owns the token's actor, safe against tokens whose ownership loops (see playerOwned). */
function owns(user: any, token: any): boolean {
  try {
    return !!token.actor?.testUserPermission(user, 'OWNER')
  } catch {
    return !!game.actors.get(token.actorId)?.testUserPermission(user, 'OWNER')
  }
}

/** Who answers for the ally: the player whose character it is, then any player owning it, then the active GM. */
function answererFor(token: any): any {
  const players = game.users.filter((user: any) => user.active && !user.isGM)
  return players.find((user: any) => user.character?.id === token.actorId) ?? players.find((user: any) => owns(user, token)) ?? game.users.activeGM ?? null
}

/** Ask one ally whether they'll come. Yes at once when the person resolving answers for them. */
function askAlly(token: any, casterName: string): Promise<boolean> {
  const user = answererFor(token)
  if (!user) return Promise.resolve(false)
  if (user.id === game.user.id) return Promise.resolve(true)
  const id = foundry.utils.randomID()
  return new Promise((done) => {
    const timer = setTimeout(() => finish(false), ASK_SECONDS * 1000)
    const finish = (yes: boolean) => {
      clearTimeout(timer)
      pendingAsks.delete(id)
      done(yes)
    }
    pendingAsks.set(id, finish)
    game.socket.emit(CHANNEL, { type: 'puddleJumperAsk', id, to: user.id, from: game.user.id, scene: token.parent.id, token: token.id, caster: casterName })
  })
}

/** On the asked user's client: the yes/no popup, closed unanswered (a no) when time runs out. */
async function answerAsk(request: { id: string; from: string; scene: string; token: string; caster: string }) {
  const token = game.scenes.get(request.scene)?.tokens.get(request.token)
  let dialog: any
  const timer = setTimeout(() => dialog?.close(), ASK_SECONDS * 1000)
  const yes = await foundry.applications.api.DialogV2.confirm({
    classes: ['crawlspace', 'puddle-jumper-dialog'],
    window: { title: t('AskTitle'), icon: 'fa-solid fa-water' },
    content: `<p>${esc(t('AskText', { caster: request.caster, name: token?.name ?? '' }))}</p>`,
    yes: { label: t('AskYes') },
    no: { label: t('AskNo') },
    render: (_event: any, app: any) => {
      dialog = app
    },
    rejectClose: false,
  })
  clearTimeout(timer)
  game.socket.emit(CHANNEL, { type: 'puddleJumperAnswer', id: request.id, to: request.from, yes: yes === true })
}

/**
 * Move everyone at once with Foundry's teleport movement (displace): no path is walked, walls don't stop it. Each
 * token vanishes and reappears with an animation when Sequencer and JB2A are active (tokens/teleport-animation.ts).
 */
async function moveTokens(scene: any, moves: Move[]) {
  const instructions = Object.fromEntries(
    moves.map((move) => [move._id, { destination: { x: move.x, y: move.y, action: 'displace' }, constrainOptions: { ignoreWalls: true, ignoreCost: true }, autoRotate: false, showRuler: false }]),
  )
  await teleportTokens(scene, moves, () => scene.moveTokens(instructions))
}

/** Cards whose teleport is being resolved here (asking allies takes a while): a second click does nothing. */
const resolving = new Set<string>()

/** The card's Resolve button. */
async function resolve(message: any) {
  if (resolving.has(message.id)) return
  resolving.add(message.id)
  try {
    await resolveTeleport(message)
  } finally {
    resolving.delete(message.id)
  }
}

async function resolveTeleport(message: any) {
  const jump = jumpOf(message)
  if (!jump || jump.resolved) return
  const actor: any = await fromUuid(jump.actor)
  if (!actor?.isOwner) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.NotYours'))
  if (canvas.scene?.id !== jump.scene) return ui.notifications.warn(t('WrongScene', { scene: game.scenes.get(jump.scene)?.name ?? '' }))
  const scene = canvas.scene
  const caster = scene.tokens.get(jump.caster)
  if (!caster) return ui.notifications.warn(t('NoToken', { name: actor.name }))
  const chosen = jump.allies.map((id) => scene.tokens.get(id)).filter(Boolean)
  // Allies the caster can no longer see stay behind; the rest are asked.
  const seen = chosen.filter((token: any) => inSight(caster, token))
  for (const token of chosen) if (!seen.includes(token)) ui.notifications.warn(t('OutOfSight', { name: token.name }))
  if (seen.length) ui.notifications.info(t('Asking'))
  const answers = await Promise.all(seen.map((token: any) => askAlly(token, caster.name)))
  const allies = seen.filter((_token: any, index: number) => answers[index])
  for (const token of seen) if (!allies.includes(token)) ui.notifications.info(t('Declined', { name: token.name }))
  if (jumpOf(game.messages.get(message.id))?.resolved) return
  let dest = jump.dest
  let moves: Move[] | null = null
  // No room: say so and choose again, until it fits or the caster gives up.
  for (;;) {
    if (!dest) dest = await pickDestination(caster, jump.rank)
    if (!dest) return
    moves = planLanding(caster, allies, dest)
    if (moves) break
    ui.notifications.error(t('NoRoom'))
    dest = null
  }
  const ownsAll = [caster, ...allies].every((token: any) => token.isOwner)
  if (ownsAll && message.isOwner) {
    await moveTokens(scene, moves)
    await message.update({ 'flags.crawlspace.puddleJumper.resolved': true, 'flags.crawlspace.puddleJumper.dest': dest, 'flags.crawlspace.puddleJumper.allies': allies.map((token: any) => token.id) })
    return
  }
  if (!game.users.activeGM) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.NeedGM'))
  game.socket.emit(CHANNEL, { type: 'puddleJumper', messageId: message.id, userId: game.user.id, moves, dest })
}

/** On the GM's client: check the request against the card, then move everyone. */
async function resolveForPlayer(request: { messageId: string; userId: string; moves: Move[]; dest: { x: number; y: number } }) {
  const message = game.messages.get(request.messageId)
  const jump = jumpOf(message)
  const user = game.users.get(request.userId)
  if (!jump || jump.resolved || !user || !Array.isArray(request.moves)) return
  const actor: any = await fromUuid(jump.actor)
  if (!actor?.testUserPermission(user, 'OWNER')) return
  const scene = game.scenes.get(jump.scene)
  const allowed = new Set([jump.caster, ...jump.allies])
  const moves = request.moves.filter((move) => allowed.has(move._id) && scene?.tokens.has(move._id)).map((move) => ({ _id: move._id, x: Math.floor(Number(move.x)), y: Math.floor(Number(move.y)) }))
  if (!scene || !moves.length) return
  const travelled = moves.map((move) => move._id).filter((id) => id !== jump.caster)
  await message.update({ 'flags.crawlspace.puddleJumper.resolved': true, 'flags.crawlspace.puddleJumper.dest': request.dest, 'flags.crawlspace.puddleJumper.allies': travelled })
  await moveTokens(scene, moves)
}

/* -------------------------------------------- */
/*  Card                                        */
/* -------------------------------------------- */

function cardSection(jump: Jump) {
  const scene = game.scenes.get(jump.scene)
  const names = [jump.caster, ...jump.allies].map((id) => scene?.tokens.get(id)?.name).filter(Boolean)
  const delay = teleportDelay(jump.rank)
  const lines = [
    `<p>${esc(t('Travellers', { names: names.join(', ') }))}</p>`,
    jump.resolved ? `<p class="pj-done"><i class="fa-solid fa-check"></i> ${esc(t('Done'))}</p>` : `<p class="hint">${esc(delay ? t('Delay', { seconds: delay }) : t('NoDelay'))}</p>`,
  ]
  const buttons = jump.resolved
    ? ''
    : `<div class="pj-buttons">${jump.dest ? `<button type="button" data-spell-action="pj-resolve"><i class="fa-solid fa-water"></i> ${esc(t('Resolve'))}</button>` : ''}<button type="button" data-spell-action="pj-destination"><i class="fa-solid fa-location-crosshairs"></i> ${esc(t(jump.dest ? 'ChangeSpot' : 'ChooseSpot'))}</button></div>`
  return `<div class="puddle-jumper-card">${lines.join('')}${buttons}</div>`
}

/** Change the spot without resolving (the button shown before a spot is chosen, or to move it). */
async function changeDestination(message: any) {
  const jump = jumpOf(message)
  if (!jump || jump.resolved) return
  const actor: any = await fromUuid(jump.actor)
  if (!actor?.isOwner) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.NotYours'))
  if (canvas.scene?.id !== jump.scene) return ui.notifications.warn(t('WrongScene', { scene: game.scenes.get(jump.scene)?.name ?? '' }))
  const caster = canvas.scene.tokens.get(jump.caster)
  if (!caster) return
  const dest = await pickDestination(caster, jump.rank)
  if (!dest) return
  const allies = jump.dest ? jump.allies : ((await pickAllies(caster)) ?? [])
  if (message.isOwner) await message.update({ 'flags.crawlspace.puddleJumper.dest': dest, 'flags.crawlspace.puddleJumper.allies': allies })
  else ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.NotYours'))
}

export function registerPuddleJumper() {
  Hooks.on('renderChatMessageHTML', (message: any, html: HTMLElement) => {
    const jump = jumpOf(message)
    if (!jump) return
    html.querySelector('.message-content')?.insertAdjacentHTML('beforeend', cardSection(jump))
    html.querySelectorAll<HTMLElement>('[data-spell-action^="pj-"]').forEach((button) =>
      button.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        const run = button.dataset.spellAction === 'pj-resolve' ? resolve : changeDestination
        run(message).catch((error: any) => {
          console.error('CrawlSpace | Puddle Jumper', error)
          ui.notifications.error(error.message)
        })
      }),
    )
  })
  Hooks.once('ready', () =>
    game.socket.on(CHANNEL, (request: any) => {
      if (request?.type === 'puddleJumperAsk' && request.to === game.user.id) answerAsk(request).catch((error: any) => console.error('CrawlSpace | Puddle Jumper', error))
      else if (request?.type === 'puddleJumperAnswer' && request.to === game.user.id) pendingAsks.get(request.id)?.(request.yes === true)
      else if (request?.type === 'puddleJumper' && game.user.isActiveGM) resolveForPlayer(request).catch((error: any) => console.error('CrawlSpace | Puddle Jumper', error))
    }),
  )
}
