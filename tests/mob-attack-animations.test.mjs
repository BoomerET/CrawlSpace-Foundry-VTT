import { test } from 'node:test'
import assert from 'node:assert/strict'

globalThis.foundry ??= {}
globalThis.foundry.utils = {
  ...(globalThis.foundry.utils ?? {}),
  getProperty: (object, path) => path.split('.').reduce((value, key) => value?.[key], object),
}

const { mobAttackAnimationItem, mobAttackFlagPath, mobAttackFlagSource } = await import('../src/tokens/mob-attack-animation.ts')

const actor = {
  uuid: 'Actor.mob1',
  img: 'mob.webp',
  flags: { crawlspace: { attackAnimations: { bite1: { autoanimations: { isCustomized: true, menu: 'melee' } } } } },
}

test('a mob attack stands in for an item: its name for name matching, its own saved animation', () => {
  const item = mobAttackAnimationItem(actor, { id: 'bite1', name: 'Bite' })
  assert.equal(item.name, 'Bite')
  assert.equal(item.uuid, 'Actor.mob1.MobAttack.bite1')
  assert.deepEqual(item.flags.autoanimations, { isCustomized: true, menu: 'melee' })
  assert.equal(mobAttackAnimationItem(actor, { id: 'claw', name: 'Claw' }).flags.autoanimations, undefined)
})

test("Automated Animations reads and saves a mob attack's settings on its mob, under the attack's id", () => {
  const item = mobAttackAnimationItem(actor, { id: 'bite1', name: 'Bite' })
  const source = { document: item, path: 'flags', key: item.uuid }
  mobAttackFlagSource(item, source)
  assert.equal(source.document, actor)
  assert.equal(source.path, mobAttackFlagPath('bite1'))
  assert.equal(source.path, 'flags.crawlspace.attackAnimations.bite1')
  // A real item is left alone.
  const other = { document: { name: 'Sword' }, path: 'flags', key: 'Item.x' }
  mobAttackFlagSource({ name: 'Sword' }, other)
  assert.equal(other.path, 'flags')
})

test('a mob attack animates hits for blocks and claps, and misses for evades', async () => {
  const { animationHitIds, attackAvoided } = await import('../src/tokens/mob-attack-animation.ts')
  const targets = [
    { combatantId: 'evaded', response: { kind: 'evade', hit: false } },
    { combatantId: 'failed', response: { kind: 'evade', hit: true } },
    { combatantId: 'blocked', response: { kind: 'block', hit: true } },
    { combatantId: 'clapped', response: { kind: 'clap', hit: false } },
    { combatantId: 'silent' },
  ]
  assert.deepEqual(animationHitIds(targets), ['failed', 'blocked', 'clapped', 'silent'])
  assert.equal(attackAvoided(targets), false)
  assert.equal(attackAvoided([targets[0], targets[3]]), true)
  assert.equal(attackAvoided([targets[0], targets[4]]), false)
  assert.equal(attackAvoided([]), false)
})
