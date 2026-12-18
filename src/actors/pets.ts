/**
 * Pets, mounts and minions in play: guiding and taming checks, level-ups with their crawler, stat points, role and
 * ability items with their picks, Regeneration, and the Bereft Minions a dead controller leaves behind.
 * Numbers come from rules/pets.ts.
 */
import { STATS } from '../config'
import { penaltyModifiers, rollCheck } from '../dice/rolls'
import { useAction } from '../combat/economy'
import { findCompendiumEntry } from '../import/fill-damage'
import { DAY_SECONDS } from '../rules/time'
import { canAssignStats } from '../rules/upkeep'
import {
  PET_START,
  PET_STAT_KEYS,
  animalDifficulty,
  guideResult,
  petLevelAfterCrawlerLevels,
  petPendingStatPoints,
  regenerationAfterDeath,
  tameResult,
  tameStep,
  tierOf,
} from '../rules/pets'
import { chooseBenefits, resolveOwnChoices } from '../apps/build-drop'
import { followersOf } from './companions'

const { DialogV2 } = foundry.applications.api
const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Pet.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Pet.${key}`))

/** Ability categories for pets and mounts: a role, a level 1 special ability, a level 15 benefit, a mount upgrade. */
export const FOLLOWER_ABILITY_CATEGORIES = ['petRole', 'petSpecial', 'petMature', 'mountUpgrade'] as const

const ANIMAL_HANDLING = /^animal handling$/i

/** The crawler a follower answers to. */
export const masterOf = (actor: any) => (actor?.system?.master ? fromUuidSync(actor.system.master) : null)

const card = (actor: any, html: string) => ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content: `<div class="crawl-card">${html}</div>` })

/**
 * The crawler's Animal Handling check against a difficulty: their skill if they have it, else a plain CHA check.
 * Returns the outcome tier, or null when cancelled.
 */
async function animalHandling(crawler: any, label: string, difficulty: number | null, fast = false) {
  const skill = crawler.items.find((item: any) => item.type === 'skill' && ANIMAL_HANDLING.test(item.name))
  const modifiers = skill
    ? skill.checkModifiers()
    : [{ label: STATS.cha.label, value: Number(crawler.system.statMod?.('CHA')) || 0, stat: 'cha' }]
  const result = await rollCheck(crawler, { label, kind: 'check', modifiers, sources: [skill?.name ?? 'Animal Handling'], difficulty, fast })
  return result ? tierOf(result.outcome ?? 'Hit') : null
}

/** Pets, mounts and minions get the Evade Interrupt as a built-in ability (vehicles don't). */
export const hasFollowerEvade = (actor: any) => actor?.type === 'minion' || (actor?.type === 'companion' && actor.system.kind !== 'vehicle')

/**
 * The follower's Evade Interrupt: an Evade check, in or out of combat. In combat it uses the follower's Evade
 * Interrupt, once a round however many attacks it answers (combat/economy.ts), as a crawler's Evade does.
 */
export async function followerEvade(actor: any, options: { fast?: boolean } = {}) {
  const result = await rollCheck(actor, {
    label: game.i18n.localize('CRAWLSPACE.Pet.Evade'),
    kind: 'evade',
    modifiers: [{ label: game.i18n.localize('CRAWLSPACE.Stat.Evade'), value: Number(actor.system.evade?.total) || 0 }, ...penaltyModifiers(actor)],
    fast: options.fast,
  })
  if (result) await useAction(actor, { kind: 'interrupt', label: game.i18n.localize('CRAWLSPACE.Pet.Evade'), key: 'evade' })
  return result
}

/** Copies Clockwork Triplicate made of this follower (clockwork.ts). */
export const clockworkCopiesOf = (actor: any): any[] =>
  (canvas?.scene?.tokens ?? []).filter((token: any) => token.flags?.crawlspace?.clockwork?.actorUuid === (actor.isToken ? actor.token?.actor?.uuid ?? actor.uuid : actor.uuid) && token.flags.crawlspace.clockwork.copy)

/** Does a Clockwork Triplicate on this follower come from a caster at Rank 15 (its copies follow commands)? */
const copiesFollow = (actor: any) => actor.effects.some((effect: any) => effect.active && Number(effect.flags?.crawlspace?.clockwork?.rank) >= 15)

/**
 * Command a follower. A pet is guided into the fight with an Int-Opposed Animal Handling check (an Action); a
 * minion takes the command as written. Clockwork copies follow suit at Rank 15.
 */
export async function commandFollower(actor: any, options: { fast?: boolean } = {}) {
  const crawler = masterOf(actor)
  if (actor.type === 'minion' || actor.system.minion?.temporary) {
    const command = await DialogV2.prompt({
      window: { title: t('Command') },
      content: `<label>${esc(t('CommandPrompt'))}<input type="text" name="command" value="${esc(actor.system.command ?? '')}" autofocus></label>`,
      rejectClose: false,
      ok: { callback: (_event: Event, button: any) => String(button.form.elements.command.value ?? '').trim() },
    })
    if (command === null || command === undefined) return null
    if (actor.type === 'minion') await actor.update({ 'system.command': command, 'system.bereft': false })
    return card(actor, `<p>${t('Commanded', { name: esc(actor.name), command: esc(command) })}</p>${followSuitNote(actor)}`)
  }
  if (!crawler) return ui.notifications.warn(t('NoCrawler'))
  const difficulty = animalDifficulty(actor.system.attributes.int.mod, actor.system.floor)
  const tier = await animalHandling(crawler, t('GuideLabel', { name: actor.name }), difficulty, options.fast)
  if (!tier) return null
  const result = guideResult(tier)
  return card(actor, `<p><b>${esc(actor.name)}</b>: ${t(`GuideResult.${result}`)}</p>${followSuitNote(actor)}`)
}

function followSuitNote(actor: any) {
  const copies = clockworkCopiesOf(actor)
  if (!copies.length) return ''
  return `<p class="hint">${copiesFollow(actor) ? t('CopiesFollow', { count: copies.length }) : t('CopiesNeedCommands', { count: copies.length })}</p>`
}

/** Taming: one step up the attitude ladder for the right success; a Major Fail locks it for a week. */
export async function tameFollower(actor: any, options: { fast?: boolean } = {}) {
  const crawler = masterOf(actor) ?? game.user.character
  if (!crawler) return ui.notifications.warn(t('NoCrawler'))
  const attitude = actor.system.pet.attitude
  const step = tameStep(attitude)
  if (!step) return ui.notifications.info(t('AlreadyBonded', { name: actor.name }))
  const locked = Number(actor.system.pet.tameLockedUntil)
  if (Number.isFinite(locked) && locked > game.time.worldTime) return ui.notifications.warn(t('TameLocked', { name: actor.name }))
  const difficulty = animalDifficulty(actor.system.attributes.int.mod, actor.system.floor)
  const tier = await animalHandling(crawler, t('TameLabel', { name: actor.name, next: t(`Attitude.${step.next}`) }), difficulty, options.fast)
  if (!tier) return null
  const result = tameResult(attitude, tier)
  const update: Record<string, unknown> = { 'system.pet.attitude': result.attitude }
  if (result.outcome === 'lockout' || result.outcome === 'attacks') update['system.pet.tameLockedUntil'] = game.time.worldTime + 7 * DAY_SECONDS
  await actor.update(update)
  return card(actor, `<p>${t(`TameResult.${result.outcome}`, { name: esc(actor.name), attitude: t(`Attitude.${result.attitude}`) })}</p>`)
}

/**
 * A crawler's level-up, however it came (Party Upkeep, grinding, Personal Space training, a level award): each pet
 * gains two levels per crawler level until level 15, then one. Grinding hours themselves never reach the pet; only
 * the crawler's levels do. Returns report lines.
 */
export async function levelPetsWith(crawler: any, gained = 1): Promise<string[]> {
  const lines: string[] = []
  if (!(gained > 0)) return lines
  for (const pet of followersOf(crawler).filter((actor: any) => actor.type === 'companion' && actor.system.kind === 'pet')) {
    const before = Number(pet.system.level) || 1
    const level = petLevelAfterCrawlerLevels(before, gained)
    // A pet follows its crawler's owners (companions.ts); one this user can't edit is left to its own owners.
    if (level === before || !pet.isOwner) continue
    await pet.update({ 'system.level': level })
    lines.push(t('LevelledUp', { name: pet.name, level, points: petPendingStatPoints(level, pet.system.pet.allocatedThrough) }))
  }
  return lines
}

/**
 * Place a pet's waiting stat points: 3 per level gained, anywhere but INT. They work like a crawler's, so they wait
 * for Floor 3 as a crawler's do; until then they bank.
 */
export async function assignPetStats(actor: any) {
  const points = petPendingStatPoints(actor.system.level, actor.system.pet.allocatedThrough)
  if (!points) return ui.notifications.info(game.i18n.localize('CRAWLSPACE.Upkeep.NoPoints'))
  if (!canAssignStats(Number(actor.system.floor) || 0)) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Upkeep.FloorThree'))
  const content = `<p>${esc(t('AssignHint', { points }))}</p>${PET_STAT_KEYS.map(
    (key) => `<div class="form-group"><label>${STATS[key].label} (${actor.system.attributes[key].value ?? 0})</label><input type="number" name="${key}" value="0" min="0" step="1"></div>`,
  ).join('')}`
  const additions = await DialogV2.prompt({
    window: { title: game.i18n.localize('CRAWLSPACE.Upkeep.Assign') },
    content,
    rejectClose: false,
    ok: { callback: (_event: Event, button: any) => Object.fromEntries(PET_STAT_KEYS.map((key) => [key, Math.max(0, Math.floor(Number(button.form.elements[key].value) || 0))])) },
  })
  if (!additions) return
  const total = Object.values(additions as Record<string, number>).reduce((sum, value) => sum + value, 0)
  if (total !== points) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Upkeep.AssignAll', { points }))
  const update: Record<string, number> = { 'system.pet.allocatedThrough': actor.system.level }
  for (const key of PET_STAT_KEYS) update[`system.attributes.${key}.value`] = (Number(actor.system.attributes[key].value) || 0) + (additions as any)[key]
  return actor.update(update)
}

/* Role and ability items --------------------------------------------------------------------------------------- */

const categoryOf = (item: any) => (item?.type === 'ability' ? String(item.system?.category ?? '') : '')

/** Every pet Special Ability item there is: the world's, then the Item compendia's (by name, first one wins). */
async function specialAbilities(category = 'petSpecial') {
  const found = new Map<string, { name: string; uuid: string; description: string }>()
  for (const item of game.items) if (categoryOf(item) === category) found.set(item.name.toLowerCase(), { name: item.name, uuid: item.uuid, description: item.system.description })
  for (const pack of game.packs) {
    if (pack.documentName !== 'Item') continue
    const index = await pack.getIndex({ fields: ['system.category', 'system.description'] })
    for (const entry of index)
      if (entry.type === 'ability' && entry.system?.category === category && !found.has(entry.name.toLowerCase()))
        found.set(entry.name.toLowerCase(), { name: entry.name, uuid: entry.uuid, description: entry.system?.description ?? '' })
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Ask which special abilities a role (or a treat) gives: `count` different ones the pet doesn't have. */
async function pickSpecials(actor: any, item: any, count: number, leaving: Set<string> = new Set()): Promise<any[] | null> {
  // What the pet already has can't be picked again, unless it goes with the role being replaced.
  const owned = new Set(actor.items.filter((owned: any) => !leaving.has(owned.id)).map((owned: any) => owned.name.toLowerCase()))
  const options = (await specialAbilities()).filter((option) => !owned.has(option.name.toLowerCase()))
  if (!options.length) {
    ui.notifications.warn(t('NoSpecials'))
    return []
  }
  const boxes = options
    .map((option, index) => {
      const text = foundry.utils.escapeHTML(String(option.description ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      return `<label class="pet-special"><input type="checkbox" name="pick" value="${index}"> <b>${esc(option.name)}</b> <small>${text}</small></label>`
    })
    .join('')
  const picked = await DialogV2.prompt({
    window: { title: item.name },
    classes: ['crawlspace', 'crawl-pet-specials'],
    content: `<p>${esc(t('PickSpecials', { count }))}</p><div class="pet-special-list">${boxes}</div>`,
    rejectClose: false,
    ok: {
      callback: (_event: Event, button: any) => [...button.form.querySelectorAll('input[name=pick]:checked')].map((input: HTMLInputElement) => Number(input.value)),
    },
  })
  if (!picked) return null
  if ((picked as number[]).length !== count) {
    ui.notifications.warn(t('PickExactly', { count }))
    return null
  }
  return Promise.all((picked as number[]).map((index) => fromUuid(options[index].uuid)))
}

/** An ability item ready to sit on the actor: its own choices made ("Taunt or Catcher"). Null when cancelled. */
async function withChoices(actor: any, item: any) {
  const picks = await chooseBenefits(actor, item)
  if (!picks) return null
  const data = item.pack ? game.items.fromCompendium(item) : item.toObject()
  delete data._id
  data.effects = resolveOwnChoices(data.effects ?? [], picks)
  return data
}

/**
 * A pet role, special ability, level 15 benefit or mount upgrade dropped on a pet or mount: its choices are asked,
 * a role's (or treat's) special abilities are picked, and a new role replaces the old one with what it gave.
 */
export async function applyFollowerAbility(actor: any, item: any) {
  const category = categoryOf(item)
  // A new role replaces the old one and what it gave, once its own choices are made (a cancel keeps the old one).
  let leaving: any[] = []
  if (category === 'petRole') {
    const current = actor.items.filter((owned: any) => categoryOf(owned) === 'petRole')
    if (current.length) {
      const ok = await DialogV2.confirm({
        window: { title: item.name },
        content: `<p>${esc(t('ReplaceRole', { old: current.map((owned: any) => owned.name).join(', '), new: item.name }))}</p>`,
        rejectClose: false,
      })
      if (!ok) return null
      const names = new Set(current.map((owned: any) => owned.name))
      leaving = [...current, ...actor.items.filter((owned: any) => names.has(owned.flags?.crawlspace?.grantedBy))]
    }
  }
  const data = await withChoices(actor, item)
  if (!data) return null
  const count = Math.max(0, Math.floor(Number(item.system?.petPicks) || 0))
  const specials = count ? await pickSpecials(actor, item, count, new Set(leaving.map((owned: any) => owned.id))) : []
  if (!specials) return null
  const extra: any[] = []
  for (const special of specials) {
    const resolved = await withChoices(actor, special)
    if (!resolved) return null
    foundry.utils.setProperty(resolved, 'flags.crawlspace.grantedBy', item.name)
    extra.push(resolved)
  }
  if (leaving.length) await actor.deleteEmbeddedDocuments('Item', leaving.map((owned: any) => owned.id))
  return actor.createEmbeddedDocuments('Item', [data, ...extra])
}

/** The pet roles to choose from (world items, then the compendia), by name. */
export const petRoles = () => specialAbilities('petRole')

/** The pet's role, as the sheet's Role menu shows it. */
export const currentPetRole = (actor: any) => actor.items.find((owned: any) => categoryOf(owned) === 'petRole')?.name ?? ''

/**
 * The sheet's Role menu: a role brings its level 1 abilities (Tank picks one Special Ability, Aggressive gets Back
 * Claw and Bite, Utility picks two). None takes the role away, with what it gave.
 */
export async function setPetRole(actor: any, name: string) {
  if (name) {
    const role = (await petRoles()).find((entry) => entry.name === name)
    const item = role ? await fromUuid(role.uuid) : null
    return item ? applyFollowerAbility(actor, item) : null
  }
  const current = actor.items.filter((owned: any) => categoryOf(owned) === 'petRole')
  if (!current.length) return null
  const ok = await DialogV2.confirm({
    window: { title: t('RoleLabel') },
    content: `<p>${esc(t('RemoveRole', { old: current.map((owned: any) => owned.name).join(', ') }))}</p>`,
    rejectClose: false,
  })
  if (!ok) return null
  const names = new Set(current.map((owned: any) => owned.name))
  const given = actor.items.filter((owned: any) => names.has(owned.flags?.crawlspace?.grantedBy))
  return actor.deleteEmbeddedDocuments('Item', [...current, ...given].map((owned: any) => owned.id))
}

/** Is this an item the pet and mount drop handling takes? */
export const isFollowerAbility = (item: any) => (FOLLOWER_ABILITY_CATEGORIES as readonly string[]).includes(categoryOf(item)) || Number(item?.system?.petPicks) > 0

/* A new pet ---------------------------------------------------------------------------------------------------- */

/** A new pet's Slice Attack: the compendium's if there is one, else the book's 1d4 + STR Slashing. A pet hits with STR. */
export async function starterAttack() {
  const source = await findCompendiumEntry('skill', 'Slice Attack')
  const data: any = source
    ? game.items.fromCompendium(source)
    : { name: 'Slice Attack', type: 'skill', img: 'icons/skills/melee/strike-slashes-red.webp', system: { checkType: 'Attack', isAttack: true, damage: { formula: '1d4+STR', types: ['Slashing'] } } }
  foundry.utils.setProperty(data, 'system.stat', 'STR')
  foundry.utils.setProperty(data, 'system.isUnarmed', true)
  return data
}

export { PET_START }

/* Regeneration and death ------------------------------------------------------------------------------------- */

/** A pet with Regeneration (any rule or ability by that name) comes back: +25% stats each time, level 1 every fifth. */
export async function regeneratePet(actor: any) {
  const { deaths, revert } = regenerationAfterDeath(actor.system.pet.deaths)
  if (revert) {
    const boosts = actor.effects.filter((effect: any) => effect.flags?.crawlspace?.regeneration).map((effect: any) => effect.id)
    if (boosts.length) await actor.deleteEmbeddedDocuments('ActiveEffect', boosts)
    await actor.update({
      'system.level': 1,
      'system.slotsLost': 0,
      'system.pet.deaths': deaths,
      'system.pet.allocatedThrough': 1,
      'system.attributes': Object.fromEntries(Object.entries(PET_START.stats).map(([key, value]) => [key, { value }])),
    })
  } else {
    await actor.update({ 'system.slotsLost': 0, 'system.pet.deaths': deaths })
    await actor.createEmbeddedDocuments('ActiveEffect', [
      {
        name: t('RegenerationBoost', { count: deaths }),
        img: 'icons/magic/life/heart-cross-strong-green.webp',
        transfer: true,
        system: {
          changes: Object.keys(PET_START.stats).map((key) => ({ key: key.toUpperCase(), type: 'crawlspace.statPercent', value: 25, phase: 'initial' })),
        },
        flags: { crawlspace: { regeneration: true } },
      },
    ])
  }
  for (const effect of actor.effects.filter((effect: any) => effect.statuses?.has?.('dead'))) await effect.delete()
  return card(actor, `<p>${t(revert ? 'RegeneratedReverted' : 'Regenerated', { name: esc(actor.name), count: deaths })}</p><p class="hint">${esc(t('RegenerationWeakness'))}</p>`)
}

export const hasRegeneration = (actor: any) => actor.items.some((item: any) => item.type === 'ability' && /regenerat/i.test(item.name))

/**
 * Pets die at 0% Health (no Dying for them); a pet with Regeneration offers to come back. When a crawler dies, their
 * minions with no duration become Bereft Minions, carrying on with their last command.
 */
/** The game content's Pets, Mounts & Minions compendium. */
export const PET_PACK = 'crawlspace-content.pets'

/**
 * Its folders read Roles, Level 1 and Level 15 Special Abilities, Items, Other: manual sorting, set once per user (a
 * per-user setting), so someone who switches it back to by-name keeps that.
 */
function sortPetPack() {
  const pack = game.packs.get(PET_PACK)
  const done: string[] = game.user.getFlag('crawlspace', 'manualSortPacks') ?? []
  if (!pack || done.includes(PET_PACK)) return
  if (pack.sortingMode === 'a') pack.toggleSortingMode()
  void game.user.setFlag('crawlspace', 'manualSortPacks', [...done, PET_PACK])
}

export function registerPets() {
  sortPetPack()
  Hooks.on('updateActor', async (actor: any, changes: any) => {
    // A Clockwork Triplicate copy at 0 explodes instead (clockwork.ts).
    if (!game.user.isActiveGM || actor.token?.flags?.crawlspace?.clockwork?.copy) return
    if (actor.type === 'companion' && actor.system.kind === 'pet' && foundry.utils.hasProperty(changes, 'system.slotsLost') && actor.system.health.value <= 0 && hasRegeneration(actor))
      await card(actor, `<p>${t('DiedRegeneration', { name: esc(actor.name) })}</p><button type="button" data-crawl-action="pet-regenerate" data-actor-uuid="${esc(actor.uuid)}">${esc(t('Regenerate'))}</button>`)
  })
  // A crawler who dies (marked dead, not just Dying) leaves Bereft Minions.
  Hooks.on('createActiveEffect', async (effect: any) => {
    const actor = effect.parent
    if (!game.user.isActiveGM || actor?.documentName !== 'Actor' || actor.type !== 'crawler' || !effect.statuses?.has?.('dead')) return
    for (const minion of followersOf(actor).filter((follower: any) => follower.type === 'minion' && !follower.system.bereft)) {
      await minion.update({ 'system.bereft': true })
      await card(minion, `<p>${t('Bereft', { name: esc(minion.name), command: esc(minion.system.command || t('NoCommand')) })}</p>`)
    }
  })
  // A pet's or minion's skill that came with a role or ability goes when that role or ability does.
  Hooks.on('deleteItem', (item: any, _options: any, userId: string) => {
    const actor = item.parent
    if (userId !== game.user.id || !['companion', 'minion'].includes(actor?.type) || item.type === 'skill') return
    const granted = new Set([...Object.keys(actor.system.bonuses?.skillRanks ?? {}), ...Object.keys(actor.system.bonuses?.baseSkillRanks ?? {})])
    const orphans = actor.items.filter((owned: any) => owned.type === 'skill' && owned.flags?.crawlspace?.autoGranted && !granted.has(owned.name.trim().toLowerCase()))
    if (orphans.length) actor.deleteEmbeddedDocuments('Item', orphans.map((owned: any) => owned.id))
  })
}
