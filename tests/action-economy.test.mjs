import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  actionPips,
  actionTotal,
  baseActions,
  classify,
  combineLimits,
  movementPattern,
  movesUsed,
  reach,
  recordUse,
  remaining,
  settleSteps,
  usesMobMovement,
  useCountsAsAction,
} from '../src/rules/action-economy.ts'

const crawler = (extra = {}) => ({ base: 2, used: [], step: 10, move: 20, actionPhase: true, ...extra })
const shape = (pattern) => pattern.segments.map((segment) => `${segment.kind}:${segment.start}-${segment.end}${segment.pending ? '' : '*'}`)

test('two Actions, none used, in the Action Phase: Step, Move, Step, Move, then red', () => {
  const pattern = movementPattern(crawler())
  assert.deepEqual(shape(pattern), ['step:0-10', 'move:10-30', 'step:30-40', 'move:40-60'])
  assert.equal(reach(pattern), 60)
  assert.equal(classify(pattern, 5), 'step')
  assert.equal(classify(pattern, 10), 'step')
  assert.equal(classify(pattern, 15), 'move')
  assert.equal(classify(pattern, 35), 'step')
  assert.equal(classify(pattern, 60), 'move')
  assert.equal(classify(pattern, 65), 'over')
})

test('extra Actions add more Step and Move pairs', () => {
  assert.equal(reach(movementPattern(crawler({ base: 3 }))), 90)
  assert.equal(reach(movementPattern(crawler({ adjust: 1 }))), 90)
})

test('Carl Evades in the Reaction Phase: his Step is yellow, anything past it red', () => {
  const used = recordUse([], { kind: 'interrupt', key: 'evade', phase: 'crawlerReaction' })
  const pattern = movementPattern(crawler({ used, actionPhase: false }))
  assert.deepEqual(shape(pattern), ['step:0-10*'])
  assert.equal(classify(pattern, 10), 'step')
  assert.equal(classify(pattern, 15), 'over')
  assert.equal(movesUsed(pattern, 15), 0)
})

test('Carl on his turn after the Evade Step: Step 10 yellow, Move 20 green, then red', () => {
  const used = [{ kind: 'interrupt', key: 'evade' }]
  const pattern = movementPattern(crawler({ used }))
  assert.deepEqual(shape(pattern), ['step:0-10*', 'step:10-20', 'move:20-40'])
  // He already walked his 10 ft Evade Step this round.
  assert.equal(classify(pattern, 20), 'step')
  assert.equal(classify(pattern, 40), 'move')
  assert.equal(classify(pattern, 45), 'over')
  assert.deepEqual(remaining(pattern, 10), { step: 10, move: 20, over: 0 })
  assert.equal(movesUsed(pattern, 20), 0)
  assert.equal(movesUsed(pattern, 25), 1)
})

test('no Actions left: the two Steps that came with them', () => {
  const used = [{ kind: 'action' }, { kind: 'action' }]
  const pattern = movementPattern(crawler({ used }))
  assert.deepEqual(shape(pattern), ['step:0-10*', 'step:10-20*'])
  assert.equal(classify(pattern, 25), 'over')
})

test('a move within the Step uses no Action; going past it uses one Move Action', () => {
  const pattern = movementPattern(crawler())
  assert.equal(movesUsed(pattern, 10), 0)
  assert.equal(movesUsed(pattern, 15), 1)
  assert.equal(movesUsed(pattern, 35), 1)
  assert.equal(movesUsed(pattern, 45), 2)
})

test('Stepping first then attacking: the attack Step is the one walked, the other Action still offers Step and Move', () => {
  const used = recordUse([], { kind: 'action', label: 'Attack' })
  const pattern = movementPattern(crawler({ used }))
  assert.deepEqual(remaining(pattern, 10), { step: 10, move: 20, over: 0 })
})

test('a recorded Move Action keeps its Step and Move in place', () => {
  const before = movementPattern(crawler())
  const used = recordUse([], { kind: 'move' })
  const after = movementPattern(crawler({ used }))
  assert.equal(reach(after), reach(before))
  assert.equal(movesUsed(after, 35), 0)
})

test('Evade and Shield Block count once a round; Blade Clap each use', () => {
  let used = recordUse([], { kind: 'interrupt', key: 'evade' })
  assert.equal(recordUse(used, { kind: 'interrupt', key: 'evade' }), null)
  used = recordUse(used, { kind: 'interrupt', key: 'block' })
  assert.equal(recordUse(used, { kind: 'interrupt', key: 'block' }), null)
  used = recordUse(used, { kind: 'interrupt', label: 'Blade Clap' })
  used = recordUse(used, { kind: 'interrupt', label: 'Blade Clap' })
  assert.equal(used.length, 4)
})

test('Stiff Legs: no Steps', () => {
  const pattern = movementPattern(crawler({ limits: combineLimits(['stiff-legs']) }))
  assert.deepEqual(shape(pattern), ['move:0-20', 'move:20-40'])
  assert.equal(classify(pattern, 5), 'move')
})

test('Held and Terrified: no Step and no Move', () => {
  for (const id of ['held', 'terrified']) {
    const pattern = movementPattern(crawler({ limits: combineLimits([id]) }))
    assert.equal(reach(pattern), 0)
    assert.equal(classify(pattern, 5), 'over')
  }
})

test('Staggered: the next Action has no Step and cannot be a Move', () => {
  const limits = combineLimits(['staggered'])
  assert.deepEqual(shape(movementPattern(crawler({ limits }))), ['step:0-10', 'move:10-30'])
  // The Action taken while Staggered keeps no Step after the condition ends.
  const used = recordUse([], { kind: 'action' }, limits)
  assert.equal(used[0].noStep, true)
  assert.deepEqual(shape(movementPattern(crawler({ used }))), ['step:0-10', 'move:10-30'])
  assert.deepEqual(combineLimits(['sepsis']).noStepNextAction, true)
})

test('Paralyzed: no Actions; Shocked: one fewer', () => {
  assert.equal(movementPattern(crawler({ limits: combineLimits(['paralyzed']) })).total, 0)
  assert.equal(reach(movementPattern(crawler({ limits: combineLimits(['paralyzed']) }))), 0)
  assert.equal(movementPattern(crawler({ limits: combineLimits(['shocked']) })).total, 1)
  // The GM can still give a Paralyzed crawler an Action.
  assert.equal(actionTotal(2, combineLimits(['paralyzed']), 1), 1)
})

test('Take Down (prone): the first Step is spent standing up', () => {
  const pattern = movementPattern(crawler({ limits: combineLimits(['take-down']) }))
  assert.equal(pattern.standing, true)
  assert.deepEqual(shape(pattern), ['move:0-20', 'step:20-30', 'move:30-50'])
})

test('Step and Move buffs and debuffs change the distances (Fatigued halves Move)', () => {
  assert.equal(reach(movementPattern(crawler({ step: 15, move: 10 }))), 50)
})

test('effect rules: actions and movement', () => {
  const limits = combineLimits([], { actions: 1, movement: ['noMove', 'bogus'] })
  assert.equal(limits.actionDelta, 1)
  assert.equal(limits.noMove, true)
  assert.equal(reach(movementPattern(crawler({ limits }))), 30)
})

test('mobs: their Actions plus one free Step and Move a round, in any phase', () => {
  const pattern = movementPattern({ base: 1, used: [{ kind: 'action' }], step: 10, move: 25, actionPhase: false, freeMovement: true })
  assert.deepEqual(shape(pattern), ['step:0-10*', 'move:10-35*'])
  assert.equal(movesUsed(pattern, 30), 0)
  assert.equal(classify(pattern, 40), 'over')
})

test('base actions by kind', () => {
  assert.equal(baseActions({ type: 'crawler' }), 2)
  assert.equal(baseActions({ type: 'companion', followerActions: 2 }), 2)
  assert.equal(baseActions({ type: 'companion', followerActions: 1 }), 1)
  assert.equal(baseActions({ type: 'mob', mobActions: 4 }), 4)
  assert.equal(baseActions({ type: 'mob', mobActions: null }), 1)
  assert.equal(usesMobMovement('mob'), true)
  assert.equal(usesMobMovement('minion'), true)
  assert.equal(usesMobMovement('crawler'), false)
})

test('pips: used, Interrupts, Moves, free, and over the total', () => {
  const pips = actionPips([{ kind: 'interrupt' }, { kind: 'move' }, { kind: 'action' }], 2)
  assert.deepEqual(pips.map((pip) => `${pip.state}${pip.over ? '!' : ''}`), ['interrupt', 'move', 'used!'])
  assert.deepEqual(actionPips([], 2).map((pip) => pip.state), ['free', 'free'])
})

test('an Interrupt Step not walked in its phase is lost when the phase ends', () => {
  const used = [{ kind: 'interrupt', key: 'evade', phase: 'crawlerReaction' }]
  const reaction = movementPattern(crawler({ used, actionPhase: false }))
  const settled = settleSteps(used, reaction, 0, 'crawlerReaction')
  assert.equal(settled[0].stepKept, 0)
  // On his turn only the remaining Action's Step and Move are left.
  const action = movementPattern(crawler({ used: settled }))
  assert.deepEqual(shape(action), ['step:0-10', 'move:10-30'])
})

test('a walked Interrupt Step is kept; half walked keeps half', () => {
  const used = [{ kind: 'interrupt', key: 'evade', phase: 'crawlerReaction' }]
  const reaction = movementPattern(crawler({ used, actionPhase: false }))
  assert.equal(settleSteps(used, reaction, 10, 'crawlerReaction')[0].stepKept, 10)
  const half = settleSteps(used, reaction, 5, 'crawlerReaction')
  assert.equal(half[0].stepKept, 5)
  const action = movementPattern(crawler({ used: half }))
  assert.deepEqual(shape(action), ['step:0-5*', 'step:5-15', 'move:15-35'])
  // The 5 ft already walked sits in the kept part: a full Step and Move are still left.
  assert.deepEqual(remaining(action, 5), { step: 10, move: 20, over: 0 })
})

test('settling only touches Actions taken in the phase that ended, once', () => {
  const used = [{ kind: 'interrupt', phase: 'mobDeclaration' }, { kind: 'interrupt', phase: 'crawlerReaction' }]
  const pattern = movementPattern(crawler({ used, actionPhase: false }))
  const settled = settleSteps(used, pattern, 0, 'crawlerReaction')
  assert.equal(settled[0].stepKept, undefined)
  assert.equal(settled[1].stepKept, 0)
  assert.equal(settleSteps(settled, pattern, 0, 'crawlerReaction'), null)
})

test("Reaction Phase before any Interrupt: the next Action's Step is yellow, beyond it red (Move isn't an Interrupt)", () => {
  const pattern = movementPattern(crawler({ actionPhase: false, nextStep: true }))
  assert.deepEqual(shape(pattern), ['step:0-10'])
  assert.equal(classify(pattern, 10), 'step')
  assert.equal(classify(pattern, 15), 'over')
  assert.equal(movesUsed(pattern, 10), 0)
  // No Actions left, or Staggered: nothing to Step with.
  assert.equal(reach(movementPattern(crawler({ actionPhase: false, nextStep: true, used: [{ kind: 'action' }, { kind: 'action', noStep: true }] }))), 10)
  assert.equal(reach(movementPattern(crawler({ actionPhase: false, nextStep: true, limits: combineLimits(['staggered']) }))), 0)
})

test('mobs: moving past the free Step and Move spends an Action not yet declared', () => {
  const mob = (used) => movementPattern({ base: 2, used, step: 10, move: 25, actionPhase: false, freeMovement: true })
  // Nothing declared: free Step 10 + Move 25, then a Step and Move for each of its 2 Actions.
  const fresh = mob([])
  assert.deepEqual(shape(fresh), ['step:0-10*', 'move:10-35*', 'step:35-45', 'move:45-70', 'step:70-80', 'move:80-105'])
  assert.equal(movesUsed(fresh, 35), 0)
  // Inside the next Step: still free.
  assert.equal(movesUsed(fresh, 45), 0)
  assert.equal(movesUsed(fresh, 50), 1)
  assert.equal(movesUsed(fresh, 90), 2)
  // One attack declared, one Action spent moving: the free movement, then that Move Action's, and nothing more.
  const spent = mob([{ kind: 'action' }, { kind: 'move' }])
  assert.deepEqual(shape(spent), ['step:0-10*', 'move:10-35*', 'step:35-45*', 'move:45-70*'])
  assert.equal(movesUsed(spent, 70), 0)
  assert.equal(classify(spent, 75), 'over')
  // All its Actions declared: only the free movement.
  assert.deepEqual(shape(mob([{ kind: 'action' }, { kind: 'action' }])), ['step:0-10*', 'move:10-35*'])
})

test('which items used count as an Action', () => {
  assert.equal(useCountsAsAction({ type: 'spell' }), true)
  assert.equal(useCountsAsAction({ type: 'skill', checkType: 'Unopposed' }), true)
  assert.equal(useCountsAsAction({ type: 'skill', checkType: 'Passive' }), false)
  assert.equal(useCountsAsAction({ type: 'consumable' }), true)
  // Bombs count through their attack; tomes and table upgrades aren't combat Actions.
  assert.equal(useCountsAsAction({ type: 'consumable', explosive: true }), false)
  assert.equal(useCountsAsAction({ type: 'consumable', tome: true }), false)
  assert.equal(useCountsAsAction({ type: 'consumable', upgrade: true }), false)
  assert.equal(useCountsAsAction({ type: 'weapon' }), false)
  assert.equal(useCountsAsAction({ type: 'equipment' }), false)
})

test('the same Action twice counts twice', () => {
  const once = recordUse([], { kind: 'action', label: 'Club' })
  const twice = recordUse(once, { kind: 'action', label: 'Club' })
  assert.equal(twice.length, 2)
})
