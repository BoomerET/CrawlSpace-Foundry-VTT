/**
 * Suggestions for text boxes: CrawlSpace windows offer a scrolling list under any text box with a <datalist> (a
 * skill, spell, ammunition or Type box), in place of the browser's own popup, which doesn't scroll in Foundry's app
 * window. Typing narrows it (names starting with the text first); arrow keys move, Enter picks, Escape closes. The box
 * still takes any text.
 */

let popup: HTMLElement | null = null
let owner: HTMLInputElement | null = null

function hide() {
  popup?.remove()
  popup = null
  owner = null
}

function pick(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  hide()
}

/** The options for this text: starting with it first, then containing it; all of them for an empty box. */
export function suggestionsFor(options: string[], text: string, limit = 300) {
  const query = text.trim().toLowerCase()
  if (!query) return options.slice(0, limit)
  const starts = options.filter((option) => option.toLowerCase().startsWith(query))
  const contains = options.filter((option) => !option.toLowerCase().startsWith(query) && option.toLowerCase().includes(query))
  return [...starts, ...contains].slice(0, limit)
}

function show(input: HTMLInputElement, options: string[], all = false) {
  const matches = suggestionsFor(options, all ? '' : input.value)
  if (!matches.length || (matches.length === 1 && matches[0] === input.value)) return hide()
  if (!popup) {
    popup = document.createElement('div')
    popup.className = 'crawl-suggest'
    popup.setAttribute('role', 'listbox')
    // Keep the box focused while choosing.
    popup.addEventListener('mousedown', (event) => event.preventDefault())
    document.body.append(popup)
  }
  owner = input
  const rect = input.getBoundingClientRect()
  const below = window.innerHeight - rect.bottom
  Object.assign(popup.style, {
    left: `${rect.left}px`,
    width: `${Math.max(rect.width, 160)}px`,
    ...(below < 180 && rect.top > below ? { top: '', bottom: `${window.innerHeight - rect.top + 2}px` } : { top: `${rect.bottom + 2}px`, bottom: '' }),
  })
  popup.replaceChildren(
    ...matches.map((value) => {
      const row = document.createElement('div')
      row.className = 'crawl-suggest-option'
      row.setAttribute('role', 'option')
      row.textContent = value
      if (value === input.value) row.classList.add('current')
      row.addEventListener('click', () => pick(input, value))
      return row
    }),
  )
  popup.querySelector('.current')?.scrollIntoView({ block: 'nearest' })
}

function move(step: number) {
  if (!popup) return
  const rows = [...popup.querySelectorAll<HTMLElement>('.crawl-suggest-option')]
  const at = rows.findIndex((row) => row.classList.contains('active'))
  const next = at < 0 ? (step > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, at + step))
  rows.forEach((row, index) => row.classList.toggle('active', index === next))
  rows[next]?.scrollIntoView({ block: 'nearest' })
}

function attach(input: HTMLInputElement, options: string[]) {
  input.setAttribute('autocomplete', 'off')
  input.addEventListener('focus', () => show(input, options, true))
  input.addEventListener('click', () => {
    if (owner !== input) show(input, options, true)
  })
  input.addEventListener('input', () => show(input, options))
  input.addEventListener('blur', () => {
    if (owner === input) hide()
  })
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!popup) show(input, options, true)
      move(event.key === 'ArrowDown' ? 1 : -1)
      event.preventDefault()
    } else if (event.key === 'Enter' && popup) {
      const active = popup.querySelector<HTMLElement>('.crawl-suggest-option.active')
      if (active) {
        event.preventDefault()
        pick(input, active.textContent ?? '')
      } else hide()
    } else if (event.key === 'Escape' && popup) {
      event.stopPropagation()
      hide()
    }
  })
}

/** Turn every datalist text box in `root` into one with the scrolling list. */
export function bindSuggestions(root: HTMLElement) {
  for (const input of root.querySelectorAll<HTMLInputElement>('input[list]')) {
    const id = input.getAttribute('list') ?? ''
    const list = (root.querySelector(`datalist#${CSS.escape(id)}`) ?? document.getElementById(id)) as HTMLDataListElement | null
    if (!list) continue
    const options = [...new Set([...list.options].map((option) => option.value).filter(Boolean))]
    input.removeAttribute('list')
    input.dataset.suggest = id
    attach(input, options)
  }
}

export function registerSuggestions() {
  Hooks.on('renderApplicationV2', (_app: any, element: HTMLElement) => {
    if (element?.classList?.contains('crawlspace')) bindSuggestions(element)
  })
  // The list stays with its box: scrolling the window (not the list) or resizing closes it.
  document.addEventListener('scroll', (event) => {
    if (popup && !popup.contains(event.target as Node)) hide()
  }, true)
  window.addEventListener('resize', hide)
}
