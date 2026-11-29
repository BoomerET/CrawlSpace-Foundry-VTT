/**
 * The Create Item dialog lists the types in groups, as PF2e does: Physical Items, Character Building, then Other,
 * each in alphabetical order. Foundry builds one flat, sorted list; this regroups it once the dialog renders.
 */
export const ITEM_TYPE_GROUPS: { id: string; types: string[] }[] = [
  { id: 'physical', types: ['ammunition', 'consumable', 'craftingTable', 'equipment', 'loot', 'lootBox', 'material', 'tattoo', 'weapon'] },
  { id: 'character', types: ['ability', 'achievement', 'background', 'class', 'race', 'skill', 'spell'] },
  { id: 'other', types: [] },
]

/** The group a type is listed under: Other for anything not named above. */
export const itemTypeGroup = (type: string) => ITEM_TYPE_GROUPS.find((group) => group.types.includes(type))?.id ?? 'other'

/** Marks the dialog so the hook below knows it is the Create Item dialog (documents/item.ts). */
export const CREATE_ITEM_CLASS = 'crawl-create-item'

function groupTypes(root: HTMLElement) {
  const select = root.querySelector<HTMLSelectElement>('select[name="type"]')
  if (!select || select.querySelector('optgroup')) return
  const options = [...select.options]
  const selected = select.value
  select.replaceChildren()
  for (const group of ITEM_TYPE_GROUPS) {
    const members = options.filter((option) => itemTypeGroup(option.value) === group.id).sort((a, b) => a.text.localeCompare(b.text, game.i18n.lang))
    if (!members.length) continue
    const optgroup = document.createElement('optgroup')
    optgroup.label = game.i18n.localize(`CRAWLSPACE.ItemGroup.${group.id}`)
    optgroup.append(...members)
    select.append(optgroup)
  }
  select.value = selected
}

export function registerItemCreateGroups() {
  Hooks.on('renderDialogV2', (dialog: any, element: HTMLElement) => {
    const root = element ?? dialog.element
    if (root?.classList?.contains(CREATE_ITEM_CLASS)) groupTypes(root)
  })
}
