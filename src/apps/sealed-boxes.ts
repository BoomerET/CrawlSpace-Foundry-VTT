/**
 * The GM's way into a crawler's sealed loot boxes. Boxes aren't listed in the inventory (the "Loot boxes" count beside
 * the Gold stands for them), so the GM clicks the count: every box the crawler holds, what is sealed in it, and a
 * button to open its sheet, where its contents are edited (sheets/item-sheet.ts). "New box" gives the crawler an empty
 * box to fill later, between sessions, and Remove takes a box away unopened.
 */
import { boxSummary } from '../loot/database'

const { DialogV2 } = foundry.applications.api
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Loot.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Loot.${key}`))
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))

/** What the GM sees of a box: its sealed contents, or that it rolls them when opened. */
function contentsLine(box: any) {
  const loot = box.system.loot
  const sealed = loot && Array.isArray(loot.items) ? boxSummary({ gold: box.system.goldOnOpen ? 0 : loot.gold, items: loot.items }) : null
  const parts = sealed ? (sealed.length ? sealed : [t('Empty')]) : [t('RollsOnOpenShort')]
  if (sealed && box.system.goldOnOpen) parts.push(t('GoldOnOpenShort'))
  return parts.join(', ')
}

/** List the crawler's loot boxes for the GM; picking one opens its sheet. */
export async function editLootBoxes(actor: any) {
  if (!game.user.isGM || !actor) return
  const boxes = actor.items.filter((item: any) => item.type === 'lootBox').sort((a: any, b: any) => a.name.localeCompare(b.name))
  const rows = boxes
    .map(
      (box: any) => `<li class="sealed-box">
        <img src="${esc(box.img || 'icons/svg/chest.svg')}" alt="">
        <span class="sealed-box-name"><strong>${esc(box.name)}</strong>${Number(box.system.quantity) > 1 ? ` ×${esc(box.system.quantity)}` : ''}${box.system.sealed ? '' : ` <em>(${esc(t('Unsealed'))})</em>`}<small>${esc(contentsLine(box))}</small></span>
        <button type="button" data-box="${esc(box.id)}"><i class="fa-solid fa-pen-to-square"></i> ${esc(t('EditBox'))}</button>
        <button type="button" class="sealed-box-remove" data-remove-box="${esc(box.id)}"><i class="fa-solid fa-trash"></i> ${esc(t('RemoveBox'))}</button>
      </li>`,
    )
    .join('')
  const content = `<p class="hint">${esc(t('EditBoxesHint', { name: actor.name }))}</p>${rows ? `<ul class="sealed-boxes">${rows}</ul>` : `<p>${esc(t('NoBoxes', { name: actor.name }))}</p>`}`
  const choice = await DialogV2.wait({
    window: { title: t('EditBoxesTitle', { name: actor.name }), icon: 'fa-solid fa-gift' },
    classes: ['crawlspace', 'sealed-boxes-dialog'],
    position: { width: 460 },
    content,
    buttons: [
      { action: 'new', label: t('NewBox'), icon: 'fa-solid fa-plus' },
      { action: 'close', label: game.i18n.localize('Close'), icon: 'fa-solid fa-xmark', default: true },
    ],
    render: (_event: any, dialog: any) => {
      for (const button of dialog.element.querySelectorAll('[data-box]'))
        button.addEventListener('click', () => {
          openOnContents(actor.items.get(button.dataset.box))
          dialog.close()
        })
      for (const button of dialog.element.querySelectorAll('[data-remove-box]'))
        button.addEventListener('click', async () => {
          if (!(await removeBox(actor, actor.items.get(button.dataset.removeBox)))) return
          // The list is drawn again without the box.
          dialog.close()
          editLootBoxes(actor)
        })
    },
    rejectClose: false,
  })
  if (choice !== 'new') return
  const [box] = await actor.createEmbeddedDocuments('Item', [{ name: t('NewBoxName'), type: 'lootBox', img: 'icons/svg/chest.svg', system: { sealed: true, quantity: 1, tier: 'Bronze', boxType: 'Adventurer' } }])
  openOnContents(box)
}

/** Take a box away from the crawler, unopened, once the GM confirms. True when it was removed. */
async function removeBox(actor: any, box: any) {
  if (!box) return false
  const name = Number(box.system.quantity) > 1 ? `${box.name} ×${box.system.quantity}` : box.name
  const ok = await DialogV2.confirm({
    window: { title: t('RemoveBoxTitle'), icon: 'fa-solid fa-trash' },
    content: `<p>${esc(t('RemoveBoxConfirm', { name, actor: actor.name }))}</p>`,
    rejectClose: false,
  })
  if (!ok) return false
  await box.delete()
  return true
}

/** A box's sheet, on its Details tab: where its sealed contents are. */
function openOnContents(box: any) {
  const sheet = box?.sheet
  if (!sheet) return
  if (!sheet.rendered) sheet.tabGroups.primary = 'details'
  return sheet.render(true)
}
