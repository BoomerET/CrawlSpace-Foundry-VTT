/**
 * Two client settings for the mob attack cards (combat/combat.ts):
 *   - Scroll chat to new cards: Foundry jumps the chat log to the bottom for each new card (always for its author,
 *     the GM declaring). Off, the log stays where it is (your own typed messages still scroll), and the GM's
 *     declaration cards are updated where they are when more attacks join them instead of moving to the bottom.
 *   - Attack card rolls only on the card (world): Evade, Shield Block and Blade Clap rolls and damage rolls made
 *     from a declaration card are still posted (the card reads them, Dice So Nice shows them, AI Favor can reroll
 *     them), but flagged `onCard` and kept out of the chat log while the setting is on.
 *   - Pop out attacks on my crawlers: when a crawler is the target of declared attacks, its owners get the card in
 *     its own window (Foundry's chat pop-out), kept up to date as answers come in and more attacks join it. The GM
 *     has a setting of their own (off by default) to pop out every attack card.
 */
import { shouldPopout } from '../rules/declaration-groups'

export const chatAutoScroll = () => game.settings.get('crawlspace', 'chatAutoScroll') !== false
export const rollsOnCard = () => game.settings.get('crawlspace', 'rollsOnCard') !== false

const isDeclaration = (message: any) => message?.flags?.crawlspace?.kind === 'declaration'
const cardIds = (message: any): string[] => message?.flags?.crawlspace?.declarationIds ?? [message?.flags?.crawlspace?.declarationId].filter(Boolean)

/** Pop this declaration card out for this user, if the setting and the card's targets say so. */
function popout(message: any) {
  if (!isDeclaration(message) || !message.visible) return
  const flags = message.flags.crawlspace
  const owns = (flags.targetActors ?? []).some((uuid: string) => fromUuidSync(uuid)?.testUserPermission?.(game.user, 'OWNER'))
  const pending = flags.pending !== false
  const setting = (key: string) => game.settings.get('crawlspace', key) === true
  if (!shouldPopout(setting('attackPopout'), setting('attackPopoutGm'), game.user.isGM, owns, pending)) return
  // A card that took the place of an older one (more attacks joined it): its window takes the old one's place.
  const ids = new Set(cardIds(message))
  let position: any = null
  for (const app of foundry.applications.instances.values() as Iterable<any>) {
    const other = app?.options?.message
    if (!other || other.id === message.id || !isDeclaration(other)) continue
    if (cardIds(other).every((id) => ids.has(id))) {
      position ??= { left: app.position.left, top: app.position.top }
      void app.close({ animate: false })
    }
  }
  const open = Object.values(message.apps ?? {}).find((app: any) => app instanceof CONFIG.ChatMessage.popoutClass) as any
  if (open) return open.render({ force: true })
  const app = new CONFIG.ChatMessage.popoutClass({ message, ...(position ? { position: { ...position, width: 360 } } : { position: { width: 360 } }) })
  void app.render({ force: true })
}

export function registerDeclarationCards() {
  game.settings.register('crawlspace', 'chatAutoScroll', {
    name: 'CRAWLSPACE.Settings.ChatAutoScroll.Name',
    hint: 'CRAWLSPACE.Settings.ChatAutoScroll.Hint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
  })
  game.settings.register('crawlspace', 'rollsOnCard', {
    name: 'CRAWLSPACE.Settings.RollsOnCard.Name',
    hint: 'CRAWLSPACE.Settings.RollsOnCard.Hint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    // Turning it off shows the rolls already made; turning it on hides them again.
    onChange: (on: boolean) => document.body.classList.toggle('crawl-rolls-on-card', on !== false),
  })
  game.settings.register('crawlspace', 'attackPopout', {
    name: 'CRAWLSPACE.Settings.AttackPopout.Name',
    hint: 'CRAWLSPACE.Settings.AttackPopout.Hint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
  })
  game.settings.register('crawlspace', 'attackPopoutGm', {
    name: 'CRAWLSPACE.Settings.AttackPopoutGm.Name',
    hint: 'CRAWLSPACE.Settings.AttackPopoutGm.Hint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: false,
  })

  // Scrolling off: new cards don't move the chat log (Foundry's own option for it). Your own typed messages still do.
  const ChatLog = foundry.applications.sidebar.tabs.ChatLog
  const postOne = ChatLog.prototype.postOne
  ChatLog.prototype.postOne = function (message: any, options: any = {}) {
    const typed = message?.author?.id === game.user.id && !message.rolls?.length && !message.flags?.crawlspace
    if (!chatAutoScroll() && !typed && options.scroll !== true) options = { ...options, scroll: false }
    return postOne.call(this, message, options)
  }

  // A roll made from an attack card shows only on that card.
  Hooks.on('renderChatMessageHTML', (message: any, html: HTMLElement) => {
    if (message.flags?.crawlspace?.onCard) html.classList.add('crawl-on-card')
  })
  Hooks.once('ready', () => document.body.classList.toggle('crawl-rolls-on-card', rollsOnCard()))

  Hooks.on('createChatMessage', (message: any) => popout(message))
  // A card more attacks joined in place (scrolling off): pop it out again for its crawlers.
  Hooks.on('updateChatMessage', (message: any, changes: any) => {
    if (foundry.utils.hasProperty(changes, 'flags.crawlspace.declarationIds')) popout(message)
  })
}
