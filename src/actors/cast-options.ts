/**
 * Picking a spell's cast option (rules/cast-options.ts). The spellCastOptions setting chooses how: a chat card with a
 * button for each choice, which casts it when clicked (like PF2e's spell variants), or a popup before the cast.
 */
import { castChoices, normalizeCastOptions, type CastChoice, type CastOption } from '../rules/cast-options'
import { speakerFor } from '../dice/rolls'
import { itemCardDetails } from '../effects/use-conditions'

const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.CastOption.${key}`, data) : game.i18n.localize(`CRAWLSPACE.CastOption.${key}`))

/** A spell's choices at its current Rank: the usual cast, then its open options. */
export function spellCastChoices(spell: any): CastChoice[] {
  if (spell?.type !== 'spell') return []
  return castChoices({ mana: spell.system.mana, rank: Number(spell.system.rank?.total) || 0, options: spell.system.castOptions }, t('Usual'))
}

/** The option with this index, or null for the usual cast. */
export function castOptionAt(spell: any, index: number | undefined): CastOption | null {
  if (index === undefined || index < 0) return null
  const raw = spell.system.castOptions?.[index]
  return raw ? (normalizeCastOptions([raw])[0] ?? null) : null
}

/** "Overcharged (6 Mana)", or just "3 Mana" for an option without a name. */
export const choiceLabel = (choice: CastChoice) => (choice.named ? game.i18n.format('CRAWLSPACE.Spell.CastAs', { label: choice.label, mana: choice.mana }) : choice.label)

/**
 * Ask which way to cast. The popup returns the chosen index (or null when closed); the chat card posts the choices
 * and returns null, and its buttons cast the spell later.
 */
export async function chooseCastOption(spell: any, choices: CastChoice[]): Promise<number | null> {
  if (game.settings.get('crawlspace', 'spellCastOptions') === 'dialog') {
    const picked = await foundry.applications.api.DialogV2.wait({
      classes: ['crawlspace', 'cast-option-dialog'],
      window: { title: t('Choose', { name: spell.name }), icon: 'fa-solid fa-wand-magic-sparkles' },
      content: `<p class="hint">${t('ChooseHint')}</p>${choices
        .filter((choice) => choice.details)
        .map((choice) => `<p class="cast-choice-details"><strong>${esc(choiceLabel(choice))}</strong>: ${esc(choice.details)}</p>`)
        .join('')}`,
      // Cheapest first, as on the chat card. Actions are words: number-like keys ("0") would sort ahead of "-1".
      buttons: choices.map((choice) => ({ action: `cast${choice.index}`, label: choiceLabel(choice) })),
      rejectClose: false,
    })
    return typeof picked === 'string' && picked.startsWith('cast') ? Number(picked.slice(4)) : null
  }
  const details = await itemCardDetails(spell)
  const buttons = choices
    .map(
      (choice) =>
        `<button type="button" data-crawl-action="cast-option" data-item-uuid="${esc(spell.uuid)}" data-option="${choice.index}"><span>${esc(choiceLabel(choice))}</span>${choice.details ? `<small>${esc(choice.details)}</small>` : ''}</button>`,
    )
    .join('')
  const content = `<div class="crawl-card item-card cast-options-card">
    <header class="card-header"><img src="${esc(spell.img)}" alt=""><h4 class="card-title">${esc(spell.name)}</h4></header>
    ${details ? `<div class="card-details">${details}</div>` : ''}
    <div class="cast-choices">${buttons}</div>
  </div>`
  await ChatMessage.create({ content, speaker: speakerFor(spell.actor), flags: { crawlspace: { kind: 'castOptions', itemUuid: spell.uuid } } })
  return null
}
