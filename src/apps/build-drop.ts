/**
 * Race, class, background and deity on the character tab: a button beside each field opens the compendiums that
 * hold them (official and homebrew), opened at the right folder; dropping one onto the sheet fills the field.
 * A race or class also brings its benefits and detriments as abilities.
 */
import { damageResponsesFromText } from '../rules/build-text'
import { effectPropertiesToActiveEffects } from '../effects/mapping'
import { findCompendiumEntry } from '../import/fill-damage'
import { databaseRows } from '../loot/database'
import { builderBackgroundOptions } from '../crawlspace-shared/shared/characterBuilder'
import { applyChoice, narrow, pickOneKey, readChoice, readPickOne, skillChoices, unpickedBenefits, type BenefitChoice } from '../effects/benefit-rules'
import { isRangedAttackText } from '../rules/damage-effects'
import { CRAFT_CATEGORIES } from '../rules/crafting'
import { DAMAGE_TYPES, STATS } from '../config'
import type { BuilderStage } from '../crawlspace-shared/shared/characterBuilderCatalog'

const { DialogV2 } = foundry.applications.api

type BuildKind = 'race' | 'class' | 'background' | 'deity'

const SOURCES: Record<BuildKind, { packs: string[]; type: string; folders: (stage?: string) => string[] }> = {
  race: { packs: ['crawlspace-content.races-classes', 'crawlspace.homebrew-items'], type: 'race', folders: () => ['Races', 'Race'] },
  class: { packs: ['crawlspace-content.races-classes', 'crawlspace.homebrew-items'], type: 'class', folders: () => ['Classes', 'Class'] },
  background: {
    packs: ['crawlspace-content.backgrounds', 'crawlspace.homebrew-items'],
    type: 'background',
    folders: (stage) => [stage ? stage.charAt(0).toUpperCase() + stage.slice(1) : '', 'Backgrounds'].filter(Boolean),
  },
  deity: { packs: ['crawlspace-content.lore'], type: 'JournalEntry', folders: () => ['Deity', 'Deities'] },
}

/** Open every pack that holds this kind of entry, with only its folder expanded. */
export async function openBuildPacks(kind: BuildKind, stage?: string) {
  const source = SOURCES[kind]
  const wanted = source.folders(stage).map((name) => name.toLowerCase())
  const opened: Promise<unknown>[] = []
  for (const id of source.packs) {
    const pack = game.packs.get(id)
    if (!pack) continue
    if (pack.documentName === 'JournalEntry' && !(pack.folders ?? []).some((folder: any) => wanted.includes(String(folder.name).toLowerCase()))) continue
    if (pack.documentName === 'Item') {
      const index = await pack.getIndex({ fields: ['system.stage'] })
      const has = index.some((entry: any) => entry.type === source.type && (!stage || kind !== 'background' || entry.system?.stage === stage))
      if (!has) continue
    }
    for (const folder of pack.folders ?? []) {
      if (wanted.includes(String(folder.name).toLowerCase())) game.folders._expanded[folder.uuid] = true
      else delete game.folders._expanded[folder.uuid]
    }
    opened.push(pack.render(true))
  }
  if (!opened.length) ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.NoBuildContent', { kind: game.i18n.localize(`CRAWLSPACE.Build.Kind${kind}`) }))
  return Promise.all(opened)
}

/** The benefit an effect on a race or class belongs to (`flags.crawlspace.benefit`), lower-cased; blank for none. */
export const benefitOf = (effect: any) => String(effect?.flags?.crawlspace?.benefit ?? '').trim().toLowerCase()

/** Picks for a race's or class's choices, keyed by the effect's id. */
export type BenefitPicks = Record<string, string[]>

/**
 * One benefit effect, ready to sit on its ability: its rules with the crawler's picks filled in. An effect whose
 * choice was never made is left out (its rules would name `{choice}`, not a skill).
 */
function benefitEffect(effect: any, picks: BenefitPicks) {
  const data = typeof effect.toObject === 'function' ? effect.toObject() : foundry.utils.deepClone(effect)
  const choice = readChoice(data.flags?.crawlspace?.choice)
  const chosen = picks[data._id ?? effect.id] ?? []
  if (choice && !chosen.length) return null
  delete data._id
  data.transfer = true
  data.system = { ...data.system, changes: applyChoice(data.system?.changes ?? [], chosen) }
  if (chosen.length) foundry.utils.setProperty(data, 'flags.crawlspace.chosen', chosen)
  return data
}

/**
 * Abilities a race or class gives: one per benefit and detriment. A benefit's rules (the race's or class's effects
 * marked with its name) go on its ability, with the crawler's picks for its choices.
 */
export function buildAbilities(item: any, picks: BenefitPicks = {}) {
  const category = item.type === 'race' ? 'racial' : 'class'
  const entries = [
    ...(item.system.benefits ?? []).map((entry: any) => ({ entry, detriment: false })),
    ...(item.system.detriments ?? []).map((entry: any) => ({ entry, detriment: true })),
  ]
  const ruled = [...(item.effects ?? [])].filter((effect: any) => benefitOf(effect))
  // Of a "pick one" group (a race's subraces), only the benefit picked.
  const groups = readPickOne(item.flags?.crawlspace?.pickOne)
  const left = unpickedBenefits(groups, picks)
  const members = new Set(groups.flatMap((group) => group.benefits.map((name) => name.toLowerCase())))
  return entries
    .filter(({ entry }) => String(entry.name ?? '').trim() && !left.has(String(entry.name).trim().toLowerCase()))
    .map(({ entry, detriment }) => {
      const target = String(entry.target ?? '').trim()
      const links = (entry.links ?? []).map((link: any) => link.name).filter(Boolean)
      const own = ruled
        .filter((effect: any) => benefitOf(effect) === entry.name.trim().toLowerCase())
        .map((effect: any) => benefitEffect(effect, picks))
        .filter(Boolean)
      // A picked subrace's spells are learned with it (chosenSpells).
      if (members.has(entry.name.trim().toLowerCase())) for (const effect of own) foundry.utils.setProperty(effect, 'flags.crawlspace.pickedOne', true)
      const chosen = own.flatMap((effect: any) => effect.flags?.crawlspace?.chosen ?? [])
      const text = [
        entry.description,
        target && `${game.i18n.localize('CRAWLSPACE.Build.Target')}: ${target}`,
        links.length && links.join(', '),
        chosen.length && `${game.i18n.localize('CRAWLSPACE.Build.Chosen')}: ${chosen.join(', ')}`,
      ].filter(Boolean)
      // Without rules of its own, damage responses written in the text (Immunity to Poison) become its effect.
      const responses = own.length ? [] : damageResponsesFromText(`${entry.name} ${entry.description ?? ''}`)
      const effects = own.length
        ? own
        : responses.length
          ? effectPropertiesToActiveEffects(responses, { name: entry.name.trim(), img: item.img, transfer: true }).effects
          : []
      return {
        name: entry.name.trim(),
        type: 'ability',
        img: item.img,
        effects,
        system: {
          category,
          description: text.map((line: string) => `<p>${foundry.utils.escapeHTML(String(line))}</p>`).join(''),
          notes: detriment ? game.i18n.localize('CRAWLSPACE.Build.Detriment') : '',
        },
        flags: { crawlspace: { grantedBy: item.name, detriment } },
      }
    })
}

/** A race's or class's own effect with a choice, with the pick in its rules (null when nothing was picked). */
function ownChoiceResolved(effect: any, picks: BenefitPicks) {
  if (!readChoice(effect.flags?.crawlspace?.choice)) return effect
  const chosen = picks[effect._id] ?? []
  if (!chosen.length) return null
  const data = foundry.utils.deepClone(effect)
  data.system = { ...data.system, changes: applyChoice(data.system?.changes ?? [], chosen) }
  data.flags.crawlspace.chosen = chosen
  delete data.flags.crawlspace.choice
  return data
}

/** Effects with their own choices resolved by the picks; one whose choice wasn't made is left out. */
export const resolveOwnChoices = (effects: any[], picks: BenefitPicks) => effects.map((effect: any) => ownChoiceResolved(effect, picks)).filter(Boolean)

const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))

type KnownEntry = { name: string; isAttack?: boolean; ranged?: boolean; crafting?: boolean; types?: string[]; healing?: boolean; stat?: string; passive?: boolean }

/** Every skill or spell by name, from the crawler, the world and the Item compendia: whether it attacks, ranged. */
async function knownEntries(actor: any, type: 'skill' | 'spell') {
  const found: KnownEntry[] = []
  const crafting = new Set(CRAFT_CATEGORIES.flatMap((category) => category.skills.map((name) => name.toLowerCase())))
  const add = (entry: any) =>
    found.push({
      name: entry.name,
      isAttack: !!entry.system?.isAttack,
      ranged: isRangedAttackText(entry.system?.description),
      crafting: crafting.has(String(entry.name).toLowerCase()),
      types: entry.system?.damage?.types ?? [],
      healing: !!entry.system?.healing?.formula || !!entry.system?.damage?.healing,
      stat: String(entry.system?.stat ?? ''),
      passive: String(entry.system?.checkType ?? '').toLowerCase() === 'passive',
    })
  for (const item of actor?.items ?? []) if (item.type === type) add(item)
  for (const item of game.items ?? []) if (item.type === type) add(item)
  for (const pack of game.packs ?? []) {
    if (pack.documentName !== 'Item') continue
    const index = await pack.getIndex({ fields: ['system.isAttack', 'system.description', 'system.damage', 'system.healing.formula', 'system.stat', 'system.checkType'] })
    for (const entry of index) if (entry.type === type) add(entry)
  }
  return found
}

/** What one choice offers. */
async function choiceOptions(actor: any, choice: BenefitChoice) {
  switch (choice.kind) {
    case 'skill':
      return skillChoices(choice, await knownEntries(actor, 'skill'))
    case 'spell': {
      const filter = String(choice.filter ?? '').toLowerCase()
      const spells = (await knownEntries(actor, 'spell')).filter(
        (spell) =>
          !filter ||
          (filter === 'heal' ? spell.healing : filter === 'passive' ? spell.passive : (spell.types ?? []).some((type: string) => type.toLowerCase() === filter)),
      )
      return narrow(choice, [...new Set(spells.map((spell) => spell.name))])
    }
    case 'stat':
      return narrow(choice, Object.values(STATS).map((stat: any) => stat.code))
    case 'damageType':
      return narrow(choice, [...DAMAGE_TYPES])
    default:
      return choice.options ?? []
  }
}

/**
 * Ask for every choice a race's or class's benefits make ("+2 in a Weapon Skill of your choice"), in one window.
 * Returns the picks by effect id ({} when there are none), or null when cancelled.
 */
export async function chooseBenefits(actor: any, item: any): Promise<BenefitPicks | null> {
  const choices = [...(item.effects ?? [])]
    .map((effect: any) => ({ effect, choice: readChoice(effect.flags?.crawlspace?.choice) }))
    .filter((entry): entry is { effect: any; choice: BenefitChoice } => !!entry.choice)
  const groups = readPickOne(item.flags?.crawlspace?.pickOne)
  if (!choices.length && !groups.length) return {}
  const benefits = [...(item.system.benefits ?? []), ...(item.system.detriments ?? [])]
  const rows: string[] = []
  // A "pick one" group first (a race's subraces); a member's own choices show once it is picked.
  const memberOf = new Map<string, string>()
  for (const { group, benefits: names } of groups) {
    for (const name of names) memberOf.set(name.toLowerCase(), group)
    const options = names.map((name) => {
      const benefit = benefits.find((entry: any) => String(entry.name ?? '').trim().toLowerCase() === name.toLowerCase())
      return `<option value="${esc(name)}" title="${esc(benefit?.description ?? '')}">${esc(name)}</option>`
    })
    rows.push(
      `<fieldset class="benefit-choice"><legend>${esc(group)}</legend><select data-pick-one="${esc(group)}"><option value=""></option>${options.join('')}</select><p class="hint" data-pick-one-text="${esc(group)}"></p></fieldset>`,
    )
  }
  for (const { effect, choice } of choices) {
    const options = await choiceOptions(actor, choice)
    const benefit = benefits.find((entry: any) => String(entry.name ?? '').trim().toLowerCase() === benefitOf(effect))
    const ask = choice.prompt || benefit?.description || effect.name
    const list = `<option value=""></option>${options.map((option) => `<option value="${esc(option)}">${esc(option)}</option>`).join('')}`
    const selects = Array.from({ length: choice.count ?? 1 }, () => `<select data-choice="${esc(effect.id)}">${list}</select>`).join('')
    const member = memberOf.has(benefitOf(effect)) ? ` data-member="${esc(benefitOf(effect))}" data-group="${esc(memberOf.get(benefitOf(effect)))}" hidden` : ''
    rows.push(`<fieldset class="benefit-choice"${member}><legend>${esc(benefit?.name ?? effect.name)}</legend><p>${esc(ask)}</p>${selects}</fieldset>`)
  }
  const picked = await DialogV2.prompt({
    window: { title: game.i18n.format('CRAWLSPACE.Build.ChoicesTitle', { name: item.name }) },
    classes: ['crawlspace', 'crawl-benefit-choices'],
    position: { width: 460 },
    content: `<p>${game.i18n.localize('CRAWLSPACE.Build.ChoicesHint')}</p>${rows.join('')}`,
    ok: {
      label: game.i18n.localize('CRAWLSPACE.Build.TakeChoices'),
      callback: (_event: Event, button: any) => {
        const out: BenefitPicks = {}
        for (const select of button.form.querySelectorAll('select[data-pick-one]') as NodeListOf<HTMLSelectElement>) if (select.value) out[pickOneKey(select.dataset.pickOne as string)] = [select.value]
        for (const select of button.form.querySelectorAll('select[data-choice]') as NodeListOf<HTMLSelectElement>) {
          if (!select.value || select.closest('fieldset')?.hidden) continue
          const list = (out[select.dataset.choice as string] ??= [])
          if (!list.includes(select.value)) list.push(select.value)
        }
        return out
      },
    },
    // OK waits until every choice is made, with different picks where one choice takes several.
    render: (_event: Event, dialog: any) => {
      const root = dialog.element as HTMLElement
      const all = [...root.querySelectorAll<HTMLSelectElement>('select[data-choice]')]
      const groupSelects = [...root.querySelectorAll<HTMLSelectElement>('select[data-pick-one]')]
      const ok = root.querySelector<HTMLButtonElement>('button[data-action="ok"]')
      let selects = all
      const sync = () => {
        // Show the picked member's own choices and its text; the others' choices are hidden and not asked.
        for (const group of groupSelects) {
          const picked = group.value.toLowerCase()
          for (const fieldset of root.querySelectorAll<HTMLElement>(`fieldset[data-group="${CSS.escape(group.dataset.pickOne ?? '')}"]`)) fieldset.hidden = fieldset.dataset.member !== picked
          const text = root.querySelector<HTMLElement>(`[data-pick-one-text="${CSS.escape(group.dataset.pickOne ?? '')}"]`)
          if (text) text.textContent = group.selectedOptions[0]?.title ?? ''
        }
        selects = all.filter((select) => !select.closest('fieldset')?.hidden)
        const filled = selects.every((select) => select.value) && groupSelects.every((select) => select.value)
        const distinct = selects.every(
          (select) => selects.filter((other) => other.dataset.choice === select.dataset.choice && other.value === select.value).length === 1,
        )
        if (ok) ok.disabled = !(filled && distinct)
      }
      for (const select of [...all, ...groupSelects]) select.addEventListener('change', sync)
      sync()
    },
    rejectClose: false,
  })
  return picked && typeof picked === 'object' ? (picked as BenefitPicks) : null
}

/**
 * The skills and spells a race or class grants ranks in (its Build effect adds the ranks) that the crawler doesn't
 * have yet, from the compendium (official first) or as a blank entry when no compendium has it.
 */
export async function grantedSkills(actor: any, item: any) {
  const out: any[] = []
  for (const [key, type] of [['skillBonuses', 'skill'], ['spellBonuses', 'spell']] as const)
    for (const bonus of item.system[key] ?? []) {
      const name = String(bonus.name ?? '').trim()
      if (!name || actor.items.some((owned: any) => owned.type === type && owned.name.toLowerCase() === name.toLowerCase())) continue
      if (out.some((entry) => entry.type === type && entry.name.toLowerCase() === name.toLowerCase())) continue
      const source = (bonus.uuid ? await fromUuid(bonus.uuid) : null) ?? (await findCompendiumEntry(type, name))
      const data: any = source ? game.items.fromCompendium(source) : { name, type, system: {} }
      // The race or class's ranks come from its Build effect, on top of a base of 0.
      foundry.utils.setProperty(data, 'system.rank.value', 0)
      foundry.utils.setProperty(data, 'flags.crawlspace.grantedBy', item.name)
      out.push(data)
    }
  return out
}

/**
 * Spells the crawler picked ranks in ("+2 in a Spell of your choice") that they don't know yet, from the compendium.
 * (Skills given ranks are added by granted-skills.ts; spells need learning, so only a race's or class's pick adds one.)
 */
async function chosenSpells(actor: any, item: any, docs: any[], picks: BenefitPicks) {
  if (!Object.keys(picks).length) return []
  const names = new Set<string>()
  for (const doc of docs)
    for (const effect of doc.effects ?? [])
      if (effect.flags?.crawlspace?.chosen || effect.flags?.crawlspace?.pickedOne)
        for (const change of effect.system?.changes ?? [])
          if (['crawlspace.baseSpellRank', 'crawlspace.spellRank'].includes(change.type)) for (const name of String(change.key).split(/,(?![^()]*\))/)) if (name.trim()) names.add(name.trim())
  const out: any[] = []
  for (const name of names) {
    if (actor.items.some((owned: any) => owned.type === 'spell' && owned.name.toLowerCase() === name.toLowerCase())) continue
    const source = await findCompendiumEntry('spell', name)
    const data: any = source ? game.items.fromCompendium(source) : { name, type: 'spell', system: {} }
    foundry.utils.setProperty(data, 'system.rank.value', 0)
    foundry.utils.setProperty(data, 'flags.crawlspace.grantedBy', item.name)
    out.push(data)
  }
  return out
}

/**
 * A race or class dropped from a compendium or the sidebar: it replaces the crawler's current one (and the
 * abilities that came with it), fills the field, and adds its abilities.
 */
export async function applyBuildItem(actor: any, item: any) {
  const field = item.type === 'race' ? 'system.details.race' : 'system.details.className'
  const current = actor.items.filter((owned: any) => owned.type === item.type)
  // Its choices ("+2 in a Weapon Skill of your choice") come first, so cancelling changes nothing.
  const picks = await chooseBenefits(actor, item)
  if (!picks) return null
  if (current.length) {
    const ok = await DialogV2.confirm({
      window: { title: game.i18n.localize(`TYPES.Item.${item.type}`) },
      content: `<p>${game.i18n.format('CRAWLSPACE.Build.Replace', { old: current.map((owned: any) => foundry.utils.escapeHTML(owned.name)).join(', '), new: foundry.utils.escapeHTML(item.name) })}</p>`,
      rejectClose: false,
    })
    if (!ok) return null
    const names = new Set(current.map((owned: any) => owned.name))
    // Its abilities go, and so do the skills and spells it gave that were never ranked up.
    const granted = actor.items.filter(
      (owned: any) =>
        names.has(owned.flags?.crawlspace?.grantedBy) &&
        (owned.type === 'ability' || (['skill', 'spell'].includes(owned.type) && !(Number(owned._source.system?.rank?.value) > 0))),
    )
    await actor.deleteEmbeddedDocuments('Item', [...current, ...granted].map((owned: any) => owned.id))
  }
  const data = game.items.fromCompendium(item)
  // A benefit's rules go on its ability, not on the race or class as well. Its own rules with a choice ("+3 Rapier
  // or Longsword Skill") take the pick and keep it, so they apply.
  data.effects = (data.effects ?? []).filter((effect: any) => !benefitOf(effect)).map((effect: any) => ownChoiceResolved(effect, picks)).filter(Boolean)
  // An ability the crawler already has under this name stays (one written by hand, or this race's own); the same
  // name from another race or class (both have Break the Skill Ceiling) is a different ability with its own rules.
  const owned = new Set(
    actor.items
      .filter((entry: any) => entry.type === 'ability' && [undefined, '', item.name].includes(entry.flags?.crawlspace?.grantedBy))
      .map((entry: any) => entry.name.toLowerCase()),
  )
  const abilities = buildAbilities(item, picks).filter((ability) => !owned.has(ability.name.toLowerCase()))
  const skills = [...(await grantedSkills(actor, item)), ...(await chosenSpells(actor, item, [data, ...abilities], picks))]
  const created = await actor.createEmbeddedDocuments('Item', [data, ...abilities, ...skills])
  await actor.update({ [field]: item.name })
  ui.notifications.info(game.i18n.format('CRAWLSPACE.Build.Added', { name: item.name, count: abilities.length, skills: skills.length }))
  return created
}

/** The rank a background's skills start at, by stage (Childhood/Youth 1, Adolescence/Training 1, Hobby/Quirk 2, Career/Adult 3). */
const STAGE_RANKS: Record<string, number> = { childhood: 1, adolescence: 1, career: 3, hobby: 2 }

const escape = esc

/** Ask which two of a background's skills the crawler takes. Skills they already know can't be picked. Null when cancelled. */
async function chooseBackgroundSkills(actor: any, name: string, skills: string[], rank: number): Promise<string[] | null> {
  const known = new Set(actor.items.filter((owned: any) => owned.type === 'skill').map((owned: any) => owned.name.toLowerCase()))
  const need = Math.min(2, skills.filter((skill) => !known.has(skill.toLowerCase())).length)
  if (!need) return []
  const boxes = skills
    .map((skill, index) => {
      const has = known.has(skill.toLowerCase())
      return `<label class="checkbox"><input type="checkbox" name="skill${index}" value="${escape(skill)}" ${has ? 'disabled' : ''}> ${escape(skill)}${has ? ` <small>(${game.i18n.localize('CRAWLSPACE.Build.AlreadyKnown')})</small>` : ''}</label>`
    })
    .join('')
  const picked = await DialogV2.prompt({
    window: { title: game.i18n.format('CRAWLSPACE.Build.BackgroundSkillsTitle', { name }) },
    content: `<p>${game.i18n.format('CRAWLSPACE.Build.ChooseBackgroundSkills', { count: need, rank })}</p><div class="background-skill-choices">${boxes}</div>`,
    ok: {
      label: game.i18n.localize('CRAWLSPACE.Build.TakeSkills'),
      callback: (_event: Event, button: any) => [...button.form.querySelectorAll('input[type=checkbox]:checked')].map((input: any) => input.value),
    },
    // Exactly the needed number of skills: the rest lock once they're picked, and OK waits for them.
    render: (_event: Event, dialog: any) => {
      const root = dialog.element as HTMLElement
      const inputs = [...root.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
      const ok = root.querySelector<HTMLButtonElement>('button[data-action="ok"]')
      const sync = () => {
        const count = inputs.filter((input) => input.checked).length
        for (const input of inputs) if (!input.checked) input.disabled = count >= need || known.has(input.value.toLowerCase())
        if (ok) ok.disabled = count !== need
      }
      for (const input of inputs) input.addEventListener('change', sync)
      sync()
    },
    rejectClose: false,
  })
  return Array.isArray(picked) ? picked : null
}

/**
 * A background dropped on the crawler (or picked from the search button): choose two of its three skills, which
 * start at the stage's rank. It replaces the crawler's background for that stage, and the skills that one gave
 * which were never ranked up.
 */
export async function applyBackground(actor: any, item: any) {
  const stage = item.system?.stage ?? 'childhood'
  const rank = STAGE_RANKS[stage] ?? 1
  const skills = [...new Set<string>((item.system?.skills ?? []).map((skill: unknown) => String(skill ?? '').trim()).filter(Boolean))]
  const picked = await chooseBackgroundSkills(actor, item.name, skills, rank)
  if (!picked) return null
  const old = actor.items.filter((owned: any) => owned.type === 'background' && owned.system.stage === stage)
  const oldSkills = actor.items.filter(
    (owned: any) =>
      owned.type === 'skill' &&
      owned.flags?.crawlspace?.backgroundStage === stage &&
      Number(owned._source.system?.rank?.value) === Number(owned.flags?.crawlspace?.backgroundRank),
  )
  if (old.length || oldSkills.length) await actor.deleteEmbeddedDocuments('Item', [...old, ...oldSkills].map((owned: any) => owned.id))
  const granted: any[] = []
  for (const name of picked) {
    const source = await findCompendiumEntry('skill', name)
    const data: any = source ? game.items.fromCompendium(source) : { name, type: 'skill', system: {} }
    foundry.utils.setProperty(data, 'system.rank.value', rank)
    foundry.utils.mergeObject(data, { flags: { crawlspace: { grantedBy: item.name, backgroundStage: stage, backgroundRank: rank } } })
    granted.push(data)
  }
  const data = item instanceof foundry.abstract.Document ? game.items.fromCompendium(item) : foundry.utils.deepClone(item)
  const created = await actor.createEmbeddedDocuments('Item', [data, ...granted])
  await actor.update({ [`system.background.${stage}`]: item.name })
  if (granted.length) ui.notifications.info(game.i18n.format('CRAWLSPACE.Build.BackgroundAdded', { name: item.name, skills: picked.join(', '), rank }))
  return created
}

/**
 * The search button beside a background field: every background for that stage, the book's built-in ones plus
 * any in the world or a compendium (custom ones included), human and animal. Picking one applies it.
 */
export async function pickBackground(actor: any, stage: string) {
  const rows = (await databaseRows()) as any[]
  const groups = (['human', 'animal'] as const).map((species) => ({
    species,
    options: builderBackgroundOptions(rows, species, stage as BuilderStage),
  }))
  const choices = groups.flatMap(({ species, options }) => options.map((option) => ({ ...option, species })))
  if (!choices.length) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.NoBuildContent', { kind: game.i18n.localize('CRAWLSPACE.Build.Kindbackground') }))
  const label = (species: string) => game.i18n.localize(`CRAWLSPACE.Builder.${species === 'animal' ? 'Animal' : 'Human'}`)
  const select = groups
    .filter(({ options }) => options.length)
    .map(({ species, options }) => {
      const items = options
        .map((option) => {
          const index = choices.findIndex((choice) => choice.species === species && choice.name === option.name)
          const tag = option.homebrew ? ` (${game.i18n.localize('CRAWLSPACE.Builder.Homebrew')})` : ''
          return `<option value="${index}">${escape(option.name)}${escape(tag)} — ${escape(option.skills.join(', '))}</option>`
        })
        .join('')
      return `<optgroup label="${escape(label(species))}">${items}</optgroup>`
    })
    .join('')
  const index = await DialogV2.prompt({
    window: { title: game.i18n.localize('CRAWLSPACE.Builder.ChooseBackground') },
    content: `<select name="background" style="width: 100%">${select}</select>`,
    ok: { label: game.i18n.localize('CRAWLSPACE.Build.UseBackground'), callback: (_event: Event, button: any) => Number(button.form.elements.background.value) },
    rejectClose: false,
  })
  const choice = typeof index === 'number' ? choices[index] : null
  if (!choice) return null
  // A world or compendium background is used as it is; a built-in one becomes a new background item.
  const row = rows.find((entry) => entry.content_type === `background_${stage}` && entry.name === choice.name && entry.data?.species === choice.species)
  const item = (row?.uuid ? await fromUuid(row.uuid) : null) ?? {
    name: choice.name,
    type: 'background',
    system: { stage, species: choice.species, skills: [...choice.skills] },
  }
  return applyBackground(actor, item)
}
