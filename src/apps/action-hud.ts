/**
 * The hotlist as a bar of square buttons, like Foundry's own hotbar: on the crawler sheet's Actions tab, in a small
 * pop-out window, and in the Action HUD. Click uses the item, drag moves it between slots (or drops a new one in),
 * right-click offers the rest.
 */
import { addToHotlist, ActorPopup, cooldownState, droppedItem, hotlistOf, HotlistConfig } from './actions-config'
import { clearSlot, shortTime } from '../rules/hotlist'
import { cooldownLabel, itemCooldown } from '../effects/cooldowns'

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.${key}`, data) : game.i18n.localize(`CRAWLSPACE.${key}`))
const escape = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))

export const HOTBAR_TEMPLATE = 'systems/crawlspace/templates/apps/hotlist-bar.hbs'
const COOLDOWN_BADGE = 'systems/crawlspace/templates/actor/cooldown-badge.hbs'

/** Plain text of an item's description, cut short, for the hover card (parsed inertly: nothing in it loads). */
function excerpt(html: string, length = 220) {
  const text = (new DOMParser().parseFromString(String(html ?? ''), 'text/html').body.textContent ?? '').replace(/\s+/g, ' ').trim()
  return text.length > length ? `${text.slice(0, length - 1)}…` : text
}

/** The hover card for a hotlist button: name, type, the numbers that matter when using it, and its description. */
function hotlistTip(item: any, cooldown: { text: string } | null) {
  const system = item.system
  const facts: string[] = []
  const add = (label: string, value: unknown) => {
    if (value !== undefined && value !== null && String(value).trim() !== '') facts.push(`<b>${escape(t(label))}:</b> ${escape(value)}`)
  }
  if (item.type === 'skill' || item.type === 'spell') {
    add('Item.Rank', system.rank?.total)
    add('Item.CheckType', system.checkType)
    if (item.type === 'spell') {
      add('Stat.Mana', system.mana)
      add('Item.Range', system.range)
    }
    add('Item.Cooldown', system.cooldownAtRank ?? system.cooldown)
  }
  const damage = system.damage?.atRank || system.damage?.formula
  if (damage) add('Item.Damage', `${damage} ${(system.damage?.types ?? []).join(', ')}`.trim())
  add('Item.Healing', system.healing?.atRank || system.healing?.formula || '')
  if (system.quantity !== undefined) add('Item.Quantity', system.quantity)
  const text = excerpt(system.description)
  return [
    `<div class="crawl-hotbar-tip">`,
    `<header><strong>${escape(item.name)}</strong> <small>${escape(game.i18n.localize(`TYPES.Item.${item.type}`))}</small></header>`,
    system.broken ? `<p class="tip-warn">${escape(t('Item.Broken'))}</p>` : '',
    cooldown ? `<p class="tip-cooldown"><i class="fa-solid fa-hourglass-half"></i> ${escape(t('Hotlist.OnCooldown', { remaining: cooldown.text }))}</p>` : '',
    facts.length ? `<p>${facts.join('<br>')}</p>` : '',
    text ? `<p class="tip-text">${escape(text)}</p>` : '',
    `</div>`,
  ].join('')
}

/** The bar's slots: 10 per row, more rows only when something grants extra slots. */
export function hotbarContext(actor: any) {
  const slots = hotlistOf(actor).map((id, index) => {
    const item = id ? actor.items.get(id) : null
    if (!item) return { index, number: index + 1, item: null }
    const cooldown = cooldownState(actor, itemCooldown(item).key)
    const end = cooldown?.timed ? actor.effects.get(cooldown.effectId)?.getFlag('crawlspace', 'cooldownEnd') : null
    const quantity = item.system.quantity
    return {
      index,
      number: index + 1,
      item: { id: item.id, uuid: item.uuid, name: item.name, img: item.img, broken: !!item.system.broken, spent: item.type === 'consumable' && !(Number(quantity) > 0) },
      hasQuantity: quantity !== undefined && item.type !== 'skill' && item.type !== 'spell',
      quantity: Number(quantity) || 0,
      cooldown: cooldown && { ...cooldown, short: end != null ? shortTime(end - game.time.worldTime) : '' },
      tooltip: hotlistTip(item, cooldown),
    }
  })
  return { slots, filled: slots.filter((slot) => slot.item).length, capacity: slots.length, editable: !!actor.isOwner }
}

/** Wire a rendered bar (anywhere: sheet, pop-out, HUD) to its crawler. */
export function activateHotbar(root: HTMLElement, actor: any) {
  const bar = root.querySelector<HTMLElement>('[data-hotbar]')
  if (!bar) return
  const itemOf = (slot: HTMLElement) => (slot.dataset.itemId ? actor.items.get(slot.dataset.itemId) : null)
  for (const slot of bar.querySelectorAll<HTMLElement>('[data-slot]')) {
    slot.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      const item = itemOf(slot)
      if (item) return item.use({ fast: event.shiftKey })
      if (actor.isOwner) return HotlistConfig.open(actor)
    })
    if (!actor.isOwner) continue
    // Dragging a button onto another slot swaps them; anything dragged in from a sheet lands in that slot.
    slot.addEventListener('dragstart', (event) => {
      const item = itemOf(slot)
      if (!item) return event.preventDefault()
      event.stopPropagation()
      event.dataTransfer?.setData('text/plain', JSON.stringify({ type: 'Item', uuid: item.uuid }))
    })
    slot.addEventListener('dragover', (event) => {
      event.preventDefault()
      slot.classList.add('drop-hover')
    })
    slot.addEventListener('dragleave', () => slot.classList.remove('drop-hover'))
    slot.addEventListener('drop', async (event) => {
      event.preventDefault()
      event.stopPropagation()
      slot.classList.remove('drop-hover')
      const { item } = await droppedItem(event)
      if (item) await addToHotlist(actor, item, Number(slot.dataset.slot))
    })
  }
  const target = (element: HTMLElement) => itemOf(element.closest<HTMLElement>('[data-slot]') as HTMLElement)
  new foundry.applications.ux.ContextMenu(
    bar,
    '[data-slot][data-item-id]',
    [
      { label: 'CRAWLSPACE.Item.Use', icon: '<i class="fa-solid fa-play"></i>', onClick: (_event: Event, element: HTMLElement) => target(element)?.use() },
      { label: 'CRAWLSPACE.Item.ToChat', icon: '<i class="fa-solid fa-comment"></i>', onClick: (_event: Event, element: HTMLElement) => target(element)?.toMessage() },
      { label: 'CRAWLSPACE.Item.Edit', icon: '<i class="fa-solid fa-pen-to-square"></i>', onClick: (_event: Event, element: HTMLElement) => target(element)?.sheet.render(true) },
      {
        label: 'CRAWLSPACE.Time.Reset',
        icon: '<i class="fa-solid fa-rotate-left"></i>',
        visible: (element: HTMLElement) => actor.isOwner && !!element.closest<HTMLElement>('[data-slot]')?.dataset.cooldownEffect,
        onClick: (_event: Event, element: HTMLElement) => actor.effects.get(element.closest<HTMLElement>('[data-slot]')?.dataset.cooldownEffect)?.delete(),
      },
      {
        label: 'CRAWLSPACE.Hotlist.Remove',
        icon: '<i class="fa-solid fa-xmark"></i>',
        visible: () => actor.isOwner,
        onClick: (_event: Event, element: HTMLElement) => {
          const index = Number(element.closest<HTMLElement>('[data-slot]')?.dataset.slot)
          const slots = hotlistOf(actor)
          return actor.update({ 'system.hotlist.items': clearSlot(slots, slots.length, index) })
        },
      },
    ],
    { jQuery: false, fixed: true },
  )
}

/** The hotlist on its own in a small window, so its buttons work without the sheet open. */
export class HotlistWindow extends ActorPopup {
  static DEFAULT_OPTIONS: any = {
    classes: ['crawlspace', 'hotlist-window'],
    position: { width: 'auto', height: 'auto' },
    window: { icon: 'fa-solid fa-bolt', minimizable: true },
    actions: { configure: HotlistWindow.#onConfigure },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/hotlist-window.hbs' } }

  static open(actor: any) {
    const id = `crawl-hotbar-${actor.uuid.replace(/\./g, '-')}`
    const existing = foundry.applications.instances.get(id)
    if (existing) return existing.render({ force: true })
    return new HotlistWindow(actor, { id }).render({ force: true })
  }

  get title() {
    return `${t('Section.Hotlist')}: ${this.actor.name}`
  }

  async _prepareContext() {
    return { hotbar: hotbarContext(this.actor), editable: this.editable }
  }

  async _onRender(context: any, options: any) {
    await super._onRender(context, options)
    activateHotbar(this.element as HTMLElement, this.actor)
  }

  static #onConfigure(this: HotlistWindow) {
    return HotlistConfig.open(this.actor)
  }
}

/**
 * Running cooldowns tick down as Foundry's clock moves: hotlist buttons everywhere (short form), and the full labels
 * in the pop-out and the HUD (sheets update their own full labels in time.ts).
 */
function tickCooldowns() {
  for (const app of foundry.applications.instances.values() as Iterable<any>) {
    const actor = app.actor ?? app.document
    if (!app.rendered || !actor?.effects) continue
    const element = app.element as HTMLElement
    for (const label of element.querySelectorAll<HTMLElement>('[data-cooldown-short]')) {
      const end = actor.effects.get(label.dataset.cooldownShort)?.getFlag('crawlspace', 'cooldownEnd')
      if (end != null) label.textContent = shortTime(end - game.time.worldTime)
    }
    if (!(app instanceof ActorPopup)) continue
    for (const label of element.querySelectorAll<HTMLElement>('[data-cooldown-id]')) {
      const effect = actor.effects.get(label.dataset.cooldownId)
      if (effect) label.textContent = cooldownLabel(effect)
    }
  }
}

/** Called from the system's init hook. */
export function registerActionHud() {
  void foundry.applications.handlebars.loadTemplates([HOTBAR_TEMPLATE, COOLDOWN_BADGE])
  Hooks.on('updateWorldTime', tickCooldowns)
}
