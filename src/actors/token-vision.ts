/**
 * Crawler tokens see: a new crawler's prototype token has vision on at 60 ft (rules/token-vision.ts), unless the
 * creation data (an import, a copy) already gave it a sight range or turned vision on itself. Once per world, the
 * crawlers it already had get the same, but only those with vision off and no sight range set. Placed tokens keep
 * theirs. The world's prototype token overrides (Foundry's own setting) still apply over this when they load.
 */
import { crawlerSight } from '../rules/token-vision'

/** From CrawlActor._preCreate, with the creation data. */
export function applyCrawlerSight(actor: any, data: any) {
  if (actor.type !== 'crawler') return
  const sight = crawlerSight(data?.prototypeToken?.sight)
  if (sight) actor.updateSource({ 'prototypeToken.sight.enabled': sight.enabled, 'prototypeToken.sight.range': sight.range })
}

export function registerCrawlerSight() {
  game.settings.register('crawlspace', 'crawlerSightMigrated', { scope: 'world', config: false, type: Boolean, default: false })
  Hooks.once('ready', async () => {
    if (!game.user.isActiveGM || game.settings.get('crawlspace', 'crawlerSightMigrated')) return
    const updates = game.actors.contents
      .filter((actor: any) => actor.type === 'crawler')
      .map((actor: any) => ({ actor, sight: crawlerSight(actor.prototypeToken?._source?.sight ?? actor.prototypeToken?.sight) }))
      .filter(({ sight }: any) => sight)
      .map(({ actor, sight }: any) => ({ _id: actor.id, 'prototypeToken.sight.enabled': sight.enabled, 'prototypeToken.sight.range': sight.range }))
    try {
      if (updates.length) await foundry.documents.Actor.implementation.updateDocuments(updates)
      await game.settings.set('crawlspace', 'crawlerSightMigrated', true)
    } catch (error) {
      console.error('CrawlSpace | crawler sight migration', error)
    }
  })
}
