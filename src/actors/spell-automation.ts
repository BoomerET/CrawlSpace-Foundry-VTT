/**
 * Spells with canvas automation, run once the spell is cast (documents/item.ts): Puddle Jumper picks its spot and
 * allies. `message` is the cast card.
 */
import { isPuddleJumper } from '../rules/puddle-jumper'
import { castPuddleJumper, registerPuddleJumper } from './puddle-jumper'

export async function afterSpellCast(spell: any, message: any) {
  if (spell?.type !== 'spell' || !spell.actor) return
  try {
    if (isPuddleJumper(spell.name)) await castPuddleJumper(spell, message)
  } catch (error: any) {
    console.error(`CrawlSpace | ${spell.name}`, error)
    ui.notifications.error(error.message)
  }
}

export function registerSpellAutomation() {
  registerPuddleJumper()
}
