/**
 * Picks one of Foundry's core icons (icons/...) for a skill, spell or item from its name, so compendium
 * entries and imported crawlers don't all share one icon per type. The first rule whose pattern matches
 * the name wins; with none, the item's slot or weapon kind picks a folder. A rule naming a whole folder
 * (ending in / or -) picks among that folder's icons in ICON_SETS by a hash of the name, so the choice is
 * stable across builds. tools/build-icon-sets.mjs refreshes ICON_SETS from a Foundry install.
 */
import { ICON_SETS } from './icon-sets.ts'
import { LOOT_ICONS } from './loot-icons.ts'

type Rule = [RegExp, string, string[]?]
const SPELL = ['spell']
const ITEM = ['loot', 'consumable', 'equipment', 'tattoo']

export const ICON_RULES: Rule[] = [
  // ----- spells (checked first: spell names reuse weapon and skill words) -----
  [/wall of fire/i, 'magic/fire/barrier-wall-flame-ring-yellow', SPELL],
  [/fireball|fireblast/i, 'magic/fire/projectile-fireball-orange', SPELL],
  [/fire fingers|ember/i, 'magic/fire/flame-burning-hand-orange', SPELL],
  [/\bhot\b|aura of fire/i, 'magic/fire/flame-burning-embers-orange', SPELL],
  [/torch/i, 'magic/light/torch-fire-orange', SPELL],
  [/\bsol|\bsun/i, 'magic/light/explosion-star-large-orange', SPELL],
  [/ice blast|icicle/i, 'magic/water/projectile-icecicle', SPELL],
  [/frost|\brime\b|ice\b|cold/i, 'magic/water/barrier-ice-crystal-wall-jagged-blue', SPELL],
  [/lightning bolt/i, 'magic/lightning/bolt-forked-large-blue', SPELL],
  [/thunder|lash/i, 'magic/lightning/bolt-strike-streak-yellow', SPELL],
  [/shock|static|jab/i, 'magic/lightning/bolt-strike-blue', SPELL],
  [/bang/i, 'magic/sonic/explosion-shock-wave-teal', SPELL],
  [/water breathing/i, 'magic/water/bubbles-air-water-blue', SPELL],
  [/puddle|water/i, 'magic/water/wave-water-blue', SPELL],
  [/heal critter|heal pet/i, 'magic/life/heart-cross-strong-flame-purple-orange', SPELL],
  [/heal others/i, 'magic/life/heart-cross-blue', SPELL],
  [/heal self/i, 'magic/life/heart-cross-strong-green', SPELL],
  [/heal/i, 'magic/life/heart-cross-green', SPELL],
  [/second chance/i, 'magic/life/heart-area-circle-red-green', SPELL],
  [/breath/i, 'magic/air/air-wave-gust-blue', SPELL],
  [/\bair\b|\bwind/i, 'magic/air/wind-tornado-cyclone-white', SPELL],
  [/dirt|gravel|clod/i, 'magic/earth/projectile-boulder-dust', SPELL],
  [/hole|pit/i, 'magic/earth/barrier-stone-explosion-debris', SPELL],
  [/\broot/i, 'magic/nature/root-vine-entangle-foot-green', SPELL],
  [/\boak|\bbark/i, 'magic/defensive/armor-stone-skin', SPELL],
  [/vine/i, 'magic/nature/plant-sprout-hands-vines', SPELL],
  [/shell/i, 'magic/defensive/barrier-shield-dome-blue-purple', SPELL],
  [/armor/i, 'magic/defensive/shield-barrier-flaming-diamond-blue', SPELL],
  [/shield/i, 'magic/defensive/shield-barrier-blue', SPELL],
  [/drain life|siphon/i, 'magic/unholy/strike-hand-glow-pink', SPELL],
  [/soul/i, 'magic/death/skeleton-skull-soul-blue', SPELL],
  [/minion|raise|rise/i, 'magic/death/hand-dirt-undead-zombie', SPELL],
  [/turn undead/i, 'magic/holy/barrier-shield-winged-cross', SPELL],
  [/holy aura/i, 'magic/holy/angel-winged-humanoid-blue', SPELL],
  [/smite|paladin/i, 'magic/holy/projectiles-blades-salvo-yellow', SPELL],
  [/faith/i, 'magic/holy/prayer-hands-glowing-yellow', SPELL],
  [/fear/i, 'magic/death/skeleton-eye-skull-glow-orange', SPELL],
  [/confus|fog/i, 'magic/air/fog-gas-smoke-swirling-gray', SPELL],
  [/illusion/i, 'magic/defensive/illusion-evasion-echo-purple', SPELL],
  [/clockwork|triplicate/i, 'commodities/tech/cog-gear-wheel-gold', SPELL],
  [/mind|tickle|earworm/i, 'magic/control/hypnosis-mesmerism-swirl', SPELL],
  [/ping/i, 'magic/sonic/projectile-sound-rings-wave', SPELL],
  [/web/i, 'creatures/webs/web-spider-glowing-purple', SPELL],
  [/missile/i, 'magic/light/projectiles-star-purple', SPELL],
  [/astral|paw|claw/i, 'magic/light/hand-sparks-glow-yellow', SPELL],
  [/twinkle|toes/i, 'magic/light/beams-rays-orange-purple-large', SPELL],
  [/trip/i, 'magic/control/debuff-chains-ropes-blue', SPELL],
  [/\bforce\b/i, 'magic/sonic/explosion-impact-shock-wave', SPELL],
  [/\btouch/i, 'creatures/magical/humanoid-silhouette-glowing-pink', SPELL],

  // ----- items (before the weapon words: a stick of dynamite is a consumable, a loose blade is loot) -----
  [/heal pet potion/i, 'consumables/potions/bottle-bulb-corked-glowing-red', ITEM],
  [/healing potion|heal\b.*potion|potion of heal/i, 'consumables/potions/bottle-round-corked-red', ITEM],
  [/\bmana\b/i, 'consumables/potions/bottle-round-corked-blue', ITEM],
  [/skill potion|rank potion/i, 'consumables/potions/potion-bottle-corked-fancy-blue', ITEM],
  [/antidote/i, 'consumables/potions/bottle-conical-corked-green', ITEM],
  [/potion/i, 'consumables/potions/', ITEM],
  [/spell scroll|scroll of/i, 'sundries/scrolls/scroll-bound-gold-tan', ITEM],
  [/\bscrolls?\b/i, 'sundries/scrolls/', ITEM],
  [/\btome\b|\bledger\b|\bbook\b|\bdiary\b|\bguide\b/i, 'sundries/books/book-embossed-', ITEM],
  [/\breview\b|\brecipe\b|\bpaper\b|\bpage\b/i, 'sundries/documents/document-', ITEM],
  [/scratcher|coupon/i, 'sundries/misc/admission-ticket-', ITEM],
  [/\bticket\b|\btoken\b/i, 'commodities/currency/ticket', ITEM],
  [/dynamite/i, 'weapons/ammunition/explosive-dynamite', ITEM],
  [/bandage/i, 'tools/medical/bandages-gauze', ITEM],
  [/biscuit/i, 'consumables/grains/breadsticks-crackers-wrapped-ration-brown', ITEM],
  [/\btorches?\b/i, 'sundries/lights/torch-brown-lit', ITEM],
  [/\bred soul\b/i, 'commodities/gems/gem-faceted-radiant-red', ITEM],
  [/\bgreen soul\b/i, 'commodities/gems/gem-faceted-large-green', ITEM],
  [/\bcrystal\b/i, 'commodities/gems/gem-faceted-radiant-blue', ITEM],
  [/\bruby\b|\bpendant\b/i, 'commodities/gems/gem-faceted-navette-red', ITEM],
  [/\bkeys?\b/i, 'sundries/misc/key-', ITEM],
  [/cheese grater|\bchesty\b/i, 'equipment/chest/breastplate-', ITEM],
  [/\bcheese\b/i, 'consumables/food/cheese-wheel-round-yellow', ITEM],
  [/\bmeat\b/i, 'consumables/meat/steak-marbled', ITEM],
  [/\bfeet\b/i, 'consumables/meat/hock-bone-raw-pink', ITEM],
  [/\bfood\b/i, 'consumables/food/steak-aged-brown', ITEM],
  [/pudding|candy/i, 'consumables/food/candy-taffy-blue-white', ITEM],
  [/\bcasks?\b|\bbarrels?\b|coolant drum/i, 'containers/barrels/', ITEM],
  [/\bwine\b/i, 'consumables/drinks/wine-bottle-glass-white', ITEM],
  [/\bsoda\b/i, 'consumables/drinks/bottle-soda', ITEM],
  [/\bskull\b/i, 'commodities/bones/skull-', ITEM],
  [/\bcorpse\b|\bbones?\b/i, 'commodities/bones/bone-', ITEM],
  [/\bdust\b|\bsoil\b/i, 'commodities/materials/bowl-powder-', ITEM],
  [/\brope\b|\bcable\b/i, 'sundries/survival/rope-coiled-brown', ITEM],
  [/\bwebs?\b/i, 'creatures/webs/web-thin-flat-yellow', ITEM],
  [/stinger/i, 'commodities/biological/stinger-insect-yellow', ITEM],
  [/snakeskin/i, 'commodities/leather/leather-scrap-tan', ITEM],
  [/\beggs?\b/i, 'consumables/eggs/eggs-white', ITEM],
  [/shovel/i, 'tools/hand/shovel-spade-steel-grey', ITEM],
  [/\bdrill\b/i, 'tools/hand/drill-steel-brown-grey', ITEM],
  [/\bforge\b|workbench/i, 'tools/smithing/anvil', ITEM],
  [/alchemy table|arcanist/i, 'tools/laboratory/alembic-glass-ball-blue', ITEM],
  [/\btables?\b|\bdesks?\b|\bchairs?\b|\bseats\b|\bperches\b|furniture/i, 'commodities/wood/furniture-stool-brown', ITEM],
  [/\bcrates?\b|\bcaches?\b|\bcarrier\b/i, 'containers/barrels/', ITEM],
  [/luggage|duffel|\bbag\b/i, 'containers/bags/', ITEM],
  [/\bbike\b/i, 'environment/vehicles/bicycle-penny-farthing', ITEM],
  [/\btrain\b/i, 'environment/vehicles/locomotive-train-engine', ITEM],
  [/\bships?\b/i, 'environment/vehicles/boat-fishing-masted', ITEM],
  [/\bcart\b/i, 'environment/vehicles/minecart-coal', ITEM],
  [/\brims\b|\btires\b|vehicle/i, 'environment/vehicles/car-automobile-classic', ITEM],
  [/\bbattery\b|reactor/i, 'commodities/tech/battery-', ITEM],
  [/\bdoor\b/i, 'environment/wilderness/mine-interior-dungeon-door', ITEM],
  [/camera|monitor/i, 'magic/perception/orb-crystal-ball-scrying-blue', ITEM],
  [/marble|\brock\b|bricks?/i, 'commodities/stone/', ITEM],
  [/\bwood\b/i, 'commodities/wood/', ITEM],
  [/coral|shards?/i, 'commodities/gems/gem-rough-', ITEM],
  [/nickels|dimes|\bcoins?\b/i, 'commodities/currency/coins-', ITEM],
  [/blanket|clothing|\bcloth\b/i, 'commodities/cloth/', ITEM],
  [/\bbell\b/i, 'tools/instruments/bell-brass', ITEM],
  [/sundial/i, 'tools/navigation/compass-worn-copper', ITEM],
  [/weathervane/i, 'magic/air/weather-wind-gust', ITEM],
  [/\bsigns?\b/i, 'environment/settlement/sign-wood', ITEM],
  [/barriers/i, 'environment/settlement/', ITEM],
  [/teddy|bear\b/i, 'commodities/treasure/figurine-bear', ITEM],
  [/puppet/i, 'magic/control/control-influence-puppet', ITEM],
  [/cassette|phone|toaster|button/i, 'commodities/tech/', ITEM],
  [/drum kit/i, 'tools/instruments/drum-hand-tan', ITEM],
  [/\bgrail\b/i, 'magic/holy/chalice-glowing-gold', ITEM],
  [/ladder/i, 'tools/hand/ladder-common-wood', ITEM],
  [/\blight\b/i, 'commodities/treasure/lantern-stone-grey', ITEM],
  [/\btools\b/i, 'tools/hand/', ITEM],
  [/\beye\b/i, 'commodities/biological/eye-', ITEM],
  [/\bworms?\b/i, 'environment/creatures/bug-worm-', ITEM],
  [/junk|\bcrap\b|\bheap\b|buildings|rust|\bfallen\b/i, 'environment/settlement/rubble-scrap-refuse-wood-metal', ITEM],
  [/guillotine/i, 'commodities/tech/blade-mechanical-cutter', ITEM],
  [/gas cans?/i, 'commodities/tech/fuel-tank-steel', ITEM],
  [/\bspikes\b/i, 'environment/traps/metal-spikes', ITEM],
  [/\btubes\b|\bpipes\b/i, 'commodities/tech/metal-pipes', ITEM],
  [/\bframes?\b/i, 'commodities/wood/frame-construction-braced-steel', ITEM],
  [/tattoo/i, 'tools/scribal/ink-quill-pink'],
  [/\bbelt\b/i, 'equipment/waist/belt-', ITEM],
  [/\bboots\b|stiletto/i, 'equipment/feet/boots-', ITEM],
  [/\bcloak\b|\bmantle\b/i, 'equipment/back/cloak-', ITEM],
  [/\bhalo\b/i, 'commodities/treasure/crown-gold-laurel-wreath', ITEM],
  [/\bskullcap\b|helmet|\bberet\b|\bhat\b|\bcap\b|plume|couture/i, 'equipment/head/hat-', ITEM],
  [/goggles/i, 'equipment/head/goggles-leather-grey', ITEM],
  [/\bmask\b/i, 'commodities/treasure/mask-', ITEM],
  [/leggings|codpiece/i, 'equipment/leg/pants-', ITEM],
  [/elbow|wristband|bracelet/i, 'equipment/wrist/bracer-', ITEM],
  [/hand ?wraps|hand grips|gloves/i, 'equipment/hand/glove-', ITEM],
  [/buckler/i, 'equipment/shield/buckler-wooden-round-hole', ITEM],
  [/\bwand\b/i, 'weapons/wands/wand-gem-', ITEM],
  [/\bpin\b|badge|nametag|lanyard/i, 'equipment/neck/', ITEM],
  [/selfie|\bstick\b/i, 'weapons/staves/staff-simple', ITEM],
  [/\bspeck\b|\bthings\b/i, 'commodities/gems/', ITEM],
  [/addiction|euphoria|\bdts\b|well.rested/i, 'magic/control/', ITEM],

  // ----- weapons and weapon skills -----
  [/shotgun|coach gun|scattergun|double tap/i, 'weapons/guns/gun-blunderbuss-worn-brown'],
  [/handgun|pistol|sidearm/i, 'weapons/guns/gun-pistol-flintlock-metal'],
  [/crossbow/i, 'weapons/crossbows/crossbow-simple-brown'],
  [/\bbow\b/i, 'weapons/bows/shortbow-recurve-red'],
  [/slingshot|catapult/i, 'weapons/slings/slingshot-wood'],
  [/shuriken|throwing star/i, 'weapons/thrown/shuriken-blue'],
  [/javelin|spear/i, 'weapons/polearms/javelin-flared'],
  [/\blance\b/i, 'weapons/polearms/spear-flared-steel'],
  [/polearm|glaive/i, 'weapons/polearms/glaive-hooked-steel'],
  [/quarterstaff|staff/i, 'weapons/staves/staff-simple-wrapped'],
  [/warhammer|maul/i, 'weapons/hammers/hammer-war-spiked'],
  [/hatchet|\baxe\b/i, 'weapons/axes/axe-broad-black'],
  [/rapier|saber/i, 'weapons/swords/sword-guard-flanged'],
  [/longsword|\bsword\b/i, 'weapons/swords/sword-broad-worn'],
  [/samurai|katana/i, 'skills/melee/maneuver-sword-katana-yellow'],
  [/dagger|knife|knives|stabber|blade/i, 'weapons/daggers/dagger-straight-thin-black'],
  [/baton|\bclub\b/i, 'weapons/clubs/club-baton-studded'],
  [/wrench/i, 'tools/hand/wrench-adjustable-toothed'],
  [/cesta punta|catcher/i, 'sundries/sports/baseball'],
  [/herding/i, 'weapons/misc/whip-red-yellow'],
  [/improvised weapon/i, 'weapons/misc/bottle-broken'],
  [/throwing|\btoss\b/i, 'skills/ranged/bomb-grenade-thrown-gray'],
  [/aiming|\baim\b/i, 'skills/targeting/crosshair-pointed-orange'],
  [/attack of opportunity|zone of control/i, 'skills/melee/swords-parry-block-yellow'],
  [/powerful strike|slam|stomp|smush/i, 'skills/melee/strike-hammer-destructive-orange'],
  [/skull|noggin/i, 'skills/wounds/injury-face-impact-orange'],
  [/slice|talon|claw/i, 'skills/melee/strike-slashes-red'],
  [/bite\b/i, 'creatures/abilities/mouth-teeth-misshapen-pink'],
  [/choke|grapple|wrasslin|wrestl|slip the knot/i, 'skills/melee/unarmed-punch-fist'],
  [/pugilism|punch|unarmed|palm|heel striker|fist/i, 'skills/melee/unarmed-punch-fist-white'],
  [/shield block|take the hit|blade clap/i, 'skills/melee/shield-block-bash-blue'],
  [/shoulder charge/i, 'skills/movement/figure-running-gray'],
  [/dirty fighting|backfire/i, 'skills/melee/strike-dagger-poison-green'],
  [/goblin explosive|bomb/i, 'weapons/thrown/bomb-fuse-black'],
  [/incendiary/i, 'weapons/thrown/bomb-fuse-black-pink'],
  [/explosive/i, 'weapons/thrown/bomb-detonator'],
  [/ambush|pounce/i, 'skills/melee/strike-dagger-skull-white'],
  [/soldier/i, 'sundries/flags/banner-flag-pirate-swords'],
  [/tactics/i, 'sundries/gaming/chess-knight-white'],
  [/leadership/i, 'sundries/flags/banner-flag-blue'],
  // ----- defence and movement -----
  [/dodge|sidestep|reflex|light on your feet/i, 'skills/movement/feet-winged-boots-blue'],
  [/balance/i, 'magic/holy/yin-yang-balance-symbol'],
  [/running|runner|springstep/i, 'skills/movement/feet-winged-boots-glowing-yellow'],
  [/jumping|leaper/i, 'skills/movement/arrow-upward-yellow'],
  [/climbing/i, 'tools/hand/claws-climbing'],
  [/swimming/i, 'equipment/leg/shorts-trunks-swimming'],
  [/iron stomach/i, 'consumables/meat/'],
  [/cockroach/i, 'creatures/invertebrates/'],
  [/regeneration/i, 'magic/life/heart-cross-strong-flame-green'],
  [/endurance|grit/i, 'magic/life/heart-cross-strong-green'],
  [/escape|quiet passage/i, 'skills/movement/feet-winged-sandals-tan'],
  // ----- stealth, senses, social -----
  [/stealth|hide|shadow/i, 'magic/perception/shadow-stealth-eyes-purple'],
  [/sleight|light fingers/i, 'skills/social/theft-pickpocket-bribery-brown'],
  [/lockpick/i, 'tools/hand/lockpicks-steel-grey'],
  [/\bears\b/i, 'commodities/biological/ear-grey-brown'],
  [/perception|senses|sight|investigation|clue/i, 'magic/perception/eye-ringed-green'],
  [/detect lies|read the tell/i, 'magic/perception/orb-crystal-ball-scrying'],
  [/backstreet|streetwise/i, 'environment/settlement/'],
  [/find trap|detect trap/i, 'environment/traps/spike-skull-white-brown'],
  [/trap/i, 'environment/traps/cage-wooden-yellow'],
  [/find crawler|tracking|trail/i, 'tools/navigation/map-nautical-compass'],
  [/pathfind|cartograph/i, 'tools/navigation/map-marked-brown'],
  [/intimidat|hard stare/i, 'skills/social/intimidation-impressing'],
  [/taunt|needling/i, 'skills/social/'],
  [/deception|bluff|\bactor\b/i, 'commodities/treasure/mask-jeweled-gold'],
  [/diplomacy|persuasion|negotiation|haggl|charm|introduction|impression|nudge/i, 'skills/social/diplomacy-handshake-yellow'],
  [/performance/i, 'tools/instruments/lute-gold-brown'],
  [/religion/i, 'magic/holy/prayer-hands-glowing-yellow-white'],
  [/arcane/i, 'sundries/books/book-purple-glyph'],
  [/lore|science/i, 'sundries/books/book-tooled-gold-brown'],
  [/animal|creature/i, 'environment/creatures/horse-white'],
  [/riding/i, 'environment/creatures/horse-brown'],
  [/driving|road/i, 'environment/vehicles/car-automobile-classic'],
  [/chopper|rotor|pilot/i, 'environment/vehicles/plane'],
  [/survival|wilderness/i, 'environment/settlement/tent-flag'],
  // ----- crafts and trades -----
  [/cooking/i, 'tools/cooking/'],
  [/alchemy/i, 'tools/laboratory/alembic-glass-ball-blue'],
  [/infusion/i, 'tools/laboratory/injector-needle-syringe-plunger'],
  [/smithing/i, 'tools/smithing/anvil'],
  [/repair|patchwork|\bfix\b/i, 'tools/hand/wrench-adjustable-toothed'],
  [/engineering|gear head|fabricate|scrapcraft|junkyard/i, 'commodities/tech/cog-gear-crank-steel'],
  [/salvage|dumpster|discard/i, 'environment/settlement/rubble-scrap-refuse-wood-metal'],
  [/calligraph/i, 'tools/scribal/pen-stylus-pencil'],
  [/ropework/i, 'sundries/survival/rope-coiled-brown'],
  [/first aid|dressing/i, 'tools/medical/bandages-gauze'],
  [/determine value|apprais/i, 'commodities/gems/gem-faceted-diamond-blue'],
  [/scutelliphily/i, 'creatures/invertebrates/'],
  [/grip/i, 'equipment/hand/glove-'],
  [/bone/i, 'commodities/bones/bone-fragments-white'],
]

const SLOT_FOLDERS: Record<string, string> = {
  head: 'equipment/head/',
  torso: 'equipment/chest/',
  arms: 'equipment/wrist/',
  hands: 'equipment/hand/',
  legs: 'equipment/leg/',
  feet: 'equipment/feet/',
  accessory: 'equipment/neck/',
}
const FALLBACKS: Record<string, string> = {
  spell: 'magic/symbols/',
  consumable: 'consumables/potions/',
  tattoo: 'tools/scribal/ink-quill-pink',
  loot: 'containers/bags/',
}

const hash = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7)

function resolve(icon: string, name: string) {
  if (!/[/-]$/.test(icon)) return `icons/${icon}.webp`
  const set = ICON_SETS[icon]
  return set?.length ? `icons/${icon}${set[hash(name) % set.length]}.webp` : null
}

/** A core icon for this skill, spell or item, or null when nothing fits (the caller keeps its default). */
export function iconFor(type: string, name: string, system: Record<string, any> = {}): string | null {
  const rule = ICON_RULES.find(([pattern, , types]) => (!types || types.includes(type)) && pattern.test(name))
  if (rule) return resolve(rule[1], name)
  if (type === 'weapon') return resolve(system.weaponType === 'ranged' ? 'weapons/bows/' : 'weapons/swords/', name)
  if (type === 'equipment') return resolve(system.isShield ? 'equipment/shield/' : (SLOT_FOLDERS[system.slot] ?? 'equipment/neck/'), name)
  return FALLBACKS[type] ? resolve(FALLBACKS[type], name) : null
}

/**
 * A core icon for a generated loot item, from the object its name is built on ("Robust Helmet of Potent Power" →
 * a helm), or null when the name holds no generator object. LOOT_ICONS comes from tools/build-loot-icons.mjs.
 * The object sits before " of " in generated names, so that part is searched first.
 */
export function lootIconFor(name: string): string | null {
  const find = (text: string) => {
    const lower = ` ${text.toLowerCase().replace(/[^a-z0-9'-]+/g, ' ')} `
    return Object.keys(LOOT_ICONS)
      .filter((object) => lower.includes(` ${object.toLowerCase()} `))
      .sort((a, b) => b.length - a.length)[0]
  }
  const object = find(name.split(/\s+of\s+/i)[0]) ?? find(name)
  const icons = object ? LOOT_ICONS[object] : undefined
  return icons?.length ? `icons/${icons[hash(name) % icons.length]}.webp` : null
}
