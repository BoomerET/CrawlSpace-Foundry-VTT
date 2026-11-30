import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addTodo, cleanTodos, hasTodo, openTodos, removeTodo, toggleTodo } from '../src/rules/todo.ts'

test('the GM adds, ticks off and removes To Do entries; blank ones are ignored', () => {
  let list = addTodo([], { id: 'a', text: '  Make the Goblin race  ' }, 5)
  list = addTodo(list, { id: 'b', text: '   ' })
  assert.deepEqual(list, [{ id: 'a', text: 'Make the Goblin race', done: false, created: 5 }])
  list = addTodo(list, { id: 'c', text: 'Prep floor 3' }, 6)
  list = toggleTodo(list, 'a')
  assert.deepEqual(openTodos(list).map((entry) => entry.id), ['c'])
  assert.deepEqual(removeTodo(list, 'c').map((entry) => entry.id), ['a'])
})

test('one race task per mob, and stored lists are cleaned', () => {
  const list = addTodo([], { id: 'r', text: 'Race for City Elf', kind: 'race', data: { key: 'Scene.x.Token.y.Actor.z' } })
  assert.equal(hasTodo(list, 'race', 'Scene.x.Token.y.Actor.z'), true)
  assert.equal(hasTodo(toggleTodo(list, 'r'), 'race', 'Scene.x.Token.y.Actor.z'), false)
  assert.deepEqual(cleanTodos([null, { id: '', text: 'x' }, { id: 'k', text: ' Keep ' }, 'junk']), [{ id: 'k', text: 'Keep', done: false, created: 0 }])
  assert.deepEqual(cleanTodos(undefined), [])
})
