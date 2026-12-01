/**
 * Hold Shift while hovering a token to read its actor's flavor text (a crawler shows only its System card: number, name, level, race and class; a mob or boss adds its level under its name) (the app's TokenFlavorTooltip): a card above
 * the token when it fits, otherwise below, always kept on screen. It sits on the page, not the canvas, so fog and
 * zoom can't hide or shrink it.
 */
import { crawlerFlavorText, flavorText } from '../rules/flavor'

let hovered: any = null
let shift = false
let card: HTMLElement | null = null

function hide() {
  card?.remove()
  card = null
}

function show() {
  const token = hovered
  const actor = token?.actor
  // A crawler's card is built from its sheet (number, name, level, race, class), like the app's.
  const crawler = actor?.type === 'crawler'
  const text = !actor ? '' : crawler ? crawlerFlavorText(actor.system.details, actor.name) : flavorText(actor.system)
  // A mob's or boss's card names its level under the name, as the Boss Battle screen shows it to everyone.
  const rawLevel = actor?.type === 'mob' ? actor.system?.level : null
  const level = rawLevel === null || rawLevel === undefined || rawLevel === '' ? null : Number(rawLevel)
  const levelLine = level === null || !Number.isFinite(level) ? '' : game.i18n.format('CRAWLSPACE.Flavor.Level', { level })
  if (!token || !shift || !(text || levelLine) || !token.visible) return hide()
  card ??= document.body.appendChild(Object.assign(document.createElement('div'), { id: 'crawl-flavor-tip' }))
  card.className = `crawlspace crawl-flavor-tip${crawler ? ' crawler' : ''}`
  const body = foundry.utils.escapeHTML(text).replace(/\n/g, '<br>')
  const levelHtml = levelLine ? `<small class="crawl-flavor-level">${foundry.utils.escapeHTML(levelLine)}</small>` : ''
  card.innerHTML = crawler
    ? `<p>${body}</p>`
    : `<strong>${foundry.utils.escapeHTML(token.document.name)}</strong>${levelHtml}${body ? `<p>${body}</p>` : ''}`
  const box = canvas.app.view.getBoundingClientRect()
  const top = canvas.clientCoordinatesFromCanvas({ x: token.center.x, y: token.document.y })
  const bottom = canvas.clientCoordinatesFromCanvas({ x: token.center.x, y: token.document.y + token.h })
  const width = card.offsetWidth
  const height = card.offsetHeight
  const gap = 10
  const above = box.top + top.y - gap - height
  const below = box.top + bottom.y + gap
  const y = above >= 8 ? above : below + height <= window.innerHeight - 8 ? below : Math.max(8, Math.min(above, window.innerHeight - height - 8))
  const x = Math.max(8, Math.min(box.left + top.x - width / 2, window.innerWidth - width - 8))
  card.style.left = `${x}px`
  card.style.top = `${y}px`
}

export function registerFlavorTooltip() {
  Hooks.on('hoverToken', (token: any, isHovered: boolean) => {
    hovered = isHovered ? token : hovered === token ? null : hovered
    show()
  })
  Hooks.on('canvasPan', () => show())
  Hooks.on('canvasTearDown', () => {
    hovered = null
    hide()
  })
  Hooks.on('updateToken', (document: any) => {
    if (hovered?.document === document) show()
  })
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Shift' || shift === (event.type === 'keydown')) return
    shift = event.type === 'keydown'
    show()
  }
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKey)
  // Shift released while the window lost focus.
  window.addEventListener('blur', () => {
    shift = false
    hide()
  })
}
