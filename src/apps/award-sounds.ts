/**
 * Sound bites for a new achievement and a new quest, set by the GM like the boss battle's (apps/boss-battle.ts).
 * Each plays only for the players who receive it: a crawler's achievement for its owning players, a quest for the
 * players with a crawler. Never for the GM or a party's viewers, and not on a computer that turned sound bites off.
 * Both settings start blank, which is silent.
 */
import { awardSoundSource, hearsCrawlerSound, newQuests } from '../rules/award-sounds'

const SETTINGS = { achievement: 'achievementSound', quest: 'questSound' } as const

function play(kind: keyof typeof SETTINGS) {
  const src = awardSoundSource(game.settings.get('crawlspace', SETTINGS[kind]), !!game.settings.get('crawlspace', 'soundBites'))
  if (!src) return
  try {
    const volume = Number(game.settings.get('core', 'globalInterfaceVolume') ?? 0.5)
    Promise.resolve(foundry.audio.AudioHelper.play({ src, volume, autoplay: true, loop: false }, false)).catch((error: unknown) => console.warn(`CrawlSpace | ${kind} sound`, error))
  } catch (error) {
    console.warn(`CrawlSpace | ${kind} sound`, error)
  }
}

/** Several at once (an award with a linked reward, a batch of quests) play once. */
const pending = new Set<keyof typeof SETTINGS>()
function soon(kind: keyof typeof SETTINGS) {
  if (pending.has(kind)) return
  pending.add(kind)
  setTimeout(() => {
    pending.delete(kind)
    play(kind)
  }, 50)
}

const ownsCrawler = () => game.actors.some((actor: any) => actor.type === 'crawler' && actor.testUserPermission(game.user, 'OWNER'))

export function registerAwardSounds() {
  for (const [kind, key] of Object.entries(SETTINGS))
    game.settings.register('crawlspace', key, {
      name: `CRAWLSPACE.AwardSounds.${kind}`,
      hint: `CRAWLSPACE.AwardSounds.${kind}Hint`,
      scope: 'world',
      config: true,
      type: new foundry.data.fields.FilePathField({ categories: ['AUDIO'], blank: true, initial: '' }),
    })

  Hooks.on('createItem', (item: any) => {
    const actor = item.parent
    if (item.type !== 'achievement' || actor?.type !== 'crawler') return
    if (hearsCrawlerSound(game.user, actor.testUserPermission(game.user, 'OWNER'))) soon('achievement')
  })

  let known = new Map<string, string>()
  const snapshot = () => new Map<string, string>(((game.settings.get('crawlspace', 'quests') as any[]) ?? []).map((quest: any) => [quest.id, quest.status]))
  Hooks.once('ready', () => (known = snapshot()))
  const onSetting = (setting: any) => {
    if (setting.key !== 'crawlspace.quests') return
    const quests = ((game.settings.get('crawlspace', 'quests') as any[]) ?? []).filter((quest: any) => quest && typeof quest.id === 'string')
    const fresh = newQuests(known, quests)
    known = snapshot()
    if (fresh.length && hearsCrawlerSound(game.user, ownsCrawler())) soon('quest')
  }
  Hooks.on('createSetting', onSetting)
  Hooks.on('updateSetting', onSetting)
}
