import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addMembers, buildThreads, directThreadId, readPost, threadTitle, unreadCount } from '../src/rules/messenger.ts'

const post = (id, thread, author, members, time, extra = {}) => readPost(id, author, time, { thread, members, text: id, ...extra })

test('a direct thread has one id for both people, with no dots', () => {
  assert.equal(directThreadId('b', 'a'), directThreadId('a', 'b'))
  assert.equal(directThreadId('a', 'b').includes('.'), false)
})

test('non-messenger messages are ignored and the author is always a member', () => {
  assert.equal(readPost('x', 'a', 1, undefined), null)
  assert.equal(readPost('x', 'a', 1, { text: 'no thread' }), null)
  assert.deepEqual(readPost('x', 'c', 1, { thread: 'g', members: ['b', 'a', 'b'] }).members, ['a', 'b', 'c'])
})

test('threads list only those I am in, newest first, with members from the latest post', () => {
  const posts = [
    post('1', 'dm-a-b', 'a', ['a', 'b'], 1),
    post('2', 'dm-b-c', 'b', ['b', 'c'], 5),
    post('3', 'grp', 'b', ['b', 'c'], 2, { event: 'start', name: 'Crew' }),
    post('4', 'grp', 'c', ['a', 'b', 'c'], 3, { event: 'add', added: ['a'] }),
    post('5', 'grp', 'a', ['a', 'b', 'c'], 4),
  ]
  const threads = buildThreads(posts, 'a')
  assert.deepEqual(threads.map((thread) => thread.id), ['grp', 'dm-a-b'])
  assert.deepEqual(threads[0].members, ['a', 'b', 'c'])
  assert.equal(threads[0].name, 'Crew')
  assert.equal(threads[0].group, true)
  assert.equal(threads[1].group, false)
  // The GM sees every thread; the ones they aren't in never count as unread.
  const gm = buildThreads(posts, 'gm', true)
  assert.deepEqual(gm.map((thread) => [thread.id, thread.joined]), [['dm-b-c', false], ['grp', false], ['dm-a-b', false]])
  assert.equal(unreadCount(gm[0], 'gm', 0), 0)
})

test('unread counts skip my own posts, system lines and anything read', () => {
  const posts = [
    post('1', 'g', 'b', ['a', 'b'], 1, { event: 'start' }),
    post('2', 'g', 'b', ['a', 'b'], 2),
    post('3', 'g', 'a', ['a', 'b'], 3),
    post('4', 'g', 'b', ['a', 'b'], 4),
  ]
  const [thread] = buildThreads(posts, 'a')
  assert.equal(unreadCount(thread, 'a', 0), 2)
  assert.equal(unreadCount(thread, 'a', 2), 1)
  assert.equal(unreadCount(thread, 'a', 4), 0)
})

test('titles use the group name, else the other members', () => {
  const names = { a: 'Ann', b: 'Bo', c: 'Cy' }
  const nameOf = (id) => names[id] ?? ''
  assert.equal(threadTitle({ members: ['a', 'b', 'c'], name: '' }, 'a', nameOf), 'Bo, Cy')
  assert.equal(threadTitle({ members: ['a', 'b'], name: 'Crew' }, 'a', nameOf), 'Crew')
  assert.equal(threadTitle({ members: ['a'], name: '' }, 'a', nameOf), 'Ann')
  assert.deepEqual(addMembers(['b', 'a'], ['c', 'a']), ['a', 'b', 'c'])
})
