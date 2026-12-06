/**
 * House rule: Item Economy, from the unofficial fan supplement "Dungeon Crawler Carl RPG: Item Economy" by flamepulse (Discord). Prices items
 * by tier, effect, damage die and spell Rank (rules/item-economy.ts); generated loot arrives priced, the item sheet
 * suggests a price, and Determine Value reads tiers from the price bands (actors/item-economy.ts).
 */
import { offerToPriceWorld } from '../actors/item-economy'

export const itemEconomyOn = () => game.settings.get('crawlspace', 'itemEconomyHouseRule') === true

export function registerItemEconomySetting() {
  game.settings.register('crawlspace', 'itemEconomyHouseRule', {
    name: 'CRAWLSPACE.Settings.ItemEconomyHouseRule.Name',
    hint: 'CRAWLSPACE.Settings.ItemEconomyHouseRule.Hint',
    scope: 'world',
    config: true,
    restricted: true,
    type: Boolean,
    default: false,
    // Turned on: offer to price the items the world already has.
    onChange: (value: boolean) => {
      if (value && game.user.isGM) void offerToPriceWorld()
    },
  })
}
