/**
 * The achievement and quest sound bites (apps/award-sounds.ts), kept free of Foundry so they can be tested.
 * Unlike the boss battle's, neither has a bundled sound: a blank setting stays silent.
 */

/** The sound to play: the path the GM set, or null when it is blank or this computer turned sound bites off. */
export const awardSoundSource = (path: unknown, enabled: boolean) => (enabled && typeof path === 'string' && path.trim() ? path.trim() : null)

/**
 * Quests that just reached the crawlers: accepted now, and neither accepted nor completed before (new, or offered
 * until now). Players never see offered quests, and a completed quest opened again isn't new.
 */
export function newQuests(before: ReadonlyMap<string, string>, quests: readonly { id: string; status: string }[]) {
  return quests.filter((quest) => quest.status === 'accepted' && !['accepted', 'completed'].includes(before.get(quest.id) ?? '')).map((quest) => quest.id)
}

/** Who hears a crawler's sound: a player who owns it. The GM owns every crawler, so the GM doesn't. */
export const hearsCrawlerSound = (user: { isGM: boolean }, owns: boolean) => !user.isGM && owns
