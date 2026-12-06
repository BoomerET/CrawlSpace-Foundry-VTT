import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handlingSkillNames, isExplosive } from '../src/rules/explosives.ts'

const bomb = (name, system = {}) => ({ name, type: 'consumable', system: { consumableType: 'explosives', ...system } })

test('only consumables of the explosives kind are bombs', () => {
  assert.ok(isExplosive(bomb('Stick of Dynamite')))
  assert.ok(!isExplosive({ name: 'Healing Potion', type: 'consumable', system: { consumableType: 'potion' } }))
  assert.ok(!isExplosive({ name: 'Grenade Launcher', type: 'weapon', system: { consumableType: 'explosives' } }))
  assert.ok(!isExplosive(null))
})

test('a bomb is handled with the skill its details name, else the one its name suggests, else Explosives Handling', () => {
  assert.deepEqual(handlingSkillNames(bomb('Stick of Dynamite')), ['Explosives Handling'])
  assert.deepEqual(handlingSkillNames(bomb('Stick of Good Goblin Dynamite')), ['Goblin Explosives', 'Explosives Handling'])
  assert.deepEqual(handlingSkillNames(bomb('Molotov Cocktail')), ['Incendiary Device Handling', 'Explosives Handling'])
  assert.deepEqual(handlingSkillNames(bomb('Hob-Lobber', { skill: 'goblin explosives' })), ['Goblin Explosives', 'Explosives Handling'])
  // A throwing skill named in its details is not a handling skill.
  assert.deepEqual(handlingSkillNames(bomb('Grenade', { skill: 'Throwing' })), ['Explosives Handling'])
})
