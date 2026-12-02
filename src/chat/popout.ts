/**
 * Chat card pop-out. Foundry already has a "Pop out message" entry in the chat log's context menu, but it only shows
 * for messages flagged `core.canPopout`. Show it for every message so any card can be opened in its own window, and
 * give that window the CrawlSpace frame and title bar.
 */
export function registerChatPopout() {
  Hooks.on('getChatMessageContextOptions', (_app: any, options: any[]) => {
    const entry = options.find((option) => option.label === 'CHAT.PopoutMessage')
    if (entry) entry.visible = (li: HTMLElement) => !!game.messages.get(li.dataset.messageId)
  })
  const Base = CONFIG.ChatMessage.popoutClass
  class CrawlChatPopout extends Base {
    static DEFAULT_OPTIONS = { classes: ['crawlspace'] }
    // Foundry's title is the flavor, which CrawlSpace cards leave empty: fall back to who posted it.
    get title() {
      const message = (this as any).options.message
      return super.title || (message?.isContentVisible ? message.speaker?.alias ?? '' : '')
    }
  }
  CONFIG.ChatMessage.popoutClass = CrawlChatPopout
}
