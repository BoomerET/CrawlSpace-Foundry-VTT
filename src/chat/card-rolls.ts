/**
 * Rolls shown on a mob attack's declaration card (combat/combat.ts): an Evade's or Shield Block's result, a Taunt
 * check, the damage. Their own chat messages stay out of the log (Attack card rolls only on the card), so clicking the
 * result opens that roll on the card, its dice shown as Foundry shows a roll clicked in the log; clicking again hides
 * it. A roll left open stays open when the card updates.
 */
const open = new Set<string>()

const keyOf = (message: any, element: HTMLElement) => `${message.id}:${element.dataset.showRoll}`

/** Where a result's roll goes: at the end of its target's row, else after its line. */
function slotFor(element: HTMLElement) {
  const row = element.closest('li')
  if (row) return { parent: row as HTMLElement, after: null }
  const line = element.closest<HTMLElement>('p, h4')
  return line ? { parent: line.parentElement as HTMLElement, after: line } : null
}

const shownFor = (element: HTMLElement) => {
  const slot = slotFor(element)
  return slot ? [...slot.parent.querySelectorAll<HTMLElement>(':scope > .crawl-card-roll')].find((entry) => entry.dataset.rollFor === element.dataset.showRoll) ?? null : null
}

async function show(element: HTMLElement) {
  const rollMessage = game.messages.get(element.dataset.showRoll ?? '')
  const slot = slotFor(element)
  if (!rollMessage?.rolls?.length || !slot || shownFor(element)) return
  const isPrivate = !rollMessage.isContentVisible
  const html = (await Promise.all(rollMessage.rolls.map((roll: any) => roll.render({ isPrivate })))).join('')
  if (shownFor(element)) return
  const box = document.createElement('div')
  box.className = 'crawl-card-roll'
  box.dataset.rollFor = element.dataset.showRoll
  box.innerHTML = html
  box.querySelectorAll('.dice-roll').forEach((roll) => roll.classList.add('expanded'))
  if (slot.after) slot.after.after(box)
  else slot.parent.append(box)
  element.classList.add('roll-open')
}

function hide(element: HTMLElement) {
  shownFor(element)?.remove()
  element.classList.remove('roll-open')
}

/** A declaration card's clickable results: reopen those left open, and toggle on click. */
export function activateCardRolls(message: any, html: HTMLElement) {
  for (const element of html.querySelectorAll<HTMLElement>('[data-show-roll]')) if (open.has(keyOf(message, element))) void show(element)
  html.addEventListener('click', (event) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-show-roll]')
    if (!element || !html.contains(element) || element.closest('button')) return
    event.preventDefault()
    event.stopPropagation()
    const key = keyOf(message, element)
    if (open.has(key)) {
      open.delete(key)
      hide(element)
    } else {
      open.add(key)
      void show(element)
    }
  })
}
