/**
 * Import homebrew (GM): a JSON file in the CrawlSpace import format (docs/import-format.md) with one race, class,
 * skill or spell, or a batch of them, rules included. The window lists what the file holds and anything wrong with
 * it, then creates the entries in a world folder or the homebrew compendiums. An entry with the same name and type
 * already there is replaced, so a fixed file can be imported again.
 */
import { readImport } from '../import/homebrew-format'

const { DialogV2 } = foundry.applications.api
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.HomebrewImport.${key}`, data) : game.i18n.localize(`CRAWLSPACE.HomebrewImport.${key}`))

/** The homebrew compendium each type goes in. */
const PACK_FOR: Record<string, string> = { race: 'crawlspace.homebrew-items', class: 'crawlspace.homebrew-items', skill: 'crawlspace.homebrew-skills', spell: 'crawlspace.homebrew-spells' }

/** Pick a file, then import it. */
export function pickHomebrewFile() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json,application/json'
  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    if (!file) return
    let json: unknown
    try {
      json = JSON.parse(await file.text())
    } catch (error: any) {
      return ui.notifications.error(t('BadJson', { error: error.message }))
    }
    await importHomebrew(json, file.name)
  })
  input.click()
}

/** Show what a file holds and where it goes; create the entries on OK. Returns the created or updated items. */
export async function importHomebrew(json: unknown, fileName = '') {
  if (!game.user.isGM) return []
  const { items, errors } = readImport(json)
  const rows = items
    .map((item) => {
      const rules = item.effects.filter((effect: any) => !effect.flags?.crawlspace?.build).reduce((count: number, effect: any) => count + effect.system.changes.length, 0)
      const choices = item.effects.filter((effect: any) => effect.flags?.crawlspace?.choice).length
      return `<li><strong>${esc(item.name)}</strong> <small>${esc(game.i18n.localize(`TYPES.Item.${item.type}`))} · ${t('Rules', { count: rules })}${choices ? ` · ${t('Choices', { count: choices })}` : ''}</small></li>`
    })
    .join('')
  const problems = errors.length ? `<p class="warning">${t('Problems', { count: errors.length })}</p><ul class="crawl-import-errors">${errors.map((error) => `<li>${esc(error)}</li>`).join('')}</ul>` : ''
  if (!items.length) {
    await DialogV2.prompt({ window: { title: t('Title') }, content: `${problems}<p>${t('Nothing')}</p>`, rejectClose: false })
    return []
  }
  const folderName = String((json as any)?.source ?? '').trim() || fileName.replace(/\.json$/i, '') || t('Folder')
  const target = await DialogV2.prompt({
    window: { title: t('Title') },
    classes: ['crawlspace', 'crawl-homebrew-import'],
    position: { width: 520 },
    content: `<p>${t('Found', { count: items.length })}</p><ul class="crawl-import-list">${rows}</ul>${problems}
      <label><span>${t('Destination')}</span><select name="destination">
        <option value="world">${esc(t('World', { folder: folderName }))}</option>
        <option value="packs">${esc(t('Packs'))}</option>
      </select></label>`,
    ok: { label: t('Import'), callback: (_event: Event, button: any) => button.form.elements.destination.value },
    rejectClose: false,
  })
  if (!target) return []
  const done = target === 'packs' ? await intoPacks(items) : await intoWorld(items, folderName)
  ui.notifications.info(t('Done', { count: done.length }))
  return done
}

/** Into a world folder (made when missing); same-named entries of the same type there are replaced. */
async function intoWorld(items: any[], folderName: string) {
  const folder = game.folders.find((entry: any) => entry.type === 'Item' && entry.name === folderName) ?? (await Folder.create({ name: folderName, type: 'Item' }))
  const out: any[] = []
  for (const data of items) {
    const old = game.items.find((item: any) => item.folder?.id === folder.id && item.type === data.type && item.name === data.name)
    if (old) await old.delete()
    out.push(await Item.create({ ...data, folder: folder.id }, { keepId: false }))
  }
  return out
}

/** Into the homebrew compendiums (races and classes with homebrew items); same-named entries are replaced. */
async function intoPacks(items: any[]) {
  const out: any[] = []
  for (const data of items) {
    const pack = game.packs.get(PACK_FOR[data.type])
    if (!pack) {
      ui.notifications.warn(t('NoPack', { pack: PACK_FOR[data.type] }))
      continue
    }
    if (pack.locked) await pack.configure({ locked: false })
    const index = await pack.getIndex()
    const old = index.find((entry: any) => entry.type === data.type && entry.name === data.name)
    if (old) await pack.getDocument(old._id).then((doc: any) => doc?.delete())
    out.push(await Item.create(data, { pack: pack.collection, keepId: false }))
  }
  return out
}

export function registerHomebrewImport() {
  Hooks.on('renderItemDirectory', (_app: any, html: HTMLElement) => {
    if (!game.user.isGM || html.querySelector('[data-crawl-homebrew-import]')) return
    const footer = html.querySelector('.directory-footer') ?? html
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.crawlHomebrewImport = ''
    button.dataset.tooltip = t('Hint')
    button.innerHTML = `<i class="fa-solid fa-file-import"></i> ${esc(t('Button'))}`
    button.addEventListener('click', () => pickHomebrewFile())
    footer.append(button)
  })
}
