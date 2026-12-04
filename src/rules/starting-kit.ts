/**
 * What every new crawler starts with (all crawlers have it): the Unarmed Combat skill at Rank 3 and the Heal spell,
 * on the hotlist. Pure module; actors/starting-kit.ts adds them to a crawler made blank.
 */
export const STARTING_KIT = [
  { type: 'skill', name: 'Unarmed Combat', rank: 3, hotlist: false },
  { type: 'spell', name: 'Heal', rank: 1, hotlist: true },
] as const

/** Where each is looked up, in order: the game content compendium, then the system's homebrew compendium. */
export const KIT_PACKS: Record<string, string[]> = {
  skill: ['crawlspace-content.skills', 'crawlspace.homebrew-skills'],
  spell: ['crawlspace-content.spells', 'crawlspace.homebrew-spells'],
}

/**
 * A crawler made from nothing gets the kit: not one made with items (the character builder, an import, a copy) or
 * brought in from a compendium or duplicated.
 */
export function wantsStartingKit(data: { type?: string; items?: unknown[]; _stats?: { compendiumSource?: string | null; duplicateSource?: string | null } }) {
  if (data.type !== 'crawler' || data.items?.length) return false
  return !data._stats?.compendiumSource && !data._stats?.duplicateSource
}

/** The item a kit entry falls back to when no compendium or world item has it: its name, type and Rank, no text. */
export function bareKitItem(entry: (typeof STARTING_KIT)[number]) {
  const unarmed = entry.type === 'skill' ? { isUnarmed: true, isAttack: true } : {}
  return { name: entry.name, type: entry.type, system: { rank: { value: entry.rank }, ...unarmed } }
}
