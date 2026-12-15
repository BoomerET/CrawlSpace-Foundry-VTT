/** Pure module: blank preserves, signed numbers modify, unsigned numbers replace (crawlerAwards.ts). */
export function awardNumber(input: string, current: number) {
  if (!input.trim()) return current
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(input.trim())) throw new Error('CRAWLSPACE.Awards.InvalidNumber')
  const next = /^[+-]/.test(input.trim()) ? current + Number(input) : Number(input)
  if (!Number.isFinite(next)) throw new Error('CRAWLSPACE.Awards.InvalidNumber')
  return Math.floor(next)
}

/** Normalize the tier/type in a sealed box name, as CrawlSpace does; a known box type keeps its own spelling. */
export function boxIdentity(name: string, types: readonly string[] = []) {
  const tier = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Legendary', 'Celestial'].find((tier) => new RegExp(`\\b${tier}\\b`, 'i').test(name)) ?? 'Bronze'
  const typed = name.replace(new RegExp(`\\b${tier}\\b`, 'i'), '').replace(/\b(?:loot\s*)?box(?:es)?\b/gi, '').trim() || 'Adventurer'
  const type = types.find((known) => known.toLowerCase() === typed.toLowerCase()) ?? typed
  return { tier, boxType: type, name: `${tier} ${type} Box` }
}

/** The boss level card's kind (apps/table-tools.ts offerLevels): it also offers Crawler Awards to the killer's party. */
export const BOSS_KILL_CARD = 'bossKill'

/**
 * The boss cards an undone damage card leaves behind: those for the victim it brought back. The kill no longer
 * happened, so neither its levels nor its awards prompt should stay.
 */
export function bossCardsFor<T extends { id: string; flags?: any }>(messages: Iterable<T>, victimUuid: string) {
  const ids: string[] = []
  if (!victimUuid) return ids
  for (const message of messages) {
    const flags = message.flags?.crawlspace
    if (flags?.kind === BOSS_KILL_CARD && flags.victimUuid === victimUuid) ids.push(message.id)
  }
  return ids
}

/** Box sources Crawler Awards can give each crawler its own of; a named box already rolls apart for each when opened. */
const EACH_SOURCES = ['generate', 'prepared']

/** Several crawlers awarded at once get a box each of their own (not copies of one) when the GM asks for it. */
export function awardsEach(recipients: number, boxEach: boolean, source: string) {
  return recipients > 1 && boxEach && EACH_SOURCES.includes(source)
}

/** The recipients, by name, still without a box of their own to award. */
export function missingBoxes(recipients: { uuid: string; name: string }[], boxes: Record<string, unknown>) {
  return recipients.filter((actor) => !boxes[actor.uuid]).map((actor) => actor.name)
}
