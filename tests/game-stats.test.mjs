import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDelta,
  attackRollOutcome,
  checkOutcome,
  crawlerHealthDelta,
  deepestFloor,
  emptyDelta,
  encounterCredit,
  followerHealthDelta,
  goldDelta,
  killingBlowCredit,
  rerollDelta,
  rollDelta,
  statsDiff,
  statsSummary,
  statsUpdate,
  tierOf,
  tracksStats,
  useRows,
} from '../src/rules/game-stats.ts'
import { undoPlan } from '../src/rules/undo-plan.ts'

const ROOT = 'flags.crawlspace.stats'

/** Apply an update of dot paths to a plain object, as Foundry would. */
function apply(doc, update) {
  const copy = structuredClone(doc)
  for (const [path, value] of Object.entries(update)) {
    const keys = path.split('.')
    let node = copy
    for (const key of keys.slice(0, -1)) node = node[key] ??= {}
    node[keys.at(-1)] = value
  }
  return copy
}

test('crawlers, pets, mounts and minions keep stats; mobs and NPCs do not', () => {
  assert.equal(tracksStats('crawler'), true)
  assert.equal(tracksStats('companion'), true)
  assert.equal(tracksStats('minion'), true)
  assert.equal(tracksStats('mob'), false)
  assert.equal(tracksStats('npc'), false)
})

test('every crawler in a fight gets every mob that died in it; killing blows only go to the killer', () => {
  // Four mobs die, one lives; Carl, Donut and Donut's pet Mongo fought.
  const entries = [
    { side: 'crawler', uuid: 'Actor.carl', type: 'crawler', dead: false },
    { side: 'crawler', uuid: 'Actor.donut', type: 'crawler', dead: false },
    { side: 'crawler', uuid: 'Actor.mongo', type: 'companion', dead: false },
    ...[1, 2, 3, 4].map((n) => ({ side: 'mob', uuid: `Actor.goblin${n}`, type: 'mob', dead: true })),
    { side: 'mob', uuid: 'Actor.rat', type: 'mob', dead: false },
  ]
  const credit = encounterCredit(entries)
  assert.deepEqual(credit['Actor.carl'], { encounters: 1, 'kills.mobs': 4 })
  assert.deepEqual(credit['Actor.donut'], { encounters: 1, 'kills.mobs': 4 })
  assert.deepEqual(credit['Actor.mongo'], { encounters: 1, 'kills.mobs': 4 })
  assert.equal(credit['Actor.goblin1'], undefined)
  // Carl killed three, Mongo one: killing blows are one each, to the killer (Mongo's also to Donut, its crawler).
  assert.deepEqual(killingBlowCredit('Actor.carl', { uuid: 'Actor.carl', type: 'crawler' }), ['Actor.carl'])
  assert.deepEqual(killingBlowCredit('Actor.donut', { uuid: 'Actor.mongo', type: 'companion' }), ['Actor.donut', 'Actor.mongo'])
  assert.deepEqual(killingBlowCredit(null, { uuid: 'Actor.mob', type: 'mob' }), [])
})

test('an encounter counts each actor once, and a fight with no deaths still counts as an encounter', () => {
  const credit = encounterCredit([
    { side: 'crawler', uuid: 'Actor.carl', type: 'crawler', dead: false },
    { side: 'crawler', uuid: 'Actor.carl', type: 'crawler', dead: false },
    { side: 'crawler', uuid: 'Actor.npc', type: 'npc', dead: false },
    { side: 'mob', uuid: 'Actor.rat', type: 'mob', dead: false },
  ])
  assert.deepEqual(credit, { 'Actor.carl': { encounters: 1 } })
})

test('the Undo of a killing blow takes the count back and leaves counts made since alone', () => {
  const before = { uuid: 'Actor.carl', data: { _id: 'carl', system: { health: { value: 100 } }, flags: { crawlspace: { stats: { kills: { blows: 2 }, damage: { dealt: 5 } } } } }, combatants: [] }
  const killed = apply(before.data, statsUpdate(before.data.flags.crawlspace.stats, { 'kills.blows': 1, 'damage.dealt': 3 }))
  const [plan] = undoPlan([before], [{ ...before, data: killed }])
  assert.deepEqual(plan.stats, { 'kills.blows': -1, 'damage.dealt': -3 })
  // The stats are taken back as counts, not old values: nothing in the absolute revert.
  assert.deepEqual(plan.actor, {})
  // Another kill lands before the Undo is pressed: it stays.
  const later = apply(killed, statsUpdate(killed.flags.crawlspace.stats, { 'kills.blows': 1 }))
  const undone = apply(later, statsUpdate(later.flags.crawlspace.stats, plan.stats))
  assert.deepEqual(undone.flags.crawlspace.stats, { kills: { blows: 3 }, damage: { dealt: 5 } })
})

test('stats that first appear during an action are undone without deleting the flag', () => {
  const before = { uuid: 'Actor.carl', data: { _id: 'carl', flags: {} }, combatants: [] }
  const after = apply(before.data, statsUpdate(undefined, { 'kills.blows': 1 }))
  const [plan] = undoPlan([before], [{ ...before, data: after }])
  assert.deepEqual(plan.actor, {})
  assert.deepEqual(plan.stats, { 'kills.blows': -1 })
  assert.deepEqual(statsUpdate(after.flags.crawlspace.stats, plan.stats), { [`${ROOT}.kills.blows`]: 0 })
})

test('flags the action added beside its first stats are deleted one by one, keeping the stats count', () => {
  const before = { uuid: 'Actor.carl', data: { _id: 'carl', flags: {} }, combatants: [] }
  const after = apply(apply(before.data, statsUpdate(undefined, { 'damage.taken': 2 })), { 'flags.crawlspace.lastBlow': 'Actor.mob' })
  const [plan] = undoPlan([before], [{ ...before, data: after }])
  assert.deepEqual(plan.actor, { 'flags.crawlspace.-=lastBlow': null })
  assert.deepEqual(plan.stats, { 'damage.taken': -2 })
})

test('an action that changes no stats has no stats undo', () => {
  const data = { _id: 'carl', system: { health: { value: 100 } }, flags: { crawlspace: { stats: { encounters: 1 } } } }
  const [plan] = undoPlan([{ uuid: 'a', data, combatants: [] }], [{ uuid: 'a', data: apply(data, { 'system.health.value': 90 }), combatants: [] }])
  assert.equal(plan.stats, undefined)
  assert.deepEqual(plan.actor, { 'system.health.value': 100 })
})

test('deltas add up, cancel out, and never take a count below 0', () => {
  assert.deepEqual(addDelta({ a: 1, 'b.c': 2 }, { a: -1, 'b.c': 3, d: 1 }), { 'b.c': 5, d: 1 })
  assert.equal(emptyDelta({ a: 0 }), true)
  assert.equal(emptyDelta({ a: 1 }), false)
  assert.deepEqual(statsUpdate({ kills: { blows: 1 } }, { 'kills.blows': -3, potions: 2.9 }), { [`${ROOT}.kills.blows`]: 0, [`${ROOT}.potions`]: 2 })
  assert.deepEqual(statsUpdate({ names: { a: 'Fireball' } }, { 'uses.a': 1 }, { 'names.a': 'Fireball' }), { [`${ROOT}.uses.a`]: 1 })
  // A delta saved on a chat card comes back nested; it applies the same.
  assert.deepEqual(statsUpdate({ kills: { blows: 2 } }, { kills: { blows: -1 }, damage: { dealt: -4 } }), { [`${ROOT}.kills.blows`]: 1, [`${ROOT}.damage.dealt`]: 0 })
  assert.deepEqual(statsDiff({ a: 1, names: { x: 'X' } }, { a: 3, b: { c: 1 }, names: { x: 'Y' } }), { a: 2, 'b.c': 1 })
})

test('outcomes count by the system’s tiers', () => {
  assert.equal(tierOf('Crit miss'), 'critFail')
  assert.equal(tierOf('Major miss'), 'majorFail')
  assert.equal(tierOf('Amazing hit'), 'amazing')
  assert.equal(tierOf('Critical hit'), 'crit')
  assert.equal(tierOf('Near miss'), null)
  assert.deepEqual(rollDelta('checks', 'Amazing hit'), { 'checks.amazing': 1 })
  assert.deepEqual(rollDelta('checks', null), {})
})

test('a check is graded by its own result, else a natural 1, else its worst opposed target', () => {
  assert.equal(checkOutcome({ outcome: 'Hit', natural: 1 }), 'Hit')
  assert.equal(checkOutcome({ outcome: null, natural: 1, grades: ['Hit'] }), 'Crit miss')
  assert.equal(checkOutcome({ outcome: null, natural: 12, grades: ['Amazing hit', 'Miss'] }), 'Miss')
  assert.equal(checkOutcome({ outcome: null, natural: 12, grades: [] }), null)
})

test('an attack counts once: a natural 1 or 20, else its best result among its targets', () => {
  assert.equal(attackRollOutcome({ natural: 20, outcomes: ['Miss'] }), 'Critical hit')
  assert.equal(attackRollOutcome({ natural: 1, outcomes: ['Hit'] }), 'Crit miss')
  assert.equal(attackRollOutcome({ natural: 15, outcomes: ['Miss', 'Amazing hit', 'Hit'] }), 'Amazing hit')
  // A PvP target still waiting for its Evade has no grade yet.
  assert.equal(attackRollOutcome({ natural: 15, outcomes: ['Awaiting Evade (17)'] }), null)
})

test('an AI Favor reroll counts the final result once, not both', () => {
  const first = rollDelta('attacks', 'Miss')
  const reroll = rerollDelta('attacks', 'Miss', 'Amazing hit')
  assert.deepEqual(addDelta(first, reroll), { 'attacks.amazing': 1 })
  assert.deepEqual(rerollDelta('checks', 'Hit', 'Hit'), {})
  assert.deepEqual(addDelta(rollDelta('checks', null), rerollDelta('checks', null, 'Hit')), { 'checks.success': 1 })
})

test('Dying, deaths, gold gained and the deepest floor', () => {
  assert.deepEqual(crawlerHealthDelta(40, 10), { downed: 1 })
  assert.deepEqual(crawlerHealthDelta(40, 0), { deaths: 1 })
  assert.deepEqual(crawlerHealthDelta(10, 0), { deaths: 1 })
  assert.deepEqual(crawlerHealthDelta(10, 10), {})
  assert.deepEqual(crawlerHealthDelta(0, 30), {})
  assert.deepEqual(followerHealthDelta(2, 1, 3), { deaths: 1 })
  assert.deepEqual(followerHealthDelta(2, 1, 2), {})
  assert.deepEqual(goldDelta(10, 25), { gold: 15 })
  assert.deepEqual(goldDelta(25, 10), {})
  assert.equal(deepestFloor({ deepestFloor: 3 }, 2), 3)
  assert.equal(deepestFloor(undefined, 4), 4)
})

test('uses are kept by item id, so a rename keeps the count; gone items keep their last name', () => {
  const stats = { uses: { a1: 3, b2: 5, c3: 1, z: 0 }, names: { a1: 'Old Name', b2: 'Fireball', c3: 'Gone Skill' }, types: { a1: 'skill', b2: 'spell', c3: 'skill' } }
  const rows = useRows(stats, [{ id: 'a1', name: 'New Name', type: 'skill' }, { id: 'b2', name: 'Fireball', type: 'spell' }])
  assert.deepEqual(rows.map((row) => [row.name, row.count, row.owned]), [['Fireball', 5, true], ['New Name', 3, true], ['Gone Skill', 1, false]])
})

test('the macro summary fills every count in', () => {
  const summary = statsSummary({ kills: { blows: 2 }, checks: { crit: 1 }, answers: { evade: 4 } }, [], 6)
  assert.equal(summary.kills.blows, 2)
  assert.equal(summary.kills.mobs, 0)
  assert.equal(summary.checks.crit, 1)
  assert.equal(summary.attacks.fail, 0)
  assert.equal(summary.answers.evade, 4)
  assert.equal(summary.answers.intervene, 0)
  assert.equal(summary.deepestFloor, 6)
})
