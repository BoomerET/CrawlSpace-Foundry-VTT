/**
 * Adopted forms at the table (rules/forms.ts): a Changeling shapeshifting into a race it has touched, a Character
 * Actor taking on a class for the floor, or any homebrew rule alike. Adopting a form gives the holder an ability
 * named for it that carries the form's effects (less what the rule leaves behind), its benefits as abilities, and
 * its skills; ending it takes them away again. Everything a form gave is flagged with the rule it came from.
 */
import { benefitOf, buildAbilities, chooseBenefits, grantedSkills } from '../apps/build-drop'
import { BuildPicker } from '../apps/build-picker'
import { specialsOf } from '../effects/specials'
import { formChanges, formConfig, formKey, keepsRanks, partKept, pickRandom, poolAt, suggestForm, type FormConfig, type FormPart } from '../rules/forms'
import { hasTodo } from '../rules/todo'
import { addTodoEntry, registerTodoHandler, todos } from '../apps/todo'

const { DialogV2 } = foundry.applications.api
const FLAG = 'forms'
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Form.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Form.${key}`))
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))

export type FormSource = { key: string; name: string; config: FormConfig; rank: number; itemId: string }
type FormState = { library?: { uuid: string; name: string }[]; current?: { uuid: string; name: string; floor: number } | null }

/** The actor's adopt-form rules, one per item and effect holding one. */
export function formSources(actor: any): FormSource[] {
  const seen = new Set<string>()
  const sources: FormSource[] = []
  for (const special of specialsOf(actor, 'adoptForm') as any[]) {
    const key = formKey(special.itemId ?? '', special.effectId ?? '')
    if (seen.has(key)) continue
    seen.add(key)
    const item = special.itemId ? actor.items.get(special.itemId) : null
    sources.push({ key, name: special.source || item?.name || '', config: formConfig(special), rank: Number(item?.system?.rank?.total) || 0, itemId: special.itemId ?? '' })
  }
  return sources
}

const stateOf = (actor: any, key: string): FormState => actor.getFlag('crawlspace', `${FLAG}.${key}`) ?? {}
const adoptedItems = (actor: any, key: string) => actor.items.filter((item: any) => item.flags?.crawlspace?.adoptedBy === key)

/** Every race or class in the world and the Item compendia, by name (world first). */
async function catalog(kind: string) {
  const found = new Map<string, { uuid: string; name: string }>()
  for (const item of game.items ?? []) if (item.type === kind && !found.has(item.name.toLowerCase())) found.set(item.name.toLowerCase(), { uuid: item.uuid, name: item.name })
  for (const pack of game.packs ?? []) {
    if (pack.documentName !== 'Item') continue
    for (const entry of await pack.getIndex())
      if (entry.type === kind && !found.has(String(entry.name).toLowerCase())) found.set(String(entry.name).toLowerCase(), { uuid: entry.uuid ?? `Compendium.${pack.collection}.Item.${entry._id}`, name: entry.name })
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** The race written on an actor: a crawler's details, or a mob's, boss's or NPC's own race field. */
const raceText = (actor: any) => String(actor?.system?.details?.race || actor?.system?.race || '').trim()

/**
 * The race or class another actor is: its item, its race/class field (a mob's "Goblin" is the world's Goblin race;
 * a free-text race that names one, "Hill Goblin", is too), or the race the GM chose for it when it had none.
 */
async function formOf(other: any, kind: string) {
  const owned = other?.items?.find((item: any) => item.type === kind)
  const name = String(owned?.name ?? (kind === 'race' ? raceText(other) : other?.system?.details?.className) ?? '').trim()
  if (name) {
    const entries = await catalog(kind)
    const entry = entries.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase()) ?? (owned ? null : suggestForm(name, entries))
    if (entry || owned) return entry ?? { uuid: owned.uuid, name: owned.name }
  }
  const chosen = kind === 'race' ? other?.getFlag?.('crawlspace', 'formRace') : null
  if (chosen?.uuid && (await fromUuid(chosen.uuid).catch(() => null))) return { uuid: chosen.uuid, name: chosen.name }
  return null
}

/** The mob sheet's race field suggests the world's and the compendia's races. */
async function fillRaceSuggestions(element: HTMLElement) {
  const list = element.querySelector<HTMLDataListElement>('datalist[data-crawl-races]')
  if (!list || list.childElementCount) return
  for (const entry of await catalog('race')) {
    const option = document.createElement('option')
    option.value = entry.name
    list.append(option)
  }
}

const CHANNEL = 'system.crawlspace'

/** A touched mob without a race: the GM is asked (on their own client when a player touched it). */
async function askForRace(actor: any, key: string, mob: any) {
  if (game.user.isGM) return resolveRace(actor, key, mob, { later: true })
  if (!game.users.activeGM) return ui.notifications.warn(t('NoForm', { name: mob.name }))
  game.socket.emit(CHANNEL, { type: 'formMissing', actorUuid: actor.uuid, key, mobUuid: mob.uuid, userId: game.user.id })
  ui.notifications.info(t('AskedGM', { name: mob.name }))
}

/** The GM relay's side of askForRace: only for the actor's owners. */
export async function formMissingRequest(request: { actorUuid: string; key: string; mobUuid: string; userId: string }) {
  const actor: any = await fromUuid(request.actorUuid).catch(() => null)
  const mob: any = await fromUuid(request.mobUuid).catch(() => null)
  const user = game.users.get(request.userId)
  if (actor?.documentName !== 'Actor' || mob?.documentName !== 'Actor' || !user || !actor.testUserPermission(user, 'OWNER')) return
  return resolveRace(actor, String(request.key ?? ''), mob, { later: true })
}

/**
 * Ask the GM which race a mob is: one that exists (the likeliest picked), a new one made now, or later (a To Do entry
 * that brings this back). The answer is remembered on the mob and learned by the holder. True once resolved.
 */
export async function resolveRace(actor: any, key: string, mob: any, options: { later?: boolean } = {}) {
  const races = await catalog('race')
  const suggested = (raceText(mob) && suggestForm(raceText(mob), races)) || suggestForm(mob.name, races)
  const choices = races.map((entry, index) => `<option value="${index}" ${entry === suggested ? 'selected' : ''}>${esc(entry.name)}</option>`).join('')
  const source = formSources(actor).find((entry) => entry.key === key)
  const content = `<p>${t('MissingRace', { name: esc(actor.name), mob: esc(mob.name), source: esc(source?.name ?? '') })}</p>
    <div class="form-group"><label>${t('Race')}</label><select name="race">${choices}</select></div>
    <div class="form-group"><label>${t('NewRaceName')}</label><input type="text" name="newName" value="${esc(mob.name)}"></div>`
  const choice: any = await DialogV2.wait({
    window: { title: t('MissingRaceTitle', { mob: mob.name }), icon: 'fa-solid fa-masks-theater' },
    content,
    buttons: [
      { action: 'use', label: t('UseRace'), icon: 'fa-solid fa-check', default: true, callback: (_event: any, button: any) => ({ action: 'use', index: Number(button.form.elements.race.value) }) },
      { action: 'create', label: t('CreateRace'), icon: 'fa-solid fa-plus', callback: (_event: any, button: any) => ({ action: 'create', name: String(button.form.elements.newName.value ?? '').trim() }) },
      ...(options.later ? [{ action: 'later', label: t('Later'), icon: 'fa-solid fa-list-check', callback: () => ({ action: 'later' }) }] : []),
    ],
    rejectClose: false,
  })
  if (!choice || typeof choice !== 'object') return false
  let entry: { uuid: string; name: string } | null = null
  if (choice.action === 'use') entry = races[choice.index] ?? null
  else if (choice.action === 'create') {
    const race: any = await Item.create({ name: choice.name || mob.name, type: 'race', img: 'icons/svg/mystery-man.svg' })
    race?.sheet?.render(true)
    entry = race ? { uuid: race.uuid, name: race.name } : null
  } else if (choice.action === 'later') {
    if (!hasTodo(todos(), 'race', mob.uuid))
      await addTodoEntry({
        text: t('TodoRace', { mob: mob.name, name: actor.name, source: source?.name ?? '' }),
        kind: 'race',
        data: { key: mob.uuid, mobUuid: mob.uuid, actorUuid: actor.uuid, formKey: key },
      })
    ui.notifications.info(t('AddedTodo'))
    return false
  }
  if (!entry) return false
  await mob.setFlag('crawlspace', 'formRace', entry)
  // A mob's or NPC's race field shows the answer too.
  if (mob.system && 'race' in mob.system && !mob.system.details) await mob.update({ 'system.race': entry.name })
  await learnForm(actor, key, entry)
  return true
}

/** Add a form to the holder's library (a Changeling touching someone). */
export async function learnForm(actor: any, key: string, entry: { uuid: string; name: string }) {
  const library = stateOf(actor, key).library ?? []
  if (library.some((known) => known.name.toLowerCase() === entry.name.toLowerCase())) return ui.notifications.info(t('Known', { name: entry.name }))
  await actor.setFlag('crawlspace', `${FLAG}.${key}.library`, [...library, { uuid: entry.uuid, name: entry.name }])
  ui.notifications.info(t('Learned', { name: entry.name }))
}

/** Learn the race or class of each targeted token. */
export async function learnFromTargets(actor: any, key: string) {
  const source = formSources(actor).find((entry) => entry.key === key)
  const targets = [...game.user.targets].map((token: any) => token.actor).filter((other: any) => other && other !== actor)
  if (!source || !targets.length) return ui.notifications.warn(t('NoTarget'))
  for (const other of targets) {
    const entry = await formOf(other, source.config.kind)
    if (entry) await learnForm(actor, key, entry)
    // A mob or boss with no race (or one the world doesn't have): the GM picks one, makes one, or puts it on the To Do list.
    else if (source.config.kind === 'race') await askForRace(actor, key, other)
    else ui.notifications.warn(t('NoForm', { name: other.name }))
  }
}

export async function forgetForm(actor: any, key: string, name: string) {
  const library = (stateOf(actor, key).library ?? []).filter((known) => known.name !== name)
  await actor.setFlag('crawlspace', `${FLAG}.${key}.library`, library)
}

/** Roll a part's die ("1d2"); null when the part doesn't roll. */
async function rollPart(setting: FormPart, formula: string) {
  if (setting !== 'roll') return null
  const roll = await new Roll(formula).evaluate()
  return Math.floor(Number(roll.total) || 0)
}

/** End the holder's current form for this rule: what it gave goes (ranked-up skills stay when the rule says so). */
export async function endForm(actor: any, key: string, options: { quiet?: boolean } = {}) {
  const source = formSources(actor).find((entry) => entry.key === key)
  const keep = source ? keepsRanks(source.config, source.rank) : false
  const items = adoptedItems(actor, key)
  const kept = items.filter((item: any) => keep && ['skill', 'spell'].includes(item.type) && Number(item._source.system?.rank?.value) > 0)
  const gone = items.filter((item: any) => !kept.includes(item))
  if (gone.length) await actor.deleteEmbeddedDocuments('Item', gone.map((item: any) => item.id))
  if (kept.length) await actor.updateEmbeddedDocuments('Item', kept.map((item: any) => ({ _id: item.id, 'flags.crawlspace.-=adoptedBy': null })))
  const current = stateOf(actor, key).current
  await actor.setFlag('crawlspace', `${FLAG}.${key}.current`, null)
  if (current && !options.quiet) await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<p>${t('Ended', { name: esc(actor.name), form: esc(current.name) })}</p>` })
}

/** Take on a form: end the current one, then add what the new one gives, rolling for the parts that roll. */
export async function adoptForm(actor: any, key: string, uuid: string) {
  const source = formSources(actor).find((entry) => entry.key === key)
  const form: any = await fromUuid(uuid)
  if (!source || !form || form.type !== source.config.kind) return
  const config = source.config
  await endForm(actor, key, { quiet: true })
  const flags = { crawlspace: { adoptedBy: key } }
  const lines: string[] = []
  const note = (label: string, setting: FormPart, rolled: number | null, kept: boolean) =>
    lines.push(`<li>${esc(label)}${setting === 'roll' ? ` <span class="hint">(${config.roll}: ${rolled})</span>` : ''} ${kept ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-xmark"></i>'}</li>`)

  const statRoll = await rollPart(config.stats, config.roll)
  const keepStats = partKept(config.stats, statRoll, config.need)
  if (config.stats !== 'no') note(t('Stats'), config.stats, statRoll, keepStats)
  const skillRoll = await rollPart(config.skills, config.roll)
  const keepSkills = partKept(config.skills, skillRoll, config.need)
  if (config.skills !== 'no') note(t('Skills'), config.skills, skillRoll, keepSkills)

  // The form's own effects (its Build effect: stat bonuses, skill ranks, DR...), less what stays behind.
  // A benefit's own rules go with its ability below.
  const effects = form.effects
    .filter((effect: any) => effect.transfer !== false && !benefitOf(effect) && !effect.flags?.crawlspace?.choice)
    .map((effect: any) => {
      const data = effect.toObject()
      delete data._id
      data.system = { ...data.system, changes: formChanges(data.system?.changes ?? [], { stats: keepStats, skills: keepSkills }) }
      return data
    })
    .filter((data: any) => data.system.changes.length)
  const docs: any[] = [
    {
      name: t('ItemName', { form: form.name }),
      type: 'ability',
      img: form.img,
      effects,
      system: { category: config.kind === 'race' ? 'racial' : 'class', description: form.system.description ?? '', notes: t('From', { source: source.name }) },
      flags: { crawlspace: { adoptedBy: key, adoptedForm: form.name } },
    },
  ]
  // Benefits with a choice ask for it; cancelling only leaves those benefits without their rules.
  const picks = config.abilities === 'no' ? {} : ((await chooseBenefits(actor, form)) ?? {})
  for (const ability of buildAbilities(form, picks)) {
    if (actor.items.some((owned: any) => owned.type === 'ability' && owned.name.toLowerCase() === ability.name.toLowerCase())) continue
    const rolled = await rollPart(config.abilities, config.roll)
    const kept = partKept(config.abilities, rolled, config.need)
    note(ability.name, config.abilities, rolled, kept)
    if (kept) docs.push({ ...ability, flags: { crawlspace: { ...ability.flags.crawlspace, ...flags.crawlspace } } })
  }
  if (keepSkills) for (const skill of await grantedSkills(actor, form)) docs.push(foundry.utils.mergeObject(skill, { flags }, { inplace: false }))
  await actor.createEmbeddedDocuments('Item', docs)
  await actor.setFlag('crawlspace', `${FLAG}.${key}.current`, { uuid, name: form.name, floor: Number(actor.system.details?.floor) || 0 })
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="crawl-form-card"><p>${t('Adopted', { name: esc(actor.name), form: esc(form.name), source: esc(source.name) })}</p>${lines.length ? `<ul>${lines.join('')}</ul>` : ''}</div>`,
  })
}

/** The forms this rule offers now: the library, a random few, or any. */
export async function formChoices(actor: any, source: FormSource) {
  const pool = poolAt(source.config, source.rank)
  if (pool === 'library') return stateOf(actor, source.key).library ?? []
  const all = await catalog(source.config.kind)
  const current = stateOf(actor, source.key).current?.name
  return pool === 'random' ? pickRandom(all.filter((entry) => entry.name !== current), source.config.offer) : all
}

/** Ask which form to take on, then take it on. */
export async function chooseForm(actor: any, key: string) {
  const source = formSources(actor).find((entry) => entry.key === key)
  if (!source) return
  const choices = await formChoices(actor, source)
  if (!choices.length) return ui.notifications.warn(t(poolAt(source.config, source.rank) === 'library' ? 'EmptyLibrary' : 'NoChoices'))
  // The selection window, with a preview of each (apps/build-picker.ts).
  return BuildPicker.open(actor, {
    kind: source.config.kind as 'race' | 'class',
    title: t('Choose', { source: source.name }),
    entries: choices,
    pickLabel: t('Adopt'),
    onPick: async (doc: any) => (await adoptForm(actor, key, doc.uuid), true),
  })
}

/** The GM (or the holder) adds any race or class to the library by name. */
export async function pickForLibrary(actor: any, key: string) {
  const source = formSources(actor).find((entry) => entry.key === key)
  if (!source) return
  return BuildPicker.open(actor, {
    kind: source.config.kind as 'race' | 'class',
    title: t('AddToLibrary'),
    pickLabel: t('AddToLibrary'),
    onPick: async (doc: any) => (await learnForm(actor, key, { uuid: doc.uuid, name: doc.name }), true),
  })
}

/** The sheet's Forms section: each rule, its current form and what it gave, and its library. */
export async function formsContext(actor: any, row: (item: any) => Promise<any>) {
  return Promise.all(
    formSources(actor).map(async (source) => {
      const state = stateOf(actor, source.key)
      const pool = poolAt(source.config, source.rank)
      return {
        key: source.key,
        name: source.name,
        kind: t(source.config.kind === 'race' ? 'Race' : 'Class'),
        current: state.current?.name ?? '',
        lastsFloor: source.config.lasts === 'floor',
        hasLibrary: pool === 'library' || source.config.pool === 'library',
        library: state.library ?? [],
        rows: await Promise.all(adoptedItems(actor, source.key).map((item: any) => row(item))),
      }
    }),
  )
}

/** A new floor ends every form that lasts a floor, and asks for the next one. Runs on the active GM. */
async function onFloor(actor: any) {
  for (const source of formSources(actor)) {
    if (source.config.lasts !== 'floor' || !stateOf(actor, source.key).current) continue
    await endForm(actor, source.key)
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      whisper: game.users.filter((user: any) => actor.testUserPermission(user, 'OWNER')).map((user: any) => user.id),
      content: `<p>${t('NewFloor', { name: esc(actor.name), source: esc(source.name) })}</p><div class="card-buttons"><button type="button" data-crawl-action="choose-form" data-actor-uuid="${actor.uuid}" data-form-key="${source.key}"><i class="fa-solid fa-masks-theater"></i> ${t('ChooseButton')}</button></div>`,
    })
  }
}

export function registerForms() {
  // Any actor sheet with the race list (the mob sheet's class name doesn't survive the build).
  Hooks.on('renderActorSheetV2', (_app: any, element: HTMLElement) => {
    fillRaceSuggestions(element).catch((error) => console.error('CrawlSpace | forms', error))
  })
  // The To Do list's "Do it" on a race task brings the race prompt back.
  registerTodoHandler('race', async (entry) => {
    const actor: any = await fromUuid(String(entry.data?.actorUuid ?? '')).catch(() => null)
    const mob: any = await fromUuid(String(entry.data?.mobUuid ?? '')).catch(() => null)
    if (!actor || !mob) {
      ui.notifications.warn(t('TodoGone'))
      return false
    }
    return resolveRace(actor, String(entry.data?.formKey ?? ''), mob)
  })
  Hooks.on('updateActor', (actor: any, changes: any) => {
    if (!game.user.isActiveGM || !foundry.utils.hasProperty(changes, 'system.details.floor')) return
    onFloor(actor).catch((error) => console.error('CrawlSpace | forms', error))
  })
}
