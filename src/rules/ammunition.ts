/**
 * Ammunition (the `ammunition` item type). A weapon names the kind of ammunition it takes ("Arrow"); the crawler
 * picks which of their matching ammunition is loaded, and each attack spends one. Special ammunition can add
 * damage, change the damage types, pierce armor, count as magic, and give conditions on a hit (its Rules tab).
 * There is no reloading: CrawlSpace has no rules for it. Pure module.
 */

export type AmmoItem = { id: string; name: string; type: string; system: any }

/** Kinds of ammunition offered as suggestions on weapon and ammunition sheets. */
export const AMMO_TYPES = ['Arrow', 'Bolt', 'Bullet', 'Dart', 'Pellet', 'Shell', 'Sling Stone']

/** "Arrows", "arrow " and "ARROW" are the same kind. */
export const ammoKey = (text: unknown) =>
  String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/([^s])s$/, '$1')

/**
 * Does this item load into a weapon that takes `wanted`? Ammunition of that kind does, and special ammunition with
 * no kind fits any weapon that takes ammunition. An item named exactly `wanted` (a consumable "Arrows", as weapons
 * named their ammunition before the ammunition type) still counts.
 */
export function ammoFits(wanted: unknown, item: AmmoItem) {
  const key = ammoKey(wanted)
  if (!key) return false
  if (item.type === 'ammunition') {
    const kind = ammoKey(item.system?.ammoType)
    if (!kind) return !!item.system?.special
    if (kind === key) return true
  }
  return ammoKey(item.name) === key
}

/** The ammunition a weapon can load from these items, ammunition items first, then by name. */
export function compatibleAmmo(weapon: AmmoItem | null | undefined, items: AmmoItem[]): AmmoItem[] {
  const wanted = weapon?.system?.ammunition
  if (!ammoKey(wanted)) return []
  return items
    .filter((item) => item.id !== weapon!.id && ammoFits(wanted, item))
    .sort((a, b) => Number(b.type === 'ammunition') - Number(a.type === 'ammunition') || a.name.localeCompare(b.name))
}

/**
 * The ammunition an attack spends: the one picked (by the row or the weapon) while it still fits and is there, else
 * the first with any left, else the first that fits (spending it then warns that none are left).
 */
export function loadedAmmo(weapon: AmmoItem | null | undefined, items: AmmoItem[], picked?: string): AmmoItem | null {
  const fits = compatibleAmmo(weapon, items)
  if (!fits.length) return null
  const chosen = [picked, weapon?.system?.loadedAmmo].map((id) => (id ? fits.find((item) => item.id === id) : null)).find(Boolean)
  return chosen ?? fits.find((item) => isInfiniteAmmo(item) || (Number(item.system?.quantity) || 0) > 0) ?? fits[0]
}

/** Ammunition ticked Infinite: firing it never spends one, and it never runs out. */
export const isInfiniteAmmo = (item: AmmoItem | null | undefined) => item?.type === 'ammunition' && !!item.system?.infinite

/** Join damage formulas: "1d8" and "+1d6" → "1d8 + 1d6". */
const join = (...parts: unknown[]) =>
  parts
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .map((part, index) => (index === 0 ? part : /^[+-]/.test(part) ? `${part[0]} ${part.slice(1).trim()}` : `+ ${part}`))
    .join(' ')

export type AmmoDamage = { formula: string; types: string[]; armorPiercing?: boolean; magic?: boolean }

/**
 * What special ammunition does to an attack's damage: its extra damage on top, its damage types either added to
 * the weapon's or (with "replaces types") in their place, and Armor Piercing or magic when it has them. Ordinary
 * ammunition changes nothing.
 */
export function withAmmoDamage<T extends AmmoDamage>(damage: T, ammo: AmmoItem | null | undefined): T {
  const system = ammo?.type === 'ammunition' ? ammo.system : null
  if (!system?.special) return damage
  const extra = system.damage ?? {}
  const types: string[] = (extra.types ?? []).filter(Boolean)
  return {
    ...damage,
    formula: damage.formula ? join(damage.formula, extra.formula) : damage.formula,
    types: types.length ? (system.replaceTypes ? [...types] : [...new Set([...damage.types, ...types])]) : [...damage.types],
    armorPiercing: !!(damage.armorPiercing || extra.armorPiercing),
    magic: !!(damage.magic || extra.magic),
  }
}
