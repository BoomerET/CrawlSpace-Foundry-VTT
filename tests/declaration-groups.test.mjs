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

test('Catch and Taunt: a player sees them while they own a crawler the attack does not target', async () => {
  const { showsRedirect } = await import('../src/rules/declaration-groups.ts')
  assert.equal(showsRedirect(false, ['jesse'], ['jesse']), false)
  assert.equal(showsRedirect(false, ['jesse', 'jimmy'], ['jesse']), true)
  assert.equal(showsRedirect(false, ['jesse', 'jimmy'], ['jesse', 'jimmy']), false)
  assert.equal(showsRedirect(false, [], ['jesse']), false)
  assert.equal(showsRedirect(true, [], ['jesse']), true)
})

test('one Roll damage button, once every attack still needing damage is answered', async () => {
  const { cardDamageReady } = await import('../src/rules/declaration-groups.ts')
  const answered = (hit) => ({ combatantId: 'carl', response: { hit } })
  const card = (...targets) => targets.map((target, index) => ({ id: String(index), round: 1, mobCombatantId: 'm', targets: [target] }))
  assert.equal(cardDamageReady(card(answered(true), { combatantId: 'carl' })), false)
  assert.equal(cardDamageReady(card(answered(true), answered(false))), true)
  // Everything avoided, or already rolled: nothing to roll.
  assert.equal(cardDamageReady(card(answered(false), answered(false))), false)
  assert.equal(cardDamageReady([{ id: 'a', round: 1, mobCombatantId: 'm', damageRolled: true, targets: [answered(true)] }]), false)
})

test('the card\'s damage a selected actor takes: the attacks rolled against it, else all', async () => {
  const { damagesFor } = await import('../src/rules/declaration-groups.ts')
  const damages = [{ id: 'a', targets: ['jesse'] }, { id: 'b', targets: ['jimmy'] }, { id: 'c', targets: ['jesse', 'jimmy'] }]
  assert.deepEqual(damagesFor('jesse', damages).map((d) => d.id), ['a', 'c'])
  assert.deepEqual(damagesFor('katia', damages).map((d) => d.id), ['a', 'b', 'c'])
})

test('pop-outs: players for their own crawlers, the GM only with their own setting on', async () => {
  const { shouldPopout } = await import('../src/rules/declaration-groups.ts')
  assert.equal(shouldPopout(true, false, false, true, true), true)
  assert.equal(shouldPopout(true, false, false, false, true), false)
  assert.equal(shouldPopout(false, false, false, true, true), false)
  assert.equal(shouldPopout(true, false, true, true, true), false)
  assert.equal(shouldPopout(true, true, true, false, true), true)
  assert.equal(shouldPopout(true, true, true, true, false), false)
})

test('a roll\'s dice for a tooltip', async () => {
  const { rollTooltip } = await import('../src/rules/roll-tooltip.ts')
  assert.equal(rollTooltip({ formula: '1d20 + 3', total: 10, dice: [{ faces: 20, results: [{ result: 7, active: true }] }] }), '1d20 + 3 (d20: 7) = 10')
  assert.equal(rollTooltip({ formula: '2d20kh + 3', total: 18, dice: [{ faces: 20, results: [{ result: 15, active: true }, { result: 4, active: false, discarded: true }] }] }), '2d20kh + 3 (d20: 15, ~4~) = 18')
  assert.equal(rollTooltip(null), '')
})

test('End Turn marks the player\'s selected combatant, else their character, else all theirs', async () => {
  const { endTurnTargets } = await import('../src/rules/phase-done.ts')
  const active = ['jesse', 'jimmy', 'donut']
  assert.deepEqual(endTurnTargets(active, [], ['jesse', 'jimmy'], ['jimmy']), ['jimmy'])
  assert.deepEqual(endTurnTargets(active, [], ['jesse', 'jimmy'], [], ['jesse']), ['jesse'])
  assert.deepEqual(endTurnTargets(active, ['jesse'], ['jesse', 'jimmy']), ['jimmy'])
  assert.deepEqual(endTurnTargets(active, [], ['katia']), [])
})
