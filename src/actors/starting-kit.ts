/**
 * A crawler made blank (the Create Actor dialog) starts with Unarmed Combat at Rank 3 and Heal, which every crawler
 * has (rules/starting-kit.ts). They come from the game content compendium when it is installed, else the system's
 * homebrew compendium, else a world item of that name, else a bare item with only its name and Rank. Crawlers the
 * character builder makes, imports and copies already have their items and are left alone, as are existing actors.
 */
import { KIT_PACKS, STARTING_KIT, bareKitItem, wantsStartingKit } from '../rules/starting-kit'

async function kitItem(entry: (typeof STARTING_KIT)[number]) {
  const same = (name: string) => name.trim().toLowerCase() === entry.name.toLowerCase()
  for (const id of KIT_PACKS[entry.type]) {
    const pack = game.packs.get(id)
    if (!pack) continue
    const index = await pack.getIndex()
    const found = index.find((row: any) => row.type === entry.type && same(row.name))
    const document = found && (await pack.getDocument(found._id))
    if (document) return game.items.fromCompendium(document)
  }
  const world = game.items?.find((item: any) => item.type === entry.type && same(item.name))
  if (world) return game.items.fromCompendium(world)
  return bareKitItem(entry)
}

/** Called from CrawlActor._preCreate with the creation data. */
export async function addStartingKit(actor: any, data: any) {
  if (!wantsStartingKit(data)) return
  const items: any[] = []
  const hotlist: string[] = []
  for (const entry of STARTING_KIT) {
    const item: any = await kitItem(entry)
    item._id = foundry.utils.randomID()
    foundry.utils.setProperty(item, 'system.rank.value', entry.rank)
    items.push(item)
    if (entry.hotlist) hotlist.push(item._id)
  }
  actor.updateSource({ items, 'system.hotlist.items': hotlist })
}
