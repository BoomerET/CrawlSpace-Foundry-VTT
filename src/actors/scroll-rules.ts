/** Which consumables are scrolls and tomes, and the spell they hold. No Foundry imports, so tests can load it. */

/**
 * A tome: a consumable that teaches its spell instead of casting it ("Teaches the spell" ticked, its type set to Tome,
 * or "Tome" in its name, as the app reads one: "Tome of Fireball", "Magic Tome (Weak)").
 */
export function isTome(item: any) {
  if (item?.type !== 'consumable') return false
  return !!item.system?.spell?.learn || String(item.system?.consumableType ?? '').toLowerCase() === 'tome' || /\btome\b/i.test(String(item.name ?? ''))
}

/** A scroll or tome that doesn't say which spell it holds yet ("Spell Scroll (Standard)", "Magic Tome (Weak)"). */
export const isEmptyScroll = (item: any) =>
  item?.type === 'consumable' && (String(item.system?.consumableType ?? '').toLowerCase() === 'scroll' || isTome(item)) && !String(item.system?.spell?.name ?? '').trim()

/** "Spell Scroll (Standard)" holding Fireball becomes "Scroll of Fireball"; a blank tome becomes "Tome of Fireball". */
export const scrollName = (current: string, spell: string, tome = false) =>
  /(?:scroll|tome) of /i.test(current) ? current : `${tome ? 'Tome' : 'Scroll'} of ${spell}`

/** The spell a "Tome of Fireball" or "Scroll of Fireball" names in its title, or ''. */
export const spellFromName = (name: string) => /^(?:scroll|tome) of (.+)$/i.exec(String(name ?? '').trim())?.[1]?.trim() ?? ''

/** The update that gives a blank scroll or tome its spell; a tome keeps Teaches the spell on. */
export function pickedSpellUpdate(item: any, picked: { name: string; rank: number }) {
  const tome = isTome(item)
  return { name: scrollName(item.name, picked.name, tome), system: { spell: { name: picked.name, rank: picked.rank, learn: tome } } }
}
