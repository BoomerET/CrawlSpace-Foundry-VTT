/**
 * Bombs: consumables of the "explosives" kind. They are thrown like a weapon, so their attack uses the Throwing
 * skill, and they need no skill to own or use. Handling one safely is an unopposed INT check with Explosives
 * Handling (Goblin Explosives for goblin-made ones, Incendiary Device Handling for firebombs). Pure module.
 */

type BombItem = { type: string; name: string; system: any }

export const THROWING_SKILL = 'Throwing'
export const HANDLING_SKILLS = ['Explosives Handling', 'Goblin Explosives', 'Incendiary Device Handling'] as const

/** Is a consumable's Kind a bomb's: "explosives", or any kind naming an explosive, bomb or grenade (any capitals)? */
export const isExplosiveKind = (kind: unknown) => /explos|bomb|grenade/i.test(String(kind ?? ''))

export const isExplosive = (item: BombItem | null | undefined) => item?.type === 'consumable' && isExplosiveKind(item.system?.consumableType)

/**
 * The handling skills that fit a bomb, best first: the one its details name, the goblin or incendiary one its name
 * suggests, then Explosives Handling.
 */
export function handlingSkillNames(bomb: BombItem): string[] {
  const named = HANDLING_SKILLS.find((name) => name.toLowerCase() === String(bomb.system?.skill ?? '').trim().toLowerCase())
  const text = bomb.name.toLowerCase()
  const byName = /goblin/.test(text) ? 'Goblin Explosives' : /incendiar|molotov|napalm|firebomb|fire bomb/.test(text) ? 'Incendiary Device Handling' : null
  return [...new Set([named, byName, 'Explosives Handling'].filter(Boolean) as string[])]
}
