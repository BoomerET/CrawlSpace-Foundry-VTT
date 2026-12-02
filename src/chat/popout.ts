/**
 * Chat card pop-out. Foundry already has a "Pop out message" entry in the chat log's context menu, but it only shows
 * for messages flagged `core.canPopout`. Show it for every message so any card can be opened in its own window.
 */
export function registerChatPopout() {
  Hooks.on('getChatMessageContextOptions', (_app: any, options: any[]) => {
    const entry = options.find((option) => option.label === 'CHAT.PopoutMessage')
    if (entry) entry.visible = (li: HTMLElement) => !!game.messages.get(li.dataset.messageId)
  })
}
