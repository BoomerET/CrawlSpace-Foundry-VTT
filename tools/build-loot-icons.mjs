/**
 * Foundry install → src/import/loot-icons.ts: for every object the loot generator can make (a Helmet, a Face Mask,
 * a Crossbow…), the core icons whose file name names that object, so a generated "Robust Helmet of Potent Power"
 * gets a helmet icon rather than any icon from the head folder. Icons in the object's own slot folder are preferred.
 * ALIASES turns object words into the words Foundry's file names use (helmet → helm). Objects no icon names keep
 * the old pick (src/import/icons.ts).
 *
 *   node tools/build-loot-icons.mjs ["C:/Program Files/Foundry Virtual Tabletop"]
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const install = process.argv[2] ?? process.env.FOUNDRY_INSTALL ?? 'C:/Program Files/Foundry Virtual Tabletop'
const iconRoot = path.join(install, 'resources', 'app', 'public', 'icons')
if (!fs.existsSync(iconRoot)) throw new Error(`No Foundry icons under ${iconRoot}. Pass the Foundry install folder.`)

// The generator's objects, from its own lists.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crawl-loot-icons-'))
const entry = path.join(dir, 'entry.ts')
const src = (file) => JSON.stringify(path.join(ROOT, 'src/crawlspace-shared/shared', file).replaceAll('\\', '/'))
fs.writeFileSync(entry, `export { objectPools } from ${src('lootData.ts')}\nexport { gearObjects, lootItemKinds, isGearKind } from ${src('lootItemGenerator.ts')}`)
const outfile = path.join(dir, 'out.mjs')
buildSync({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' })
const L = await import(pathToFileURL(outfile).href)
fs.rmSync(dir, { recursive: true, force: true })
const objects = new Map()
for (const object of [...Object.values(L.objectPools).flat(), ...L.lootItemKinds.filter(L.isGearKind).flatMap(L.gearObjects)])
  if (!objects.has(object.name)) objects.set(object.name, object)

const all = []
const walk = (folder) => {
  for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, item.name)
    if (item.isDirectory()) walk(full)
    else if (item.name.endsWith('.webp')) all.push(path.relative(iconRoot, full).replaceAll('\\', '/').replace(/\.webp$/, ''))
  }
}
walk(iconRoot)
all.sort()

/** Object words → the words icon file names use. Several are tried in order; the first that finds icons wins. */
const ALIASES = {
  helmet: ['helm'], 'great helm': ['greathelm'], visor: ['helm-barbute', 'helm'], skullcap: ['cap-steel', 'cap'], beret: ['cap', 'hat'],
  beanie: ['cap-knit'], 'top hat': ['tophat'], 'wide-brimmed hat': ['hat-safari', 'hat'], 'cowboy hat': ['hat-cowboy'], fedora: ['hat-fedora'],
  cowl: ['hood'], headscarf: ['headwrap'], turban: ['headwrap'], headband: ['bandana', 'headwrap'], tiara: ['crown'], circlet: ['crown'],
  bonnet: ['hat'], veil: ['hood'], 'face mask': ['mask'], earmuffs: ['cap-knit'], 'traffic cone': ['hat-pointed'], 'shadow hood': ['hood'],
  'gambler hat': ['hat'], 'ai shame cap': ['cap'], 'protective goggles': ['goggles'],
  't-shirt': ['shirt'], 'collared shirt': ['shirt'], blouse: ['shirt'], undershirt: ['shirt'], sweater: ['shirt', 'tunic'], cardigan: ['coat', 'shirt'],
  doublet: ['tunic', 'vest'], jerkin: ['vest', 'tunic'], gambeson: ['gambeson', 'padded'], dress: ['dress', 'robe'], corset: ['corset', 'vest'],
  bodice: ['vest', 'corset'], poncho: ['cloak', 'poncho'], tabard: ['shirt', 'robe'], surcoat: ['shirt', 'robe'], cuirass: ['breastplate', 'cuirass'],
  'tactical vest': ['vest'], 'exosuit chestplate': ['breastplate', 'armor'], bathrobe: ['robe'], 'cheese grater vest': ['vest'], chainmail: ['chainmail', 'mail'],
  apron: ['apron', 'robe'], 'mechanic overalls': ['overalls', 'shirt'], 'crafting apron': ['apron'], 'pet handler jacket': ['jacket', 'coat'],
  'biscuit pocket vest': ['vest'], 'bombproof jacket': ['jacket', 'coat'], 'goblin blast apron': ['apron'], 'deep pocket coat': ['coat'], 'treasure vest': ['vest'],
  trousers: ['pants'], jeans: ['pants'], chinos: ['pants'], slacks: ['pants'], leggings: ['leggings', 'pants'], tights: ['pants'], shorts: ['shorts'],
  'cargo pants': ['pants'], sweatpants: ['pants'], joggers: ['pants'], skirt: ['skirt'], kilt: ['skirt', 'kilt'], breeches: ['pants'], culottes: ['pants'],
  hakama: ['pants'], chaps: ['pants'], loincloth: ['loincloth', 'shorts'], sarong: ['skirt'], 'wrap skirt': ['skirt'], 'harem pants': ['pants'],
  overtrousers: ['pants'], greaves: ['greaves', 'leg'], cuisses: ['cuisses', 'leg'], tassets: ['tassets', 'leg'], 'exosuit leg armor': ['leg'],
  'armored underpants': ['shorts', 'pants'], 'lucky underpants': ['shorts', 'pants'],
  'arm warmers': ['bracer'], 'detachable sleeves': ['bracer', 'armband'], 'arm wraps': ['wrap', 'bracer'], armbands: ['armband', 'bracer'],
  brassards: ['bracer'], vambraces: ['bracer'], bracers: ['bracer'], pauldrons: ['pauldron'], spaulders: ['pauldron'], rerebraces: ['bracer'],
  couters: ['bracer'], 'archery armguards': ['bracer'], 'compression sleeves': ['bracer'], 'armored sleeves': ['bracer'], 'exosuit arm modules': ['bracer'],
  'elbow pads': ['bracer'], sleeves: ['bracer'], 'arm guards': ['bracer'],
  'ankle boots': ['boots'], 'knee-high boots': ['boots'], 'combat boots': ['boots'], 'riding boots': ['boots'], 'work boots': ['boots'],
  'hiking boots': ['boots'], sandals: ['sandals'], slippers: ['shoes', 'slippers'], sneakers: ['shoes'], 'dress shoes': ['shoes'], moccasins: ['shoes'],
  clogs: ['shoes'], sabatons: ['sabatons', 'boots'], 'powered boots': ['boots'], 'clown shoes': ['shoes'], 'silent boots': ['boots'], 'tracking boots': ['boots'],
  'hunter gaiters': ['boots'],
  'cloth gloves': ['glove'], 'leather gloves': ['glove'], 'fingerless gloves': ['glove'], gloves: ['glove'], mittens: ['glove', 'mitten'],
  gauntlets: ['gauntlet'], 'armored gauntlets': ['gauntlet'], 'hand wraps': ['wrap', 'glove'], handguards: ['gauntlet', 'glove'],
  'padded gloves': ['glove'], 'tactical gloves': ['glove'], 'climbing gloves': ['glove'], "alchemist's gloves": ['glove'], 'insulated gloves': ['glove'],
  'clawed gloves': ['claw', 'glove'], 'exosuit gloves': ['gauntlet'], 'oven mitts': ['glove'], buckler: ['buckler', 'shield'], 'defensive buckler': ['buckler', 'shield'],
  'tower shield': ['shield'],
  earrings: ['pendant'], 'nose piercing': ['ring'], anklet: ['bracelet'], cufflinks: ['brooch', 'pin'], sash: ['belt', 'sash'], scarf: ['scarf'],
  necktie: ['handkerchief'], 'bow tie': ['handkerchief'], eyeglasses: ['glasses'], eyepatch: ['eyepatch', 'patch'], wristwatch: ['watch', 'bracelet'],
  'belt pouch': ['pouch'], holster: ['holster', 'belt'], bandolier: ['bandolier', 'belt'], quiver: ['quiver'], backpack: ['backpack'], badge: ['badge', 'pin', 'brooch'],
  'purple plume': ['feather'], lanyard: ['necklace'], medallion: ['medallion', 'amulet'], 'assassin signet': ['ring'], 'poison locket': ['locket', 'pendant'],
  'shadow pin': ['pin', 'brooch'], 'tracking charm': ['charm', 'amulet'], 'hunter pendant': ['pendant'], 'bounty badge': ['badge', 'brooch'],
  'explosive belt': ['belt'], 'goblin fuse ring': ['ring'], 'tool belt': ['belt'], 'gear bracelet': ['bracelet'], 'engineer badge': ['badge', 'brooch'],
  'treat pouch': ['pouch'], 'pet handler charm': ['charm', 'amulet'], 'collar clip': ['collar', 'pin'], 'treasure keyring': ['key'], 'coin purse': ['pouch', 'purse'],
  'inventory pin': ['pin', 'brooch'], 'lucky horseshoe': ['horseshoe'], 'poker chip pendant': ['pendant'], 'ai penalty badge': ['badge', 'brooch'],
  'loaded dice charm': ['dice', 'charm'],
  stiletto: ['dagger'], kukri: ['dagger', 'knife'], shortsword: ['sword-short', 'shortsword', 'sword'], 'arming sword': ['sword'], longsword: ['sword-long', 'sword'],
  greatsword: ['greatsword', 'sword'], rapier: ['rapier', 'sword'], saber: ['saber', 'sword'], scimitar: ['scimitar', 'sword'], katana: ['katana', 'sword'],
  'battle axe': ['axe'], greataxe: ['greataxe', 'axe'], hatchet: ['hatchet', 'axe'], morningstar: ['morningstar', 'flail', 'mace'], maul: ['maul', 'hammer'],
  pike: ['pike', 'spear'], halberd: ['halberd', 'glaive'], quarterstaff: ['staff'], garrote: ['garrote', 'whip', 'rope'], 'poison needle': ['needle', 'dart'],
  razor: ['razor', 'knife'], 'meat cleaver': ['knife-cleaver', 'cleaver', 'axe'], pitchfork: ['pitchfork', 'trident'], chainsaw: ['chainsaw', 'saw'], 'spiked plunger': ['mace', 'club'],
  'frying pan': ['pot', 'spatula'], crowbar: ['crowbar', 'club'],
  shortbow: ['shortbow', 'bow'], longbow: ['longbow', 'bow'], 'recurve bow': ['bow'], 'compound bow': ['bow'], 'hand crossbow': ['crossbow'],
  'heavy crossbow': ['crossbow'], 'repeating crossbow': ['crossbow'], slingshot: ['sling'], blowgun: ['blowgun', 'dart'], 'harpoon launcher': ['harpoon', 'crossbow'],
  'matchlock musket': ['musket', 'rifle'], 'flintlock pistol': ['pistol'], blunderbuss: ['blunderbuss', 'musket', 'rifle'], 'percussion revolver': ['revolver', 'pistol'],
  'lever-action rifle': ['rifle'], 'bolt-action rifle': ['rifle'], 'semi-automatic pistol': ['pistol'], 'pump-action shotgun': ['shotgun', 'rifle'],
  'submachine gun': ['gun', 'rifle'], 'assault rifle': ['rifle'], 'sniper rifle': ['rifle'], 'light machine gun': ['gun', 'rifle'], 'laser pistol': ['pistol'],
  'laser rifle': ['rifle'], 'plasma rifle': ['rifle'], railgun: ['rifle', 'gun'],
  'socket wrench': ['wrench'], ratchet: ['wrench'], 'jumper cables': ['cable', 'rope'], 'grease gun': ['oil', 'can'], toolbox: ['toolbox', 'chest'],
  'soldering iron': ['iron', 'tongs'], 'alchemy kit': ['alembic', 'flask'], 'crafting hammer': ['hammer'], 'needle kit': ['needle'], 'salvage magnet': ['magnet'],
  'portable workbench': ['anvil', 'bench'], 'material satchel': ['satchel', 'bag'], 'map case': ['map', 'scroll'], 'canoe paddle': ['paddle', 'oar'],
  'foldable shovel': ['shovel'], 'treasure scoop': ['shovel', 'scoop'], 'loot sack': ['sack', 'bag'], 'coin sorter': ['coins', 'coin'],
  'inventory ledger': ['book', 'ledger'], 'dice cup': ['dice', 'cup'], 'gambling chips': ['chip', 'coins'], 'scratcher stylus': ['stylus', 'pen'],
  'roulette wheel': ['wheel', 'dice'], detonator: ['detonator'], 'goblin blast kit': ['bomb'], 'bomb disposal spoon': ['spoon'], 'pet brush': ['brush'],
  'treat dispenser': ['jar', 'bag'], 'squeaky bone': ['bone'], 'pet training whistle': ['whistle'], 'participation trophy': ['trophy', 'chalice', 'goblet'],
  'toilet brush': ['brush'], 'complaint form': ['paper', 'scroll'], 'selfie stick': ['stick', 'wand'], 'tax receipt': ['paper', 'scroll'],
  'divorce papers': ['paper', 'scroll'],
  warhammer: ['hammer'], 'salvage magnet': ['horseshoe'], 'canoe paddle': ['staff'], 'bomb disposal spoon': ['ladle'], 'treat dispenser': ['jar', 'pouch'],
  'crafting apron': ['robe'], 'goblin blast apron': ['robe'], earring: ['pendant'], tie: ['handkerchief', 'choker'], tunic: ['shirt', 'robe'],
  scarf: ['handkerchief', 'sash'], backpack: ['pack'], 'poison needle': ['dart', 'needle'],
}

/** Where an object's icons are looked for first. */
const homes = (object) => {
  if (object.type === 'weapon') return object.slot === 'ranged' ? ['weapons/bows/', 'weapons/crossbows/', 'weapons/guns/', 'weapons/slings/', 'weapons/'] : ['weapons/']
  if (object.type === 'equipment') {
    const slot = { Head: ['equipment/head/'], Torso: ['equipment/chest/|equipment/body/|equipment/back/'], Legs: ['equipment/leg/'], Feet: ['equipment/feet/'],
      Hands: ['equipment/hand/|equipment/shield/'], Arms: ['equipment/wrist/|equipment/shoulder/'],
      Accessory: ['equipment/neck/|equipment/finger/|equipment/waist/|equipment/back/', 'equipment/'] }[object.slot]
    return [...(slot ?? []), 'equipment/']
  }
  return ['tools/', 'sundries/', 'commodities/', 'containers/', 'weapons/', 'equipment/']
}
const singular = (word) => word.replace(/(?<=[a-z]{3})s$/, '')
/** True when an icon's file name names this word: a whole dash-separated part, or the start of one (helm → helmet). */
const names = (icon, word) => {
  const file = icon.slice(icon.lastIndexOf('/') + 1)
  if (word.includes('-')) return file === word || file.startsWith(`${word}-`) || file.includes(`-${word}-`) || file.endsWith(`-${word}`)
  return file.split('-').some((part) => singular(part) === singular(word))
}

const PER_OBJECT = 8
const result = {}
const unmatched = []
for (const [name, object] of objects) {
  const key = name.toLowerCase()
  // The whole name first ("gas mask" → gas-mask-…), then its last word.
  const words = ALIASES[key] ?? [...(key.includes(' ') ? [key.replaceAll(' ', '-')] : []), ...(ALIASES[key.split(' ').pop()] ?? [key.split(' ').pop()])]
  let hits = []
  /** Icons whose file name starts with the word (helm-…) beat ones that only contain it (collar-…-ring). */
  const best = (icons, word) => {
    const leading = icons.filter((icon) => icon.slice(icon.lastIndexOf('/') + 1).startsWith(word.split('-')[0]))
    return leading.length ? leading : icons
  }
  for (const word of words) {
    for (const home of homes(object)) {
      hits = best(all.filter((icon) => home.split('|').some((folder) => icon.startsWith(folder)) && names(icon, word)), word)
      if (hits.length) break
    }
    if (!hits.length) hits = best(all.filter((icon) => /^(equipment|weapons|tools|sundries|commodities|containers)\//.test(icon) && names(icon, word)), word)
    if (hits.length) break
  }
  if (!hits.length) {
    unmatched.push(name)
    continue
  }
  const step = hits.length / Math.min(PER_OBJECT, hits.length)
  result[name] = Array.from({ length: Math.min(PER_OBJECT, hits.length) }, (_, i) => hits[Math.floor(i * step)])
}

const lines = Object.entries(result).map(([name, icons]) => `  ${JSON.stringify(name)}: [${icons.map((icon) => `'${icon}'`).join(', ')}],`)
fs.writeFileSync(
  path.join(ROOT, 'src', 'import', 'loot-icons.ts'),
  `// Generated by tools/build-loot-icons.mjs from Foundry's core icons. Do not edit by hand.\n/** Each loot generator object → core icons (no extension) whose file name names it. */\nexport const LOOT_ICONS: Record<string, string[]> = {\n${lines.join('\n')}\n}\n`,
)
console.log(`${Object.keys(result).length} objects matched; no icon for: ${unmatched.join(', ') || 'none'}`)
