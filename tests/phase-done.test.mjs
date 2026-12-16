import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autoDone } from '../src/rules/phase-done.ts'

const decl = (mob, targets, extra = {}) => ({ round: 1, mobCombatantId: mob, targets: targets.map((combatantId) => (typeof combatantId === 'string' ? { combatantId } : combatantId)), ...extra })

test('a mob is done declaring once it has declared its Action', () => {
  assert.equal(autoDone('mobDeclaration', 'm1', [], 1), false)
  assert.equal(autoDone('mobDeclaration', 'm1', [decl('m1', ['c1'])], 1), true)
  assert.equal(autoDone('mobDeclaration', 'm2', [decl('m1', ['c1'])], 1), false)
})

test('bosses and Elites stay open until every Action is declared', () => {
  const one = [decl('boss', ['c1'])]
  assert.equal(autoDone('mobDeclaration', 'boss', one, 1, 3), false)
  const three = [decl('boss', ['c1']), decl('boss', ['c2']), decl('boss', ['c3'])]
  assert.equal(autoDone('mobDeclaration', 'boss', three, 1, 3), true)
})

test('a crawler is done reacting once every attack on it is answered', () => {
  const open = [decl('m1', [{ combatantId: 'c1', response: { kind: 'evade' } }]), decl('m2', ['c1'])]
  assert.equal(autoDone('crawlerReaction', 'c1', open, 1), false)
  const answered = [decl('m1', [{ combatantId: 'c1', response: { kind: 'evade' } }]), decl('m2', [{ combatantId: 'c1', response: { kind: 'tank' } }])]
  assert.equal(autoDone('crawlerReaction', 'c1', answered, 1), true)
  // Nobody attacked it: the player marks it themselves.
  assert.equal(autoDone('crawlerReaction', 'c2', answered, 1), false)
})

test('a mob is done resolving once all its Actions are declared and their damage rolled', () => {
  assert.equal(autoDone('mobResolution', 'm1', [decl('m1', ['c1'])], 1), false)
  assert.equal(autoDone('mobResolution', 'm1', [decl('m1', ['c1'], { damageRolled: true })], 1), true)
  const boss = [decl('boss', ['c1'], { damageRolled: true }), decl('boss', ['c2'], { damageRolled: true })]
  assert.equal(autoDone('mobResolution', 'boss', boss, 1, 3), false)
  assert.equal(autoDone('mobResolution', 'boss', [...boss, decl('boss', ['c3'], { damageRolled: true })], 1, 3), true)
})

test('only this round counts; Action and Clean Up phases are never automatic', () => {
  assert.equal(autoDone('mobDeclaration', 'm1', [{ ...decl('m1', ['c1']), round: 0 }], 1), false)
  assert.equal(autoDone('crawlerAction', 'c1', [decl('m1', [{ combatantId: 'c1', response: {} }])], 1), false)
})

test('an attack every target avoided is resolved without a damage roll', () => {
  const evaded = [decl('m1', [{ combatantId: 'c1', response: { kind: 'evade', hit: false } }, { combatantId: 'c2', response: { kind: 'evade', hit: false } }])]
  assert.equal(autoDone('mobResolution', 'm1', evaded, 1), true)
  // One target still hit (or not answered yet): its damage has to be rolled.
  const oneHit = [decl('m1', [{ combatantId: 'c1', response: { kind: 'evade', hit: false } }, { combatantId: 'c2', response: { kind: 'tank', hit: true } }])]
  assert.equal(autoDone('mobResolution', 'm1', oneHit, 1), false)
  assert.equal(autoDone('mobResolution', 'm1', [decl('m1', [{ combatantId: 'c1', response: { kind: 'evade', hit: false } }, 'c2'])], 1), false)
})

test('a mob that spent Actions moving has that many fewer to declare', () => {
  const declared = [{ round: 1, mobCombatantId: 'boss', targets: [{ combatantId: 'c1' }] }]
  // 3 Actions, 1 spent moving: 2 to declare, 1 declared.
  assert.equal(autoDone('mobDeclaration', 'boss', declared, 1, 3, 1), false)
  assert.equal(autoDone('mobDeclaration', 'boss', declared, 1, 3, 2), true)
  // A normal mob that moved with its one Action has nothing to declare or resolve.
  assert.equal(autoDone('mobDeclaration', 'goblin', [], 1, null, 1), true)
  assert.equal(autoDone('mobResolution', 'goblin', [], 1, null, 1), true)
})
