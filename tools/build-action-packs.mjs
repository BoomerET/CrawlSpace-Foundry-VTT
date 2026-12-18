/**
 * The Actions and Interrupt Actions packs: common combat actions a crawler can drop onto their actions tables. And
 * the GM Macros pack: script macros for the GM's hotbar (Declare selected mobs, Revive selected mobs).
 * Written here (not read from a database) → packs-src/<pack>/*.json (committed) → packs/<pack> (LevelDB).
 *
 *   npm run packs:actions
 */
import path from 'node:path'
import { ROOT, compile, keyify, stamp, writeSource } from './lib.mjs'
import { stableId } from '../src/import/convert.ts'
import fs from 'node:fs'

const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'system.json'), 'utf8')).version

/** behavior: what using it does (see src/apps/actions-config.ts runAction); skills: preferred skills for its check. */
const ACTIONS = {
  actions: [
    {
      name: 'Make a Check',
      img: 'icons/svg/d20-black.svg',
      behavior: 'check',
      text: 'Roll a Skill or stat check for something you attempt this turn. Pick the Skill or stat when you use it.',
    },
    {
      name: 'Look for Clues',
      img: 'icons/svg/eye.svg',
      behavior: 'check',
      skills: 'Perception, Investigation',
      text: 'Study a foe (usually a Boss) for something the party can use against it. Roll Perception, Investigation or a fitting Skill.',
    },
    {
      name: 'Move',
      img: 'icons/svg/walk.svg',
      behavior: 'move',
      text: 'Travel up to your Move plus your Step.',
    },
    {
      name: 'Bump Fists',
      img: 'icons/skills/melee/unarmed-punch-fist.webp',
      behavior: 'bumpFists',
      text: 'Bump fists with another crawler, or a friendly NPC, mercenary or tourist. Afterwards you can message each other in the Chat Log.',
    },
    {
      name: 'Retrieve',
      img: 'icons/svg/item-bag.svg',
      text: 'Take an item from your inventory or the world: into your hand, onto the ground, or onto your Hotlist.',
    },
    {
      name: 'Use Hotlist Item',
      img: 'icons/svg/chest.svg',
      behavior: 'hotlist',
      text: 'Use a potion, scroll, tool or other item on your Hotlist. Pick the item when you use it.',
    },
    {
      name: 'Call a Play',
      img: 'icons/skills/social/diplomacy-handshake-yellow.webp',
      behavior: 'callPlay',
      text: 'Shout a play to one targeted ally: roll 2d6 and keep the highest. The ally adds it to their next Check; if that Check would succeed without it, it adds to the damage instead.',
    },
    {
      name: 'Help',
      img: 'icons/skills/social/intimidation-impressing.webp',
      behavior: 'help',
      text: 'Outside combat, help one targeted ally with a Skill Check before they roll: 1d6 if you have Ranks in the skill, 1d2 if not. Not for Stat Checks or Party Checks.',
    },
  ],
  'interrupt-actions': [
    {
      name: 'Evade',
      img: 'icons/svg/wingfoot.svg',
      behavior: 'evade',
      text: 'Roll an Evade check against an attack aimed at you. Each attack this round gets its own Evade check.',
    },
    {
      name: 'Intervene',
      img: 'icons/svg/angel.svg',
      behavior: 'intervene',
      formula: '1d6',
      text: 'Roll 1d6 and add it to a party member’s failed d20 roll, after it is known whether that roll succeeded (combat only; not Stat Checks or a Natural 1). Use the Intervene button on the roll’s chat card.',
    },
    {
      name: 'Catcher',
      img: 'icons/svg/shield.svg',
      behavior: 'catch',
      skills: 'Catcher',
      text: 'Step in and take a hit meant for another party member. You can’t Evade the damage you catch. Your Catcher skill’s Ranks add DR against it (+5 at Ranks 5, 10 and 15). Without the skill you can still catch; on the tutorial floors (1 to 3) that puts Catcher on your sheet at Rank 0, to learn at upkeep.',
    },
    {
      name: 'Taunt',
      img: 'icons/svg/terror.svg',
      behavior: 'taunt',
      skills: 'Taunt',
      text: 'Try to pull attacks announced against your allies onto yourself instead: a Taunt check against the mob’s INT; an Amazing success takes one more attack, a Critical two more. You may still Evade them (free from Rank 5, with Advantage from Rank 15). Without the skill you roll CHA at Disadvantage; on the tutorial floors (1 to 3) that puts Taunt on your sheet at Rank 0, to learn at upkeep.',
    },
    {
      name: 'Use Hotlist Item (Healing)',
      img: 'icons/svg/heal.svg',
      behavior: 'hotlistHealing',
      text: 'Use a healing item, healing scroll or healing spell from your Hotlist. Only healing items can be used as an Interrupt.',
    },
  ],
}

/** GM macros (script): command runs on the GM's client. */
const GM_MACROS = [
  {
    name: 'Declare Selected Mobs',
    img: 'icons/svg/combat.svg',
    command: '// Target a crawler, select the mob tokens that attack it, pick their attacks and Declare.\ngame.crawlspace.declareSelected()',
  },
  {
    name: 'Revive Selected Mobs',
    img: 'icons/magic/life/heart-cross-strong-flame-green.webp',
    command: '// Select dead mob tokens: each goes back to 1 health slot, and its dead status and defeated mark come off.\ngame.crawlspace.reviveSelected()',
  },
]

const SRC = path.join(ROOT, 'packs-src')
const OUT = path.join(ROOT, 'packs')
// Only these packs are rebuilt, so only they need to be closed.
for (const pack of [...Object.keys(ACTIONS), 'gm-macros']) {
  const dir = path.join(OUT, pack)
  if (!fs.existsSync(dir)) continue
  try {
    fs.renameSync(dir, `${dir}.closed-check`)
    fs.renameSync(`${dir}.closed-check`, dir)
  } catch {
    throw new Error(`Foundry has the ${pack} pack open. Close Foundry (or the world using it) and run this again. Nothing was changed.`)
  }
}
for (const [pack, entries] of Object.entries(ACTIONS)) {
  const kind = pack === 'actions' ? 'action' : 'interrupt'
  const docs = entries.map((entry, index) =>
    keyify(
      stamp({
        _id: stableId(`crawlspace-actions/${pack}/${entry.name}`),
        name: entry.name,
        type: 'action',
        img: entry.img,
        sort: (index + 1) * 100,
        system: {
          description: `<p>${entry.text}</p>`,
          notes: '',
          source: { database: '', id: null, book: '', pages: '' },
          kind,
          behavior: entry.behavior ?? '',
          skills: entry.skills ?? '',
          formula: entry.formula ?? '',
        },
        effects: [],
        folder: null,
        flags: {},
      }, version),
      'items',
    ),
  )
  writeSource(path.join(SRC, pack), docs)
  await compile(path.join(SRC, pack), path.join(OUT, pack))
  console.log(`${pack}: ${docs.length} actions`)
}

const macros = GM_MACROS.map((entry, index) =>
  keyify(
    stamp({
      _id: stableId(`crawlspace-actions/gm-macros/${entry.name}`),
      name: entry.name,
      type: 'script',
      img: entry.img,
      scope: 'global',
      command: entry.command,
      author: null,
      ownership: { default: 0 },
      sort: (index + 1) * 100,
      folder: null,
      flags: {},
    }, version),
    'macros',
  ),
)
writeSource(path.join(SRC, 'gm-macros'), macros)
await compile(path.join(SRC, 'gm-macros'), path.join(OUT, 'gm-macros'))
console.log(`gm-macros: ${macros.length} macros`)
