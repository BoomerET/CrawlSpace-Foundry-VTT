/**
 * Starting Combat choices made in this game (character builder). Skills and spells made in Foundry (by hand or with
 * the Skill Creator) have no CrawlSpace record, so the loot rows (loot/database.ts) leave them out. These helpers turn
 * such an item into a builder row, and put the chosen item itself on the new crawler.
 */

/** A stable number for an item that has no CrawlSpace record, so it can stand in for a database id. */
const hashId = (text: string) => {
  let hash = 0
  for (const char of text) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0
  return Math.abs(hash)
}

/**
 * A skill or spell item without a CrawlSpace record → a builder row with the fields the builder reads (attack check,
 * unarmed, damage). Anything else (or an item that has a record) → null.
 */
export function foundryCombatRow(item: any, uuid: string) {
  if (!['skill', 'spell'].includes(item?.type) || item.flags?.crawlspace?.data) return null
  const system = item.system ?? {}
  const damage = system.damage ?? {}
  const healing = String(system.healing?.formula ?? '').trim()
  const formula = String(damage.formula ?? '').trim()
  const kind = item.type as 'skill' | 'spell'
  return {
    id: hashId(uuid),
    source: 'world',
    content_type: kind,
    name: String(item.name ?? ''),
    uuid,
    data: {
      name: String(item.name ?? ''),
      stat: system.stat ?? '',
      checkType: system.checkType ?? '',
      [kind === 'skill' ? 'isAttackSkill' : 'isAttackSpell']: system.isAttack === true,
      isUnarmed: system.isUnarmed === true,
      isHealing: !!healing && !formula,
      damageFormula: formula,
      damageTypes: Array.isArray(damage.types) ? [...damage.types] : [],
      ...(kind === 'spell' ? { mana: String(system.mana ?? ''), range: String(system.range ?? '') } : {}),
    },
  }
}

/**
 * Swap the built skill or spell named `name` in new crawler data for the chosen item itself (`source`, its document
 * data), at the rank the builder gave it. The built item's id stays, so its Attacks row still points at it.
 */
export function useChosenItem(items: any[], name: string, type: string, source: any, uuid: string) {
  const index = items.findIndex((item) => item.type === type && item.name === name)
  if (index < 0 || !source) return false
  const built = items[index]
  const copy = JSON.parse(JSON.stringify(source))
  delete copy._id
  delete copy.folder
  delete copy.sort
  delete copy.ownership
  const rank = built.system?.rank?.value ?? 3
  copy.system = { ...(copy.system ?? {}), rank: { ...(copy.system?.rank ?? {}), value: rank } }
  copy._stats = { ...(copy._stats ?? {}), compendiumSource: uuid }
  items[index] = { ...copy, _id: built._id, name: built.name, type }
  return true
}

/**
 * The character builder's own homebrew: its backgrounds and the skills, spells and weapons made for it. Their records
 * carry `builderSeed` wherever they are (the system's homebrew compendiums, or world items brought in from a CrawlSpace
 * import); the homebrew compendiums' backgrounds are the builder's too. The `builderHomebrew` setting leaves these out
 * of the builder; anything else (book records, other world items and compendiums, Heal) stays.
 */
export function builtInBuilderHomebrew(row: { uuid?: string; content_type: string; data?: Record<string, unknown> }) {
  if (row.data?.builderSeed) return true
  return String(row.uuid ?? '').startsWith('Compendium.crawlspace.homebrew-') && row.content_type.startsWith('background_')
}
