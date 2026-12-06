/**
 * Merchants (House rule: Item Economy; rules/shop.ts has the numbers). An NPC becomes a merchant from its sheet's
 * Merchant control (GM). Its items are its stock; the GM drops items on its Shop window to stock it. Crawlers buy,
 * sell, negotiate (one Negotiation check a day, opposed by the merchant's INT) and pay for services in the Shop
 * window. Every trade runs on the active GM's client (socket.ts), which checks it again: gold, purse, stock, what the
 * merchant deals in, and whether the item can be sold at all.
 */
import { gameDay } from '../game-day'
import { STATS } from '../config'
import { opposedDifficultyOf, penaltyModifiers, rollCheck } from '../dice/rolls'
import { markForAdvancement } from '../documents/item'
import { notForSale } from '../rules/item-economy'
import { unitValue } from '../rules/item-value'
import {
  appraisalPrice,
  buyPrice,
  categoryOf,
  dealsIn,
  haggleFor,
  haggleShift,
  lessonPrice,
  merchantState,
  MERCHANT_KINDS,
  negotiatedToday,
  purseLeft,
  repairPrice,
  repairSteps,
  SAFE_ROOM_SERVICES,
  sellOffer,
  SERVICE_KINDS,
  SHOP_CATEGORIES,
  SUCCESS_LEVELS,
  type MerchantState,
  type SafeRoomService,
} from '../rules/shop'
import { itemEconomyOn } from '../settings/item-economy'
import { factsFor, suggestFor } from '../actors/item-economy'
import { PHYSICAL_TYPES, seesValue } from '../actors/item-value'
import { shopRelay } from '../socket'

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Shop.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Shop.${key}`))
const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))
const FLAG = 'merchant'

export type ShopOp = 'buy' | 'sell' | 'service' | 'haggle'
export type ShopRequest = {
  type: 'shop'
  op: ShopOp
  merchantUuid: string
  actorUuid: string
  userId: string
  itemId?: string
  quantity?: number
  service?: string
  outcome?: string
}

const stateOf = (merchant: any): MerchantState => merchantState(merchant?.getFlag?.('crawlspace', FLAG))
export const isMerchant = (actor: any) => actor?.type === 'npc' && stateOf(actor).enabled
const goldOf = (actor: any) => Math.max(0, Math.floor(Number(actor?.system?.details?.gold) || 0))
const floorOf = (actor: any) => Math.max(1, Math.floor(Number(actor?.system?.details?.floor) || 1))
const quantityOf = (item: any) => Math.max(0, Math.floor(Number(item?.system?.quantity) || 0))
/** The merchant's floor for its purse: its own setting, or the crawler's. */
const purseFloor = (state: MerchantState, buyer: any) => state.floor || floorOf(buyer)

/** An item's list price: its gold value, or (unpriced) what the Item Economy rules make it. 0: can't be traded. */
export function listPrice(item: any) {
  const value = unitValue(item.system)
  if (value > 0) return value
  const suggestion = suggestFor(item)
  return suggestion.nfs ? 0 : suggestion.price
}

/** Why a merchant won't buy this item, or '' if it will. */
function refusal(item: any, state: MerchantState) {
  if (!PHYSICAL_TYPES.includes(item.type)) return 'NotGoods'
  if (item.type === 'tattoo' && item.system?.equipped) return 'Bound'
  if (notForSale(factsFor(item))) return 'NotForSale'
  if (!dealsIn(state, categoryOf(item))) return 'NotTheirTrade'
  if (listPrice(item) <= 0) return 'NoValue'
  return ''
}

/* ------------------------------------------------------------------ GM side ------------------------------------------------------------------ */

/** Tells the user who asked how it went: here, or on their client. */
function notice(user: any, key: string, data: Record<string, unknown> = {}, error = true) {
  if (user.id === game.user.id) return error ? ui.notifications.warn(t(key, data)) : ui.notifications.info(t(key, data))
  game.socket.emit('system.crawlspace', { type: 'shopNotice', userId: user.id, key, data, error })
}

async function card(merchant: any, actor: any, text: string) {
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: merchant }), content: `<p class="crawl-shop-card"><i class="fa-solid fa-coins"></i> ${text}</p>`, flags: { crawlspace: { kind: 'shop', actorUuid: actor.uuid } } })
}

/** Item data added to an actor's inventory: stacked onto an unequipped item of the same name and type. */
async function addItem(actor: any, data: any, quantity: number) {
  const match = actor.items.find((item: any) => item.name === data.name && item.type === data.type && !item.system.equipped && 'quantity' in item.system)
  if (match) return match.update({ 'system.quantity': quantityOf(match) + quantity })
  const copy = foundry.utils.deepClone(data)
  delete copy._id
  copy.system = { ...copy.system, quantity, equipped: false }
  return actor.createEmbeddedDocuments('Item', [copy])
}

async function removeQuantity(item: any, quantity: number) {
  const left = quantityOf(item) - quantity
  if (left > 0) return item.update({ 'system.quantity': left })
  return item.delete()
}

async function charge(actor: any, price: number, user: any) {
  const gold = goldOf(actor)
  if (gold < price) {
    notice(user, 'NotEnoughGold', { name: actor.name, price: price.toLocaleString(), gold: gold.toLocaleString() })
    return false
  }
  await actor.update({ 'system.details.gold': gold - price })
  return true
}

/** A shop request, on the active GM's client (or the GM's own). */
export async function performShop(request: ShopRequest) {
  const user = game.users.get(request.userId)
  if (!user) return
  const merchant: any = await fromUuid(request.merchantUuid).catch(() => null)
  const actor: any = await fromUuid(request.actorUuid).catch(() => null)
  if (merchant?.documentName !== 'Actor' || actor?.documentName !== 'Actor') return
  if (!user.isGM && !actor.testUserPermission(user, 'OWNER')) return
  if (!itemEconomyOn()) return notice(user, 'RuleOff')
  const state = stateOf(merchant)
  if (!state.enabled) return notice(user, 'Closed', { name: merchant.name })
  const today = gameDay()
  const shift = haggleFor(state, actor.id, today)
  const quantity = (max: number) => Math.min(max, Math.max(1, Math.floor(Number(request.quantity) || 1)))

  if (request.op === 'buy') {
    const item = merchant.items.get(request.itemId)
    if (!item || !PHYSICAL_TYPES.includes(item.type)) return
    const stock = state.unlimited ? 999 : quantityOf(item)
    if (stock < 1) return notice(user, 'SoldOut', { name: item.name })
    const list = listPrice(item)
    if (list <= 0) return notice(user, 'NotForSale', { name: item.name })
    const count = quantity(stock)
    const total = buyPrice(list, state.kind, shift) * count
    if (!(await charge(actor, total, user))) return
    await addItem(actor, item.toObject(), count)
    if (!state.unlimited) await removeQuantity(item, count)
    return card(merchant, actor, t('Bought', { actor: esc(actor.name), item: esc(item.name), count, gold: total.toLocaleString() }))
  }

  if (request.op === 'sell') {
    const item = actor.items.get(request.itemId)
    if (!item) return
    const reason = refusal(item, state)
    if (reason) return notice(user, `Refuse.${reason}`, { name: item.name, merchant: merchant.name })
    const count = quantity(Math.max(1, quantityOf(item)))
    const total = sellOffer(listPrice(item), state.kind, shift) * count
    if (total <= 0) return notice(user, 'Refuse.NoValue', { name: item.name, merchant: merchant.name })
    const left = purseLeft(state.purse, today, purseFloor(state, actor))
    if (total > left) return notice(user, 'PurseEmpty', { merchant: merchant.name, gold: left.toLocaleString() })
    const data = item.toObject()
    await actor.update({ 'system.details.gold': goldOf(actor) + total })
    await removeQuantity(item, count)
    await addItem(merchant, data, count)
    const spent = (state.purse.day === today ? state.purse.spent : 0) + total
    await merchant.setFlag('crawlspace', FLAG, { purse: { day: today, spent } })
    return card(merchant, actor, t('Sold', { actor: esc(actor.name), item: esc(item.name), count, gold: total.toLocaleString() }))
  }

  if (request.op === 'haggle') {
    if (negotiatedToday(state, actor.id, today)) return notice(user, 'AlreadyNegotiated', { merchant: merchant.name })
    const levels = SUCCESS_LEVELS[String(request.outcome)] ?? 0
    const next = haggleShift(levels)
    await merchant.update({ [`flags.crawlspace.${FLAG}.haggles.${actor.id}`]: { shift: next, day: today, outcome: String(request.outcome ?? '') } })
    return card(merchant, actor, t(next > 0 ? 'HaggleWon' : next < 0 ? 'HaggleLost' : 'HaggleEven', { actor: esc(actor.name), merchant: esc(merchant.name), percent: Math.round(Math.abs(next) * 100) }))
  }

  if (request.op === 'service') {
    const service = String(request.service ?? '')
    if (service in SAFE_ROOM_SERVICES) {
      if (!state.services.safeRoom) return
      const price = SAFE_ROOM_SERVICES[service as SafeRoomService]
      if (!(await charge(actor, price, user))) return
      return card(merchant, actor, t('BoughtService', { actor: esc(actor.name), service: esc(t(`Service.${service}`)), gold: price }))
    }
    if (service === 'lesson') {
      if (!state.services.lessons) return
      const skill = actor.items.get(request.itemId)
      if (skill?.type !== 'skill') return
      const floor = floorOf(actor)
      if (Number(skill.getFlag('crawlspace', 'lessonFloor')) === floor) return notice(user, 'LessonDone', { name: skill.name })
      const rank = Math.floor(Number(skill.system.rank?.value) || 0) + 1
      const price = lessonPrice(rank)
      if (!(await charge(actor, price, user))) return
      await skill.update({ 'system.rank.value': rank, 'flags.crawlspace.lessonFloor': floor })
      return card(merchant, actor, t('Lesson', { actor: esc(actor.name), skill: esc(skill.name), rank, gold: price.toLocaleString() }))
    }
    if (service === 'repair') {
      if (!state.services.repair) return
      const item = actor.items.get(request.itemId)
      const steps = repairSteps(item?.system)
      if (!item || !steps) return
      const price = repairPrice(listPrice(item), steps)
      if (!(await charge(actor, price, user))) return
      await item.update({ 'system.broken': false, ...('drLost' in item.system ? { 'system.drLost': 0 } : {}) })
      return card(merchant, actor, t('Repaired', { actor: esc(actor.name), item: esc(item.name), gold: price.toLocaleString() }))
    }
    if (service === 'appraise') {
      if (!state.services.appraisal) return
      const item = actor.items.get(request.itemId)
      if (!item || !PHYSICAL_TYPES.includes(item.type)) return
      const price = appraisalPrice(listPrice(item))
      if (!(await charge(actor, price, user))) return
      await item.setFlag('crawlspace', 'appraised', true)
      return card(merchant, actor, t('Appraised', { actor: esc(actor.name), item: esc(item.name), gold: price.toLocaleString() }))
    }
  }
}

/** A shop request from this client: done here by a GM, otherwise sent to the active GM. */
export function shopAction(request: Omit<ShopRequest, 'type' | 'userId'>) {
  const full: ShopRequest = { ...request, type: 'shop', userId: game.user.id }
  if (game.user.isGM) return performShop(full)
  shopRelay(full)
}

/* ------------------------------------------------------------------ Shop window ------------------------------------------------------------------ */

/** The crawlers this user can shop for: their own (a GM: every crawler, player-owned first). */
function buyersFor(user: any) {
  const crawlers = (game.actors ?? []).filter((actor: any) => actor.type === 'crawler')
  if (!user.isGM) return crawlers.filter((actor: any) => actor.testUserPermission(user, 'OWNER'))
  return [...crawlers.filter((actor: any) => actor.hasPlayerOwner), ...crawlers.filter((actor: any) => !actor.hasPlayerOwner)]
}

export class ShopApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    classes: ['crawlspace', 'crawl-shop'],
    position: { width: 560, height: 640 },
    window: { icon: 'fa-solid fa-store', resizable: true },
    actions: { buy: ShopApp.#onBuy, sell: ShopApp.#onSell, negotiate: ShopApp.#onNegotiate, service: ShopApp.#onService, configure: ShopApp.#onConfigure, shopTab: ShopApp.#onTab },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/shop.hbs', scrollable: ['.crawl-shop-list'] } }

  merchant: any
  buyerId = ''
  tab: 'buy' | 'sell' | 'services' = 'buy'

  constructor(merchant: any, options: any = {}) {
    super(options)
    this.merchant = merchant
    this.buyerId = game.user.character?.type === 'crawler' ? game.user.character.id : (buyersFor(game.user)[0]?.id ?? '')
  }

  static open(merchant: any) {
    if (!merchant) return
    const id = `crawl-shop-${merchant.id}`
    const app = (foundry.applications.instances.get(id) as ShopApp | undefined) ?? new ShopApp(merchant, { id })
    return app.render({ force: true })
  }

  get title() {
    return t('Title', { name: this.merchant.name })
  }

  get buyer() {
    return game.actors.get(this.buyerId) ?? null
  }

  async _prepareContext() {
    const merchant = this.merchant
    const state = stateOf(merchant)
    const buyer = this.buyer
    const today = gameDay()
    const shift = buyer ? haggleFor(state, buyer.id, today) : 0
    const stock = merchant.items
      .filter((item: any) => PHYSICAL_TYPES.includes(item.type) && (state.unlimited || quantityOf(item) > 0))
      .map((item: any) => ({ item, list: listPrice(item) }))
      .filter(({ list }: any) => list > 0 || game.user.isGM)
      .map(({ item, list }: any) => ({ id: item.id, name: item.name, img: item.img, quantity: state.unlimited ? '∞' : quantityOf(item), price: list > 0 ? buyPrice(list, state.kind, shift).toLocaleString() : '—', max: state.unlimited ? 99 : quantityOf(item), forSale: list > 0 }))
      .sort((a: any, b: any) => a.name.localeCompare(b.name))
    const sell = buyer
      ? buyer.items
          .filter((item: any) => PHYSICAL_TYPES.includes(item.type))
          .map((item: any) => {
            const reason = refusal(item, state)
            return { id: item.id, name: item.name, img: item.img, quantity: quantityOf(item), offer: reason ? '' : sellOffer(listPrice(item), state.kind, shift).toLocaleString(), reason: reason ? t(`Reason.${reason}`) : '', max: Math.max(1, quantityOf(item)) }
          })
          .sort((a: any, b: any) => Number(!!a.reason) - Number(!!b.reason) || a.name.localeCompare(b.name))
      : []
    const services = buyer ? this.#services(state, buyer) : null
    return {
      isGM: game.user.isGM,
      ruleOn: itemEconomyOn(),
      enabled: state.enabled,
      kind: t(`Kind.${state.kind}`),
      trades: state.kind === 'general' ? t('Anything') : state.categories.map((category) => t(`Category.${category}`)).join(', ') || t('Nothing'),
      buyers: buyersFor(game.user).map((actor: any) => ({ id: actor.id, name: actor.name, selected: actor.id === this.buyerId })),
      buyer: buyer ? { name: buyer.name, gold: goldOf(buyer).toLocaleString() } : null,
      haggle: buyer ? { done: negotiatedToday(state, buyer.id, today), percent: Math.round(Math.abs(shift) * 100), better: shift > 0, worse: shift < 0 } : null,
      purse: buyer ? purseLeft(state.purse, today, purseFloor(state, buyer)).toLocaleString() : '',
      tab: this.tab,
      hasServices: SERVICE_KINDS.some((service) => state.services[service]),
      stock,
      sell,
      services,
    }
  }

  #services(state: MerchantState, buyer: any) {
    const floor = floorOf(buyer)
    const physical = buyer.items.filter((item: any) => PHYSICAL_TYPES.includes(item.type))
    return {
      safeRoom: state.services.safeRoom ? Object.entries(SAFE_ROOM_SERVICES).map(([key, price]) => ({ key, label: t(`Service.${key}`), price })) : null,
      lessons: state.services.lessons
        ? buyer.items
            .filter((item: any) => item.type === 'skill')
            .map((skill: any) => {
              const rank = Math.floor(Number(skill.system.rank?.value) || 0) + 1
              return { id: skill.id, name: skill.name, rank, price: lessonPrice(rank).toLocaleString(), done: Number(skill.getFlag('crawlspace', 'lessonFloor')) === floor }
            })
            .sort((a: any, b: any) => a.name.localeCompare(b.name))
        : null,
      repair: state.services.repair
        ? physical.filter((item: any) => repairSteps(item.system) > 0).map((item: any) => ({ id: item.id, name: item.name, steps: repairSteps(item.system), price: repairPrice(listPrice(item), repairSteps(item.system)).toLocaleString() }))
        : null,
      appraisal: state.services.appraisal
        ? physical.filter((item: any) => !item.getFlag('crawlspace', 'appraised') && !seesValue(item)).map((item: any) => ({ id: item.id, name: item.name, price: appraisalPrice(listPrice(item)).toLocaleString() }))
        : null,
    }
  }

  _onRender(context: any, options: any) {
    super._onRender(context, options)
    ;(this.element as HTMLElement).querySelector<HTMLSelectElement>('select[name=buyer]')?.addEventListener('change', (event) => {
      this.buyerId = (event.target as HTMLSelectElement).value
      this.render()
    })
  }

  _onFirstRender(context: any, options: any) {
    super._onFirstRender(context, options)
    // The GM stocks the shop by dropping items on it.
    if (game.user.isGM) {
      const root = this.element as HTMLElement
      const body = root.querySelector('.window-content') ?? root
      body.addEventListener('dragover', (event: any) => event.preventDefault())
      body.addEventListener('drop', (event: any) => void this.#onDropItem(event))
    }
  }

  async #onDropItem(event: DragEvent) {
    event.preventDefault()
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event)
    if (data?.type !== 'Item') return
    const item: any = await fromUuid(data.uuid)
    if (!item || !PHYSICAL_TYPES.includes(item.type) || item.parent === this.merchant) return
    await addItem(this.merchant, item.toObject(), Math.max(1, quantityOf(item)))
  }

  #row(target: HTMLElement) {
    const row = target.closest<HTMLElement>('[data-id]')
    const input = row?.querySelector<HTMLInputElement>('input[name=quantity]')
    return { id: row?.dataset.id ?? '', quantity: Math.max(1, Math.floor(Number(input?.value) || 1)) }
  }

  static #onTab(this: ShopApp, _event: Event, target: HTMLElement) {
    this.tab = (target.dataset.tab as any) ?? 'buy'
    this.render()
  }

  static #onBuy(this: ShopApp, _event: Event, target: HTMLElement) {
    const buyer = this.buyer
    if (!buyer) return ui.notifications.warn(t('NoBuyer'))
    const { id, quantity } = this.#row(target)
    return shopAction({ op: 'buy', merchantUuid: this.merchant.uuid, actorUuid: buyer.uuid, itemId: id, quantity })
  }

  static #onSell(this: ShopApp, _event: Event, target: HTMLElement) {
    const buyer = this.buyer
    if (!buyer) return ui.notifications.warn(t('NoBuyer'))
    const { id, quantity } = this.#row(target)
    return shopAction({ op: 'sell', merchantUuid: this.merchant.uuid, actorUuid: buyer.uuid, itemId: id, quantity })
  }

  static #onService(this: ShopApp, _event: Event, target: HTMLElement) {
    const buyer = this.buyer
    if (!buyer) return ui.notifications.warn(t('NoBuyer'))
    return shopAction({ op: 'service', merchantUuid: this.merchant.uuid, actorUuid: buyer.uuid, service: target.dataset.service, itemId: target.closest<HTMLElement>('[data-id]')?.dataset.id })
  }

  /** Negotiation (CHA), opposed by the merchant's INT; untrained, a plain CHA check. Once a day per crawler. */
  static async #onNegotiate(this: ShopApp) {
    const buyer = this.buyer
    if (!buyer) return ui.notifications.warn(t('NoBuyer'))
    if (!buyer.isOwner) return
    const state = stateOf(this.merchant)
    if (negotiatedToday(state, buyer.id, gameDay())) return ui.notifications.warn(t('AlreadyNegotiated', { merchant: this.merchant.name }))
    const skill = buyer.items.find((item: any) => item.type === 'skill' && item.name.trim().toLowerCase() === 'negotiation')
    const cha = buyer.system.attributes?.cha
    const modifiers = skill ? skill.checkModifiers() : [{ label: STATS.cha.label, value: Number(cha?.mod) || 0 }, ...penaltyModifiers(buyer)]
    const result = await rollCheck(buyer, {
      label: t('NegotiateWith', { merchant: this.merchant.name }),
      kind: 'check',
      modifiers,
      sources: skill ? [skill.name] : ['CHA'],
      difficulty: opposedDifficultyOf(this.merchant, 'int', buyer),
    })
    if (!result?.outcome) return
    if (skill) await markForAdvancement([skill])
    return shopAction({ op: 'haggle', merchantUuid: this.merchant.uuid, actorUuid: buyer.uuid, outcome: result.outcome })
  }

  static #onConfigure(this: ShopApp) {
    return configureMerchant(this.merchant)
  }
}

/* ------------------------------------------------------------------ Merchant setup ------------------------------------------------------------------ */

/** The GM's Merchant dialog for an NPC: open or not, kind, what it trades, purse floor, unlimited stock, services. */
export async function configureMerchant(actor: any) {
  if (!game.user.isGM || actor?.type !== 'npc') return
  const state = stateOf(actor)
  const check = (name: string, checked: boolean, label: string) => `<label class="checkbox"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}> ${esc(label)}</label>`
  const content = `
    ${itemEconomyOn() ? '' : `<p class="notification warning">${esc(t('RuleOffHint'))}</p>`}
    <div class="form-group">${check('enabled', state.enabled, t('Config.Enabled'))}</div>
    <div class="form-group"><label>${esc(t('Config.Kind'))}</label><select name="kind">${MERCHANT_KINDS.map((kind) => `<option value="${kind}" ${kind === state.kind ? 'selected' : ''}>${esc(t(`Kind.${kind}`))}</option>`).join('')}</select></div>
    <fieldset><legend>${esc(t('Config.Categories'))}</legend><div class="check-grid">${SHOP_CATEGORIES.map((category) => check(`category.${category}`, state.categories.includes(category), t(`Category.${category}`))).join('')}</div><p class="hint">${esc(t('Config.CategoriesHint'))}</p></fieldset>
    <div class="form-group"><label>${esc(t('Config.Floor'))}</label><input type="number" name="floor" min="0" value="${state.floor}"><p class="hint">${esc(t('Config.FloorHint'))}</p></div>
    <div class="form-group">${check('unlimited', state.unlimited, t('Config.Unlimited'))}</div>
    <fieldset><legend>${esc(t('Config.Services'))}</legend><div class="check-grid">${SERVICE_KINDS.map((service) => check(`service.${service}`, state.services[service], t(`ServiceKind.${service}`))).join('')}</div></fieldset>
    <p class="hint">${esc(t('Config.StockHint'))}</p>`
  const answer = await DialogV2.prompt({
    window: { title: t('Config.Title', { name: actor.name }), icon: 'fa-solid fa-store' },
    content,
    position: { width: 460 },
    ok: {
      label: t('Config.Save'),
      callback: (_event: Event, button: any) => {
        const form = button.form as HTMLFormElement
        const checked = (name: string) => !!form.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.checked
        return {
          enabled: checked('enabled'),
          kind: form.querySelector<HTMLSelectElement>('select[name=kind]')?.value,
          categories: SHOP_CATEGORIES.filter((category) => checked(`category.${category}`)),
          floor: Math.max(0, Math.floor(Number(form.querySelector<HTMLInputElement>('input[name=floor]')?.value) || 0)),
          unlimited: checked('unlimited'),
          services: Object.fromEntries(SERVICE_KINDS.map((service) => [service, checked(`service.${service}`)])),
        }
      },
    },
    rejectClose: false,
  })
  if (!answer) return
  await actor.setFlag('crawlspace', FLAG, answer)
}

/** Opens the shop on every player's screen, and posts a card with an Open button for later. */
export async function openShopForPlayers(merchant: any) {
  if (!game.user.isGM || !isMerchant(merchant)) return
  game.socket.emit('system.crawlspace', { type: 'shopOpen', merchantUuid: merchant.uuid })
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: merchant }),
    content: `<p class="crawl-shop-card"><i class="fa-solid fa-store"></i> ${esc(t('OpenCard', { name: merchant.name }))}</p><button type="button" data-crawl-shop="${esc(merchant.uuid)}"><i class="fa-solid fa-store"></i> ${esc(t('Open'))}</button>`,
    flags: { crawlspace: { kind: 'shopOpen', merchantUuid: merchant.uuid } },
  })
}

/** Broadcasts that arrive on every client: a notice for one user, or a shop to open. */
export async function shopBroadcast(message: any) {
  if (message?.type === 'shopNotice') {
    if (message.userId !== game.user.id) return
    const text = t(String(message.key), message.data ?? {})
    return message.error ? ui.notifications.warn(text) : ui.notifications.info(text)
  }
  if (message?.type === 'shopOpen' && !game.user.isGM && buyersFor(game.user).length) {
    const merchant: any = await fromUuid(message.merchantUuid).catch(() => null)
    if (isMerchant(merchant)) ShopApp.open(merchant)
  }
}

/** Open shop windows that show this actor (as merchant or buyer) draw again. */
function refresh(actor: any) {
  if (!actor) return
  for (const app of foundry.applications.instances.values()) if (app instanceof ShopApp && (app.merchant === actor || app.buyer === actor)) app.render()
}

export function registerShop() {
  Hooks.on('getHeaderControlsActorSheetV2', (sheet: any, controls: any[]) => {
    const actor = sheet.actor
    if (actor?.type !== 'npc') return
    if (game.user.isGM) controls.push({ icon: 'fa-solid fa-store', label: 'CRAWLSPACE.Shop.Config.Control', action: 'crawlspaceMerchant', onClick: () => configureMerchant(actor) })
    if (isMerchant(actor)) {
      controls.push({ icon: 'fa-solid fa-cash-register', label: 'CRAWLSPACE.Shop.Open', action: 'crawlspaceShop', onClick: () => ShopApp.open(actor) })
      if (game.user.isGM) controls.push({ icon: 'fa-solid fa-bullhorn', label: 'CRAWLSPACE.Shop.OpenForPlayers', action: 'crawlspaceShopPlayers', onClick: () => openShopForPlayers(actor) })
    }
  })
  Hooks.on('renderChatMessageHTML', (_message: any, html: HTMLElement) => {
    html.querySelectorAll<HTMLButtonElement>('button[data-crawl-shop]').forEach((button) =>
      button.addEventListener('click', async () => {
        const merchant: any = await fromUuid(button.dataset.crawlShop ?? '').catch(() => null)
        if (isMerchant(merchant)) ShopApp.open(merchant)
      }),
    )
  })
  Hooks.on('updateActor', (actor: any) => refresh(actor))
  for (const hook of ['createItem', 'updateItem', 'deleteItem']) Hooks.on(hook, (item: any) => refresh(item.parent))
}

export const shopApi = { open: (merchant: any) => ShopApp.open(merchant), configure: configureMerchant, openForPlayers: openShopForPlayers }
