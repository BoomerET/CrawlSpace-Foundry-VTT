import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { characterToActor, followersFromCharacter, inventoryToItem, raceClassAbilityKind } from '../src/import/convert.ts'
import { backgroundsFromNotes, buildLookup, findMatch, looseKey, nameKey, overlayImported, sourceRank } from '../src/import/resolve.ts'

// The app's character export shape, with invented names and text.
const sample = JSON.parse(readFileSync(new URL('./fixtures/crawler-export.json', import.meta.url), 'utf8'))
const byName = (actor, name, type) => actor.items.find((item) => item.name === name && (!type || item.type === type))

test('race and class bonuses the app wrote into base values are taken out (their effects add them back)', () => {
  const actor = characterToActor(sample)
  assert.equal(actor.system.attributes.str.value, 12)
  assert.equal(actor.system.attributes.int.value, 9)
  assert.equal(byName(actor, 'Pebble Toss', 'skill').system.rank.value, 3)
  assert.equal(byName(actor, 'reed bows').system.rank.value, 3)
})

test('the importer keeps biography, damage responses and the link between a bow and its ammunition', () => {
  const actor = characterToActor(sample)
  assert.match(actor.system.biography, /under a bridge/)
  assert.match(actor.system.journal.pastTrauma, /Lost a lantern/)
  assert.deepEqual(actor.system.traits.resistances, ['Fire'])
  assert.deepEqual(actor.system.traits.vulnerabilities, ['Ice'])
  const arrows = byName(actor, 'Glass Arrows')
  assert.equal(arrows.type, 'ammunition')
  assert.equal(arrows.system.ammoType, 'Glass Arrow')
  assert.equal(arrows.system.quantity, 18)
  assert.equal(byName(actor, 'Reed Bow').system.ammunition, 'Glass Arrow')
  const attack = actor.system.attacks.find((row) => row.name === 'Reed Bow')
  assert.equal(attack.ammunitionId, arrows._id)
  assert.equal(attack.skillId, byName(actor, 'reed bows')._id)
  // Database ammunition stays as the content builder made it.
  assert.equal(inventoryToItem({ name: 'Bolts', properties: { weapon: { type: 'ammunition' } } }, 'weapon').type, 'weapon')
})

test('import info is only attached when asked, and marks race and class rows', () => {
  assert.ok(characterToActor(sample).items.every((item) => !('_import' in item)))
  const actor = characterToActor(sample, { importInfo: true })
  assert.deepEqual(byName(actor, 'Gutter Gnome')._import, { kind: 'ability', raceClass: 'summary', section: 'racial' })
  const benefit = byName(actor, 'Thick Hide')
  assert.equal(benefit._import.raceClass, 'benefit')
  assert.match(benefit.system.description, /small cuts/)
  assert.equal(byName(actor, 'lanterns')._import.notes, 'Dented')
  assert.equal(raceClassAbilityKind('ab-1'), '')
})

test('a pet comes from the companion fields; blank mount fields make no mount', () => {
  const followers = followersFromCharacter(sample.data, 'Mossbottom Quill')
  assert.equal(followers.length, 1)
  const [pet] = followers
  assert.equal(pet.type, 'companion')
  assert.equal(pet.system.kind, 'pet')
  assert.equal(pet.name, "Mossbottom Quill's Pet")
  assert.equal(pet.system.attributes.dex.value, 6)
  assert.equal(pet.system.slotsLost, 1)
  assert.deepEqual(pet.system.abilities, [{ name: 'Nibble', description: '1d4 Piercing' }])
  assert.deepEqual(followersFromCharacter({}, 'Nobody'), [])
})

test('names match tolerantly: case, punctuation, plurals, a trailing note or "Skill"', () => {
  assert.equal(nameKey('  Pebble   TOSS '), 'pebble toss')
  assert.equal(looseKey('reed bows'), looseKey('Reed Bow'))
  assert.equal(looseKey('The Glass Arrows (x20)'), looseKey('glass arrow'))
  assert.equal(looseKey('Lamplighter’s Apprentice'), looseKey("Lamplighter's apprentice"))
  assert.equal(looseKey('Pebble Toss Skill'), looseKey('Pebble Toss'))
  assert.equal(looseKey('Boxes'), looseKey('box'))
  assert.equal(looseKey('Glass'), 'glass')
})

const entries = [
  { name: 'Pebble Toss', type: 'skill', uuid: 'World.pebble', collection: null },
  { name: 'Pebble Toss', type: 'skill', uuid: 'Compendium.crawlspace-homebrew.skills.Item.p', collection: 'crawlspace-homebrew.skills' },
  { name: 'Pebble Toss', type: 'skill', uuid: 'Compendium.crawlspace-content.skills.Item.p', collection: 'crawlspace-content.skills' },
  { name: 'Reed Bow', type: 'skill', uuid: 'Compendium.crawlspace.homebrew-skills.Item.r', collection: 'crawlspace.homebrew-skills' },
  { name: 'Reed Bow', type: 'weapon', uuid: 'Compendium.crawlspace-content.items.Item.r', collection: 'crawlspace-content.items' },
  { name: 'Lantern', type: 'equipment', uuid: 'Compendium.crawlspace-content.items.Item.l', collection: 'crawlspace-content.items' },
  { name: "Lamplighter's Apprentice", type: 'background', uuid: 'Compendium.crawlspace-content.backgrounds.Item.a', collection: 'crawlspace-content.backgrounds', stage: 'adolescence' },
]

test('lookups prefer game content, then homebrew, then the system, then the world', () => {
  assert.deepEqual([sourceRank('crawlspace-content.skills'), sourceRank('crawlspace-homebrew.skills'), sourceRank('crawlspace.homebrew-skills'), sourceRank('crawlspace.actions'), sourceRank('other.pack'), sourceRank(null)], [0, 1, 1, 2, 3, 4])
  const lookup = buildLookup(entries)
  assert.deepEqual(findMatch(lookup, 'skill', 'pebble toss'), { entry: entries[2], fuzzy: false })
  // A weapon and a skill share a name: each finds its own.
  assert.equal(findMatch(lookup, 'skill', 'reed bows').entry.type, 'skill')
  assert.equal(findMatch(lookup, 'skill', 'reed bows').fuzzy, true)
  assert.equal(findMatch(lookup, 'weapon', 'Reed Bow').entry.type, 'weapon')
  // An inventory row may be any carried type in the compendium.
  assert.equal(findMatch(lookup, 'loot', 'lanterns').entry.type, 'equipment')
  assert.equal(findMatch(lookup, 'skill', 'Gutter Whistling'), null)
  assert.equal(findMatch(lookup, 'background', "Lamplighter's Apprentice", { stage: 'career' }), null)
})

test('a compendium entry takes the crawler’s Rank, notes, quantity and equipped state from the backup', () => {
  const actor = characterToActor(sample, { importInfo: true })
  const skill = byName(actor, 'reed bows')
  const base = { name: 'Reed Bow', type: 'skill', img: 'book.webp', system: { description: '<p>Book text.</p>', notes: '', rank: { value: 0, override: null }, damage: { formula: '1d6', types: ['Piercing'] }, upgrades: { rank5DamageTypes: ['Fire'] } }, effects: [{ name: 'rule' }], flags: { crawlspace: { sourceId: 'game-1' } } }
  const merged = overlayImported(base, skill, skill._import)
  assert.equal(merged._id, skill._id)
  assert.equal(merged.name, 'Reed Bow')
  assert.equal(merged.system.rank.value, 3)
  assert.equal(merged.system.notes, 'My own note')
  assert.equal(merged.system.damage.formula, '1d6')
  assert.deepEqual(merged.system.upgrades.rank5DamageTypes, ['Fire'])
  assert.deepEqual(merged.effects, [{ name: 'rule' }])
  assert.equal(merged.flags.crawlspace.sourceId, 'game-1')
  assert.equal(base.system.rank.value, 0, 'the compendium data is not changed')

  const lantern = byName(actor, 'lanterns')
  const gear = overlayImported({ name: 'Lantern', type: 'equipment', system: { quantity: 1, equipped: false, goldValue: 12, slot: 'accessory' } }, lantern, lantern._import)
  assert.deepEqual([gear.type, gear.system.quantity, gear.system.goldValue, gear.system.notes], ['equipment', 2, 12, 'Dented'])

  const gift = byName(actor, 'Borrowed Spark')
  assert.equal(overlayImported({ name: 'Borrowed Spark', type: 'spell', system: { usage: 'learned', mana: '3' } }, gift, gift._import).system.usage, 'inherent')
  // Notes that only repeat the book's text aren't kept as notes.
  const pebble = byName(actor, 'Pebble Toss', 'skill')
  assert.equal(overlayImported({ type: 'skill', system: { notes: 'x' } }, { ...pebble, system: { ...pebble.system, notes: ' X ' } }, pebble._import).system.notes, 'x')
})

test('backgrounds come from skill notes, known ones by name and unknown ones by their label', () => {
  const found = backgroundsFromNotes(sample.data.skills, [{ name: "Lamplighter's Apprentice", stage: 'adolescence' }, { name: 'Bridge Troll', stage: 'career' }])
  assert.deepEqual(found, [
    { name: "Lamplighter's Apprentice", stage: 'adolescence', skills: ['Puddle Jumping'], known: true },
    { name: 'Harbor Rat', stage: 'hobby', skills: ['Knot Tying'], known: false },
  ])
  // A known name only counts when the note is about backgrounds, or is just the name.
  assert.deepEqual(backgroundsFromNotes([{ name: 'A', notes: 'Watch out for the Bridge Troll' }], [{ name: 'Bridge Troll', stage: 'career' }]), [])
  assert.equal(backgroundsFromNotes([{ name: 'A', notes: 'bridge troll' }], [{ name: 'Bridge Troll', stage: 'career' }])[0].name, 'Bridge Troll')
  assert.equal(backgroundsFromNotes([{ name: 'A', notes: '(from the Bridge Troll background)' }], [])[0].name, 'Bridge Troll')
  assert.deepEqual(backgroundsFromNotes([{ name: 'A', notes: 'Base Damage: 1d8' }], []), [])
})

test('a human below floor 3 keeps "Human" as text; from floor 3 the race is looked up like anything else', async () => {
  const { humanBeforeFloorThree } = await import('../src/import/resolve.ts')
  assert.equal(humanBeforeFloorThree('Human', 1), true)
  assert.equal(humanBeforeFloorThree(' humans ', '2'), true)
  assert.equal(humanBeforeFloorThree('Human', ''), true)
  assert.equal(humanBeforeFloorThree('Human', 3), false)
  assert.equal(humanBeforeFloorThree('Gutter Gnome', 1), false)
})

test('the app’s empty rows are not imported, and a class of "-" is no class', () => {
  const blank = { id: 'x', value: '', properties: { effects: [] } }
  const actor = characterToActor({
    character: { name: 'Blank Rows', className: '-' },
    racialAbilities: [blank, blank, { id: 'd', value: ' - ' }, { id: 'e', value: '—', properties: { description: '' } }],
    classAbilities: [blank],
    otherAbilities: [{ id: 'y', name: '' }],
    inventory: [{ id: 'i', name: '', properties: { itemType: 'other' } }, { id: 'j', name: 'Rope', quantity: '1', properties: {} }],
    internalBuffs: [{ id: 'b', name: '', active: false, properties: { effects: [] } }],
  })
  assert.deepEqual(actor.items.map((item) => item.name), ['Rope'])
  assert.deepEqual(actor.effects, [])
  assert.equal(actor.system.details.className, '')
})
