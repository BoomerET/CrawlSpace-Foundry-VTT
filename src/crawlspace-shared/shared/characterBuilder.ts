import type { DatabaseContent } from '../api/types'
import { createDefaultSheet, createSkill, createSpell, createInventoryItem, createAttack } from './characterSheetModel'
import { copyDatabaseSkill, copyDatabaseSpell, copyDatabaseItem } from './characterSheetContent'
import { normalizeSkillName } from './characterSheetRules'
import {
  bookCombat,
  builderStages,
  type BuilderSpecies,
  type BuilderStage,
  type BuilderBackground,
  type BuilderCombat,
} from './characterBuilderCatalog'

export type BuilderCatalogEntry = DatabaseContent & { source: 'game' | 'homebrew' }
export type BuilderDraft = {
  name: string
  species: BuilderSpecies
  animal: string
  crawlerNumber: string
  size: string
  backgrounds: Record<BuilderStage, { name: string; skills: string[] }>
  combat: string
  statMode: 'array' | 'roll'
  stats: string[]
  rolledStats: string[] | null
  storyLater: boolean
  story: { pastTrauma: string; looseEnds: string; regrets: string }
  gearLater: boolean
  clothing: string
  usefulItem: string
  weirdItem: string
}
export function newBuilderDraft(): BuilderDraft {
  return {
    name: '',
    species: 'human',
    animal: '',
    crawlerNumber: '',
    size: '4',
    backgrounds: {
      childhood: { name: '', skills: [] },
      adolescence: { name: '', skills: [] },
      career: { name: '', skills: [] },
      hobby: { name: '', skills: [] },
    },
    combat: '',
    statMode: 'array',
    stats: ['2', '3', '4', '5', '6'],
    rolledStats: null,
    storyLater: true,
    story: { pastTrauma: '', looseEnds: '', regrets: '' },
    gearLater: true,
    clothing: '',
    usefulItem: '',
    weirdItem: '',
  }
}
export function builderBackgroundOptions(
  entries: BuilderCatalogEntry[],
  species: BuilderSpecies,
  stage: BuilderStage,
): BuilderBackground[] {
  // Foundry: only backgrounds in this game's compendia and items, never the app's built-in book list.
  const options = new Map<string, BuilderBackground>()
  for (const entry of entries) {
    if (
      entry.content_type !== `background_${stage}` ||
      entry.data.species !== species ||
      !Array.isArray(entry.data.skills)
    )
      continue
    const links = Array.isArray(entry.data.skillLinks) ? entry.data.skillLinks : []
    const skills = entry.data.skills
      .map((name, index) => {
        const linked = entries.find(
          (skill) => skill.content_type === 'skill' && `${skill.source}-${skill.id}` === links[index],
        )
        return linked?.name ?? name
      })
      .filter((name): name is string => typeof name === 'string' && !!name.trim())
    if (skills.length < 2) continue
    options.set(entry.name, {
      name: entry.name,
      species,
      stage,
      skills,
      rank: [1, 1, 3, 2][builderStages.indexOf(stage)],
      homebrew: entry.source === 'homebrew',
    })
  }
  return [...options.values()]
}
export function builderCombatOptions(entries: BuilderCatalogEntry[]): BuilderCombat[] {
  // Foundry: a book combat choice is offered only when this game's compendia or items hold its skill or spell (and
  // its effect skill), so a world without the game compendium doesn't offer choices that would build empty skills.
  // A starting spell costs at most 4 Mana.
  const has = (name: string, type: string) =>
    entries.some(
      (entry) =>
        entry.content_type === type &&
        normalizeSkillName(entry.name) === normalizeSkillName(name) &&
        startingManaOk(entry),
    )
  const options = new Map(
    bookCombat
      .filter((item) => has(item.skill, item.kind === 'spell' ? 'spell' : 'skill') && (!item.effect || has(item.effect, 'skill')))
      .map((item) => [item.name, item]),
  )
  for (const entry of entries) {
    const combat = entry.data.builderCombat as BuilderCombat | undefined
    if (combat && ['weapon', 'spell', 'unarmed'].includes(combat.kind) && typeof combat.skill === 'string' && startingManaOk(entry)) {
      const name =
        entry.content_type === 'weapon' || entry.content_type === 'spell' || combat.kind === 'unarmed'
          ? entry.name
          : combat.name
      options.set(combat.name, {
        ...combat,
        name,
        skill: entry.content_type === 'skill' || entry.content_type === 'spell' ? entry.name : combat.skill,
        homebrew: true,
      })
    }
  }
  // Foundry: attack skills and spells made in this game (homebrew compendia, world items, the Skill Creator) are
  // offered too, after the choices above and by name. Each keeps its row (`entryKey`), so the crawler gets that one.
  // Every crawler already gets Unarmed Combat or Slice Attack, so those aren't choices.
  const taken = new Set(
    [...options.values()].flatMap((item) => [item.name, item.skill]).concat('Unarmed Combat', 'Slice Attack').map(normalizeSkillName),
  )
  const extra: BuilderCombat[] = []
  for (const entry of entries) {
    if (entry.source === 'game' || !isBuilderAttack(entry) || !startingManaOk(entry)) continue
    const key = normalizeSkillName(entry.name)
    if (!key || taken.has(key)) continue
    taken.add(key)
    const spell = entry.content_type === 'spell'
    extra.push({
      name: entry.name,
      skill: entry.name,
      kind: spell ? 'spell' : entry.data.isUnarmed === true ? 'unarmed' : 'weapon',
      ...(spell || entry.data.isUnarmed === true ? {} : { skillOnly: true }),
      homebrew: true,
      entryKey: builderEntryKey(entry),
    })
  }
  extra.sort((a, b) => a.name.localeCompare(b.name))
  return [...options.values(), ...extra]
}
/** The most Mana a starting attack spell may cost. */
export const STARTING_SPELL_MAX_MANA = 4
/** Not a spell, a spell with no Mana cost given, or one costing at most STARTING_SPELL_MAX_MANA (its lowest number). */
export function startingManaOk(entry: BuilderCatalogEntry) {
  if (entry.content_type !== 'spell') return true
  const numbers = String(entry.data?.mana ?? '').match(/\d+(\.\d+)?/g)
  if (!numbers) return true
  return Math.min(...numbers.map(Number)) <= STARTING_SPELL_MAX_MANA
}
/** A catalog row's key: its source, id and content type. */
export const builderEntryKey = (entry: { source: string; id: number; content_type: string }) =>
  `${entry.source}-${entry.id}:${entry.content_type}`
/** An attack skill (attack check or attack flag) or an attack spell (attack check, attack flag, or damage that isn't healing). */
export function isBuilderAttack(entry: BuilderCatalogEntry) {
  const data = entry.data ?? {}
  if (data.checkType === 'Passive') return false
  if (entry.content_type === 'skill') return data.isAttackSkill === true || data.checkType === 'Attack'
  if (entry.content_type === 'spell')
    return (
      data.isAttackSpell === true ||
      data.checkType === 'Attack' ||
      (typeof data.damageFormula === 'string' && !!data.damageFormula.trim() && data.isHealing !== true)
    )
  return false
}
export function rollBuilderStats(random = Math.random) {
  const history: number[][] = []
  const stats = Array.from({ length: 5 }, () => {
    const rolls: number[] = []
    for (let attempt = 0; attempt < 1000; attempt++) {
      const die = 1 + Math.floor(random() * 6)
      rolls.push(die)
      if (die > 1) {
        history.push(rolls)
        return String(die)
      }
    }
    throw new Error('Could not roll a stat above 1. Try again.')
  })
  return { stats, history }
}
export function validateBuilderStep(draft: BuilderDraft, entries: BuilderCatalogEntry[], step: number): string {
  const combat = builderCombatOptions(entries).find((item) => item.name === draft.combat)
  if (step === 0) {
    if (!draft.name.trim()) return 'Enter a crawler name.'
    if (
      !/^\d+$/.test(draft.crawlerNumber) ||
      !Number.isSafeInteger(Number(draft.crawlerNumber)) ||
      Number(draft.crawlerNumber) < 1
    )
      return 'Enter a positive whole crawler number.'
    if (draft.species === 'animal' && (!draft.animal.trim() || !['2', '3', '4'].includes(draft.size)))
      return 'Enter an animal species and choose size 2, 3, or 4.'
    const seen = new Set<string>([normalizeSkillName(draft.species === 'human' ? 'Unarmed Combat' : 'Slice Attack')])
    for (const stage of builderStages) {
      const selected = draft.backgrounds[stage]
      const option = builderBackgroundOptions(entries, draft.species, stage).find((item) => item.name === selected.name)
      if (
        !option ||
        selected.skills.length !== 2 ||
        new Set(selected.skills).size !== 2 ||
        selected.skills.some((name) => !option.skills.includes(name))
      )
        return 'Choose one background and two skills for each stage.'
      for (const name of selected.skills) {
        const key = normalizeSkillName(name)
        if (seen.has(key)) return `Choose a different skill: ${name} is already granted by another choice.`
        seen.add(key)
      }
    }
  }
  if (step === 1) {
    if (!combat) return 'Choose a starting weapon, hand-to-hand skill, or attack spell.'
    const backgroundSkills = builderStages.flatMap((stage) => draft.backgrounds[stage].skills).map(normalizeSkillName)
    if (
      combat.kind !== 'spell' &&
      [combat.skill, ...(combat.effect ? [combat.effect] : [])].some((name) =>
        backgroundSkills.includes(normalizeSkillName(name)),
      )
    )
      return 'Your combat choice duplicates a background skill. Choose another combat option or adjust your background skills.'
  }
  if (step === 2) {
    if (draft.stats.length !== 5 || draft.stats.some((value) => !/^[2-6]$/.test(value)))
      return 'Every starting stat must be a whole number from 2 to 6.'
    if (draft.statMode === 'array' && [...draft.stats].sort().join(',') !== '2,3,4,5,6')
      return 'Assign each standard-array value (2, 3, 4, 5, 6) exactly once.'
    if (
      draft.statMode === 'roll' &&
      (!draft.rolledStats || draft.stats.some((value, index) => value !== draft.rolledStats![index]))
    )
      return 'Roll your stats in STR, INT, CON, DEX, CHA order.'
    if (combat?.kind === 'spell' && Number(draft.stats[1]) < 4)
      return 'A starting attack spell requires INT 4 or higher. Change your stat method or your combat choice.'
  }
  return ''
}
export function buildCrawler(draft: BuilderDraft, entries: BuilderCatalogEntry[]) {
  for (const step of [0, 1, 2]) {
    const error = validateBuilderStep(draft, entries, step)
    if (error) throw new Error(error)
  }
  const sheet = createDefaultSheet()
  const combat = builderCombatOptions(entries).find((item) => item.name === draft.combat)!
  const find = (name: string, kind: 'skill' | 'spell' | 'item') =>
    entries.find(
      (entry) =>
        normalizeSkillName(entry.name) === normalizeSkillName(name) &&
        (kind === 'item'
          ? entry.content_type === 'weapon' ||
            entry.content_type === 'consumable' ||
            entry.content_type.startsWith('equipment_') ||
            entry.content_type === 'other'
          : entry.content_type === kind),
    )
  const addSkill = (name: string, rank: number, linked?: BuilderCatalogEntry) => {
    const content = linked ?? find(name, 'skill')
    const skill = content ? copyDatabaseSkill(content) : createSkill(name)
    skill.name = name
    skill.unenhancedRank = String(rank)
    sheet.skills.push(skill)
    return skill
  }
  const addSpell = (name: string, rank: number, linked?: BuilderCatalogEntry) => {
    const content = linked ?? find(name, 'spell')
    const spell = content ? copyDatabaseSpell(content) : createSpell(name)
    spell.name = name
    spell.unenhancedRank = String(rank)
    sheet.spells.push(spell)
    return spell
  }
  const addItem = (name: string, quantity = '1', blank = false) => {
    const content = blank ? undefined : find(name, 'item')
    const item = content ? copyDatabaseItem(content) : createInventoryItem()
    item.name = name.trim()
    item.quantity = blank ? '' : quantity
    sheet.inventory.push(item)
    return item
  }
  for (const stage of builderStages) {
    const selected = draft.backgrounds[stage]
    sheet.background[stage] = selected.name
    const backgroundEntry = entries.find(
      (entry) => entry.content_type === `background_${stage}` && entry.name === selected.name,
    )
    for (const name of selected.skills) {
      const links = Array.isArray(backgroundEntry?.data.skillLinks) ? backgroundEntry.data.skillLinks : []
      const linked = entries.find(
        (entry) =>
          entry.content_type === 'skill' && entry.name === name && links.includes(`${entry.source}-${entry.id}`),
      )
      addSkill(name, [1, 1, 3, 2][builderStages.indexOf(stage)], linked)
    }
  }
  sheet.character = {
    ...sheet.character,
    name: draft.name.trim(),
    crawlerNumber: draft.crawlerNumber,
    race: draft.species === 'human' ? 'Human' : draft.animal.trim(),
    level: '1',
    floor: '1',
    currentMana: draft.stats[1],
    aiFavor: draft.species === 'human' ? '1' : '0',
    size: draft.species === 'human' ? '4' : draft.size,
  }
  sheet.attributeValues = draft.stats.map((value) => ({ unenhanced: value, enhanced: value, mod: '' }))
  sheet.attacks = []
  const attack = (source: ReturnType<typeof createSkill> | ReturnType<typeof createSpell>, kind: 'skill' | 'spell') => {
    sheet.attacks.push({
      ...createAttack(),
      name: source.name,
      sourceType: kind,
      sourceId: source.id,
      hitRank: source.unenhancedRank,
      damageDice: source.damageFormula || '',
    })
  }
  attack(addSkill(draft.species === 'human' ? 'Unarmed Combat' : 'Slice Attack', 3), 'skill')
  // A choice made in this game uses its own row, not another skill or spell with the same name.
  const chosen = combat.entryKey ? entries.find((entry) => builderEntryKey(entry) === combat.entryKey) : undefined
  if (combat.kind === 'spell') {
    const spell = addSpell(combat.skill, 3, chosen)
    attack(spell, 'spell')
    sheet.hotlist[0] = spell.name
    addItem('Standard Mana Potion', '5')
    sheet.hotlist[1] = 'Standard Mana Potion'
  } else {
    attack(addSkill(combat.skill, 3, chosen), 'skill')
    if (combat.effect) {
      addSkill(combat.effect, 3)
      sheet.attacks[sheet.attacks.length - 1].effects = combat.effect
    }
    if (combat.kind === 'unarmed')
      sheet.achievements.push({
        id: crypto.randomUUID(),
        name: 'Unarmed Combat',
        description: '',
        reward: 'Bronze Weapon Box',
      })
  }
  addSpell('Heal', 1)
  sheet.hotlist[sheet.hotlist.findIndex((value) => !value)] = 'Heal'
  if (!draft.storyLater) sheet.sideInfo = { ...sheet.sideInfo, ...draft.story }
  if (!draft.gearLater) {
    if (draft.clothing.trim()) addItem(draft.clothing)
    if (combat.kind === 'weapon' && !combat.skillOnly) addItem(combat.name)
    if (draft.usefulItem.trim()) addItem(draft.usefulItem, '', true)
    if (draft.weirdItem.trim()) addItem(draft.weirdItem, '', true)
    if (combat.kind === 'unarmed') addItem('Bronze Weapon Box')
  }
  return sheet
}
