/**
 * Skill and stat potions raise what they name (rules/rank-potions.ts). A skill potion made in the world's items or
 * on a sheet asks what it raises: one skill, a few to choose from, any skill chosen when drunk, a random skill, or a
 * random skill the crawler has. A stat potion asks for its stat, unless its name says it. Drinking one raises the
 * skill's Rank (learning it at that Rank if the crawler hasn't got it) or the stat.
 */
import { potionLimitKind } from '../rules/potion-limit'
import { listedSkills, namedPotionSkill, pickPotionSkill, potionNameFor, singleSkill, potionAmount, raisedRank, skillTargetUnset, SKILL_POTION_MODES, STAT_KEYS, statFromName, statTargetUnset } from '../rules/rank-potions'

const t = (key: string, data?: Record<string, unknown>) =>
  data ? game.i18n.format(`CRAWLSPACE.RankPotion.${key}`, data) : game.i18n.localize(`CRAWLSPACE.RankPotion.${key}`)
const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))
const statLabel = (key: string) => game.i18n.localize(`CRAWLSPACE.RankPotion.Stat.${key}`)

/** Every skill in the game: the world's, the compendiums', and the crawler's own. */
async function allSkillNames(actor?: any): Promise<string[]> {
  const names = new Map<string, string>()
  const add = (name: unknown) => {
    const text = String(name ?? '').trim()
    if (text && !names.has(text.toLowerCase())) names.set(text.toLowerCase(), text)
  }
  for (const item of actor?.items ?? []) if (item.type === 'skill') add(item.name)
  for (const item of game.items) if (item.type === 'skill') add(item.name)
  for (const pack of game.packs.filter((pack: any) => pack.documentName === 'Item')) {
    const index = await pack.getIndex({ fields: ['type'] })
    for (const entry of index) if (entry.type === 'skill') add(entry.name)
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b))
}

/** A skill's data to learn it: the world's copy, else a compendium's. */
export async function findSkillData(name: string) {
  const key = name.trim().toLowerCase()
  const world = game.items.find((item: any) => item.type === 'skill' && item.name.toLowerCase() === key)
  if (world) return world.toObject()
  for (const pack of game.packs.filter((pack: any) => pack.documentName === 'Item')) {
    const index = await pack.getIndex({ fields: ['type'] })
    const entry = index.find((entry: any) => entry.type === 'skill' && entry.name.toLowerCase() === key)
    if (!entry) continue
    const data = (await pack.getDocument(entry._id))?.toObject()
    if (data) return { ...data, _stats: { ...(data._stats ?? {}), compendiumSource: `Compendium.${pack.collection}.Item.${entry._id}` } }
  }
  return null
}

/** The item sheet's choices for a skill potion's target, and for a stat potion's stat. */
export const skillModeChoices = () => Object.fromEntries(SKILL_POTION_MODES.map((mode) => [mode, t(`Mode.${mode}`)]))
export const statChoices = () => Object.fromEntries(STAT_KEYS.map((key) => [key, statLabel(key)]))

/** The item sheet's fields for a skill or stat potion, or null for any other consumable. */
export function rankPotionContext(item: any) {
  const kind = item.type === 'consumable' ? potionLimitKind(item) : null
  if (!kind) return null
  return kind === 'skill'
    ? { skill: true, modes: skillModeChoices(), skillText: listedSkills(item._source.system.potionTarget?.skills).join(', ') }
    : { stat: true, stats: statChoices() }
}

/** Ask what a skill or stat potion raises, and save it on the item. Closing the window leaves it unset. */
export async function configureRankPotion(item: any) {
  const kind = potionLimitKind(item)
  if (kind === 'stat') {
    const content = `<p>${esc(t('StatAsk', { item: item.name }))}</p><select name="stat">${STAT_KEYS.map((key) => `<option value="${key}">${esc(statLabel(key))}</option>`).join('')}</select>`
    const stat = await foundry.applications.api.DialogV2.prompt({
      window: { title: item.name, icon: 'fa-solid fa-flask' },
      content,
      ok: { label: t('Save'), callback: (_event: any, button: any) => button.form.elements.stat.value },
      rejectClose: false,
    })
    if (stat) await item.update({ 'system.potionTarget.stat': stat })
    return
  }
  if (kind !== 'skill') return
  const names = await allSkillNames(item.actor)
  const chosen = new Set(listedSkills(item.system.potionTarget?.skills).map((name) => name.toLowerCase()))
  const mode = item.system.potionTarget?.mode || 'listed'
  const content = `
    <p>${esc(t('SkillAsk', { item: item.name }))}</p>
    <div class="crawl-rank-potion">
      ${SKILL_POTION_MODES.map((value) => `<label class="checkbox"><input type="radio" name="mode" value="${value}" ${value === mode ? 'checked' : ''}> ${esc(t(`Mode.${value}`))}</label>`).join('')}
      <p class="hint">${esc(t('ListedHint'))}</p>
      <input type="search" class="skill-filter" placeholder="${esc(t('Filter'))}">
      <label><select name="skills" multiple size="12">${names.map((name) => `<option value="${esc(name)}" ${chosen.has(name.toLowerCase()) ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></label>
    </div>`
  const answer = await foundry.applications.api.DialogV2.prompt({
    window: { title: item.name, icon: 'fa-solid fa-flask' },
    position: { width: 420 },
    content,
    ok: {
      label: t('Save'),
      callback: (_event: any, button: any) => {
        const form = button.form
        return { mode: form.querySelector('input[name=mode]:checked')?.value ?? 'listed', skills: [...form.elements.skills.selectedOptions].map((option: any) => option.value) }
      },
    },
    rejectClose: false,
    // Typing in the filter hides the skills that don't match (picked ones stay).
    render: (_event: any, dialog: any) => {
      const root = dialog.element as HTMLElement
      root.querySelector<HTMLInputElement>('.skill-filter')?.addEventListener('input', (event) => {
        const text = (event.target as HTMLInputElement).value.trim().toLowerCase()
        for (const option of root.querySelectorAll<HTMLOptionElement>('select[name=skills] option')) option.hidden = !!text && !option.selected && !option.value.toLowerCase().includes(text)
      })
    },
  })
  if (!answer) return
  // Listed with nothing picked is the same as choosing when it's drunk.
  const target = answer.mode === 'listed' && !answer.skills.length ? { mode: 'atUse', skills: [] } : answer
  await item.update({ 'system.potionTarget.mode': target.mode, 'system.potionTarget.skills': target.skills })
}

/** A new skill or stat potion asks what it raises (not one copied with its target already set). */
async function onCreatePotion(item: any, options: any, userId: string) {
  if (userId !== game.user.id || options?.crawlspaceNoPick || item.type !== 'consumable' || item.pack) return
  const kind = potionLimitKind(item)
  const target = item.system.potionTarget
  if (kind === 'skill' && skillTargetUnset(target)) {
    // The loot generator's "Potion of +2 Lockpicking" already names its skill.
    const named = namedPotionSkill(item.name)
    return named ? item.update({ 'system.potionTarget.mode': 'listed', 'system.potionTarget.skills': [named] }) : configureRankPotion(item)
  }
  if (kind === 'stat' && statTargetUnset(target)) {
    const named = statFromName(item.name)
    return named ? item.update({ 'system.potionTarget.stat': named }) : configureRankPotion(item)
  }
}

/** What a potion's name should end with: its one skill, or its stat; null for a choice or a random skill. */
function namedTarget(kind: string | null, target: any) {
  if (kind === 'skill') return singleSkill(target)
  if (kind === 'stat') return STAT_KEYS.includes(target?.stat) ? statLabel(target.stat) : null
  return null
}

/** A potion set to one skill or stat names it: "+2 Skill Potion of Lockpicking" (unless the name is being changed too). */
function renameForTarget(item: any, changes: any) {
  if (item.type !== 'consumable' || changes.name !== undefined || !foundry.utils.hasProperty(changes, 'system.potionTarget')) return
  const kind = potionLimitKind(item)
  const after = foundry.utils.mergeObject(foundry.utils.deepClone(item._source.system.potionTarget ?? {}), foundry.utils.getProperty(changes, 'system.potionTarget'), { inplace: false })
  const name = potionNameFor(item.name, namedTarget(kind, item.system.potionTarget), namedTarget(kind, after))
  if (name && name !== item.name) changes.name = name
}

export function registerRankPotions() {
  Hooks.on('preUpdateItem', (item: any, changes: any) => renameForTarget(item, changes))
  Hooks.on('createItem', (item: any, options: any, userId: string) => {
    onCreatePotion(item, options, userId).catch((error) => console.error('CrawlSpace | potion target', error))
  })
}

/** Pick one name from a list when the potion is drunk. */
async function chooseSkill(item: any, names: string[]) {
  const content = `<p>${esc(t('ChooseAsk', { item: item.name }))}</p><select name="skill">${names.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join('')}</select>`
  return foundry.applications.api.DialogV2.prompt({
    window: { title: item.name, icon: 'fa-solid fa-flask' },
    content,
    ok: { label: t('Drink'), callback: (_event: any, button: any) => button.form.elements.skill.value as string },
    rejectClose: false,
  }) as Promise<string | null>
}

/**
 * Before a potion is drunk: for a skill or stat potion, what it will raise (asking when it's chosen now), as a step to
 * run once it's drunk; null when the choice was cancelled (it isn't drunk); undefined for any other potion.
 */
export async function prepareRankPotion(actor: any, item: any): Promise<(() => Promise<void>) | null | undefined> {
  if (actor?.type !== 'crawler') return undefined
  const kind = potionLimitKind(item)
  const target = item.system.potionTarget ?? {}
  const amount = potionAmount(item.name, target.amount)
  if (kind === 'stat') {
    let stat = statTargetUnset(target) ? statFromName(item.name) : target.stat
    if (!stat) {
      await configureRankPotion(item)
      stat = item.system.potionTarget?.stat
    }
    if (!STAT_KEYS.includes(stat)) return null
    const points = amount === 'max' ? 1 : amount
    return async () => {
      const before = Math.floor(Number(actor.system.attributes?.[stat]?.value) || 0)
      await actor.update({ [`system.attributes.${stat}.value`]: before + points })
      await announce(actor, t('StatRaised', { actor: actor.name, stat: statLabel(stat), from: before, to: before + points }))
    }
  }
  if (kind !== 'skill') return undefined
  const own = actor.items.filter((entry: any) => entry.type === 'skill').map((entry: any) => entry.name)
  const pick = pickPotionSkill(target, target.mode === 'randomOwn' ? [] : await allSkillNames(actor), own, Math.random)
  const skill = 'skill' in pick ? pick.skill : 'choose' in pick ? await chooseSkill(item, pick.choose) : null
  if ('none' in pick) ui.notifications.warn(t('NoSkill', { actor: actor.name }))
  if (!skill) return null
  const existing = actor.items.find((entry: any) => entry.type === 'skill' && entry.name.toLowerCase() === skill!.toLowerCase())
  const data = existing ? null : await findSkillData(skill)
  if (!existing && !data) {
    ui.notifications.warn(t('SkillMissing', { skill }))
    return null
  }
  return async () => {
    if (existing) {
      const before = Math.floor(Number(existing.system.rank?.value) || 0)
      const after = raisedRank(before, amount)
      await existing.update({ 'system.rank.value': after })
      await announce(actor, t('SkillRaised', { actor: actor.name, skill: existing.name, from: before, to: after }))
      return
    }
    const rank = raisedRank(0, amount)
    delete data._id
    foundry.utils.setProperty(data, 'system.rank.value', rank)
    const [learned] = await actor.createEmbeddedDocuments('Item', [data])
    await announce(actor, t('SkillLearned', { actor: actor.name, skill: learned?.name ?? skill, to: rank }))
  }
}

async function announce(actor: any, text: string) {
  return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="crawl-card"><p><i class="fa-solid fa-flask"></i> ${esc(text)}</p></div>` })
}

