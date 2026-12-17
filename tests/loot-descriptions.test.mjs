import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'

// The shared loot code uses extensionless imports, so bundle it for Node.
const dir = mkdtempSync(join(tmpdir(), 'crawl-loot-descriptions-'))
const entry = join(dir, 'entry.ts')
const src = (file) => JSON.stringify(join(process.cwd(), 'src/crawlspace-shared/shared', file).replace(/\\/g, '/'))
writeFileSync(
  entry,
  `export * from ${src('lootDescriptions.ts')}
export { generateLootEntry } from ${src('lootGenerator.ts')}
export { generateLootItem } from ${src('lootItemGenerator.ts')}
export { finalizeLootItem } from ${src('inventoryItems.ts')}
export { lootIconFor } from ${JSON.stringify(join(process.cwd(), 'src/import/icons.ts').replace(/\\/g, '/'))}`,
)
const outfile = join(dir, 'loot-descriptions.mjs')
buildSync({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' })
const L = await import(pathToFileURL(outfile).href)
rmSync(dir, { recursive: true, force: true })

const hide = 'While in a heavily shadowed area or out of sight, you can stay still and attempt to foil foes.'
const context = {
  floor: 3,
  stats: { STR: 10, DEX: 12 },
  skills: [{ name: 'Hide in Shadows', passive: false, details: hide }],
  spells: [],
}
/** A Choose-mode box slot: one object with these property results. */
const choose = (tier, category, object, properties) => ({
  tier,
  type: 'Custom',
  mode: 'Choose',
  items: 1,
  consumables: 0,
  potions: 0,
  choices: [{ category, object, properties }],
})
/** Nothing a player reads may carry the generator's internals. */
const internals = /Table \d|\[Structured loot\]|rolls lost|chosen →|drModifier|statBonusPercent|healthBonus|damageResistance|skillRank|GM:/
const ul = (...lines) => `<h4>Benefits</h4><ul>${lines.map((line) => `<li>${line}</li>`).join('')}</ul>`
const hideHtml = `<h4>Skill Description</h4><p><strong>Hide in Shadows:</strong> ${hide}</p>`
const minions = '<h4>Unique Power</h4><p>Summons minions to fight for the crawler.</p>'

test('effect sentences read as plain words', () => {
  const s = (type, target, value, extra = {}) => L.lootEffectSentence({ type, target, value, slots: [], ...extra })
  assert.equal(s('drModifier', '', '1'), '+1 Damage Resistance.')
  assert.equal(s('damageResistance', 'Sonic', ''), 'Resistant to Sonic damage.')
  assert.equal(s('statBonus', 'STR', '2'), '+2 STR.')
  assert.equal(s('statBonusPercent', 'STR', '5'), '+5% of your base STR.')
  assert.equal(s('healthBonus', '', '3', { slots: ['10'] }), '+3 Health in Health slot 10.')
  assert.equal(s('manaBonus', '', '5'), '+5 Mana.')
  assert.equal(s('moveModifier', '', '10'), '+10 Move.')
  assert.equal(s('skillRank', 'Hide in Shadows', '4'), 'Hide in Shadows +4 Rank while worn.')
  assert.equal(L.lootEffectSentence({ type: 'skillRank', target: 'Dagger', value: '2' }, 'while held'), 'Dagger +2 Rank while held.')
  assert.equal(s('inherentSpell', 'Fireball', '3', { cooldown: '6 hours' }), 'Inherent Spell: Fireball, Rank 3, no Mana cost, cooldown 6 hours.')
})

test('a generated item says what it does, with its rolls kept for the GM', () => {
  const { item } = L.generateLootEntry(choose('Silver', 'Clothing', 'Jacket', [{ roll: 5 }]), context, 'item', 0)
  assert.equal(item.properties.details, ul('+1 Damage Resistance.'))
  assert.equal(item.notes, '')
  assert.equal(item.lootNotes.rolls[0], 'Silver Custom Box')
  assert.ok(item.lootNotes.rolls.some((roll) => roll.startsWith('Table 40: 5')))
  assert.deepEqual(item.lootNotes.gm, [])
})

test('Skill text follows the benefits, once, under its own heading', () => {
  const { item } = L.generateLootEntry(
    choose('Platinum', 'Clothing', 'Jacket', [
      { roll: 1, target: 'STR' },
      { roll: 3, target: 'healthBonus' },
      { roll: 2, target: 'Hide in Shadows', value: 4 },
    ]),
    context,
    'item',
    0,
  )
  assert.equal(item.properties.details, ul('+5% of your base STR.', '+3 Health in Health slot 10.', 'Hide in Shadows +4 Rank while worn.') + hideHtml)
  assert.doesNotMatch(item.properties.details, internals)
})

test('Something Unique: a short player line and one GM note', () => {
  const { item } = L.generateLootEntry(
    choose('Gold', 'Mundane / Weapon', 'Poison Needle', [{ roll: 1, target: 'DEX', value: 3 }, { roll: 6, unique: 4 }]),
    context,
    'item',
    0,
  )
  assert.equal(item.properties.details, ul('+3% of your base DEX.') + minions)
  assert.deepEqual(item.lootNotes.gm, ["Complete this Unique power's mechanics: suggested strength ×1."])
  assert.ok(item.lootNotes.rolls.some((roll) => roll.includes('Table 42: 4')))
  // Finalizing again (as awarding and opening do) changes nothing.
  assert.deepEqual(L.finalizeLootItem(L.finalizeLootItem(item)).properties, item.properties)
})

test('a lost roll raises the suggested Unique strength', () => {
  assert.equal(L.uniqueGmNote(3, 2), "Complete this Unique power's mechanics: suggested strength ×3 (it took the place of 2 other properties).")
  assert.equal(L.uniqueText(6), 'Chosen by the player, with GM approval.')
})

test('the Item Generator labels its rolls as generated, not as a box', () => {
  const { item } = L.generateLootItem({ tier: 'Silver', kind: 'Headwear', subtype: 'Visor' }, context, () => 0.1)
  assert.equal(item.lootNotes.rolls[0], 'Generated Silver item')
  assert.doesNotMatch(item.properties.details, internals)
})

test('old generated descriptions are recognised and rewritten', () => {
  const visor = L.cleanLegacyLootText(
    'Generated Silver item. Item category (Table 38): chosen → Clothing; Table 40: 4 → Uncommon damage resistance\n[Structured loot] equipment; Head; damageResistance Sonic ',
  )
  assert.equal(visor.text, ul('Resistant to Sonic damage.'))
  assert.deepEqual(visor.lootNotes.rolls, ['Generated Silver item', 'Item category (Table 38): chosen → Clothing', 'Table 40: 4 → Uncommon damage resistance'])

  const mask = L.cleanLegacyLootText('Generated Silver item. Item category (Table 38): chosen → Clothing; Table 40: 5 → +1 Damage Resistance\n[Structured loot] equipment; Head; drModifier  1')
  assert.equal(mask.text, ul('+1 Damage Resistance.'))

  const helmet = L.cleanLegacyLootText(
    `Skill Hide in Shadows: +4 Rank while held/worn. ${hide}\n\nGenerated Platinum item. Item category (Table 38): chosen → Clothing; Table 40: 2 → Skill Bonus; Table 40: 3 → Buff (no Stat/Skill bonus); Table 40: 1 → Stat Bonus\n[Structured loot] equipment; Head; skillRank Hide in Shadows 4; healthBonus  3 (slots 10); statBonusPercent STR 5; Skill Hide in Shadows: +4 Rank while held/worn. ${hide}`,
  )
  assert.equal(helmet.text, ul('Hide in Shadows +4 Rank while worn.', '+3 Health in Health slot 10.', '+5% of your base STR.') + hideHtml)

  const needle = L.cleanLegacyLootText(
    'Table 42 [4]: Summons minions to fight for the crawler. 0 remaining normal rolls lost; suggested Unique power ×1. GM: complete the mechanics.\n\nGold Custom Box. Item category [Table 38]: 1 → Mundane / Weapon; Table 39: 1 → Stat Bonus; Table 39: 6 → Something Unique; Table 42: 4; stop, 0 rolls lost\n[Structured loot] weapon; melee; statBonusPercent DEX 3; Table 42 [4]: Summons minions to fight for the crawler. 0 remaining normal rolls lost; suggested Unique power ×1. GM: complete the mechanics.',
  )
  assert.equal(needle.text, ul('+3% of your base DEX.') + minions)
  assert.deepEqual(needle.lootNotes.gm, ["Complete this Unique power's mechanics: suggested strength ×1."])
  for (const cleaned of [visor, mask, helmet, needle]) assert.doesNotMatch(cleaned.text, internals)

  // An old scroll: its database text, then the one-use line and the spell's own text.
  const scroll = L.cleanLegacyLootText(
    'One shot; cast a weak spell.\nOne-use Heal, fixed Rank 1, no Mana cost.\nHeal 2 Health Bar slots.\n\nSilver Custom Box. Database consumable: Scroll\n[Structured loot] consumable; scroll',
  )
  assert.equal(
    scroll.text,
    '<p>One shot; cast a weak spell.</p><h4>On-Use Ability</h4><p><strong>Read:</strong> Cast Heal once at Rank 1, with no Mana cost. The scroll is used up.</p><h4>Spell Description</h4><p><strong>Heal:</strong> Heal 2 Health Bar slots.</p>',
  )

  assert.equal(L.cleanLegacyLootText('A plain sword.'), null)
})

test('old description HTML: plain paragraphs only', () => {
  assert.equal(L.legacyHtmlText('<p>Hello</p>'), null)
  assert.equal(L.legacyHtmlText('<p>a &amp; b<br>[Structured loot] x</p><p>c</p>'), 'a & b\n[Structured loot] x\n\nc')
  assert.equal(L.legacyHtmlText('<p><strong>GM edit</strong> [Structured loot] x</p>'), null)
})

test('an old box item is rewritten when it is given', () => {
  const old = {
    id: 'a',
    name: 'Jacket of Iron',
    quantity: '1',
    equipped: false,
    expanded: true,
    notes: 'Silver Custom Box. Item category (Table 38): chosen → Clothing; Table 40: 5 → +1 Damage Resistance\n[Structured loot] equipment; Torso; drModifier  1',
    properties: { itemType: 'equipment', armorDr: '', details: '', effects: [{ type: 'drModifier', target: '', value: '1', slots: [] }] },
  }
  const given = L.finalizeLootItem(old)
  assert.equal(given.properties.details, ul('+1 Damage Resistance.'))
  assert.equal(given.notes, '')
  assert.equal(given.lootNotes.rolls[0], 'Silver Custom Box')
  assert.equal(given.expanded, false)
})

test('blocks: headings only for blocks the item has, names bolded, text escaped', () => {
  const sections = { ...L.emptySections(), onUse: [L.recoveryAbility('Recovery')], spells: [{ name: 'Web', text: 'A cone.\n\nOn Success, <Held>.' }] }
  assert.equal(
    L.lootDetailsHtml(sections),
    '<h4>On-Use Ability</h4><p><strong>Buff of Recovery:</strong> Once per Floor, fully restore your Health. Use it when you choose.</p><h4>Spell Description</h4><p><strong>Web:</strong> A cone.</p><p>On Success, &lt;Held&gt;.</p>',
  )
  assert.equal(L.lootDetailsHtml(L.emptySections()), '')
})

test('the plain-text form in between is put into blocks', () => {
  const rolls = { rolls: ['Generated Platinum item', 'Item category (Table 38): chosen → Clothing'], gm: [] }
  assert.equal(
    L.reformatLootText(`Hide in Shadows +4 Rank while worn. +3 Health in Health slot 10. +5% of your base STR.\n\nHide in Shadows: ${hide}`, rolls),
    ul('Hide in Shadows +4 Rank while worn.', '+3 Health in Health slot 10.', '+5% of your base STR.') + hideHtml,
  )
  assert.equal(L.reformatLootText('Unique power: Summons minions to fight for the crawler.', rolls), minions)
  assert.equal(
    L.reformatLootText('One use of Heal at Rank 1, no Mana cost.\n\nHeal 2 Health Bar slots.', { rolls: ['Silver Custom Box'], gm: [] }),
    '<h4>On-Use Ability</h4><p><strong>Read:</strong> Cast Heal once at Rank 1, with no Mana cost. The scroll is used up.</p><h4>Spell Description</h4><p><strong>Heal:</strong> Heal 2 Health Bar slots.</p>',
  )
})

test('generated gear gets an icon of the object it is', () => {
  assert.match(L.lootIconFor('Robust Helmet of Potent Power'), /^icons\/equipment\/head\/helm-/)
  assert.match(L.lootIconFor('Rational Gas Mask of Herculean Might'), /\/(helm-)?gas-mask/)
  assert.match(L.lootIconFor('Hardy Signet Ring of Fortitude'), /^icons\/equipment\/finger\/ring-/)
  assert.match(L.lootIconFor('Warhammer of Loyal Minions'), /^icons\/weapons\/hammers\//)
  assert.match(L.lootIconFor('Mysterious Crossbow'), /crossbow/)
  // The object before "of" wins over words in the ability's name.
  assert.match(L.lootIconFor('Cloak of the Helmet Maker'), /cloak/)
  assert.equal(L.lootIconFor('Tome of Fire Fingers'), null)
  assert.equal(L.lootIconFor('Robust Helmet of Potent Power'), L.lootIconFor('Robust Helmet of Potent Power'))
})
