/**
 * Scene configuration tweaks. Foundry V14 shows the initial view position (x, y, zoom and the "capture" button) on the
 * Levels tab; CrawlSpace moves it to the Basics tab, where GMs look for it. The fields keep their names, so the form
 * still saves them, and the capture button keeps its action.
 */
export function registerSceneConfigTweaks() {
  Hooks.on('renderSceneConfig', (_app: any, html: HTMLElement) => {
    const group = html.querySelector('[name="initial.x"]')?.closest('.form-group')
    const basics = html.querySelector('.tab[data-tab="basics"]')
    if (!group || !basics || basics.contains(group)) return
    const anchor = basics.querySelector(':scope > fieldset:last-of-type')
    if (anchor) anchor.after(group)
    else basics.append(group)
  })
}
