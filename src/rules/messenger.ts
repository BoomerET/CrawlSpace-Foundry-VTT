/**
 * The messenger's threads (apps/messenger.ts). Each post is a whispered ChatMessage flagged
 * `flags.crawlspace.messenger`, sent only to the thread's members and kept out of the main chat log. These helpers
 * turn a user's posts into threads, count what they haven't read, and name the threads.
 */

export type MessengerEvent = 'start' | 'add' | 'rename'

export type MessengerPost = {
  id: string
  thread: string
  author: string
  /** Everyone in the thread when this was posted (user ids). */
  members: string[]
  /** A group's name, when it has one. */
  name?: string
  text: string
  time: number
  /** System lines: a group started, people added, a rename. */
  event?: MessengerEvent
  added?: string[]
}

export type MessengerThread = {
  id: string
  members: string[]
  name: string
  group: boolean
  /** False for a GM looking in on a chat they aren't part of. */
  joined: boolean
  last: number
  posts: MessengerPost[]
}

/** Thread ids go into flag keys, so they use dashes, never dots. */
export const directThreadId = (a: string, b: string) => `dm-${[a, b].sort().join('-')}`

export const isDirectThread = (id: string) => id.startsWith('dm-')

export const cleanMembers = (value: unknown): string[] =>
  [...new Set((Array.isArray(value) ? value : []).map((id) => String(id ?? '')).filter(Boolean))].sort()

/** The flag data a ChatMessage carries, cleaned; null when it isn't a messenger post. */
export function readPost(id: string, author: string, time: number, flag: unknown): MessengerPost | null {
  if (!flag || typeof flag !== 'object') return null
  const data = flag as Record<string, unknown>
  const thread = String(data.thread ?? '')
  if (!thread) return null
  const members = cleanMembers(data.members)
  if (author && !members.includes(author)) members.push(author)
  const event = ['start', 'add', 'rename'].includes(String(data.event)) ? (data.event as MessengerEvent) : undefined
  return {
    id,
    thread,
    author,
    members: members.sort(),
    name: String(data.name ?? '').trim() || undefined,
    text: String(data.text ?? ''),
    time: Number(time) || 0,
    event,
    added: event === 'add' ? cleanMembers(data.added) : undefined,
  }
}

/**
 * The threads `me` is in, newest first; with `all` (the GM), every thread. A thread's members and name are those of
 * its latest post, so adding people or renaming a group takes effect from that post on.
 */
export function buildThreads(posts: MessengerPost[], me: string, all = false): MessengerThread[] {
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
    const joined = latest.members.includes(me)
    if (!joined && !all) continue
    const named = [...list].reverse().find((post) => post.name)
    threads.push({ id, members: latest.members, name: named?.name ?? '', group: !isDirectThread(id), joined, last: latest.time, posts: list })
  }
  return threads.sort((a, b) => b.last - a.last)
}

/** Posts by other people after the last time `me` read the thread. */
export const unreadPosts = (thread: MessengerThread, me: string, readAt: number) =>
  !thread.joined ? [] : thread.posts.filter((post) => post.author !== me && !post.event && post.time > (Number(readAt) || 0))

export const unreadCount = (thread: MessengerThread, me: string, readAt: number) => unreadPosts(thread, me, readAt).length

/** A group's name, or the other members' names (all of them, for a chat `me` isn't in). */
export function threadTitle(thread: Pick<MessengerThread, 'members' | 'name'>, me: string, nameOf: (id: string) => string) {
  if (thread.name) return thread.name
  const others = thread.members.filter((id) => id !== me).map(nameOf).filter(Boolean)
  return others.length ? others.join(', ') : nameOf(me)
}

/** Members after an add: the old ones plus the new, no repeats. */
export const addMembers = (members: string[], added: string[]) => cleanMembers([...members, ...added])
