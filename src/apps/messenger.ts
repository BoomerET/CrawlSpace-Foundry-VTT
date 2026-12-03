/**
 * The Chat Log: an instant-messenger window where characters message each other (Donut messages Carl). The
 * chats are on the left (with a search), the open chat on the right. A chat is two characters, or a group that
 * anyone in it can add people to or rename. Characters reach each other by bumping fists (the Bump Fists action);
 * dungeon staff and gods can message anyone (rules/messenger.ts). Every crawler party has its own chat, and the GM
 * gives each quest its own chat, picking crawlers or whole parties for it; crawlers see it only while it's open.
 *
 * Players chat as their own character by default and can switch to any other chat-able character they own. The GM
 * can chat as any character, and in "All chats" sees every chat, including ones between crawlers.
 *
 * Posts are whispered ChatMessages flagged `flags.crawlspace.messenger`, whispered to the owners of the characters
 * in the chat and to the GMs, and kept out of the main chat log. Whoever posted one (or the GM) can edit or delete
 * it, for everyone.
 *
 * A new post shows a preview in the canvas's upper right (two lines at most). It shrinks to a blinking icon after a
 * few seconds or when minimized; the icon stays while anything is unread, and clicking either opens the chat. The
 * window opens and closes from a button above the CarlRPG controls. What each user has read is a flag on their User.
 */
import {
  addMembers,
  buildThreads,
  canBumpFists,
  canReach,
  chatKind,
  cleanMembers,
  directThreadId,
  isDirectThread,
  isManagedThread,
  questChatOpen,
  questThreadId,
  readPost,
  threadKind,
  threadMatches,
  threadTitle,
  unreadCount,
  withContact,
  withRosters,
  type Roster,
  type ChatKind,
  type MessengerEvent,
  type MessengerPost,
  type MessengerThread,
} from '../rules/messenger'
import { CARL_CONTROL } from './carl-controls'
// Only Foundry-free rules modules here: the Chat Log is imported early, and the party app's imports lead back to it.
import { cleanParties, isCrawler, pickParty } from '../rules/party'
import { registerActionBehavior } from './action-behaviors'
import { cleanQuests } from '../rules/quests'

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api
const APP_ID = 'crawl-messenger'
const CHANNEL = 'system.crawlspace'
const READ_FLAG = 'messengerRead'
const CONTACTS_FLAG = 'chatContacts'
const ALL = 'all'
const PREVIEW_MS = 6000
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Messenger.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Messenger.${key}`))
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))

export const isMessengerMessage = (message: any) => !!message?.flags?.crawlspace?.messenger

// ---- Characters ----

/** The world actor behind a token's actor (unlinked tokens share it), so contacts stick to the character. */
const baseActor = (actor: any) => (actor ? (game.actors.get(actor.id) ?? actor) : null)

export function chatKindOf(actor: any): ChatKind {
  if (!actor) return null
  const system = actor.system ?? {}
  return chatKind({ type: actor.type, kind: system.kind, crawler: !!system.crawler, outsider: !!system.outsider, master: system.master || '', staff: !!system.chatStaff })
}

const contactsOf = (actor: any): string[] => cleanMembers(actor?.getFlag?.('crawlspace', CONTACTS_FLAG))
const chatActors = (): any[] => game.actors.filter((actor: any) => !!chatKindOf(actor))
const ownedByPlayer = (actor: any) => game.users.some((user: any) => !user.isGM && actor.testUserPermission(user, 'OWNER'))

/** The characters whose messages this user receives: a player's own, or for the GM those no player owns. */
function myCharacters(): any[] {
  if (game.user.isGM) return chatActors().filter((actor) => !ownedByPlayer(actor))
  return chatActors().filter((actor) => actor.testUserPermission(game.user, 'OWNER'))
}

/** The characters this user can chat as: their own, or any for the GM. */
const speakable = (): any[] => (game.user.isGM ? chatActors() : myCharacters())

const actorName = (id: string) => game.actors.get(id)?.name ?? t('Unknown')
const actorImg = (id: string) => game.actors.get(id)?.img || 'icons/svg/mystery-man.svg'
const byName = (a: any, b: any) => a.name.localeCompare(b.name)

// ---- Reading posts ----

const postOf = (message: any): MessengerPost | null =>
  readPost(message.id, message.author?.id ?? message._source?.author ?? '', message.timestamp, message.flags?.crawlspace?.messenger)

function allPosts(): MessengerPost[] {
  const posts: MessengerPost[] = []
  for (const message of game.messages ?? []) {
    if (!isMessengerMessage(message)) continue
    const post = postOf(message)
    if (post) posts.push(post)
  }
  return posts
}

/** Every crawler party's chat: the players' party and the others, with the crawlers in them now. */
function rosters(): Roster[] {
  const all = game.actors.filter((actor: any) => isCrawler(actor))
  const players = pickParty(all)
  const playerName = String(game.settings.get('crawlspace', 'partyName') ?? '').trim() || game.i18n.localize('CRAWLSPACE.Frames.Title')
  const list: Roster[] = [{ id: 'party-players', name: playerName, members: players.map((actor: any) => actor.id) }]
  const crawlers = all.filter((actor: any) => !players.includes(actor))
  for (const party of cleanParties(game.settings.get('crawlspace', 'parties'))) {
    list.push({
      id: `party-${party.id}`,
      name: party.name || game.i18n.localize('CRAWLSPACE.Party.Unnamed'),
      members: crawlers.filter((actor: any) => actor.getFlag('crawlspace', 'partyId') === party.id).map((actor: any) => actor.id),
    })
  }
  return list.filter((roster) => roster.members.length)
}

/**
 * The threads `mine` (character ids) are in, or all of them with `all`, party chats included. A quest's chat goes
 * by the quest's name, and crawlers don't see a closed one.
 */
function threadsFor(mine: string[], all = false) {
  return withRosters(buildThreads(allPosts(), mine, true), rosters(), mine, all)
    .filter((thread) => game.user.isGM || threadKind(thread.id) !== 'quest' || questOpen(thread.id))
    .map((thread) => {
      const quest = threadKind(thread.id) === 'quest' ? questOf(thread.id) : null
      return quest?.name ? { ...thread, name: quest.name } : thread
    })
}

/** The chats this user takes part in through any of their characters: what unread counts and previews cover. */
const myThreads = () => threadsFor(myCharacters().map((actor) => actor.id))

// ---- What's been read (a flag on the user, so it follows them between browsers) ----

let readCache: Record<string, number> | null = null
const readMap = (): Record<string, number> => (readCache ??= { ...(game.user.getFlag('crawlspace', READ_FLAG) ?? {}) })
const readAt = (thread: string) => Number(readMap()[thread]) || 0
const saveRead = foundry.utils.debounce(() => void game.user.setFlag('crawlspace', READ_FLAG, { ...readMap() }), 500)

function markRead(thread: MessengerThread | undefined) {
  if (!thread) return
  const last = thread.posts[thread.posts.length - 1]?.time ?? 0
  if (readAt(thread.id) >= last) return
  readMap()[thread.id] = last
  saveRead()
  refreshIndicators()
}

const unreadFor = (thread: MessengerThread) => unreadCount(thread, game.user.id, readAt(thread.id))
const totalUnread = (threads = myThreads()) => threads.reduce((sum, thread) => sum + unreadFor(thread), 0)

// ---- Posting, editing, deleting ----

async function post(thread: { id: string; members: string[]; name?: string }, speaker: string, text: string, extra: { event?: MessengerEvent; added?: string[] } = {}) {
  const members = cleanMembers([...thread.members, speaker])
  const actors = members.map((id) => game.actors.get(id)).filter(Boolean)
  const whisper = game.users.filter((user: any) => user.isGM || actors.some((actor: any) => actor.testUserPermission(user, 'OWNER'))).map((user: any) => user.id)
  await ChatMessage.create({
    author: game.user.id,
    content: esc(text),
    speaker: { actor: speaker, alias: actorName(speaker) },
    whisper,
    flags: { crawlspace: { messenger: { thread: thread.id, speaker, members, name: thread.name ?? '', text, ...extra } } },
  })
}

/** Whoever posted it, an owner of the character it was posted as, or the GM. */
function canModify(message: any, user: any = game.user) {
  if (!message || !isMessengerMessage(message) || message.flags.crawlspace.messenger.event) return false
  if (user.isGM || message.author?.id === user.id) return true
  return !!game.actors.get(message.flags.crawlspace.messenger.speaker)?.testUserPermission(user, 'OWNER')
}

const editData = (text: string) => ({ content: esc(text), 'flags.crawlspace.messenger.text': text, 'flags.crawlspace.messenger.edited': Date.now() })

/** Edits and deletes change the message for everyone; one the user can't change themselves goes through the GM. */
async function editPost(message: any, text: string) {
  if (!canModify(message) || !text.trim()) return
  if (message.isOwner) return message.update(editData(text))
  return relay({ type: 'chatLogEdit', messageId: message.id, text, userId: game.user.id })
}

async function deletePost(message: any) {
  if (!canModify(message)) return
  const ok = await DialogV2.confirm({ window: { title: t('DeleteTitle') }, content: `<p>${esc(t('DeleteConfirm'))}</p>`, rejectClose: false })
  if (!ok) return
  if (message.isOwner) return message.delete()
  return relay({ type: 'chatLogDelete', messageId: message.id, userId: game.user.id })
}

function relay(request: Record<string, unknown>) {
  if (!game.users.activeGM) return ui.notifications.warn(t('NeedGM'))
  game.socket.emit(CHANNEL, request)
}

// ---- Bumping fists ----

/** Add each to the other's contacts. Done by a user who owns both, else by the GM. */
async function applyBump(aId: string, bId: string) {
  for (const [from, to] of [
    [aId, bId],
    [bId, aId],
  ]) {
    const actor = game.actors.get(from)
    if (!actor || contactsOf(actor).includes(to)) continue
    await actor.setFlag('crawlspace', CONTACTS_FLAG, withContact(contactsOf(actor), to))
  }
}

/**
 * The Bump Fists action: the character bumps fists with the targeted tokens, or with ones picked from everyone on
 * the scene who can chat and isn't hostile. Afterwards they can message each other in the Chat Log.
 */
export async function bumpFists(actor: any) {
  const self = baseActor(actor)
  if (!self || !canBumpFists(chatKindOf(self), false)) return ui.notifications.warn(t('CantBump'))
  if (!canvas?.ready) return ui.notifications.warn(t('NoScene'))
  const HOSTILE = CONST.TOKEN_DISPOSITIONS.HOSTILE
  const seen = new Set<string>()
  const candidates: { actor: any; token: any }[] = []
  for (const token of canvas.tokens.placeables) {
    const other = baseActor(token.actor)
    if (!other || other.id === self.id || seen.has(other.id)) continue
    // What the token is (an unlinked token's own data), and the world actor the contact is kept on.
    const kind = chatKindOf(token.actor)
    if (!canBumpFists(kind, token.document.disposition === HOSTILE) || chatKindOf(other) !== kind) continue
    seen.add(other.id)
    candidates.push({ actor: other, token })
  }
  if (!candidates.length) return ui.notifications.info(t('NoOneToBump'))
  const targeted = candidates.filter((entry) => game.user.targets.has(entry.token))
  let picked = targeted.map((entry) => entry.actor)
  if (!picked.length) {
    const known = contactsOf(self)
    const ids = await pickCharacters(
      t('BumpTitle', { name: self.name }),
      candidates.map((entry) => entry.actor).sort(byName),
      t('BumpHint'),
      (other) => (known.includes(other.id) ? t('AlreadyContact') : ''),
      'fa-solid fa-hand-fist',
    )
    if (!ids?.length) return
    picked = ids.map((id) => game.actors.get(id)).filter(Boolean)
  }
  for (const other of picked) {
    if (self.isOwner && other.isOwner) await applyBump(self.id, other.id)
    else relay({ type: 'chatLogBump', a: self.id, b: other.id, userId: game.user.id })
  }
  const names = picked.map((other) => `<strong>${esc(other.name)}</strong>`).join(', ')
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: self }),
    content: `<div class="crawl-fist-bump"><i class="fa-solid fa-hand-fist"></i> <p>${t('BumpCard', { name: `<strong>${esc(self.name)}</strong>`, others: names })}</p></div>`,
  })
}

/** Handle relayed requests on the active GM's client, checking the asker may do them. */
async function onSocket(request: any) {
  if (!game.user.isActiveGM || !String(request?.type ?? '').startsWith('chatLog')) return
  const user = game.users.get(request.userId)
  if (!user) return
  if (request.type === 'chatLogBump') {
    const a = game.actors.get(request.a)
    const b = game.actors.get(request.b)
    if (!a || !b || !a.testUserPermission(user, 'OWNER') || !canBumpFists(chatKindOf(a), false) || !chatKindOf(b) || chatKindOf(b) === 'staff') return
    return applyBump(a.id, b.id)
  }
  const message = game.messages.get(request.messageId)
  if (!canModify(message, user)) return
  if (request.type === 'chatLogEdit' && String(request.text ?? '').trim()) return message.update(editData(String(request.text)))
  if (request.type === 'chatLogDelete') return message.delete()
}

// ---- The window ----

type Draft = { id: string; members: string[]; name: string }

export class MessengerApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    id: APP_ID,
    classes: ['crawlspace', 'crawl-messenger'],
    position: { width: 720, height: 500 },
    window: { title: 'CRAWLSPACE.Messenger.Title', icon: 'fa-solid fa-comments', resizable: true },
    actions: {
      select: MessengerApp.#onSelect,
      newChat: MessengerApp.#onNewChat,
      addPeople: MessengerApp.#onAddPeople,
      rename: MessengerApp.#onRename,
      send: MessengerApp.#onSend,
      replyAs: MessengerApp.#onReplyAs,
      toggleSearch: MessengerApp.#onToggleSearch,
      editPost: MessengerApp.#onEditPost,
      deletePost: MessengerApp.#onDeletePost,
      newQuest: MessengerApp.#onNewQuest,
      toggleQuest: MessengerApp.#onToggleQuest,
    },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/messenger.hbs' } }

  /** Who this user is chatting as: a character id, or "all" (the GM looking at every chat). */
  as: string = defaultIdentity()
  /** The open thread. */
  active: string | null = null
  /** A two-person chat that has no posts yet. */
  draft: Draft | null = null
  /** Unsent text per thread. */
  texts = new Map<string, string>()
  search = ''
  searching = false
  /** The post being edited. */
  editing: string | null = null

  static get instance(): MessengerApp | undefined {
    return foundry.applications.instances.get(APP_ID) as MessengerApp | undefined
  }

  /** Open the window, on a thread (as one of the user's characters in it) when given. */
  static async open(thread?: string) {
    const app = MessengerApp.instance ?? (new (MessengerApp as any)({ position: savedPosition() }) as MessengerApp)
    if (thread) {
      const found = myThreads().find((entry) => entry.id === thread)
      const mine = new Set(myCharacters().map((actor) => actor.id))
      const member = found?.members.find((id) => mine.has(id))
      // Chat as the character the message came to (the GM too, out of All chats).
      if (member && !found?.members.includes(app.as)) app.as = member
      app.active = thread
    }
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

  /** The chats on the left: the current character's, or every chat in the GM's "All chats". */
  get threads(): MessengerThread[] {
    if (this.as === ALL) return threadsFor(myCharacters().map((actor) => actor.id), true)
    // The GM, as any character, also keeps the party and quest chats they can post in.
    if (game.user.isGM) return threadsFor([this.as], true).filter((thread) => thread.joined || isManagedThread(thread.id))
    return threadsFor([this.as])
  }

  get identity() {
    return this.as === ALL ? null : game.actors.get(this.as)
  }

  #activeThread(threads: MessengerThread[]): MessengerThread | Draft | null {
    if (this.draft && this.active === this.draft.id) {
      const real = threads.find((thread) => thread.id === this.draft!.id)
      if (!real) return this.draft
      this.draft = null
    }
    return threads.find((thread) => thread.id === this.active) ?? null
  }

  /** Can the current character post in the thread (rather than only read it)? The GM can post in party and quest chats as anyone. */
  #canPost(thread: MessengerThread | Draft | null) {
    if (!thread || this.as === ALL) return false
    return thread.members.includes(this.as) || (game.user.isGM && isManagedThread(thread.id))
  }

  /** Who adds people and renames: anyone in a group; only the GM in quest chats; no one in a party's or a two-person chat (adding starts a group). */
  #canManage(thread: MessengerThread | Draft | null) {
    if (!thread) return false
    const kind = threadKind(thread.id)
    if (kind === 'quest') return game.user.isGM
    if (kind === 'party') return false
    return this.#canPost(thread)
  }

  async _prepareContext() {
    if (this.as !== ALL && !speakable().some((actor) => actor.id === this.as)) this.as = defaultIdentity()
    const as = this.as
    const threads = this.threads
    if (this.draft && !this.draft.members.includes(as)) this.draft = null
    if (!this.active || (!threads.some((thread) => thread.id === this.active) && this.draft?.id !== this.active)) this.active = threads[0]?.id ?? null
    const active = this.#activeThread(threads)
    const titleAs = as === ALL ? '' : as
    const list = threads.map((thread) => {
      const last = [...thread.posts].reverse().find((item) => !item.event)
      const other = thread.members.find((id) => id !== titleAs) ?? thread.members[0]
      return {
        id: thread.id,
        title: threadTitle(thread, titleAs, actorName),
        search: [thread.name, ...thread.members.map(actorName)].join(' ').toLowerCase(),
        hidden: !threadMatches(thread, this.search, actorName),
        group: thread.group,
        icon: THREAD_ICONS[threadKind(thread.id)],
        closed: threadKind(thread.id) === 'quest' && !questOpen(thread.id),
        watching: as === ALL && !thread.joined,
        // The open chat is being read now.
        unread: thread.id === this.active ? 0 : unreadFor(thread),
        active: thread.id === this.active,
        avatar: thread.group ? null : actorImg(other),
        snippet: last ? `${last.speaker === as ? t('You') : actorName(last.speaker)}: ${last.text}` : '',
      }
    })
    if (this.draft) {
      const other = this.draft.members.find((id) => id !== as) ?? as
      list.unshift({ id: this.draft.id, title: threadTitle(this.draft, as, actorName), search: actorName(other).toLowerCase(), hidden: false, group: false, icon: '', closed: false, watching: false, unread: 0, active: this.active === this.draft.id, avatar: actorImg(other), snippet: '' })
    }

    // The "chatting as" picker, with unread counts per character.
    const unreadBy = new Map<string, number>()
    for (const thread of myThreads()) {
      if (thread.id === this.active) continue
      for (const id of thread.members) unreadBy.set(id, (unreadBy.get(id) ?? 0) + unreadFor(thread))
    }
    const option = (actor: any) => ({ id: actor.id, name: actor.name, unread: unreadBy.get(actor.id) ?? 0, selected: actor.id === as })
    const characters = speakable().sort(byName)
    const groups = game.user.isGM
      ? [
          { label: t('GroupCrawlers'), options: characters.filter((actor) => chatKindOf(actor) === 'crawler').map(option) },
          { label: t('GroupStaff'), options: characters.filter((actor) => chatKindOf(actor) === 'staff').map(option) },
          { label: t('GroupOthers'), options: characters.filter((actor) => chatKindOf(actor) === 'contact').map(option) },
        ].filter((group) => group.options.length)
      : [{ label: '', options: characters.map(option) }]

    let open: any = null
    if (active) {
      const posts = 'posts' in active ? active.posts : []
      const canPost = this.#canPost(active)
      const kind = threadKind(active.id)
      open = {
        id: active.id,
        title: threadTitle(active, titleAs, actorName),
        kind: kind === 'dm' || kind === 'group' ? '' : t(`Kind.${kind}`),
        icon: THREAD_ICONS[kind],
        canPost,
        canAdd: kind === 'dm' ? canPost : this.#canManage(active),
        // A quest's chat is named after the quest, so it's renamed on the party screen.
        canRename: kind !== 'dm' && this.#canManage(active) && !(kind === 'quest' && questOf(active.id)),
        quest: kind === 'quest' && game.user.isGM ? { open: questOpen(active.id) } : null,
        members: active.members.map((id) => ({ id, name: actorName(id), img: actorImg(id), me: id === as })),
        // The GM, looking in, picks who to reply as.
        replyAs: game.user.isGM && !canPost ? active.members.map((id) => ({ id, name: actorName(id), img: actorImg(id) })) : [],
        text: this.texts.get(active.id) ?? '',
        posts: posts.map((item, index) => {
          const previous = posts[index - 1]
          const message = game.messages.get(item.id)
          return {
            id: item.id,
            mine: item.speaker === as,
            event: item.event ? eventText(item, as) : '',
            author: actorName(item.speaker),
            img: actorImg(item.speaker),
            // Consecutive posts by one character within five minutes share a header.
            showHeader: !previous || !!previous.event || previous.speaker !== item.speaker || item.time - previous.time > 300000,
            text: item.text,
            time: new Date(item.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
            date: new Date(item.time).toLocaleString(),
            edited: item.edited ? new Date(item.edited).toLocaleString() : '',
            canModify: canModify(message),
            editing: this.editing === item.id,
          }
        }),
      }
    }
    return {
      threads: list,
      open,
      isGM: game.user.isGM,
      all: as === ALL,
      groups,
      noCharacter: !characters.length,
      search: this.search,
      searching: this.searching || !!this.search,
    }
  }

  _onRender(context: any, options: any) {
    super._onRender?.(context, options)
    const html = this.element as HTMLElement
    const log = html.querySelector<HTMLElement>('.messenger-log')
    if (log) log.scrollTop = log.scrollHeight

    html.querySelector<HTMLSelectElement>('select[name="as"]')?.addEventListener('change', (event) => {
      this.as = (event.target as HTMLSelectElement).value
      this.active = null
      this.editing = null
      void game.settings.set('crawlspace', 'chatLogAs', this.as)
      void this.render()
    })

    // The search filters the list as you type, without redrawing.
    const search = html.querySelector<HTMLInputElement>('input[name="search"]')
    search?.addEventListener('input', () => {
      this.search = search.value
      const needle = search.value.trim().toLowerCase()
      html.querySelectorAll<HTMLElement>('.messenger-thread').forEach((item) => (item.hidden = !!needle && !String(item.dataset.search ?? '').includes(needle)))
    })
    search?.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      this.search = ''
      this.searching = false
      void this.render()
    })
    if (this.searching && options?.isFirstRender !== true && document.activeElement?.closest?.('.messenger-search') == null && !this.editing) search?.focus()

    const edit = html.querySelector<HTMLTextAreaElement>('textarea[name="edit"]')
    if (edit) {
      edit.focus()
      edit.setSelectionRange(edit.value.length, edit.value.length)
      edit.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          this.editing = null
          return void this.render()
        }
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
        event.preventDefault()
        const message = game.messages.get(this.editing ?? '')
        const text = edit.value.trim()
        this.editing = null
        if (message && text && text !== message.flags.crawlspace.messenger.text) void editPost(message, text)
        else void this.render()
      })
      return
    }

    const input = html.querySelector<HTMLTextAreaElement>('textarea[name="text"]')
    if (input) {
      input.addEventListener('input', () => this.active && this.texts.set(this.active, input.value))
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
        event.preventDefault()
        void this.#send()
      })
      if (!this.searching) {
        input.focus()
        input.setSelectionRange(input.value.length, input.value.length)
      }
    }
    markRead(myThreads().find((thread) => thread.id === this.active))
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
    const thread = this.#activeThread(this.threads)
    if (!text || !thread || !this.#canPost(thread)) return
    this.texts.delete(thread.id)
    if (input) input.value = ''
    await post({ id: thread.id, members: thread.members, name: thread.name }, this.as, text)
  }

  static #onSelect(this: MessengerApp, _event: Event, target: HTMLElement) {
    this.active = target.closest<HTMLElement>('[data-thread]')?.dataset.thread ?? null
    this.editing = null
    void this.render()
  }

  static async #onSend(this: MessengerApp) {
    await this.#send()
  }

  static #onToggleSearch(this: MessengerApp) {
    this.searching = !this.searching
    if (!this.searching) this.search = ''
    void this.render().then(() => this.searching && (this.element as HTMLElement).querySelector<HTMLInputElement>('input[name="search"]')?.focus())
  }

  /** The GM, looking in on a chat, replies as one of its characters. */
  static #onReplyAs(this: MessengerApp, _event: Event, target: HTMLElement) {
    const id = target.dataset.actor
    if (!id) return
    this.as = id
    void game.settings.set('crawlspace', 'chatLogAs', id)
    void this.render()
  }

  static #onEditPost(this: MessengerApp, _event: Event, target: HTMLElement) {
    this.editing = target.closest<HTMLElement>('[data-post]')?.dataset.post ?? null
    void this.render()
  }

  static async #onDeletePost(this: MessengerApp, _event: Event, target: HTMLElement) {
    await deletePost(game.messages.get(target.closest<HTMLElement>('[data-post]')?.dataset.post ?? ''))
  }

  /** The characters the current one can reach (contacts; anyone, for staff and gods). */
  #reachable(exclude: string[] = []) {
    const me = this.identity
    if (!me) return []
    const from = { id: me.id, kind: chatKindOf(me), contacts: contactsOf(me) }
    return chatActors().filter((actor) => !exclude.includes(actor.id) && canReach(from, { id: actor.id, kind: chatKindOf(actor) }))
  }

  /** Pick one character (a two-person chat) or several, or name it (a group). */
  static async #onNewChat(this: MessengerApp) {
    const me = this.identity
    if (!me) return ui.notifications.info(t('PickAs'))
    const candidates = this.#reachable([me.id])
    if (!candidates.length) return ui.notifications.info(t(chatKindOf(me) === 'staff' ? 'NoOne' : 'NoContacts', { name: me.name }))
    const picked = await pickCharacters(t('NewChat'), candidates.sort(byName), t('PickHint'), () => '', 'fa-solid fa-pen-to-square', true)
    if (!picked?.length) return
    const name = pickedName
    // One character is a two-person chat, unless the chat is given a name: then it's a group.
    if (picked.length === 1 && !name) {
      const id = directThreadId(me.id, picked[0])
      if (!this.threads.some((thread) => thread.id === id)) this.draft = { id, members: cleanMembers([me.id, picked[0]]), name: '' }
      this.active = id
      return void this.render()
    }
    const thread = { id: `grp-${foundry.utils.randomID()}`, members: cleanMembers([me.id, ...picked]), name }
    this.active = thread.id
    await post(thread, me.id, '', { event: 'start' })
  }

  /** Anyone in a chat can add their contacts; adding to a two-person chat starts a new group with everyone. */
  static async #onAddPeople(this: MessengerApp) {
    const thread = this.#activeThread(this.threads)
    if (!thread) return
    const kind = threadKind(thread.id)
    if (kind === 'quest') {
      if (!game.user.isGM) return
      const picked = await pickCrawlersAndParties(t('AddPeople'), thread.members, false)
      if (!picked?.members.length) return
      return post({ id: thread.id, members: addMembers(thread.members, picked.members), name: thread.name }, '', '', { event: 'add', added: picked.members })
    }
    if (!this.#canPost(thread) || kind === 'party') return
    const candidates = this.#reachable(thread.members)
    if (!candidates.length) return ui.notifications.info(t('NoMoreContacts'))
    const picked = await pickCharacters(t('AddPeople'), candidates.sort(byName), t('AddHint'), () => '', 'fa-solid fa-user-plus')
    if (!picked?.length) return
    const members = addMembers(thread.members, picked)
    if (isDirectThread(thread.id)) {
      const group = { id: `grp-${foundry.utils.randomID()}`, members, name: '' }
      this.draft = null
      this.active = group.id
      return post(group, this.as, '', { event: 'start' })
    }
    await post({ id: thread.id, members, name: thread.name }, this.as, '', { event: 'add', added: picked })
  }

  static async #onRename(this: MessengerApp) {
    const thread = this.#activeThread(this.threads)
    if (!thread || isDirectThread(thread.id) || !this.#canManage(thread)) return
    const name = await DialogV2.prompt({
      window: { title: t('Rename') },
      content: `<input type="text" name="name" value="${esc(thread.name)}" placeholder="${esc(t('GroupName'))}" autofocus>`,
      ok: { label: t('Rename'), callback: (_event: Event, button: any) => String(button.form.elements.name.value ?? '').trim() },
      rejectClose: false,
    })
    if (name == null || name === thread.name) return
    const speaker = threadKind(thread.id) === 'group' ? this.as : ''
    await post({ id: thread.id, members: thread.members, name }, speaker, '', { event: 'rename' })
  }

  /** The GM gives a quest its chat, picking crawlers and whole parties for it. */
  static async #onNewQuest(this: MessengerApp) {
    if (!game.user.isGM) return
    const picked = await pickCrawlersAndParties(t('NewQuest'), [], true)
    if (!picked?.members.length) return
    const thread = { id: picked.quest ? questThreadId(picked.quest) : `quest-${foundry.utils.randomID()}`, members: picked.members, name: picked.name }
    this.active = thread.id
    if (this.as !== ALL && !thread.members.includes(this.as)) this.as = ALL
    await post(thread, '', '', { event: 'start' })
  }

  /** Close a quest chat (crawlers stop seeing it; the GM keeps it) or open it again. */
  static async #onToggleQuest(this: MessengerApp) {
    const thread = this.#activeThread(this.threads)
    if (!game.user.isGM || !thread || threadKind(thread.id) !== 'quest') return
    const state = { ...(game.settings.get('crawlspace', 'chatLogQuests') ?? {}) } as Record<string, string>
    state[thread.id] = questOpen(thread.id) ? 'closed' : 'open'
    await game.settings.set('crawlspace', 'chatLogQuests', state)
  }
}

const THREAD_ICONS: Record<string, string> = { dm: '', group: 'fa-solid fa-user-group', party: 'fa-solid fa-people-group', quest: 'fa-solid fa-scroll' }

/** The party screen's quests. */
const worldQuests = () => cleanQuests(game.settings.get('crawlspace', 'quests'))
const questOf = (threadId: string) => worldQuests().find((quest) => questThreadId(quest.id) === threadId)

/** Is a quest chat open to the crawlers: as the GM set it, else until its quest is completed. */
function questOpen(threadId: string) {
  const state = (game.settings.get('crawlspace', 'chatLogQuests') ?? {}) as Record<string, string>
  return questChatOpen(state[threadId], questOf(threadId)?.status)
}

/**
 * The GM's pick for a quest chat: whole parties and single crawlers (ones already in it are left out), and with
 * `named`, which quest (one from the party screen without a chat yet, or a name for a new one).
 */
async function pickCrawlersAndParties(title: string, exclude: string[], named: boolean): Promise<{ members: string[]; name: string; quest: string } | null> {
  const parties = rosters()
  const crawlers = game.actors.filter((actor: any) => chatKindOf(actor) === 'crawler' && !exclude.includes(actor.id)).sort(byName)
  const partyRows = parties
    .map((party) => {
      const fresh = party.members.filter((id) => !exclude.includes(id))
      if (!fresh.length) return ''
      return `<label class="messenger-pick"><input type="checkbox" name="party" value="${esc(party.id)}"><span class="group-icon"><i class="fa-solid fa-people-group"></i></span>
        <span>${esc(party.name)}</span><em>${esc(fresh.map(actorName).join(', '))}</em></label>`
    })
    .join('')
  const crawlerRows = crawlers
    .map((actor: any) => `<label class="messenger-pick"><input type="checkbox" name="actor" value="${esc(actor.id)}"><img src="${esc(actor.img || 'icons/svg/mystery-man.svg')}" alt=""><span>${esc(actor.name)}</span></label>`)
    .join('')
  const taken = new Set(allPosts().map((item) => item.thread))
  const quests = worldQuests().filter((quest) => quest.status !== 'completed' && !taken.has(questThreadId(quest.id)))
  const questField = named
    ? `<div class="messenger-quest-pick">
        <select name="quest">${quests.map((quest) => `<option value="${esc(quest.id)}">${esc(quest.name || t('UnnamedQuest'))}</option>`).join('')}<option value="">${esc(t('OtherQuest'))}</option></select>
        <input type="text" name="name" placeholder="${esc(t('QuestName'))}"${quests.length ? ' hidden' : ''}>
      </div>`
    : ''
  const result = await DialogV2.prompt({
    window: { title, icon: named ? 'fa-solid fa-scroll' : 'fa-solid fa-user-plus' },
    classes: ['crawlspace', 'crawl-messenger-pick'],
    content: `${questField}<p class="hint">${esc(t('PickCrawlersHint'))}</p>
      ${partyRows ? `<h4>${esc(t('Parties'))}</h4><div class="messenger-pick-list">${partyRows}</div>` : ''}
      <h4>${esc(t('Crawlers'))}</h4><div class="messenger-pick-list">${crawlerRows || `<p class="hint">${esc(t('NoCrawlers'))}</p>`}</div>`,
    ok: {
      label: title,
      callback: (_event: Event, button: any) => {
        const form = button.form as HTMLFormElement
        const chosen = new Set([...form.querySelectorAll<HTMLInputElement>('input[name="actor"]:checked')].map((input) => input.value))
        for (const input of form.querySelectorAll<HTMLInputElement>('input[name="party"]:checked'))
          for (const id of parties.find((party) => party.id === input.value)?.members ?? []) if (!exclude.includes(id)) chosen.add(id)
        const elements = form.elements as any
        const quest = String(elements.quest?.value ?? '')
        const name = quest ? (quests.find((entry) => entry.id === quest)?.name ?? '') : String(elements.name?.value ?? '').trim()
        return { members: cleanMembers([...chosen]), name, quest }
      },
    },
    render: (_event: Event, dialog: any) => {
      const root = dialog.element as HTMLElement
      const select = root.querySelector<HTMLSelectElement>('select[name="quest"]')
      const name = root.querySelector<HTMLInputElement>('input[name="name"]')
      select?.addEventListener('change', () => name && (name.hidden = !!select.value))
    },
    rejectClose: false,
  })
  if (!result) return null
  if (named && !result.name) {
    ui.notifications.warn(t('NeedName'))
    return null
  }
  return result
}

function eventText(item: MessengerPost, as: string) {
  const who = !item.speaker ? t('TheGM') : item.speaker === as ? t('You') : actorName(item.speaker)
  const kind = threadKind(item.thread)
  if (item.event === 'start' && kind === 'quest') return t('QuestStarted', { name: item.name ?? '' })
  if (item.event === 'start') return t(item.name ? 'StartedNamed' : 'Started', { who, name: item.name ?? '' })
  if (item.event === 'add') return t('Added', { who, names: (item.added ?? []).map(actorName).join(', ') })
  if (item.event === 'rename') return t('Renamed', { who, name: item.name ?? '' })
  return ''
}

/** The group name typed in the last New chat dialog. */
let pickedName = ''

/** A checkbox list of characters; with `named`, a group name field too. */
async function pickCharacters(title: string, actors: any[], hint: string, note: (actor: any) => string, icon: string, named = false): Promise<string[] | null> {
  pickedName = ''
  const rows = actors
    .map((actor) => {
      const extra = note(actor)
      return `<label class="messenger-pick"><input type="checkbox" name="actor" value="${esc(actor.id)}">
      <img src="${esc(actor.img || 'icons/svg/mystery-man.svg')}" alt=""><span>${esc(actor.name)}</span>${extra ? `<em>${esc(extra)}</em>` : ''}</label>`
    })
    .join('')
  const nameField = named ? `<input type="text" name="name" placeholder="${esc(t('GroupNameOptional'))}">` : ''
  const result = await DialogV2.prompt({
    window: { title, icon },
    classes: ['crawlspace', 'crawl-messenger-pick'],
    content: `<p class="hint">${esc(hint)}</p><input type="search" name="filter" placeholder="${esc(t('Search'))}" class="messenger-pick-filter"><div class="messenger-pick-list">${rows}</div>${nameField}`,
    ok: {
      label: title,
      callback: (_event: Event, button: any) => {
        const form = button.form as HTMLFormElement
        pickedName = String((form.elements as any).name?.value ?? '').trim()
        return [...form.querySelectorAll<HTMLInputElement>('input[name="actor"]:checked')].map((input) => input.value)
      },
    },
    render: (_event: Event, dialog: any) => {
      const root = dialog.element as HTMLElement
      const filter = root.querySelector<HTMLInputElement>('input[name="filter"]')
      filter?.addEventListener('input', () => {
        const needle = filter.value.trim().toLowerCase()
        root.querySelectorAll<HTMLElement>('.messenger-pick').forEach((row) => (row.hidden = !!needle && !row.textContent?.toLowerCase().includes(needle)))
      })
    },
    rejectClose: false,
  })
  return Array.isArray(result) ? result : null
}

// ---- Who the user chats as, and the window's position (per browser) ----

function defaultIdentity() {
  const saved = String(game.settings.get('crawlspace', 'chatLogAs') ?? '')
  const options = speakable()
  if (saved === ALL && game.user.isGM) return ALL
  if (options.some((actor) => actor.id === saved)) return saved
  if (game.user.isGM) return ALL
  const character = game.user.character
  if (character && options.some((actor) => actor.id === character.id)) return character.id
  return options[0]?.id ?? ALL
}

const savePosition = foundry.utils.debounce((position: Record<string, number>) => void game.settings.set('crawlspace', 'messengerPosition', position), 300)

function savedPosition() {
  const saved = game.settings.get('crawlspace', 'messengerPosition') as Record<string, number> | undefined
  if (saved?.top == null) return { left: Math.floor(window.innerWidth / 2 - 360), top: Math.floor(window.innerHeight / 2 - 250) }
  return {
    left: Math.max(0, Math.min(Number(saved.left) || 0, window.innerWidth - 200)),
    top: Math.max(0, Math.min(Number(saved.top) || 0, window.innerHeight - 100)),
    width: Number(saved.width) || 720,
    height: Number(saved.height) || 500,
  }
}

const latestUnreadThread = () => myThreads().find((thread) => unreadFor(thread) > 0)?.id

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
  const mine = new Set(myCharacters().map((actor) => actor.id))
  const to = thread.members.find((id) => mine.has(id) && id !== item.speaker) ?? ''
  const where = thread.group ? threadTitle(thread, to, actorName) : to ? actorName(to) : ''
  const box = document.createElement('aside')
  box.id = 'crawl-messenger-preview'
  box.className = 'crawlspace'
  box.innerHTML = `<img src="${esc(actorImg(item.speaker))}" alt="">
    <div class="preview-body" role="button" tabindex="0" data-tooltip="${esc(t('OpenChat'))}">
      <header><strong>${esc(actorName(item.speaker))}</strong>${where ? `<span> <i class="fa-solid fa-caret-right"></i> ${esc(where)}</span>` : ''}</header>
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
  registerActionBehavior('bumpFists', (actor) => bumpFists(actor))
  game.settings.register('crawlspace', 'chatLogAs', { scope: 'client', config: false, type: String, default: '' })
  // Quest chats the GM closed or opened again: { threadId: 'open' | 'closed' }.
  game.settings.register('crawlspace', 'chatLogQuests', { scope: 'world', config: false, type: Object, default: {} })

  // Chat Log posts never show in the main chat log, its notifications or its unread pip.
  const Base = CONFIG.ChatMessage.documentClass
  class CrawlChatMessage extends Base {
    get visible() {
      return isMessengerMessage(this) ? false : super.visible
    }
  }
  CONFIG.ChatMessage.documentClass = CrawlChatMessage

  Hooks.on('renderSceneControls', (_app: any, html: HTMLElement) => addToggleButton(html))

  const redraw = () => {
    const app = MessengerApp.instance
    if (app?.rendered) void app.render()
  }
  Hooks.on('createChatMessage', (message: any) => {
    if (!isMessengerMessage(message)) return
    const item = postOf(message)
    const app = MessengerApp.instance
    redraw()
    const thread = item && myThreads().find((entry) => entry.id === item.thread)
    if (!item || !thread || item.author === game.user.id) return refreshIndicators()
    // Reading it already: the open window marks it read.
    if (app?.rendered && !app.minimized && app.active === thread.id && document.hasFocus()) return
    if (item.event) return refreshIndicators()
    showPreview(item, thread)
    const sound = CONFIG.sounds?.notification
    if (sound) foundry.audio.AudioHelper.play({ src: sound, volume: 0.6, autoplay: true, loop: false }, false)
  })
  Hooks.on('updateChatMessage', (message: any) => {
    if (!isMessengerMessage(message)) return
    redraw()
  })
  Hooks.on('deleteChatMessage', (message: any) => {
    if (!isMessengerMessage(message)) return
    redraw()
    refreshIndicators()
  })
  // A quest chat opened or closed, a quest renamed or completed, a party changed.
  const onSetting = (setting: any) => {
    if (!['crawlspace.chatLogQuests', 'crawlspace.quests', 'crawlspace.partyName', 'crawlspace.parties'].includes(setting.key)) return
    redraw()
    refreshIndicators()
  }
  Hooks.on('createSetting', onSetting)
  Hooks.on('updateSetting', onSetting)
  // New contacts, renamed characters, ownership and party changes.
  Hooks.on('updateActor', (_actor: any, changed: any) => {
    const flags = changed.flags?.crawlspace ?? {}
    if (changed.name || changed.img || changed.ownership || CONTACTS_FLAG in flags || 'inParty' in flags || 'partyId' in flags || '-=partyId' in flags) redraw()
  })
  // Read in another browser.
  Hooks.on('updateUser', (user: any, changed: any) => {
    if (user.id !== game.user.id) return
    if (changed.character !== undefined) redraw()
    if (!foundry.utils.hasProperty(changed, `flags.crawlspace.${READ_FLAG}`)) return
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
    game.socket.on(CHANNEL, (request: any) => void onSocket(request))
    // "Clear chat log" leaves the Chat Log's history alone.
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
