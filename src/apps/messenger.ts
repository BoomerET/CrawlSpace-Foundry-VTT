/**
 * The messenger: an instant-messenger window with the chats on the left and the open chat on the right. A chat is
 * one person (a direct chat) or several (a group, which anyone in it can add people to or rename).
 *
 * Posts are whispered ChatMessages flagged `flags.crawlspace.messenger` (rules/messenger.ts), whispered to the
 * members and to the GMs, and kept out of the main chat log. The GM can open every chat, including ones they aren't
 * in; those are read-only for them and never count as unread.
 *
 * A new post shows a preview in the canvas's upper right (two lines at most). It shrinks to a blinking icon after a
 * few seconds or when minimized; the icon stays while anything is unread, and clicking either opens the chat. The
 * window opens and closes from a button above the CarlRPG controls. What each user has read is a flag on their User.
 */
import {
  addMembers,
  buildThreads,
  cleanMembers,
  directThreadId,
  readPost,
  threadTitle,
  unreadCount,
  type MessengerEvent,
  type MessengerPost,
  type MessengerThread,
} from '../rules/messenger'
import { CARL_CONTROL } from './carl-controls'

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api
const APP_ID = 'crawl-messenger'
const READ_FLAG = 'messengerRead'
const PREVIEW_MS = 6000
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Messenger.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Messenger.${key}`))
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))

export const isMessengerMessage = (message: any) => !!message?.flags?.crawlspace?.messenger

// ---- Reading posts ----

function postOf(message: any): MessengerPost | null {
  return readPost(message.id, message.author?.id ?? message._source?.author ?? '', message.timestamp, message.flags?.crawlspace?.messenger)
}

/** Every thread this user can open: theirs, or all of them for the GM. */
export function messengerThreads(): MessengerThread[] {
  const me = game.user.id
  const posts: MessengerPost[] = []
  for (const message of game.messages ?? []) {
    if (!isMessengerMessage(message)) continue
    const post = postOf(message)
    if (post) posts.push(post)
  }
  return buildThreads(posts, me, game.user.isGM)
}

const userName = (id: string) => game.users.get(id)?.name ?? t('Unknown')
const userAvatar = (id: string) => {
  const user = game.users.get(id)
  return user?.avatar || user?.character?.img || 'icons/svg/mystery-man.svg'
}

// ---- What's been read (a flag on the user, so it follows them between browsers) ----

let readCache: Record<string, number> | null = null
const readMap = (): Record<string, number> => (readCache ??= { ...(game.user.getFlag('crawlspace', READ_FLAG) ?? {}) })
const readAt = (thread: string) => Number(readMap()[thread]) || 0
const saveRead = foundry.utils.debounce(() => void game.user.setFlag('crawlspace', READ_FLAG, { ...readMap() }), 500)

function markRead(thread: MessengerThread | undefined) {
  if (!thread?.joined) return
  const last = thread.posts[thread.posts.length - 1]?.time ?? 0
  if (readAt(thread.id) >= last) return
  readMap()[thread.id] = last
  saveRead()
  refreshIndicators()
}

const unreadFor = (thread: MessengerThread) => unreadCount(thread, game.user.id, readAt(thread.id))
const totalUnread = (threads = messengerThreads()) => threads.reduce((sum, thread) => sum + unreadFor(thread), 0)

// ---- Posting ----

async function post(thread: { id: string; members: string[]; name?: string }, text: string, extra: { event?: MessengerEvent; added?: string[] } = {}) {
  const members = cleanMembers([...thread.members, game.user.id])
  const gms = game.users.filter((user: any) => user.isGM).map((user: any) => user.id)
  await ChatMessage.create({
    author: game.user.id,
    content: esc(text),
    speaker: { alias: game.user.name },
    whisper: cleanMembers([...members, ...gms]),
    flags: { crawlspace: { messenger: { thread: thread.id, members, name: thread.name ?? '', text, ...extra } } },
  })
}

// ---- The window ----

type Draft = { id: string; members: string[]; name: string }

export class MessengerApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    id: APP_ID,
    classes: ['crawlspace', 'crawl-messenger'],
    position: { width: 680, height: 480 },
    window: { title: 'CRAWLSPACE.Messenger.Title', icon: 'fa-solid fa-comments', resizable: true },
    actions: {
      select: MessengerApp.#onSelect,
      newChat: MessengerApp.#onNewChat,
      addPeople: MessengerApp.#onAddPeople,
      rename: MessengerApp.#onRename,
      send: MessengerApp.#onSend,
    },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/messenger.hbs' } }

  /** The open thread. */
  active: string | null = null
  /** A direct chat that has no posts yet. */
  draft: Draft | null = null
  /** Unsent text per thread. */
  texts = new Map<string, string>()

  static get instance(): MessengerApp | undefined {
    return foundry.applications.instances.get(APP_ID) as MessengerApp | undefined
  }

  /** Open the window, on a thread when given. */
  static async open(thread?: string) {
    const app = MessengerApp.instance ?? (new (MessengerApp as any)({ position: savedPosition() }) as MessengerApp)
    if (thread) app.active = thread
    await app.render({ force: true })
    if (app.minimized) await app.maximize()
    app.bringToFront?.()
    return app
  }

  static toggle() {
    const app = MessengerApp.instance
    if (app?.rendered) return app.close()
    return MessengerApp.open(latestUnreadThread())
  }

  get threads() {
    return messengerThreads()
  }

  #activeThread(threads: MessengerThread[]): MessengerThread | Draft | null {
    if (this.draft && this.active === this.draft.id) {
      const real = threads.find((thread) => thread.id === this.draft!.id)
      if (!real) return this.draft
      this.draft = null
    }
    return threads.find((thread) => thread.id === this.active) ?? null
  }

  async _prepareContext() {
    const me = game.user.id
    const threads = this.threads
    if (!this.active && !this.draft) this.active = threads[0]?.id ?? null
    const active = this.#activeThread(threads)
    const list = threads.map((thread) => {
      const last = [...thread.posts].reverse().find((item) => !item.event)
      return {
        id: thread.id,
        title: threadTitle(thread, me, userName),
        group: thread.group,
        joined: thread.joined,
        // The open chat is being read now.
        unread: thread.id === this.active ? 0 : unreadFor(thread),
        active: thread.id === this.active,
        avatar: thread.group ? null : userAvatar(thread.members.find((id) => id !== me) ?? me),
        snippet: last ? `${last.author === me ? t('You') : userName(last.author)}: ${last.text}` : '',
      }
    })
    if (this.draft) list.unshift({ id: this.draft.id, title: threadTitle(this.draft, me, userName), group: false, joined: true, unread: 0, active: this.active === this.draft.id, avatar: userAvatar(this.draft.members.find((id) => id !== me) ?? me), snippet: '' })
    let open: any = null
    if (active) {
      const posts = 'posts' in active ? active.posts : []
      const joined = 'joined' in active ? active.joined : true
      const group = 'group' in active ? active.group : false
      open = {
        id: active.id,
        title: threadTitle(active, me, userName),
        group,
        joined,
        members: active.members.map((id) => ({ id, name: userName(id), avatar: userAvatar(id), active: !!game.users.get(id)?.active })),
        text: this.texts.get(active.id) ?? '',
        posts: posts.map((item, index) => {
          const previous = posts[index - 1]
          return {
            id: item.id,
            mine: item.author === me,
            event: item.event ? eventText(item) : '',
            author: userName(item.author),
            avatar: userAvatar(item.author),
            // Consecutive posts by one person within five minutes share a header.
            showHeader: !previous || !!previous.event || previous.author !== item.author || item.time - previous.time > 300000,
            text: item.text,
            time: new Date(item.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
            date: new Date(item.time).toLocaleString(),
          }
        }),
      }
    }
    return { threads: list, open, isGM: game.user.isGM }
  }

  _onRender(context: any, options: any) {
    super._onRender?.(context, options)
    const html = this.element as HTMLElement
    const log = html.querySelector<HTMLElement>('.messenger-log')
    if (log) log.scrollTop = log.scrollHeight
    const input = html.querySelector<HTMLTextAreaElement>('textarea[name="text"]')
    if (input) {
      input.addEventListener('input', () => this.active && this.texts.set(this.active, input.value))
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
        event.preventDefault()
        void this.#send()
      })
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    }
    markRead(this.threads.find((thread) => thread.id === this.active))
    refreshIndicators()
  }

  _onPosition(position: any) {
    super._onPosition?.(position)
    if (this.rendered && !this.minimized) savePosition({ left: position.left, top: position.top, width: position.width, height: position.height })
  }

  async close(options?: any) {
    const result = await super.close(options)
    refreshIndicators()
    return result
  }

  async #send() {
    const input = (this.element as HTMLElement).querySelector<HTMLTextAreaElement>('textarea[name="text"]')
    const text = input?.value.trim()
    const threads = this.threads
    const thread = this.#activeThread(threads)
    if (!text || !thread || ('joined' in thread && !thread.joined)) return
    this.texts.delete(thread.id)
    if (input) input.value = ''
    await post({ id: thread.id, members: thread.members, name: thread.name }, text)
  }

  static #onSelect(this: MessengerApp, _event: Event, target: HTMLElement) {
    this.active = target.closest<HTMLElement>('[data-thread]')?.dataset.thread ?? null
    void this.render()
  }

  static async #onSend(this: MessengerApp) {
    await this.#send()
  }

  /** Pick one person (a direct chat) or several (a group). */
  static async #onNewChat(this: MessengerApp) {
    const me = game.user.id
    const picked = await pickUsers(t('NewChat'), game.users.filter((user: any) => user.id !== me), true)
    if (!picked?.ids.length) return
    // One person is a private chat, unless the chat is given a name: then it's a group others can be added to.
    if (picked.ids.length === 1 && !picked.name) {
      const id = directThreadId(me, picked.ids[0])
      if (!this.threads.some((thread) => thread.id === id)) this.draft = { id, members: cleanMembers([me, picked.ids[0]]), name: '' }
      this.active = id
      return void this.render()
    }
    const thread = { id: `grp-${foundry.utils.randomID()}`, members: cleanMembers([me, ...picked.ids]), name: picked.name }
    this.active = thread.id
    await post(thread, '', { event: 'start' })
  }

  /** Anyone in a chat can add people; adding to a direct chat starts a new group with everyone. */
  static async #onAddPeople(this: MessengerApp) {
    const thread = this.#activeThread(this.threads)
    if (!thread || ('joined' in thread && !thread.joined)) return
    const candidates = game.users.filter((user: any) => !thread.members.includes(user.id))
    if (!candidates.length) return ui.notifications.info(t('EveryoneIn'))
    const picked = await pickUsers(t('AddPeople'), candidates, false)
    if (!picked?.ids.length) return
    const members = addMembers(thread.members, picked.ids)
    if (thread.id.startsWith('dm-')) {
      const group = { id: `grp-${foundry.utils.randomID()}`, members, name: '' }
      this.draft = null
      this.active = group.id
      return post(group, '', { event: 'start' })
    }
    await post({ id: thread.id, members, name: thread.name }, '', { event: 'add', added: picked.ids })
  }

  static async #onRename(this: MessengerApp) {
    const thread = this.#activeThread(this.threads)
    if (!thread || !('group' in thread) || !thread.group || !thread.joined) return
    const name = await DialogV2.prompt({
      window: { title: t('Rename') },
      content: `<input type="text" name="name" value="${esc(thread.name)}" placeholder="${esc(t('GroupName'))}" autofocus>`,
      ok: { label: t('Rename'), callback: (_event: Event, button: any) => String(button.form.elements.name.value ?? '').trim() },
      rejectClose: false,
    })
    if (name == null || name === thread.name) return
    await post({ id: thread.id, members: thread.members, name }, '', { event: 'rename' })
  }
}

function eventText(item: MessengerPost) {
  const who = item.author === game.user.id ? t('You') : userName(item.author)
  if (item.event === 'start') return t(item.name ? 'StartedNamed' : 'Started', { who, name: item.name ?? '' })
  if (item.event === 'add') return t('Added', { who, names: (item.added ?? []).map(userName).join(', ') })
  if (item.event === 'rename') return t('Renamed', { who, name: item.name ?? '' })
  return ''
}

/** A checkbox list of users; with `named`, a group name field too. */
async function pickUsers(title: string, users: any[], named: boolean): Promise<{ ids: string[]; name: string } | null> {
  if (!users.length) {
    ui.notifications.info(t('NoOne'))
    return null
  }
  const rows = users
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
    .map(
      (user) => `<label class="messenger-pick"><input type="checkbox" name="user" value="${esc(user.id)}">
      <img src="${esc(userAvatar(user.id))}" alt=""><span>${esc(user.name)}</span>${user.isGM ? `<em>${esc(t('GM'))}</em>` : ''}
      <i class="fa-solid fa-circle ${user.active ? 'online' : 'offline'}" data-tooltip="${esc(t(user.active ? 'Online' : 'Offline'))}"></i></label>`,
    )
    .join('')
  const nameField = named ? `<input type="text" name="name" placeholder="${esc(t('GroupNameOptional'))}">` : ''
  return DialogV2.prompt({
    window: { title, icon: 'fa-solid fa-user-plus' },
    classes: ['crawlspace', 'crawl-messenger-pick'],
    content: `<p class="hint">${esc(t(named ? 'PickHint' : 'AddHint'))}</p><div class="messenger-pick-list">${rows}</div>${nameField}`,
    ok: {
      label: title,
      callback: (_event: Event, button: any) => {
        const form = button.form as HTMLFormElement
        const ids = [...form.querySelectorAll<HTMLInputElement>('input[name="user"]:checked')].map((input) => input.value)
        return { ids, name: String((form.elements as any).name?.value ?? '').trim() }
      },
    },
    rejectClose: false,
  })
}

// ---- Window position (per browser) ----

const savePosition = foundry.utils.debounce((position: Record<string, number>) => void game.settings.set('crawlspace', 'messengerPosition', position), 300)

function savedPosition() {
  const saved = game.settings.get('crawlspace', 'messengerPosition') as Record<string, number> | undefined
  if (saved?.top == null) return { left: Math.floor(window.innerWidth / 2 - 340), top: Math.floor(window.innerHeight / 2 - 240) }
  return {
    left: Math.max(0, Math.min(Number(saved.left) || 0, window.innerWidth - 200)),
    top: Math.max(0, Math.min(Number(saved.top) || 0, window.innerHeight - 100)),
    width: Number(saved.width) || 680,
    height: Number(saved.height) || 480,
  }
}

function latestUnreadThread() {
  return messengerThreads().find((thread) => unreadFor(thread) > 0)?.id
}

// ---- Preview, blinking icon and the toggle button ----

let previewTimer: number | undefined

/** Where the canvas ends on the right: the sidebar's left edge. */
function rightInset() {
  const sidebar = document.getElementById('sidebar') ?? document.getElementById('ui-right')
  const left = sidebar?.getBoundingClientRect().left
  return Math.max(8, Math.floor(window.innerWidth - (left && left > 0 ? left : window.innerWidth)) + 12)
}

function place(element: HTMLElement) {
  element.style.right = `${rightInset()}px`
}

function hidePreview() {
  window.clearTimeout(previewTimer)
  document.getElementById('crawl-messenger-preview')?.remove()
  refreshIndicators()
}

function showPreview(item: MessengerPost, thread: MessengerThread) {
  window.clearTimeout(previewTimer)
  document.getElementById('crawl-messenger-preview')?.remove()
  const box = document.createElement('aside')
  box.id = 'crawl-messenger-preview'
  box.className = 'crawlspace'
  const title = thread.group ? threadTitle(thread, game.user.id, userName) : ''
  box.innerHTML = `<img src="${esc(userAvatar(item.author))}" alt="">
    <div class="preview-body" role="button" tabindex="0" data-tooltip="${esc(t('OpenChat'))}">
      <header><strong>${esc(userName(item.author))}</strong>${title ? `<span> · ${esc(title)}</span>` : ''}</header>
      <p>${esc(item.text)}</p>
    </div>
    <button type="button" class="icon" data-minimize aria-label="${esc(t('Minimize'))}" data-tooltip="${esc(t('Minimize'))}"><i class="fa-solid fa-minus"></i></button>`
  const open = () => {
    hidePreview()
    void MessengerApp.open(thread.id)
  }
  box.querySelector('.preview-body')?.addEventListener('click', open)
  box.querySelector('.preview-body')?.addEventListener('keydown', (event) => (event as KeyboardEvent).key === 'Enter' && open())
  box.querySelector('[data-minimize]')?.addEventListener('click', (event) => {
    event.stopPropagation()
    hidePreview()
  })
  // The timer waits while the pointer is on it.
  const arm = () => (previewTimer = window.setTimeout(hidePreview, PREVIEW_MS))
  box.addEventListener('pointerenter', () => window.clearTimeout(previewTimer))
  box.addEventListener('pointerleave', arm)
  place(box)
  document.body.append(box)
  arm()
  refreshIndicators()
}

/** The blinking icon (anything unread, no preview showing) and the toggle button's state and count. */
export function refreshIndicators() {
  if (!game.ready) return
  const unread = totalUnread()
  const previewing = !!document.getElementById('crawl-messenger-preview')
  let alert = document.getElementById('crawl-messenger-alert')
  if (unread && !previewing) {
    if (!alert) {
      alert = document.createElement('button')
      alert.id = 'crawl-messenger-alert'
      alert.className = 'crawlspace'
      alert.setAttribute('type', 'button')
      alert.addEventListener('click', () => {
        alert?.remove()
        void MessengerApp.open(latestUnreadThread())
      })
      document.body.append(alert)
    }
    const tip = t('UnreadTip', { count: unread })
    alert.dataset.tooltip = tip
    alert.setAttribute('aria-label', tip)
    alert.innerHTML = `<i class="fa-regular fa-message-exclamation"></i><span class="count">${unread}</span>`
    place(alert)
  } else alert?.remove()
  const button = document.querySelector<HTMLElement>('#scene-controls .crawl-messenger-toggle button')
  if (button) {
    const open = !!MessengerApp.instance?.rendered
    button.classList.toggle('active', open)
    button.setAttribute('aria-pressed', String(open))
    const badge = button.querySelector('.count')
    if (badge) {
      badge.textContent = unread ? String(unread) : ''
      ;(badge as HTMLElement).hidden = !unread
    }
  }
}

/** The toggle button, its own line in the left column right above the CarlRPG group. */
function addToggleButton(html: HTMLElement) {
  html.querySelectorAll('.crawl-messenger-toggle').forEach((element) => element.remove())
  const carl = html.querySelector(`[data-control="${CARL_CONTROL}"]`)?.closest('li')
  if (!carl) return
  const item = document.createElement('li')
  item.className = 'crawl-messenger-toggle'
  item.innerHTML = `<button type="button" class="control ui-control icon fa-solid fa-comments" data-tooltip="${esc(t('Toggle'))}" aria-label="${esc(t('Toggle'))}" aria-pressed="false"><span class="count" hidden></span></button>`
  item.querySelector('button')?.addEventListener('click', () => void MessengerApp.toggle())
  carl.before(item)
  refreshIndicators()
}

// ---- Wiring ----

export function registerMessenger() {
  game.settings.register('crawlspace', 'messengerPosition', { scope: 'client', config: false, type: Object, default: {} })

  // Messenger posts never show in the main chat log, its notifications or its unread pip.
  const Base = CONFIG.ChatMessage.documentClass
  class CrawlChatMessage extends Base {
    get visible() {
      return isMessengerMessage(this) ? false : super.visible
    }
  }
  CONFIG.ChatMessage.documentClass = CrawlChatMessage

  Hooks.on('renderSceneControls', (_app: any, html: HTMLElement) => addToggleButton(html))

  Hooks.on('createChatMessage', (message: any) => {
    if (!isMessengerMessage(message)) return
    const item = postOf(message)
    const app = MessengerApp.instance
    if (app?.rendered) void app.render()
    const thread = item && messengerThreads().find((entry) => entry.id === item.thread)
    if (!item || !thread?.joined || item.author === game.user.id) return refreshIndicators()
    // Reading it already: the open window marks it read.
    if (app?.rendered && !app.minimized && app.active === thread.id && document.hasFocus()) return
    if (item.event) return refreshIndicators()
    showPreview(item, thread)
    const sound = CONFIG.sounds?.notification
    if (sound) foundry.audio.AudioHelper.play({ src: sound, volume: 0.6, autoplay: true, loop: false }, false)
  })
  Hooks.on('deleteChatMessage', (message: any) => {
    if (!isMessengerMessage(message)) return
    if (MessengerApp.instance?.rendered) void MessengerApp.instance.render()
    refreshIndicators()
  })
  // Read in another browser.
  Hooks.on('updateUser', (user: any, changed: any) => {
    if (user.id !== game.user.id || !foundry.utils.hasProperty(changed, `flags.crawlspace.${READ_FLAG}`)) return
    readCache = null
    refreshIndicators()
  })
  // Both stay at the canvas's right edge as the window or the sidebar changes.
  const replace = () => {
    for (const id of ['crawl-messenger-preview', 'crawl-messenger-alert']) {
      const element = document.getElementById(id)
      if (element) place(element)
    }
  }
  window.addEventListener('resize', replace)
  Hooks.on('collapseSidebar', () => window.setTimeout(replace, 250))

  Hooks.once('ready', () => {
    // "Clear chat log" leaves the messenger's history alone.
    const messages = game.messages as any
    messages.flush = async function () {
      const ok = await DialogV2.confirm({
        window: { title: 'CHAT.FlushTitle' },
        content: `<p><strong>${esc(game.i18n.localize('COMMON.AreYouSure'))}</strong> ${esc(game.i18n.localize('CHAT.FlushWarning'))}</p><p class="hint">${esc(t('FlushKeeps'))}</p>`,
      })
      if (!ok) return
      const ids = messages.contents.filter((message: any) => !isMessengerMessage(message)).map((message: any) => message.id)
      if (ids.length) await CONFIG.ChatMessage.documentClass.deleteDocuments(ids)
    }
    refreshIndicators()
  })
}
