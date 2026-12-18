/**
 * The hotlist as a bar of square buttons, like Foundry's own hotbar: on the crawler sheet's Actions tab, in a small
 * pop-out window, and in the Action HUD. Click uses the item, drag moves it between slots (or drops a new one in),
 * right-click offers the rest.
 *
 * The Action HUD (a personal setting) is that bar for the selected crawler, with Attacks, Actions and Interrupts
 * buttons that open floating tables of the sheet's own attack and action rows.
 */
import { actionRowsOf, addToHotlist, ActorPopup, cooldownState, droppedItem, hotlistOf, HotlistConfig, runAction } from './actions-config'
import { clearSlot } from '../rules/hotlist'
import { itemCooldown, refreshCooldowns } from '../effects/cooldowns'
import { attackRows, attackWithRow, damageWithRow, displayFormula, findAttackRow, previewAttack } from '../actors/attacks'
import { gearCooldown, gearCooldownState } from '../actors/gear-abilities'
import { penaltyModifiers, rollAttack, rollDamage } from '../dice/rolls'
import { combatantSide, targetedCrawlers } from '../combat/combat'
import { DeclareSelectedApp } from '../combat/declare-selected'
import { followerEvade, hasFollowerEvade } from '../actors/pets'
import { scrollSpell, scrollSpellItem } from '../actors/scrolls'
import { findSpellData } from '../actors/inherent'
import { combatantFor, economyOf, economyOn, economyView } from '../combat/economy'
import { mobAttackAnimationItem } from '../tokens/animations'

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api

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
    if (item.type === 'spell') add('Stat.Mana', system.mana)
    add('Item.Range', system.rangeAtRank ?? system.range)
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

/**
 * What a slot's hover card describes: a scroll shows the spell it holds (at the scroll's Rank), as a spell's own
 * button would. Until that spell has been looked up the card shows the scroll, and the bars redraw once it is found.
 */
function tipItem(actor: any, item: any) {
  const spell = scrollSpell(item)
  if (!spell) return item
  const copy = scrollSpellItem(actor, item)
  if (copy) return copy
  void findSpellData(spell.name).then((data) => {
    if (!data) return
    for (const app of foundry.applications.instances.values() as Iterable<any>) {
      if (app.rendered && (app instanceof ActorPopup || app instanceof ActionHud) && app.actor === actor) app.render()
    }
  })
  return item
}

/** The bar's slots: 10 per row, more rows only when something grants extra slots. */
export function hotbarContext(actor: any) {
  const slots = hotlistOf(actor).map((id, index) => {
    const item = id ? actor.items.get(id) : null
    if (!item) return { index, number: index + 1, item: null }
    const cooldown = cooldownState(actor, itemCooldown(item).key)
    const quantity = item.system.quantity
    return {
      index,
      number: index + 1,
      item: { id: item.id, uuid: item.uuid, name: item.name, img: item.img, broken: !!item.system.broken, spent: item.type === 'consumable' && !(Number(quantity) > 0) },
      hasQuantity: quantity !== undefined && item.type !== 'skill' && item.type !== 'spell',
      quantity: Number(quantity) || 0,
      cooldown,
      tooltip: hotlistTip(tipItem(actor, item), cooldown),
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

  /** Opens beside the character sheet: to its right, or its left when there's no room, kept on screen. */
  static open(actor: any) {
    const id = `crawl-hotbar-${actor.uuid.replace(/\./g, '-')}`
    const existing = foundry.applications.instances.get(id)
    if (existing) return existing.render({ force: true })
    const sheet = actor.sheet?.rendered ? actor.sheet.position : null
    const width = 540
    const height = 110
    let position: any = {}
    if (sheet) {
      const right = Math.floor(sheet.left + sheet.width + 8)
      const left = right + width <= window.innerWidth ? right : Math.floor(sheet.left - width - 8)
      position = {
        left: Math.max(0, Math.min(window.innerWidth - width, left)),
        top: Math.max(0, Math.min(window.innerHeight - height, Math.floor(sheet.top))),
      }
    }
    return new HotlistWindow(actor, { id, position }).render({ force: true })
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

// ---- Attack and action rows, shared by the crawler sheet and the HUD ----

/** An attack row's numbers: to-hit, damage and its tags, as the sheet's Attacks table shows them. */
export function attackView(actor: any, row: any) {
  // A hotlisted weapon shows its numbers as though it were already swapped in.
  const attack = previewAttack(actor, row)
  const signed = (value: number) => Handlebars.helpers.crawlSigned(value)
  return {
    id: row.id as string,
    name: row.name as string,
    img: attack.img,
    toHit: signed(attack.toHit),
    // Damage effect options (off until ticked when rolling) are listed in italics.
    modifiers: attack.modifiers
      .map((modifier: any) =>
        modifier.enabled === false
          ? `<i>${escape(modifier.label)} (${escape(t('DamageEffect.Optional'))}): ${escape(modifier.detail ?? '')}</i>`
          : `${modifier.label} ${signed(modifier.value)}`,
      )
      .join('<br>'),
    damage: displayFormula(actor, attack.damage.formula),
    types: attack.damage.types.join(', '),
    tags: [...attack.damage.types, ...(attack.ranged ? [t('Item.Ranged')] : []), ...(attack.damage.magic ? [t('Item.Magic')] : []), ...(attack.damage.armorPiercing ? [t('Item.ArmorPiercing')] : [])],
    cooldown: row.sourceId ? cooldownState(actor, `item:${row.sourceId}`) : null,
  }
}

/** A gear ability's cooldown: its text while ready, or the running one with its effect (so it can be reset). */
function gearCooldownView(actor: any, gear: { itemId: string; abilityId: string }) {
  const state = gearCooldownState(actor, gear)
  if (!state?.running) return state
  const item = actor.items.get(gear.itemId)
  const ability = (item?.system.abilities ?? []).find((entry: any) => entry.id === gear.abilityId)
  const running = ability ? cooldownState(actor, gearCooldown(item, ability).key) : null
  return running ? { ...running, text: state.text, running: true } : state
}

/** An action or interrupt row: its icon, where it comes from and its cooldown. */
export function actionView(actor: any, action: any) {
  const source = action.sourceId ? actor.items.get(action.sourceId) : null
  // A hotlisted spell's (or scroll's) own cooldown, running.
  const running = source ? cooldownState(actor, itemCooldown(source).key) : null
  return {
    ...action,
    img: action.img || source?.img || 'icons/svg/clockwork.svg',
    sourceName: action.sourceName || (source && source.name !== action.name ? source.name : ''),
    cooldown: action.gear ? gearCooldownView(actor, action.gear) : running && { ...running, running: true },
  }
}

/** Rows split into the Actions and Interrupt Actions tables. */
export function actionGroups<T extends { kind: string }>(rows: T[]) {
  return (['action', 'interrupt'] as const).map((kind) => ({ kind, label: t(`Actions.${kind}Plural`), rows: rows.filter((row) => row.kind === kind) }))
}

// ---- The Action HUD ----

type HudPanel = '' | 'attacks' | 'action' | 'interrupt'
const PANELS: { id: Exclude<HudPanel, ''>; label: string; icon: string }[] = [
  { id: 'attacks', label: 'Section.Attacks', icon: 'fa-solid fa-hand-fist' },
  { id: 'action', label: 'ActionHud.Actions', icon: 'fa-solid fa-person-running' },
  { id: 'interrupt', label: 'ActionHud.Interrupts', icon: 'fa-solid fa-hand' },
]

const FOLLOWER_EVADE_IMG = 'icons/svg/wingfoot.svg'

/** Actors the HUD can show: crawlers, and mobs, minions, pets and mounts (their attacks and abilities). */
const HUD_TYPES = ['crawler', 'mob', 'minion', 'companion']

/**
 * Whose HUD shows: another owned token the user has selected (the last one picked), else the user's own character,
 * whether or not anything is selected.
 */
export function hudActor() {
  const usable = (actor: any) => HUD_TYPES.includes(actor?.type) && actor.isOwner
  const character = usable(game.user?.character) ? game.user.character : null
  const selected = (canvas?.tokens?.controlled ?? []).map((token: any) => token.actor).filter(usable)
  return selected.filter((actor: any) => actor !== character).at(-1) ?? character ?? selected.at(-1) ?? null
}

/** The HUD's picture: the selected token's own image, else the actor's prototype token image, else its portrait. */
function hudTokenImage(actor: any): string {
  const token = (canvas?.tokens?.controlled ?? []).find((token: any) => token.actor === actor)
  return token?.document?.texture?.src || actor.prototypeToken?.texture?.src || actor.img
}

// ---- Mob, minion, pet and mount attacks (shared with the mob sheet) ----

/** A mob attack as a roll: d20 + (to hit − 10) against a target's Evade (mobRules.ts mobAttackModifier). */
export function mobAttackSource(actor: any, attack: any) {
  return {
    label: attack.name,
    modifiers: [{ label: t('Mob.ToHit'), value: (attack.toHit ?? 10) - 10 }, ...penaltyModifiers(actor)],
    sources: [attack.name],
    ranged: attack.ranged,
    damage: { formula: attack.damage, types: attack.damageTypes, armorPiercing: attack.armorPiercing, magic: attack.magic, area: !!(String(attack.areaFeet ?? '').trim() || String(attack.aoeType ?? '').trim()) },
    // Automated Animations plays it by its name, or the animation the GM set for it (tokens/animations.ts).
    item: mobAttackAnimationItem(actor, attack),
  }
}

/** This actor's combatant on the mob side of the current combat: its own token's, or else the first one for it. */
function mobCombatant(actor: any) {
  const combat = game.combat
  if (!combat) return null
  const tokenId = actor.isToken ? actor.token?.id : null
  const mine = combat.combatants.filter((combatant: any) => combatantSide(combatant) === 'mob' && (tokenId ? combatant.tokenId === tokenId : combatant.actorId === actor.id))
  return mine.find((combatant: any) => !combatant.defeated) ?? mine[0] ?? null
}

/**
 * Use a mob attack. A mob or boss in combat declares it against the targeted crawlers (joining the fight if they aren't
 * in it). With no crawler targeted, or other mobs selected too, Declare selected mobs opens on this mob and attack.
 * NPCs, pets, mounts and minions (and mobs outside combat) roll it.
 */
export async function useMobAttack(actor: any, attack: any, options: { fast?: boolean } = {}) {
  const combatant = actor.type === 'mob' && game.user.isGM ? mobCombatant(actor) : null
  if (combatant) {
    const combat = combatant.combat
    // Several mobs selected: they declare together in Declare selected mobs, this one's next Action on this attack.
    const selectedMobs = (canvas?.tokens?.controlled ?? []).filter((token: any) => combat.combatants.some((c: any) => c.tokenId === token.id && combatantSide(c) === 'mob' && !c.defeated))
    if (selectedMobs.length > 1) return DeclareSelectedApp.open({ mobCombatantId: combatant.id, attackId: attack.id })
    // Targeted crawlers not yet in the fight join it.
    const targets = await targetedCrawlers(combat, { join: true })
    if (targets.length) return combat.declareAttack(combatant.id, attack.id, targets)
    return DeclareSelectedApp.open({ mobCombatantId: combatant.id, attackId: attack.id })
  }
  return rollAttack(actor, mobAttackSource(actor, attack), { fast: options.fast })
}

/** Roll a mob attack's damage against the user's targets. */
export function mobAttackDamage(actor: any, attack: any, tier: 'normal' | 'critical' = 'normal') {
  if (!attack.damage) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.NoDamage', { name: attack.name }))
  const targets = [...game.user.targets].map((token: any) => token.actor?.uuid).filter(Boolean)
  return rollDamage(actor, mobAttackSource(actor, attack).damage, { label: attack.name, tier, targets })
}

/** Post a mob's ability (a name and its text) to chat. */
export function postMobAbility(actor: any, ability: any) {
  const content = `<h3>${escape(ability.name)}</h3><p>${escape(ability.description ?? '')}</p>`
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content })
}

/** A mob's attack rows for the HUD, as its sheet shows them. */
function mobAttackViews(actor: any) {
  return (actor.system.attacks ?? []).map((attack: any, index: number) => ({
    index,
    name: attack.name,
    img: attack.img || 'icons/svg/sword.svg',
    toHit: Handlebars.helpers.crawlSigned((attack.toHit ?? 10) - 10),
    damage: displayFormula(actor, attack.damage),
    types: (attack.damageTypes ?? []).join(', '),
    tags: [...(attack.damageTypes ?? []), ...(attack.ranged ? [t('Item.Ranged')] : []), ...(attack.magic ? [t('Item.Magic')] : [])],
  }))
}

/** A follower's skills, spells and ability items, split into attacks and the rest (each used as an item). */
function followerItems(actor: any) {
  const items = actor.items.filter((item: any) => ['skill', 'spell', 'ability'].includes(item.type)).sort((a: any, b: any) => (a.sort || 0) - (b.sort || 0))
  const view = (item: any) => ({ id: item.id, name: item.name, img: item.img, cooldown: cooldownState(actor, itemCooldown(item).key) })
  return {
    attacks: items.filter((item: any) => item.type !== 'ability' && item.system.isAttack).map(view),
    actions: items.filter((item: any) => item.type === 'ability' || !item.system.isAttack).map(view),
  }
}

export class ActionHud extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    id: 'crawl-action-hud',
    classes: ['crawlspace', 'action-hud'],
    position: { width: 'auto', height: 'auto' },
    // Foundry's window (for the CrawlSpace panel look) with its title bar hidden in CSS: the HUD is turned on and off in
    // the settings, and dragged by any spot that isn't a button.
    window: { minimizable: false },
    actions: {
      togglePanel: ActionHud.#onTogglePanel,
      attackRoll: ActionHud.#onAttackRoll,
      attackDamage: ActionHud.#onAttackDamage,
      useAction: ActionHud.#onUseAction,
      useItem: ActionHud.#onUseItem,
      mobAttack: ActionHud.#onMobAttack,
      mobDamage: ActionHud.#onMobDamage,
      mobAbility: ActionHud.#onMobAbility,
      followerEvade: ActionHud.#onFollowerEvade,
      openSheet: ActionHud.#onOpenSheet,
      deleteEffect: ActionHud.#onResetCooldown,
    },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/action-hud.hbs' } }

  actor: any = null
  panel: HudPanel = ''

  get title() {
    return this.actor?.name ?? t('ActionHud.Title')
  }

  /** Show another crawler; the HUD re-renders with it (as one of its apps) from now on. */
  setActor(actor: any) {
    if (actor === this.actor) return
    if (this.actor) delete this.actor.apps[this.id]
    this.actor = actor
    if (actor) actor.apps[this.id] = this
  }

  /** Nothing to show without a crawler (a render queued while it closed). */
  _canRender(options: any) {
    if (!this.actor) return false
    return super._canRender(options)
  }

  get isCrawler() {
    return this.actor?.type === 'crawler'
  }

  async _prepareContext() {
    const actor = this.actor
    const crawler = this.isCrawler
    // Mobs, minions, pets and mounts have no hotlist or interrupts: their attacks and abilities only.
    if (!crawler && this.panel === 'interrupt') this.panel = ''
    const context: any = {
      name: actor.name,
      img: hudTokenImage(actor),
      crawler,
      hotbar: crawler ? hotbarContext(actor) : null,
      panels: PANELS.filter((panel) => crawler || panel.id !== 'interrupt').map((panel) => ({ ...panel, label: t(panel.label), active: panel.id === this.panel })),
      panel: this.panel,
      editable: actor.isOwner,
      // This round's Actions and Step/Move left, in combat (combat/economy.ts).
      economy: economyOn() ? economyView(economyOf(game.combat, combatantFor(actor))) : null,
    }
    if (crawler) {
      if (this.panel === 'attacks') context.attacks = attackRows(actor).map((row) => attackView(actor, row))
      else if (this.panel) context.actions = actionRowsOf(actor).filter((row: any) => row.kind === this.panel).map((row: any) => actionView(actor, row))
    } else if (this.panel) {
      const follower = followerItems(actor)
      if (this.panel === 'attacks') {
        context.mobAttacks = mobAttackViews(actor)
        context.itemRows = follower.attacks
      } else {
        context.mobAbilities = (actor.system.abilities ?? []).map((ability: any, index: number) => ({ index, name: ability.name }))
        context.itemRows = follower.actions
        // Pets, mounts and minions: their built-in Evade (actors/pets.ts), as on their sheet.
        if (hasFollowerEvade(actor)) context.followerEvade = { img: FOLLOWER_EVADE_IMG, signed: Handlebars.helpers.crawlSigned(Number(actor.system.evade?.total) || 0) }
      }
      context.panelEmpty = !(context.mobAttacks?.length || context.mobAbilities?.length || context.itemRows.length || context.followerEvade)
    }
    return context
  }

  /** The floating table opens above the HUD when it sits in the lower half of the screen, else below. */
  async _onRender(context: any, options: any) {
    await super._onRender(context, options)
    const element = this.element as HTMLElement
    if (this.isCrawler) activateHotbar(element, this.actor)
    this.#placePanel()
  }

  _onFirstRender(context: any, options: any) {
    super._onFirstRender(context, options)
    ;(this.element as HTMLElement).addEventListener('pointerdown', (event) => this.#startDrag(event))
  }

  /** Drag the HUD by any spot that isn't a button, a hotlist slot or a link. */
  #startDrag(event: PointerEvent) {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest('button, a, input, select, [data-action], [data-slot], .row-cooldown')) return
    event.preventDefault()
    const start = { x: event.clientX, y: event.clientY, left: Number(this.position.left) || 0, top: Number(this.position.top) || 0 }
    const move = (moveEvent: PointerEvent) => {
      const left = Math.max(0, Math.min(window.innerWidth - 40, start.left + moveEvent.clientX - start.x))
      const top = Math.max(0, Math.min(window.innerHeight - 40, start.top + moveEvent.clientY - start.y))
      this.setPosition({ left: Math.floor(left), top: Math.floor(top) })
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      this.element?.classList.remove('dragging')
    }
    this.element.classList.add('dragging')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  #placePanel() {
    this.element?.classList.toggle('panel-below', (Number(this.position.top) || 0) < window.innerHeight / 2)
  }

  /** Where the player puts it is kept for next time. */
  _onPosition(position: any) {
    super._onPosition(position)
    this.#placePanel()
    if (this.rendered && !this.minimized) savePosition({ left: position.left, top: position.top })
  }

  _onClose(options: any) {
    super._onClose(options)
    if (this.actor) delete this.actor.apps[this.id]
    this.actor = null
  }

  static #onTogglePanel(this: ActionHud, _event: Event, target: HTMLElement) {
    const panel = target.dataset.panel as HudPanel
    this.panel = this.panel === panel ? '' : panel
    this.render()
  }

  #attackRow(target: HTMLElement) {
    const id = target.closest<HTMLElement>('[data-attack-id]')?.dataset.attackId
    return id ? findAttackRow(this.actor, id) : null
  }

  static async #onAttackRoll(this: ActionHud, event: PointerEvent, target: HTMLElement) {
    const row = this.#attackRow(target)
    if (row) return attackWithRow(this.actor, row, { fast: event.shiftKey })
  }

  static async #onAttackDamage(this: ActionHud, _event: PointerEvent, target: HTMLElement) {
    const row = this.#attackRow(target)
    if (row) return damageWithRow(this.actor, row, (target.dataset.tier as any) ?? 'normal')
  }

  static async #onUseAction(this: ActionHud, event: PointerEvent, target: HTMLElement) {
    const id = target.closest<HTMLElement>('[data-action-row]')?.dataset.actionRow
    const action = actionRowsOf(this.actor).find((row: any) => row.id === id)
    if (action) return runAction(this.actor, action, { fast: event.shiftKey })
  }

  static async #onUseItem(this: ActionHud, event: PointerEvent, target: HTMLElement) {
    return this.actor?.items.get(target.closest<HTMLElement>('[data-item-id]')?.dataset.itemId)?.use({ fast: event.shiftKey })
  }

  #mobAttack(target: HTMLElement) {
    return this.actor?.system.attacks?.[Number(target.closest<HTMLElement>('[data-attack-index]')?.dataset.attackIndex)]
  }

  static async #onMobAttack(this: ActionHud, event: PointerEvent, target: HTMLElement) {
    const attack = this.#mobAttack(target)
    if (attack) return useMobAttack(this.actor, attack, { fast: event.shiftKey })
  }

  static async #onMobDamage(this: ActionHud, _event: PointerEvent, target: HTMLElement) {
    const attack = this.#mobAttack(target)
    if (attack) return mobAttackDamage(this.actor, attack, (target.dataset.tier as any) ?? 'normal')
  }

  static async #onFollowerEvade(this: ActionHud, event: PointerEvent) {
    if (this.actor) return followerEvade(this.actor, { fast: event.shiftKey })
  }

  /** A mob's ability, posted to chat as its sheet does. */
  static async #onMobAbility(this: ActionHud, _event: PointerEvent, target: HTMLElement) {
    const ability = this.actor?.system.abilities?.[Number(target.closest<HTMLElement>('[data-ability-index]')?.dataset.abilityIndex)]
    if (ability) return postMobAbility(this.actor, ability)
  }

  /** A cooldown badge's reset. */
  static #onResetCooldown(this: ActionHud, _event: PointerEvent, target: HTMLElement) {
    return this.actor?.effects.get(target.closest<HTMLElement>('[data-effect-id]')?.dataset.effectId)?.delete()
  }

  static #onOpenSheet(this: ActionHud) {
    return this.actor?.sheet.render(true)
  }
}

const savePosition = foundry.utils.debounce((position: { left: number; top: number }) => void game.settings.set('crawlspace', 'actionHudPosition', position), 300)

let hud: ActionHud | null = null

/** Show the HUD for the selected crawler, switch it when the selection changes, or hide it. */
async function updateHud() {
  const actor = game.settings.get('crawlspace', 'actionHud') ? hudActor() : null
  if (!actor) {
    // Hidden at once (no closing animation), so showing it again straight after is never lost.
    const closing = hud
    hud = null
    if (closing?.rendered) await closing.close({ animate: false })
    return
  }
  if (hud?.rendered && actor === hud.actor) return
  if (!hud?.rendered) {
    hud = new ActionHud()
    hud.setActor(actor)
    const saved = game.settings.get('crawlspace', 'actionHudPosition') as { left?: number; top?: number }
    const position = saved?.top != null ? { left: saved.left, top: saved.top } : { left: Math.floor(window.innerWidth / 2 - 300), top: Math.floor(window.innerHeight - 260) }
    await hud.render({ force: true, position })
    return
  }
  hud.setActor(actor)
  await hud.render()
}

/** A hotlist key (Shift+1 … Shift+0 unless rebound): use that slot of the HUD's crawler, else of the user's character. */
function useHotlistSlot(index: number) {
  const shown = hudActor()
  const actor = shown?.type === 'crawler' ? shown : game.user?.character?.type === 'crawler' ? game.user.character : null
  const id = actor ? hotlistOf(actor)[index] : ''
  const item = id ? actor.items.get(id) : null
  if (!item) return false
  void item.use()
  return true
}

/** Selection changes come in bursts (release, then control): one update after them, never two at once. */
let queue: Promise<unknown> = Promise.resolve()
const refreshHud = foundry.utils.debounce(() => {
  queue = queue.then(updateHud).catch((error) => console.error('CrawlSpace | Action HUD', error))
}, 50)

/**
 * Running cooldowns tick down as Foundry's clock moves: hotlist buttons everywhere (short form), and the full labels
 * in the pop-out and the HUD (sheets update their own full labels in time.ts).
 */
function tickCooldowns() {
  for (const app of foundry.applications.instances.values() as Iterable<any>) {
    const actor = app.actor ?? app.document
    if (!app.rendered || !actor?.effects) continue
    const element = app.element as HTMLElement
    // Hotlist buttons' sweep and hover text everywhere; the full labels in the pop-out and the HUD.
    for (const slot of element.querySelectorAll<HTMLElement>('[data-slot][data-cooldown-effect]')) refreshSlotTip(slot, actor)
    if (!(app instanceof ActorPopup) && !(app instanceof ActionHud)) {
      for (const sweep of element.querySelectorAll<HTMLElement>('[data-cooldown-sweep]')) refreshCooldowns(sweep.parentElement as HTMLElement, actor)
      continue
    }
    refreshCooldowns(element, actor)
  }
}

/** A hotlist button's hover text, with the cooldown's time left as it is now. */
function refreshSlotTip(slot: HTMLElement, actor: any) {
  const item = actor.items.get(slot.dataset.itemId)
  const cooldown = item ? cooldownState(actor, itemCooldown(item).key) : null
  if (item && cooldown) slot.dataset.tooltipHtml = hotlistTip(tipItem(actor, item), cooldown)
}

/** Called from the system's init hook. */
export function registerActionHud() {
  void foundry.applications.handlebars.loadTemplates([HOTBAR_TEMPLATE, COOLDOWN_BADGE])
  Hooks.on('updateWorldTime', tickCooldowns)
  game.settings.register('crawlspace', 'actionHud', {
    name: 'CRAWLSPACE.ActionHud.Setting',
    hint: 'CRAWLSPACE.ActionHud.SettingHint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
    onChange: () => refreshHud(),
  })
  game.settings.register('crawlspace', 'actionHudPosition', { scope: 'client', config: false, type: Object, default: {} })
  for (const hook of ['canvasReady', 'controlToken', 'updateUser']) Hooks.on(hook, () => refreshHud())
  // The Actions and Step/Move under the portrait follow the combat.
  for (const hook of ['crawlspaceEconomyChanged', 'deleteCombat']) Hooks.on(hook, () => hud?.rendered && hud.render())
  // Conditions add and remove actions (Extinguish while Burned, Escape while Held: effects/crb-effects.ts).
  for (const hook of ['createActiveEffect', 'deleteActiveEffect', 'updateActiveEffect'])
    Hooks.on(hook, (effect: any) => hud?.rendered && effect?.parent && effect.parent === (hud as any).actor && hud.render())
  Hooks.once('ready', () => refreshHud())
  // Hotlist slots 1–10 on Shift+1 … Shift+0 (core's hotbar keeps the bare digits); users can rebind them.
  for (let slot = 1; slot <= 10; slot++) {
    game.keybindings.register('crawlspace', `hotlistSlot${slot}`, {
      name: `CRAWLSPACE.Hotlist.KeySlot${slot}`,
      hint: 'CRAWLSPACE.Hotlist.KeySlotHint',
      editable: [{ key: `Digit${slot % 10}`, modifiers: ['Shift'] }],
      onDown: () => useHotlistSlot(slot - 1),
      precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL,
    })
  }
}
