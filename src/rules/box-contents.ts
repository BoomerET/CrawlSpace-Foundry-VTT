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
