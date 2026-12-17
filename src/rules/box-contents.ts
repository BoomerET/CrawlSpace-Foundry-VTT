/**
 * What a loot box holds and how its Gold is decided. Pure, so it can be tested.
 */

/** Every item type a crawler can carry goes in a box: gear, consumables, crafting materials and tables, loot, even another box. */
export const BOX_CONTENT_TYPES: readonly string[] = ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'material', 'craftingTable', 'lootBox']

export const fitsInBox = (type: string | undefined) => BOX_CONTENT_TYPES.includes(String(type))

/**
 * The item types a CrawlSpace database record converts back to (import/convert.ts inventoryToItem). A dropped item of
 * any other type keeps its own Foundry data, or it would come out of the box as plain loot.
 */
const RECORD_TYPES = ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot']

export const keepsRecord = (type: string | undefined) => RECORD_TYPES.includes(String(type))

/**
 * A box's received items stack onto matching ones already carried, except boxes: two boxes of one name can hold
 * different things.
 */
export const stacksFromBox = (type: string | undefined) => type !== 'lootBox'

/**
 * The Gold in a loot system's roll plan (rules/loot-tables.ts planCell): what its gold rewards came to, rounded down.
 * Reward rows that give gold come with their items, so a box whose Gold rolls when it is opened leaves them out.
 */
export const planGold = (plan: { draws: { entry: { kind: string }; count: number }[] }) =>
  Math.max(0, Math.floor(plan.draws.filter((draw) => draw.entry.kind === 'gold').reduce((sum, draw) => sum + (Number(draw.count) || 0), 0)))

/** What one unit of a sealed box gives in Gold: its sealed amount, or with Gold rolled at opening, the roll instead. */
export const openingGold = (sealed: unknown, goldOnOpen: boolean, roll: () => number) =>
  goldOnOpen ? Math.max(0, Math.floor(roll())) : Math.max(0, Math.floor(Number(sealed) || 0))
