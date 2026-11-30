import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectionUndo, pendingUndo, revertUpdate, undoPlan } from '../src/rules/undo-plan.ts'
import { statusesAfterHealth, syncDead, syncDying } from '../src/rules/defeat.ts'
import { healingFormulaAtRank, migrateHealingBlock } from '../src/rules/healing-block.ts'

/* Undo */

const mob = (overrides = {}) => ({
  _id: 'mob1',
  name: 'Goblin',
  system: { slotsLost: 1, health: { perSlot: 3 } },
  flags: { crawlspace: {} },
  effects: [{ _id: 'burn', name: 'Burned', statuses: ['burned'], system: { stacks: 2, durationText: 'until damaged' } }],
  items: [{ _id: 'spell', name: 'Magic Missile', system: { killingBlowStacks: 0 }, effects: [] }],
  _stats: { modifiedTime: 1 },
  ...overrides,
})

test('the undo puts back changed values and drops values the action added', () => {
  const update = revertUpdate({ system: { slotsLost: 1, health: { perSlot: 3 } }, flags: {} }, { system: { slotsLost: 4, health: { perSlot: 3 } }, flags: { crawlspace: { regen: 2 } } })
  assert.deepEqual(update, { 'system.slotsLost': 1, 'flags.-=crawlspace': null })
})

test('arrays come back whole, and bookkeeping is left alone', () => {
  const update = revertUpdate({ system: { shield: [true, true] }, _stats: { modifiedTime: 1 } }, { system: { shield: [false, true] }, _stats: { modifiedTime: 2 } })
  assert.deepEqual(update, { 'system.shield': [true, true] })
})

test('effects the action added go, effects it removed come back, effects it changed are put back', () => {
  const before = [{ _id: 'a', name: 'Burned', system: { stacks: 2 } }, { _id: 'b', name: 'Shield', system: { shield: { remaining: 5 } } }]
  const after = [{ _id: 'b', name: 'Shield', system: { shield: { remaining: 1 } } }, { _id: 'dead', name: 'Dead', statuses: ['dead'] }]
  assert.deepEqual(collectionUndo(before, after), {
    create: [before[0]],
    delete: ['dead'],
    update: [{ _id: 'b', 'system.shield.remaining': 5 }],
  })
})

test('a lethal hit undoes everything: health, the conditions it ended, the dead status, the killing blow and the tracker', () => {
  const before = [
    { uuid: 'Actor.mob1', data: mob(), combatants: [{ uuid: 'Combat.c.Combatant.x', defeated: false }] },
    { uuid: 'Actor.caster', data: { _id: 'caster', system: { mana: { value: 5 } }, effects: [], items: [{ _id: 'mm', system: { killingBlowStacks: 0 }, effects: [] }] }, combatants: [] },
  ]
  const after = [
    {
      uuid: 'Actor.mob1',
      data: mob({ system: { slotsLost: 4, health: { perSlot: 3 } }, effects: [{ _id: 'dead', name: 'Dead', statuses: ['dead'] }], _stats: { modifiedTime: 9 } }),
      combatants: [{ uuid: 'Combat.c.Combatant.x', defeated: true }],
    },
    { uuid: 'Actor.caster', data: { _id: 'caster', system: { mana: { value: 5 } }, effects: [{ _id: 'buff', name: 'Rush' }], items: [{ _id: 'mm', system: { killingBlowStacks: 1 }, effects: [] }] }, combatants: [] },
  ]
  const [target, caster] = undoPlan(before, after)
  assert.deepEqual(target.actor, { 'system.slotsLost': 1 })
  assert.deepEqual(target.effects.delete, ['dead'])
  assert.equal(target.effects.create[0]._id, 'burn')
  assert.deepEqual(target.combatants, [{ uuid: 'Combat.c.Combatant.x', defeated: false }])
  assert.deepEqual(caster.items.update, [{ _id: 'mm', 'system.killingBlowStacks': 0 }])
  assert.deepEqual(caster.effects.delete, ['buff'])
  assert.deepEqual(caster.actor, {})
})

test('an actor the action left alone has no undo', () => {
  const snapshot = { uuid: 'Actor.mob1', data: mob(), combatants: [] }
  assert.deepEqual(undoPlan([snapshot], [{ ...snapshot, data: mob({ _stats: { modifiedTime: 5 } }) }]), [])
})

test('undoing later skips what is already gone or already back', () => {
  const undo = { create: [{ _id: 'burn' }, { _id: 'again' }], delete: ['dead', 'gone'], update: [{ _id: 'shield', x: 1 }, { _id: 'missing', x: 1 }] }
  assert.deepEqual(pendingUndo(undo, new Set(['again', 'dead', 'shield'])), { create: [{ _id: 'burn' }], delete: ['dead'], update: [{ _id: 'shield', x: 1 }] })
})

/* Dead and dying follow health */

test('healing back above 0 clears dead; healing a Dying crawler past its last slot clears Dying', () => {
  assert.deepEqual(statusesAfterHealth(0, 20, false, false), { dying: false, dead: false })
  assert.deepEqual(statusesAfterHealth(0, 0, false, false), { dying: false, dead: true })
  assert.deepEqual(statusesAfterHealth(10, 30, true, true), { dying: false, dead: false })
  assert.deepEqual(statusesAfterHealth(0, 20, false, true), { dying: false, dead: false })
  assert.deepEqual(statusesAfterHealth(20, 10, false, true), { dying: true, dead: false })
  assert.deepEqual(statusesAfterHealth(10, 0, true, true), { dying: false, dead: true })
})

const fakeActor = (statuses) => {
  const calls = []
  return { calls, statuses: new Set(statuses), toggleStatusEffect: async (id, options) => calls.push([id, options]) }
}
const fakeCombatant = (defeated, isOwner = true) => {
  const updates = []
  return { defeated, isOwner, updates, update: async (data) => updates.push(data) }
}

test('a healed mob loses its dead status and is no longer defeated in the combat tracker', async () => {
  const actor = fakeActor(['dead'])
  const combatant = fakeCombatant(true)
  await syncDead(actor, [combatant], false)
  assert.deepEqual(actor.calls, [['dead', { active: false }]])
  assert.deepEqual(combatant.updates, [{ defeated: false }])
})

test('a mob at 0 is dead and defeated; nothing changes when it already is', async () => {
  const actor = fakeActor([])
  const combatant = fakeCombatant(false)
  await syncDead(actor, [combatant, fakeCombatant(false, false)], true)
  assert.deepEqual(actor.calls, [['dead', { active: true, overlay: true }]])
  assert.deepEqual(combatant.updates, [{ defeated: true }])
  const done = fakeActor(['dead'])
  const already = fakeCombatant(true)
  await syncDead(done, [already], true)
  assert.deepEqual(done.calls, [])
  assert.deepEqual(already.updates, [])
})

test('Dying comes off a healed crawler', async () => {
  const actor = fakeActor(['dying'])
  await syncDying(actor, false)
  assert.deepEqual(actor.calls, [['dying', { active: false }]])
})

/* One Damage/Healing block */

test('a heal with only healing formulas moves into the Damage/Healing block with Healing ticked', () => {
  const source = {
    damage: { formula: '', types: [], armorPiercing: false, magic: true, area: false },
    healing: { formula: 'RANK_DIE', rank5: '2d6', rank10: '', rank15: '4d6' },
    upgrades: { rank5: 'More', rank5Damage: '', rank10Damage: '', rank15Damage: '' },
  }
  assert.equal(migrateHealingBlock(source), true)
  assert.deepEqual(source.damage, { formula: 'RANK_DIE', types: [], armorPiercing: false, magic: true, area: false, healing: true })
  assert.deepEqual(source.upgrades, { rank5: 'More', rank5Damage: '2d6', rank10Damage: '', rank15Damage: '4d6' })
  assert.deepEqual(source.healing, { formula: '', rank5: '', rank10: '', rank15: '' })
  // Already moved: nothing more happens.
  assert.equal(migrateHealingBlock(source), false)
})

test('an attack that also heals its caster, a plain attack and partial data are left as they are', () => {
  const drain = { damage: { formula: '2d6' }, healing: { formula: '1', rank5: '', rank10: '', rank15: '' }, upgrades: {} }
  assert.equal(migrateHealingBlock(drain), false)
  assert.equal(drain.healing.formula, '1')
  const rankedDamage = { damage: { formula: '' }, healing: { formula: '1' }, upgrades: { rank10Damage: '3d6' } }
  assert.equal(migrateHealingBlock(rankedDamage), false)
  assert.equal(migrateHealingBlock({ damage: { formula: '1d6' } }), false)
  assert.equal(migrateHealingBlock({}), false)
  const noBlock = { healing: { formula: '2' } }
  assert.equal(migrateHealingBlock(noBlock), true)
  assert.deepEqual(noBlock.damage, { formula: '2', healing: true })
})

test('the healing at a Rank comes from the Damage/Healing block when it heals, else from the old fields', () => {
  const block = { damage: { formula: 'RANK_DIE', healing: true }, upgrades: { rank5Damage: '2d6', rank10Damage: '', rank15Damage: '4d6' }, healing: {} }
  assert.equal(healingFormulaAtRank(block, 1), 'RANK_DIE')
  assert.equal(healingFormulaAtRank(block, 12), '2d6')
  assert.equal(healingFormulaAtRank(block, 15), '4d6')
  const drain = { damage: { formula: '2d6', healing: false }, upgrades: { rank5Damage: '3d6' }, healing: { formula: '1', rank5: '', rank10: '2', rank15: '' } }
  assert.equal(healingFormulaAtRank(drain, 7), '1')
  assert.equal(healingFormulaAtRank(drain, 10), '2')
  assert.equal(healingFormulaAtRank({ damage: { formula: '1d6' }, upgrades: {}, healing: {} }, 5), '')
})
