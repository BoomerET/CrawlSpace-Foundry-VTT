import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { builtInBuilderHomebrew, foundryCombatRow, useChosenItem } from '../src/rules/builder-combat.ts'

// The shared builder uses extensionless imports, so bundle it for Node.
const dir = mkdtempSync(join(tmpdir(), 'crawl-builder-'))
const outfile = join(dir, 'builder.mjs')
buildSync({ entryPoints: ['src/crawlspace-shared/shared/characterBuilder.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' })
const { builderCombatOptions, buildCrawler, newBuilderDraft } = await import(pathToFileURL(outfile).href)
rmSync(dir, { recursive: true, force: true })

const book = (content_type, name, data = {}) => ({ id: name.length, source: 'game', content_type, name, data })
const backgrounds = ['childhood', 'adolescence', 'career', 'hobby'].map((stage, index) => ({
  id: 100 + index,
  source: 'game',
  content_type: `background_${stage}`,
  name: `Bg ${stage}`,
  data: { species: 'human', skills: [`Skill ${index}a`, `Skill ${index}b`] },
}))
const skillCreatorItem = {
  type: 'skill',
  name: 'Pan Slam',
  system: { checkType: 'Attack', isAttack: true, stat: 'STR', damage: { formula: '1d8+STR', types: ['Bludgeoning'] } },
}
const worldRow = foundryCombatRow(skillCreatorItem, 'Item.panslam')
const homebrewSpell = {
  id: 501,
  source: 'homebrew',
  content_type: 'spell',
  name: 'Acid Spit',
  data: { checkType: 'Attack', damageFormula: '1d6+INT', isAttackSpell: false },
}
const rows = [
  book('skill', 'Longsword'),
  book('skill', 'Fireball Of The Book', { checkType: 'Attack', isAttackSkill: true }),
  book('spell', 'Fire Fingers'),
  ...backgrounds,
  homebrewSpell,
  { id: 502, source: 'homebrew', content_type: 'spell', name: 'Mend', data: { checkType: 'Unopposed', healingFormula: '1d6', isHealing: true } },
  { id: 503, source: 'homebrew', content_type: 'skill', name: 'Bone Rattle', data: { checkType: 'Passive', damageFormula: '1d4' } },
  worldRow,
  { id: 504, source: 'homebrew', content_type: 'skill', name: 'Unarmed Combat', data: { checkType: 'Attack', isAttackSkill: true } },
]

test('an item made in Foundry becomes a builder row; one with a CrawlSpace record does not', () => {
  assert.equal(worldRow.content_type, 'skill')
  assert.equal(worldRow.data.isAttackSkill, true)
  assert.equal(worldRow.data.damageFormula, '1d8+STR')
  assert.equal(foundryCombatRow({ ...skillCreatorItem, flags: { crawlspace: { data: {} } } }, 'x'), null)
  assert.equal(foundryCombatRow({ type: 'weapon', name: 'Club' }, 'x'), null)
})

test('Starting Combat keeps book choices first and adds homebrew and world attacks', () => {
  const options = builderCombatOptions(rows)
  const names = options.map((option) => option.name)
  assert.deepEqual(names, ['Longsword', 'Fire Fingers', 'Acid Spit', 'Pan Slam'])
  assert.equal(options.find((option) => option.name === 'Acid Spit').kind, 'spell')
  const pan = options.find((option) => option.name === 'Pan Slam')
  assert.equal(pan.kind, 'weapon')
  assert.equal(pan.skillOnly, true)
  // Not offered: game rows outside the book list, healing spells, passive damage effects.
  for (const name of ['Fireball Of The Book', 'Mend', 'Bone Rattle', 'Unarmed Combat']) assert.ok(!names.includes(name))
})

test('a skill sharing a book choice name is not offered twice', () => {
  const options = builderCombatOptions([...rows, { id: 9, source: 'world', content_type: 'skill', name: 'Longsword', data: { checkType: 'Attack' } }])
  assert.equal(options.filter((option) => option.name === 'Longsword').length, 1)
})

const draftFor = (combat) => {
  const draft = { ...newBuilderDraft(), name: 'Test', crawlerNumber: '7', combat, gearLater: false }
  for (const row of backgrounds) draft.backgrounds[row.content_type.replace('background_', '')] = { name: row.name, skills: row.data.skills }
  draft.stats = ['2', '6', '3', '4', '5']
  return draft
}

test('picking a world attack skill gives the crawler that skill and its attack, and no weapon', () => {
  const sheet = buildCrawler(draftFor('Pan Slam'), rows)
  const skill = sheet.skills.find((entry) => entry.name === 'Pan Slam')
  assert.ok(skill)
  assert.equal(skill.unenhancedRank, '3')
  const attack = sheet.attacks.find((entry) => entry.name === 'Pan Slam')
  assert.equal(attack.sourceId, skill.id)
  assert.equal(attack.damageDice, '1d8+STR')
  assert.ok(!sheet.inventory.some((item) => item.name === 'Pan Slam'))
})

test('picking a homebrew attack spell gives the crawler that spell on the hotlist', () => {
  const sheet = buildCrawler(draftFor('Acid Spit'), rows)
  const spell = sheet.spells.find((entry) => entry.name === 'Acid Spit')
  assert.ok(spell)
  assert.equal(spell.unenhancedRank, '3')
  assert.equal(sheet.hotlist[0], 'Acid Spit')
})

test('the chosen item replaces the built one, keeping its id and rank', () => {
  const items = [{ _id: 'abc', name: 'Pan Slam', type: 'skill', system: { rank: { value: 3 } } }]
  const source = { _id: 'world1', name: 'Pan Slam', type: 'skill', img: 'pan.webp', folder: 'f', system: { checkType: 'Attack', rank: { value: 0, override: null }, notes: 'mine' }, flags: { x: 1 } }
  assert.ok(useChosenItem(items, 'Pan Slam', 'skill', source, 'Item.world1'))
  assert.equal(items[0]._id, 'abc')
  assert.equal(items[0].img, 'pan.webp')
  assert.equal(items[0].system.notes, 'mine')
  assert.equal(items[0].system.rank.value, 3)
  assert.equal(items[0].folder, undefined)
  assert.equal(items[0]._stats.compendiumSource, 'Item.world1')
})

test('a starting spell costs at most 4 Mana, book spells included', () => {
  const spell = (name, mana, source = 'homebrew') => ({ id: name.length + 900, source, content_type: 'spell', name, data: { checkType: 'Attack', mana } })
  const names = builderCombatOptions([
    book('spell', 'Fire Fingers', { mana: '5' }),
    book('spell', 'Dirt Clod', { mana: '1' }),
    spell('Cheap Bolt', '4'),
    spell('Big Bolt', '6'),
    spell('No Cost Given', ''),
  ]).map((option) => option.name)
  assert.deepEqual(names, ['Dirt Clod', 'Cheap Bolt', 'No Cost Given'])
})

test('the builder homebrew setting covers only the built-in builder rows', () => {
  const pack = 'Compendium.crawlspace.homebrew-skills.Item.x'
  assert.equal(builtInBuilderHomebrew({ uuid: pack, content_type: 'skill', data: { builderSeed: 'combat:Palm Fighter' } }), true)
  assert.equal(builtInBuilderHomebrew({ uuid: 'Compendium.crawlspace.homebrew-items.Item.y', content_type: 'background_hobby', data: {} }), true)
  assert.equal(builtInBuilderHomebrew({ uuid: 'Compendium.crawlspace.homebrew-spells.Item.z', content_type: 'spell', data: {} }), false)
  // A world copy of the builder's homebrew (from a CrawlSpace import) is still the builder's homebrew.
  assert.equal(builtInBuilderHomebrew({ uuid: 'Item.abc', content_type: 'skill', data: { builderSeed: 'combat:Palm Fighter' } }), true)
  assert.equal(builtInBuilderHomebrew({ uuid: 'Item.bg', content_type: 'background_career', data: { builderSeed: 'background:human:career:Museum Educator' } }), true)
  assert.equal(builtInBuilderHomebrew({ uuid: 'Item.mine', content_type: 'background_career', data: {} }), false)
  assert.equal(builtInBuilderHomebrew({ uuid: 'Item.made', content_type: 'spell', data: { checkType: 'Attack' } }), false)
  assert.equal(builtInBuilderHomebrew({ uuid: 'Compendium.world.mine.Item.q', content_type: 'background_hobby', data: {} }), false)
})
