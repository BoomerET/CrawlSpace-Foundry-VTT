/**
 * Update copies (GM): from an item sheet's menu (world, compendium or owned item), give every item with the same name
 * and kind in actors' inventories (sidebar actors and unlinked tokens on every scene) this item's name, picture, data
 * and effects. Each copy keeps its own quantity, Rank, equipped state and timers (rules/item-copies.ts COPY_KEEPS).
 */
import { copySystem, isCopyOf } from '../rules/item-copies'

const t = (key: string, data?: Record<string, unknown>) => game.i18n.format(`CRAWLSPACE.ItemCopies.${key}`, data ?? {})
const esc = (text: unknown) => foundry.utils.escapeHTML(String(text ?? ''))

/** Every actor with an inventory: sidebar actors, then each scene's unlinked tokens (their own copies). */
function inventories() {
  const actors: { actor: any; where: string }[] = game.actors.contents.map((actor: any) => ({ actor, where: '' }))
  for (const scene of game.scenes)
    for (const token of scene.tokens) if (!token.actorLink && token.actor) actors.push({ actor: token.actor, where: scene.name })
  return actors
}

export function findCopies(source: any) {
  const found: { actor: any; where: string; items: any[] }[] = []
  for (const entry of inventories()) {
    const items = entry.actor.items.filter((item: any) => isCopyOf(source, item))
    if (items.length) found.push({ ...entry, items })
  }
  return found
}

/** Give `copy` the source's data, keeping its own state; its effects become the source's. */
async function updateCopy(source: any, copy: any) {
  const data = source.toObject()
  await copy.update({ name: data.name, img: data.img, system: copySystem(data.system, copy._source.system) }, { diff: false, recursive: false })
  const old = copy.effects.map((effect: any) => effect.id)
  if (old.length) await copy.deleteEmbeddedDocuments('ActiveEffect', old)
  if (data.effects?.length) await copy.createEmbeddedDocuments('ActiveEffect', data.effects, { keepId: true })
}

export async function updateCopies(source: any) {
  if (!game.user.isGM) return ui.notifications.warn(t('GmOnly'))
  const found = findCopies(source)
  const count = found.reduce((sum, entry) => sum + entry.items.length, 0)
  if (!count) return ui.notifications.info(t('None', { name: source.name }))
  const rows = found
    .map((entry) => `<li>${esc(entry.actor.name)}${entry.where ? ` <small>(${esc(t('Token', { scene: entry.where }))})</small>` : ''}${entry.items.length > 1 ? ` ×${entry.items.length}` : ''}</li>`)
    .join('')
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: t('Title') },
    content: `<p>${esc(t('Confirm', { count, name: source.name, actors: found.length }))}</p><ul class="crawl-copy-list">${rows}</ul><p class="hint">${esc(t('Keeps'))}</p>`,
    rejectClose: false,
  })
  if (!ok) return
  let done = 0
  const failed: string[] = []
  for (const entry of found)
    for (const item of entry.items) {
      try {
        await updateCopy(source, item)
        done++
      } catch (error) {
        console.error(error)
        failed.push(entry.actor.name)
      }
    }
  ui.notifications.info(t('Done', { count: done, name: source.name }))
  if (failed.length) ui.notifications.warn(t('Failed', { actors: [...new Set(failed)].join(', ') }))
}

/** Update copies in every item sheet's menu, for the GM. */
export function registerItemCopies() {
  Hooks.on('getHeaderControlsItemSheetV2', (sheet: any, controls: any[]) => {
    if (!game.user.isGM || !sheet.document) return
    controls.push({ icon: 'fa-solid fa-clone', label: 'CRAWLSPACE.ItemCopies.Open', action: 'crawlspaceCopies', onClick: () => updateCopies(sheet.document) })
  })
}
