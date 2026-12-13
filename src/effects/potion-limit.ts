/**
 * The potion limit at the table (rules/potion-limit.ts): each crawler's skill and stat potions are counted on their
 * Inventory tab, and a third of either kind waits for the GM to allow or refuse it; refused, it isn't drunk. A world
 * setting turns all of it off. Separate from Potion Sickness (effects/table-aids.ts notePotion), which is about
 * potions drunk too close together in combat.
 */
import { overPotionLimit, POTION_LIMIT, potionCounts, potionKindFromName, potionLimitKind, type PotionLimitKind } from '../rules/potion-limit'

const CHANNEL = 'system.crawlspace'
const FLAG = 'potionsDrunk'

export type PotionLimitRequest =
  | { type: 'potionAsk'; id: string; userId: string; actorUuid: string; itemName: string; kind: PotionLimitKind; nth: number }
  | { type: 'potionAnswer'; id: string; userId: string; allow: boolean }

const t = (key: string, data?: Record<string, unknown>) =>
  data ? game.i18n.format(`CRAWLSPACE.PotionLimit.${key}`, data) : game.i18n.localize(`CRAWLSPACE.PotionLimit.${key}`)

export function registerPotionLimitSetting() {
  game.settings.register('crawlspace', 'potionLimit', {
    name: 'CRAWLSPACE.PotionLimit.SettingName',
    hint: 'CRAWLSPACE.PotionLimit.SettingHint',
    scope: 'world',
    config: true,
    restricted: true,
    type: Boolean,
    default: true,
  })
}

export const potionLimitOn = () => !!game.settings.get('crawlspace', 'potionLimit')

/** The item sheet's choices, Auto naming what the item's name makes it. */
export function potionLimitChoices(item: any) {
  const fromName = potionKindFromName(item.name)
  return {
    auto: t('auto', { kind: fromName ? t(fromName) : t('none') }),
    none: t('none'),
    skill: t('skill'),
    stat: t('stat'),
  }
}

/** The crawler's counts so far. */
export const crawlerPotionCounts = (actor: any) => potionCounts(actor?.flags?.crawlspace?.[FLAG])

/** The Inventory tab's counters, or null when the setting is off or the actor isn't a crawler. */
export function potionCounterContext(actor: any) {
  if (!potionLimitOn() || actor?.type !== 'crawler') return null
  const counts = crawlerPotionCounts(actor)
  return {
    limit: POTION_LIMIT,
    editable: game.user.isGM,
    rows: (['skill', 'stat'] as const).map((kind) => ({
      kind,
      label: t(kind === 'skill' ? 'SkillCounter' : 'StatCounter'),
      count: counts[kind],
      over: counts[kind] > POTION_LIMIT,
      full: counts[kind] >= POTION_LIMIT,
      name: `flags.crawlspace.${FLAG}.${kind}`,
    })),
  }
}

const ordinal = (n: number) => {
  const tens = n % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${n}${suffix}`
}

/**
 * Before a potion is drunk: which limit it counts toward (null: none), or false when it goes past the limit and the
 * GM refuses it (or no GM is here to ask).
 */
export async function askPotionLimit(actor: any, item: any): Promise<PotionLimitKind | null | false> {
  if (!potionLimitOn() || actor?.type !== 'crawler') return null
  const kind = potionLimitKind(item)
  if (!kind) return null
  const counts = crawlerPotionCounts(actor)
  if (!overPotionLimit(counts, kind)) return kind
  const nth = counts[kind] + 1
  const allow = await askGm(actor, item.name, kind, nth)
  const data = { actor: actor.name, item: item.name, nth: ordinal(nth), kind: t(`kind.${kind}`), kinds: t(`kinds.${kind}`), limit: POTION_LIMIT }
  if (!allow) {
    ui.notifications.warn(t('Refused', data))
    return false
  }
  ui.notifications.info(t('Allowed', data))
  return kind
}

/** After it was drunk: one more of its kind. */
export async function countPotion(actor: any, kind: PotionLimitKind | null) {
  if (!kind || !actor?.isOwner) return
  const counts = crawlerPotionCounts(actor)
  await actor.setFlag('crawlspace', FLAG, { ...counts, [kind]: counts[kind] + 1 })
}

/* ------------------------------------------------------------------ */
/*  Asking the GM                                                      */
/* ------------------------------------------------------------------ */

const pending = new Map<string, (allow: boolean) => void>()

async function askGm(actor: any, itemName: string, kind: PotionLimitKind, nth: number): Promise<boolean> {
  if (game.user.isGM) return gmDecides(actor.name, itemName, kind, nth)
  if (!game.users.activeGM) {
    ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Warn.NeedGM'))
    return false
  }
  const id = foundry.utils.randomID()
  ui.notifications.info(t('Waiting', { actor: actor.name, nth: ordinal(nth), kind: t(`kind.${kind}`) }))
  const answer = new Promise<boolean>((resolve) => pending.set(id, resolve))
  game.socket.emit(CHANNEL, { type: 'potionAsk', id, userId: game.user.id, actorUuid: actor.uuid, itemName, kind, nth } satisfies PotionLimitRequest)
  return answer
}

/** The GM's prompt. Closing it refuses. */
async function gmDecides(actorName: string, itemName: string, kind: PotionLimitKind, nth: number) {
  const esc = foundry.utils.escapeHTML
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: t('AskTitle'), icon: 'fa-solid fa-flask' },
    content: `<p>${esc(t('Ask', { actor: actorName, item: itemName, nth: ordinal(nth), kind: t(`kind.${kind}`), limit: POTION_LIMIT }))}</p>`,
    buttons: [
      { action: 'allow', label: t('Allow'), icon: 'fa-solid fa-check' },
      { action: 'refuse', label: t('Refuse'), icon: 'fa-solid fa-xmark', default: true },
    ],
    rejectClose: false,
  })
  return answer === 'allow'
}

/** Socket messages (socket.ts): the active GM answers an ask; the asking player gets the answer. */
export async function potionLimitMessage(request: PotionLimitRequest) {
  if (request.type === 'potionAnswer') {
    if (request.userId !== game.user.id) return
    pending.get(request.id)?.(!!request.allow)
    pending.delete(request.id)
    return
  }
  if (!game.user.isActiveGM) return
  const user = game.users.get(request.userId)
  const actor: any = await fromUuid(request.actorUuid).catch(() => null)
  // Only for a crawler the asking player owns.
  const valid = !!user && actor?.type === 'crawler' && actor.testUserPermission(user, 'OWNER') && (request.kind === 'skill' || request.kind === 'stat')
  const allow = valid && (await gmDecides(actor.name, String(request.itemName ?? ''), request.kind, Math.floor(Number(request.nth) || POTION_LIMIT + 1)))
  game.socket.emit(CHANNEL, { type: 'potionAnswer', id: request.id, userId: request.userId, allow } satisfies PotionLimitRequest)
}
