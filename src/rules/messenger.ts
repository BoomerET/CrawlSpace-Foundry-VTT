/**
 * The Chat Log's rules (apps/messenger.ts). Chats are between characters (actors), not players: Donut messages
 * Carl. Each post is a whispered ChatMessage flagged `flags.crawlspace.messenger`, sent to the owners of the
 * characters in the chat and to the GMs, and kept out of the main chat log.
 *
 * Who can chat: crawlers, and (once a crawler bumps fists with them) non-hostile NPCs, mercenaries and tourists.
 * Dungeon staff (the AI, game admins: NPCs marked as staff) and gods can start a chat with anyone without a fist
 * bump, but no one can start a chat with them. Mobs and pets can't chat at all.
 *
 * Kinds of chat, by thread id: `dm-` two characters, `grp-` a group anyone in it can add to, `party-` a crawler
 * party's own chat (always there, its members the party's crawlers), and `quest-` a quest's chat, which the GM
 * starts, manages, and closes (crawlers no longer see it) when the quest is over.
 */

export type MessengerEvent = 'start' | 'add' | 'rename'

export type MessengerPost = {
  id: string
  thread: string
  /** The user who posted it. */
  author: string
  /** The character it was posted as ('' for a system line the GM posted as no one). */
  speaker: string
  /** The characters in the chat when this was posted (actor ids). */
  members: string[]
  /** A group's name, when it has one. */
  name?: string
  text: string
  time: number
  /** When it was last edited. */
  edited?: number
  /** System lines: a group started, people added, a rename. */
  event?: MessengerEvent
  added?: string[]
}

export type MessengerThread = {
  id: string
  members: string[]
  name: string
  group: boolean
  /** False when none of the viewer's characters is in it (a GM looking in). */
  joined: boolean
  last: number
  posts: MessengerPost[]
}

/** How a character takes part: a crawler, a contact made by bumping fists, dungeon staff, or not at all. */
export type ChatKind = 'crawler' | 'contact' | 'staff' | null

export type ChatActorInfo = {
  type: string
  /** A mob's kind (mob, boss, feralGod, god) or a companion's (pet, mount, vehicle). */
  kind?: string
  /** A GM-run crawler kept on a mob sheet. */
  crawler?: boolean
  /** Not a dungeon resident: hunters, tourists. */
  outsider?: boolean
  /** A crawler's pet, mount or minion. */
  master?: string
  /** An NPC marked as dungeon staff (the AI, a game admin). */
  staff?: boolean
}

export function chatKind(actor: ChatActorInfo): ChatKind {
  if (actor.type === 'crawler') return 'crawler'
  if (actor.type === 'npc') return actor.staff ? 'staff' : 'contact'
  // Hired, summoned and other minions of their own: mercenaries.
  if (actor.type === 'minion') return 'contact'
  if (actor.type === 'mob') {
    if (actor.kind === 'feralGod' || actor.kind === 'god') return 'staff'
    if (actor.crawler) return 'crawler'
    if (actor.outsider && !actor.master) return 'contact'
  }
  return null
}

/** Who can bump fists: crawlers and contacts, and a contact only while it isn't hostile. */
export const canBumpFists = (kind: ChatKind, hostile: boolean) => kind === 'crawler' || (kind === 'contact' && !hostile)

/** Can `from` start a chat with (or add to a group) `to`? Staff can reach anyone; others need a fist bump. */
export function canReach(from: { id: string; kind: ChatKind; contacts: string[] }, to: { id: string; kind: ChatKind }) {
  if (!from.kind || !to.kind || from.id === to.id) return false
  if (from.kind === 'staff') return true
  if (to.kind === 'staff') return false
  return from.contacts.includes(to.id)
}

/** Thread ids go into flag keys, so they use dashes, never dots. */
export const directThreadId = (a: string, b: string) => `dm-${[a, b].sort().join('-')}`

export const isDirectThread = (id: string) => id.startsWith('dm-')

export type ThreadKind = 'dm' | 'group' | 'party' | 'quest'
export function threadKind(id: string): ThreadKind {
  const prefix = id.split('-')[0]
  return prefix === 'dm' || prefix === 'party' || prefix === 'quest' ? prefix : 'group'
}
/** Party and quest chats: the GM can post in them as any character, and only the GM manages quest chats. */
export const isManagedThread = (id: string) => ['party', 'quest'].includes(threadKind(id))

/** One chat per quest: a quest's chat id. */
export const questThreadId = (questId: string) => `quest-${questId}`

/**
 * Is a quest chat open to the crawlers? The GM's open/close wins; otherwise it closes once its quest is completed.
 */
export const questChatOpen = (state: unknown, questStatus?: string) => (state === 'open' || state === 'closed' ? state === 'open' : questStatus !== 'completed')

export const cleanMembers = (value: unknown): string[] =>
  [...new Set((Array.isArray(value) ? value : []).map((id) => String(id ?? '')).filter(Boolean))].sort()

/** The flag data a ChatMessage carries, cleaned; null when it isn't a Chat Log post. */
export function readPost(id: string, author: string, time: number, flag: unknown): MessengerPost | null {
  if (!flag || typeof flag !== 'object') return null
  const data = flag as Record<string, unknown>
  const thread = String(data.thread ?? '')
  const speaker = String(data.speaker ?? '')
  const event = ['start', 'add', 'rename'].includes(String(data.event)) ? (data.event as MessengerEvent) : undefined
  if (!thread || (!speaker && !event)) return null
  const members = cleanMembers([...(Array.isArray(data.members) ? data.members : []), speaker])
  return {
    id,
    thread,
    author,
    speaker,
    members,
    name: String(data.name ?? '').trim() || undefined,
    text: String(data.text ?? ''),
    time: Number(time) || 0,
    edited: Number(data.edited) || undefined,
    event,
    added: event === 'add' ? cleanMembers(data.added) : undefined,
  }
}

/**
 * The threads one of `mine` (character ids) is in, newest first; with `all` (the GM), every thread. A thread's
 * members and name are those of its latest post, so adding people or renaming a group takes effect from then on.
 */
export function buildThreads(posts: MessengerPost[], mine: string[], all = false): MessengerThread[] {
  const byThread = new Map<string, MessengerPost[]>()
  for (const post of posts) {
    const list = byThread.get(post.thread) ?? []
    list.push(post)
    byThread.set(post.thread, list)
  }
  const threads: MessengerThread[] = []
  for (const [id, list] of byThread) {
    list.sort((a, b) => a.time - b.time)
    const latest = list[list.length - 1]
    const joined = latest.members.some((member) => mine.includes(member))
    if (!joined && !all) continue
    const named = [...list].reverse().find((post) => post.name)
    threads.push({ id, members: latest.members, name: named?.name ?? '', group: !isDirectThread(id), joined, last: latest.time, posts: list })
  }
  return threads.sort((a, b) => b.last - a.last)
}

/** A party's chat: its id, name and current crawlers. */
export type Roster = { id: string; name: string; members: string[] }

/**
 * Lay the party chats over the threads: each party's chat is there even before anyone posts in it, and its
 * members and name are the party's as they are now. Then keep the ones `mine` is in (all of them with `all`),
 * party chats first, the rest newest first.
 */
export function withRosters(threads: MessengerThread[], rosters: Roster[], mine: string[], all = false): MessengerThread[] {
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  for (const roster of rosters) {
    const existing = byId.get(roster.id)
    const members = cleanMembers(roster.members)
    byId.set(roster.id, existing ? { ...existing, members, name: roster.name } : { id: roster.id, members, name: roster.name, group: true, joined: false, last: 0, posts: [] })
  }
  const rank = (thread: MessengerThread) => (threadKind(thread.id) === 'party' ? 0 : 1)
  return [...byId.values()]
    .map((thread) => ({ ...thread, joined: thread.members.some((member) => mine.includes(member)) }))
    .filter((thread) => thread.joined || all)
    .sort((a, b) => rank(a) - rank(b) || b.last - a.last)
}

/** Posts by other users after the last time `user` read the thread (none in a thread they only look in on). */
export const unreadPosts = (thread: MessengerThread, user: string, readAt: number) =>
  !thread.joined ? [] : thread.posts.filter((post) => post.author !== user && !post.event && post.time > (Number(readAt) || 0))

export const unreadCount = (thread: MessengerThread, user: string, readAt: number) => unreadPosts(thread, user, readAt).length

/** A group's name, or the other members' names (all of them when `as` isn't in it). */
export function threadTitle(thread: Pick<MessengerThread, 'members' | 'name'>, as: string, nameOf: (id: string) => string) {
  if (thread.name) return thread.name
  const others = thread.members.filter((id) => id !== as).map(nameOf).filter(Boolean)
  return others.length ? others.join(', ') : nameOf(as)
}

/** Does a search match the thread: its name or any member's name. */
export function threadMatches(thread: Pick<MessengerThread, 'members' | 'name'>, query: string, nameOf: (id: string) => string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [thread.name, ...thread.members.map(nameOf)].some((name) => String(name ?? '').toLowerCase().includes(needle))
}

/** Members after an add: the old ones plus the new, no repeats. */
export const addMembers = (members: string[], added: string[]) => cleanMembers([...members, ...added])

/** A contact list with someone added. */
export const withContact = (contacts: unknown, id: string) => cleanMembers([...(Array.isArray(contacts) ? contacts : []), id])
