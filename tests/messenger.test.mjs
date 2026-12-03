import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addMembers,
  buildThreads,
  canBumpFists,
  canReach,
  chatKind,
  directThreadId,
  readPost,
  threadMatches,
  questChatOpen,
  questThreadId,
  threadKind,
  threadTitle,
  unreadCount,
  withRosters,
  withContact,
} from '../src/rules/messenger.ts'

// Characters: carl, donut, mordecai (an NPC); users: u1 (Carl's player), u2 (Donut's), gm.
const post = (id, thread, author, speaker, members, time, extra = {}) => readPost(id, author, time, { thread, speaker, members, text: id, ...extra })

test('a direct thread has one id for both characters, with no dots', () => {
  assert.equal(directThreadId('donut', 'carl'), directThreadId('carl', 'donut'))
  assert.equal(directThreadId('a', 'b').includes('.'), false)
})

test('who can chat: crawlers, NPCs, mercenaries, tourists, staff and gods; not mobs or pets', () => {
  assert.equal(chatKind({ type: 'crawler' }), 'crawler')
  assert.equal(chatKind({ type: 'mob', kind: 'mob', crawler: true }), 'crawler')
  assert.equal(chatKind({ type: 'npc' }), 'contact')
  assert.equal(chatKind({ type: 'npc', staff: true }), 'staff')
  assert.equal(chatKind({ type: 'minion' }), 'contact')
  assert.equal(chatKind({ type: 'mob', kind: 'mob', outsider: true }), 'contact')
  assert.equal(chatKind({ type: 'mob', kind: 'god' }), 'staff')
  assert.equal(chatKind({ type: 'mob', kind: 'feralGod' }), 'staff')
  assert.equal(chatKind({ type: 'mob', kind: 'boss' }), null)
  assert.equal(chatKind({ type: 'mob', kind: 'mob' }), null)
  assert.equal(chatKind({ type: 'mob', kind: 'mob', outsider: true, master: 'Actor.x' }), null)
  assert.equal(chatKind({ type: 'companion', kind: 'pet' }), null)
})

test('fist bumps need a non-hostile contact; staff can reach anyone and no one can reach staff', () => {
  assert.equal(canBumpFists('crawler', true), true)
  assert.equal(canBumpFists('contact', false), true)
  assert.equal(canBumpFists('contact', true), false)
  assert.equal(canBumpFists('staff', false), false)
  assert.equal(canBumpFists(null, false), false)
  const carl = { id: 'carl', kind: 'crawler', contacts: ['donut'] }
  assert.equal(canReach(carl, { id: 'donut', kind: 'crawler' }), true)
  assert.equal(canReach(carl, { id: 'katia', kind: 'crawler' }), false)
  assert.equal(canReach({ ...carl, contacts: ['ai'] }, { id: 'ai', kind: 'staff' }), false)
  assert.equal(canReach({ id: 'ai', kind: 'staff', contacts: [] }, { id: 'carl', kind: 'crawler' }), true)
  assert.equal(canReach(carl, { id: 'boss', kind: null }), false)
  assert.deepEqual(withContact(['donut'], 'mordecai'), ['donut', 'mordecai'])
  assert.deepEqual(withContact(undefined, 'carl'), ['carl'])
})

test('posts without a thread or speaker are ignored; the speaker is always a member', () => {
  assert.equal(readPost('x', 'u1', 1, undefined), null)
  assert.equal(readPost('x', 'u1', 1, { thread: 'g' }), null)
  assert.deepEqual(readPost('x', 'u1', 1, { thread: 'g', speaker: 'carl', members: ['donut', 'donut'] }).members, ['carl', 'donut'])
  assert.equal(readPost('x', 'u1', 1, { thread: 'g', speaker: 'carl', edited: 5 }).edited, 5)
})

test('threads list those my characters are in, newest first, with members from the latest post', () => {
  const posts = [
    post('1', 'dm-carl-donut', 'u1', 'carl', ['carl', 'donut'], 1),
    post('2', 'dm-donut-mordecai', 'u2', 'donut', ['donut', 'mordecai'], 5),
    post('3', 'grp', 'u2', 'donut', ['donut', 'mordecai'], 2, { event: 'start', name: 'Crew' }),
    post('4', 'grp', 'gm', 'mordecai', ['carl', 'donut', 'mordecai'], 3, { event: 'add', added: ['carl'] }),
    post('5', 'grp', 'u1', 'carl', ['carl', 'donut', 'mordecai'], 4),
  ]
  const threads = buildThreads(posts, ['carl'])
  assert.deepEqual(threads.map((thread) => thread.id), ['grp', 'dm-carl-donut'])
  assert.deepEqual(threads[0].members, ['carl', 'donut', 'mordecai'])
  assert.equal(threads[0].name, 'Crew')
  assert.equal(threads[0].group, true)
  assert.equal(threads[1].group, false)
  // The GM sees every thread; ones without a GM character are only looked in on and never unread.
  const gm = buildThreads(posts, ['mordecai'], true)
  assert.deepEqual(gm.map((thread) => [thread.id, thread.joined]), [['dm-donut-mordecai', true], ['grp', true], ['dm-carl-donut', false]])
  assert.equal(unreadCount(gm[2], 'gm', 0), 0)
})

test('unread counts skip my own posts, system lines and anything read', () => {
  const posts = [
    post('1', 'g', 'u2', 'donut', ['carl', 'donut'], 1, { event: 'start' }),
    post('2', 'g', 'u2', 'donut', ['carl', 'donut'], 2),
    post('3', 'g', 'u1', 'carl', ['carl', 'donut'], 3),
    post('4', 'g', 'u2', 'donut', ['carl', 'donut'], 4),
  ]
  const [thread] = buildThreads(posts, ['carl'])
  assert.equal(unreadCount(thread, 'u1', 0), 2)
  assert.equal(unreadCount(thread, 'u1', 2), 1)
  assert.equal(unreadCount(thread, 'u1', 4), 0)
})

test('titles use the group name, else the other members; search matches names', () => {
  const names = { carl: 'Carl', donut: 'Princess Donut', mordecai: 'Mordecai' }
  const nameOf = (id) => names[id] ?? ''
  assert.equal(threadTitle({ members: ['carl', 'donut', 'mordecai'], name: '' }, 'carl', nameOf), 'Princess Donut, Mordecai')
  assert.equal(threadTitle({ members: ['carl', 'donut'], name: 'Crew' }, 'carl', nameOf), 'Crew')
  assert.equal(threadTitle({ members: ['carl'], name: '' }, 'carl', nameOf), 'Carl')
  assert.equal(threadMatches({ members: ['carl', 'donut'], name: '' }, 'donut', nameOf), true)
  assert.equal(threadMatches({ members: ['carl', 'mordecai'], name: 'Crew' }, 'crew', nameOf), true)
  assert.equal(threadMatches({ members: ['carl', 'mordecai'], name: '' }, 'donut', nameOf), false)
  assert.equal(threadMatches({ members: ['carl'], name: '' }, '  ', nameOf), true)
  assert.deepEqual(addMembers(['donut', 'carl'], ['mordecai', 'carl']), ['carl', 'donut', 'mordecai'])
})

test('party chats are always there with the party as it is now; quest chats are a kind of their own', () => {
  assert.equal(threadKind('dm-a-b'), 'dm')
  assert.equal(threadKind('grp-x'), 'group')
  assert.equal(threadKind('party-players'), 'party')
  assert.equal(threadKind('quest-x'), 'quest')
  assert.equal(threadKind(questThreadId('q1')), 'quest')
  // A system line the GM posts as no one still counts.
  assert.equal(readPost('s', 'gm', 1, { thread: 'quest-x', speaker: '', event: 'start', members: ['carl'] }).speaker, '')
  assert.equal(readPost('s', 'gm', 1, { thread: 'quest-x', speaker: '', text: 'hi' }), null)
  const posts = [
    post('1', 'party-players', 'u1', 'carl', ['carl', 'donut'], 1),
    post('2', 'dm-carl-donut', 'u1', 'carl', ['carl', 'donut'], 5),
  ]
  const rosters = [
    { id: 'party-players', name: 'Royal Court', members: ['carl', 'donut', 'katia'] },
    { id: 'party-rivals', name: 'Rivals', members: ['hekla'] },
  ]
  const threads = withRosters(buildThreads(posts, [], true), rosters, ['katia'])
  assert.deepEqual(threads.map((thread) => [thread.id, thread.name, thread.members.length]), [['party-players', 'Royal Court', 3]])
  const gm = withRosters(buildThreads(posts, [], true), rosters, [], true)
  assert.deepEqual(gm.map((thread) => thread.id), ['party-players', 'party-rivals', 'dm-carl-donut'])
  assert.equal(gm[1].posts.length, 0)
})

test('a quest chat closes when its quest is completed, unless the GM says otherwise', () => {
  assert.equal(questChatOpen(undefined, 'accepted'), true)
  assert.equal(questChatOpen(undefined, undefined), true)
  assert.equal(questChatOpen(undefined, 'completed'), false)
  assert.equal(questChatOpen('closed', 'accepted'), false)
  assert.equal(questChatOpen('open', 'completed'), true)
})
