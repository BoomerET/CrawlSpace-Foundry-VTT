/**
 * Update copies (apps/item-copies.ts): which items count as copies of one, and what each copy keeps of its own when
 * it takes the item's data. Pure, so tests can import it.
 */

/** The `system` fields that belong to one copy, not to the item's design: how many, worn or held, its Rank and timers. */
export const COPY_KEEPS = [
  'quantity',
  'equipped',
  'hand',
  'broken',
  'loadedAmmo',
  'rank',
  'marked',
  'cooldownUntil',
  'killingBlowStacks',
  'killingBlowAt',
  'killingBlowGameClock',
  'killingBlowFloor',
  'usage',
  'sealed',
  'loot',
] as const

const key = (name: unknown) =>
  String(name ?? '')
    .trim()
    .toLowerCase()

/** Is `item` a copy of `source`: the same kind and name (ignoring case and spaces at the ends), and not the item itself? */
export const isCopyOf = (source: { uuid?: string; type?: string; name?: string }, item: { uuid?: string; type?: string; name?: string }) =>
  item.uuid !== source.uuid && item.type === source.type && !!key(item.name) && key(item.name) === key(source.name)

/** The source's system data with the copy's own state (COPY_KEEPS it has) put back. */
export function copySystem(sourceSystem: Record<string, unknown>, copySystem: Record<string, unknown>) {
  const system = structuredClone(sourceSystem)
  for (const field of COPY_KEEPS) if (field in (copySystem ?? {}) && field in system) system[field] = structuredClone(copySystem[field])
  return system
}
