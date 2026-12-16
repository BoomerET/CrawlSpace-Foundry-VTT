import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actionsLeft, cardToJoin, targetKey } from '../src/rules/declaration-groups.ts'

const decl = (id, messageId, targets, extra = {}) => ({ id, messageId, round: 1, mobCombatantId: 'm', targets: targets.map((combatantId) => ({ combatantId })), ...extra })

test('a new attack joins the card aimed at the same crawlers this round', () => {
  const declarations = [decl('a', 'card1', ['carl']), decl('b', 'card2', ['donut'])]
  assert.equal(cardToJoin(declarations, 1, ['carl']), 'card1')
  assert.equal(cardToJoin(declarations, 1, ['donut']), 'card2')
  assert.equal(cardToJoin(declarations, 1, ['katia']), null)
})

test('only the exact same crawlers, in any order', () => {
  const declarations = [decl('a', 'card1', ['carl', 'donut'])]
  assert.equal(cardToJoin(declarations, 1, ['donut', 'carl']), 'card1')
  assert.equal(cardToJoin(declarations, 1, ['carl']), null)
  assert.equal(targetKey(['b', 'a', 'a']), 'a,b')
})

test('a card whose attacks are all resolved, or from an earlier round, takes no more', () => {
  assert.equal(cardToJoin([decl('a', 'card1', ['carl'], { damageRolled: true })], 1, ['carl']), null)
  assert.equal(cardToJoin([decl('a', 'card1', ['carl'], { round: 0 })], 1, ['carl']), null)
  // One attack still open keeps the card open.
  assert.equal(cardToJoin([decl('a', 'card1', ['carl'], { damageRolled: true }), decl('b', 'card1', ['carl'])], 1, ['carl']), 'card1')
})

test('a card that a Catch or Taunt changed is matched by its targets now', () => {
  const declarations = [decl('a', 'card1', ['carl']), decl('b', 'card1', ['donut'])]
  assert.equal(cardToJoin(declarations, 1, ['carl']), null)
})

test('the latest matching card wins', () => {
  assert.equal(cardToJoin([decl('a', 'card1', ['carl']), decl('b', 'card2', ['carl'])], 1, ['carl']), 'card2')
})

test('attacks a mob has left to declare', () => {
  assert.equal(actionsLeft(null, 0), 1)
  assert.equal(actionsLeft(null, 1), 0)
  assert.equal(actionsLeft(3, 1), 2)
  assert.equal(actionsLeft(3, 1, 1), 1)
  assert.equal(actionsLeft(1, 0, 2), 0)
})
