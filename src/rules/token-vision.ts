/** A crawler's token sees 60 ft (rules/token-vision.ts; actors/token-vision.ts applies it). */
export const CRAWLER_SIGHT_RANGE = 60

/**
 * The sight a crawler's prototype token starts with: vision on, 60 ft, unless it already has a sight range or its
 * vision was turned on at range 0 (Foundry's "sees only lit areas", someone's choice). Null leaves it as it is.
 */
export function crawlerSight(sight?: { enabled?: unknown; range?: unknown } | null) {
  if (Number(sight?.range) > 0 || sight?.enabled === true) return null
  return { enabled: true, range: CRAWLER_SIGHT_RANGE }
}
