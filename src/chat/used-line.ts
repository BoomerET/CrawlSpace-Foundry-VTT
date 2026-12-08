import { speakerFor } from '../dice/rolls'

/** "Kim used Healing Potion. Healing Potion consumed." (the second sentence only for something used up). */
export function usedLine(actor: any, name: string, consumed: boolean) {
  const who = (actor ? speakerFor(actor).alias : '') || actor?.name || ''
  const used = who ? game.i18n.format('CRAWLSPACE.Item.UsedLine', { actor: who, item: name }) : ''
  return [used, consumed ? game.i18n.format('CRAWLSPACE.Item.ConsumedLine', { item: name }) : ''].filter(Boolean).join(' ')
}
