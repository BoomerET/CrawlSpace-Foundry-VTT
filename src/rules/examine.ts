/**
 * The crawler sheet's examine roles (actors/examine.ts), kept free of Foundry so they can be tested. Foundry's
 * ownership levels are fixed, so the two roles sit on its Limited level, which CrawlSpace had no other use for:
 *
 * - Crawler Examine: Limited. Name, crawler number, race, class, level and kills.
 * - Party Examine: Limited plus this flag, keyed like the ownership (a user's id, or default). Crawler Examine, the
 *   equipped gear (what it is, not what it does) and what the party screen shows of the crawler.
 *
 * Observer and Owner see the whole sheet as before; None sees nothing.
 */
export type ExamineRole = 'none' | 'crawler' | 'party' | 'full'

export const PARTY_EXAMINE_FLAG = 'partyExamine'
const LIMITED = 1
const OBSERVER = 2

type Ownership = Record<string, number | undefined>
type PartyFlag = Record<string, unknown> | null | undefined

/** A user's role on a crawler: their own ownership row when they have one, else the Default row, as Foundry does. */
export function examineRole(ownership: Ownership, flag: PartyFlag, userId: string, isGM: boolean): ExamineRole {
  if (isGM) return 'full'
  const own = Object.hasOwn(ownership ?? {}, userId) && ownership[userId] !== undefined
  const level = Number(own ? ownership[userId] : ownership?.default) || 0
  if (level >= OBSERVER) return 'full'
  if (level < LIMITED) return 'none'
  return (own ? flag?.[userId] : flag?.default) ? 'party' : 'crawler'
}

/** The flag to save from the ownership dialog's rows: Party Examine where it was picked (on a Limited row). */
export function partyExamineFlag(rows: Record<string, { level: number; party: boolean }>) {
  const flag: Record<string, true> = {}
  for (const [key, row] of Object.entries(rows)) if (row.party && Number(row.level) === LIMITED) flag[key] = true
  return flag
}

/** Did this row pick Party Examine? Only on a Limited row: a different level drops it. */
export const picksPartyExamine = (flag: PartyFlag, key: string, level: number | undefined) => Number(level) === LIMITED && !!flag?.[key]
