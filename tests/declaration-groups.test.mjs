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

test('group answers list each answer with the unanswered attacks that allow it', async () => {
  const { groupAnswers } = await import('../src/rules/declaration-groups.ts')
  const answered = { combatantId: 'carl', response: { kind: 'tank', hit: true } }
  const declarations = [
    { id: 'a', round: 1, mobCombatantId: 'm', targets: [{ combatantId: 'carl' }] },
    { id: 'b', round: 1, mobCombatantId: 'm', targets: [{ combatantId: 'carl' }], area: true },
    { id: 'c', round: 1, mobCombatantId: 'm', targets: [answered] },
    { id: 'd', round: 1, mobCombatantId: 'm', targets: [{ combatantId: 'carl' }], damageRolled: true },
    { id: 'e', round: 1, mobCombatantId: 'm', targets: [{ combatantId: 'donut' }] },
  ]
  const answers = groupAnswers(declarations, 'carl', (entry, kind) => kind !== 'block' || !entry.area)
  // Blade Clap is once per Action: never an "all" answer.
  assert.deepEqual(answers, [
    { kind: 'evade', ids: ['a', 'b'] },
    { kind: 'block', ids: ['a'] },
    { kind: 'tank', ids: ['a', 'b'] },
  ])
  // Nothing left to answer: no buttons.
  assert.deepEqual(groupAnswers(declarations, 'katia'), [])
  // An answer no attack allows is left out.
  assert.deepEqual(groupAnswers(declarations, 'donut', (_entry, kind) => kind === 'tank').map((answer) => answer.kind), ['tank'])
})

test('declaration popouts: players for their own crawlers, the GM only when asked', async () => {
  const { shouldPopout } = await import('../src/rules/declaration-groups.ts')
  assert.equal(shouldPopout('owned', false, true, true), true)
  assert.equal(shouldPopout('owned', false, false, true), false)
  assert.equal(shouldPopout('owned', true, true, true), false)
  assert.equal(shouldPopout('all', true, true, true), true)
  assert.equal(shouldPopout('off', false, true, true), false)
  // Nothing left to do on the card: it stays put.
  assert.equal(shouldPopout('owned', false, true, false), false)
})

test('Catch and Taunt: not for a player on attacks against their own crawler', async () => {
  const { showsRedirect } = await import('../src/rules/declaration-groups.ts')
  assert.equal(showsRedirect(false, true), false)
  assert.equal(showsRedirect(false, false), true)
  assert.equal(showsRedirect(true, true), true)
})
