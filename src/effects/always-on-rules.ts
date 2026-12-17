/**
 * Pure part of always-on.ts: which of a compendium entry's Always on effects an owned copy lacks. A copy that has an
 * effect of that name keeps its own; one it was given before and then lost (deleted on purpose) isn't given again.
 */
const nameOf = (effect: any) => String(effect?.name ?? '').trim().toLowerCase()

export function missingAlwaysOn(source: any[], own: any[], given: unknown = []) {
  const have = new Set(own.map(nameOf))
  const before = new Set((Array.isArray(given) ? given : []).map((name) => String(name).trim().toLowerCase()))
  return source
    .filter((effect) => nameOf(effect) && !have.has(nameOf(effect)) && !before.has(nameOf(effect)))
    .map((effect) => {
      const { _id, ...data } = effect
      void _id
      return data
    })
}
