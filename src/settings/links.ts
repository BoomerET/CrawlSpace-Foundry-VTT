/** Community links shown to every user in the Settings sidebar tab, under Foundry's own Documentation section. */
export const CRAWLSPACE_LINKS = {
  wiki: 'https://github.com/mythaell/CrawlSpace-Foundry-VTT/wiki',
  discord: 'https://discord.gg/HBXKnTkcWs',
  patreon: 'https://patreon.com/CrawlSpaceVTT',
} as const

const BUTTONS: { key: keyof typeof CRAWLSPACE_LINKS; icon: string; label: string }[] = [
  { key: 'wiki', icon: 'fa-solid fa-book', label: 'CRAWLSPACE.Links.Wiki' },
  { key: 'discord', icon: 'fa-brands fa-discord', label: 'CRAWLSPACE.Links.Discord' },
  { key: 'patreon', icon: 'fa-brands fa-patreon', label: 'CRAWLSPACE.Links.Patreon' },
]

export function registerSettingsLinks() {
  Hooks.on('renderSettings', (_app: any, html: HTMLElement) => {
    if (html.querySelector('section.crawlspace-links')) return
    const section = document.createElement('section')
    section.className = 'crawlspace-links flexcol'
    const heading = document.createElement('h4')
    heading.className = 'divider'
    heading.textContent = game.i18n.localize('CRAWLSPACE.Links.Header')
    section.append(heading)
    for (const { key, icon, label } of BUTTONS) {
      const link = document.createElement('a')
      link.className = `button crawlspace-link-${key}`
      link.href = CRAWLSPACE_LINKS[key]
      link.target = '_blank'
      link.rel = 'noopener'
      link.innerHTML = `<i class="${icon}" inert></i> `
      link.append(game.i18n.localize(label))
      section.append(link)
    }
    const docs = html.querySelector('section.documentation')
    if (docs) docs.after(section)
    else html.append(section)
  })
}
