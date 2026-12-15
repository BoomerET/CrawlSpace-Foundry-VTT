/**
 * Crawler Examine and Party Examine (rules/examine.ts): what a player sees of a crawler they don't observe or own.
 * Both sit on Foundry's Limited level; Party Examine adds a flag, picked in the crawler's ownership dialog beside
 * the core levels. The crawler sheet draws only the examine view for them (sheets/actor-sheets.ts), and the items
 * on the crawler don't open. Foundry still sends every actor to every client, so this governs what is prepared and
 * drawn, not what the client holds.
 */
import { examineRole, PARTY_EXAMINE_FLAG, partyExamineFlag, picksPartyExamine, type ExamineRole } from '../rules/examine'
import { crawlerNumber } from '../rules/flavor'
import { partyMemberCard } from '../apps/party-screen'
import { marksOf } from '../apps/frames'

const t = (key: string) => game.i18n.localize(`CRAWLSPACE.Examine.${key}`)
const LIMITED = () => CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED

/** This user's role on an actor. Only crawlers have examine roles; other actors keep Foundry's levels as they are. */
export function examineRoleOf(actor: any, user: any = game.user): ExamineRole {
  if (actor?.documentName !== 'Actor' || actor.type !== 'crawler') return 'full'
  return examineRole(actor.ownership ?? {}, actor.getFlag('crawlspace', PARTY_EXAMINE_FLAG), user.id, user.isGM)
}

/** Shows only the examine view: Crawler Examine or Party Examine. */
export const examines = (actor: any, user: any = game.user) => ['crawler', 'party'].includes(examineRoleOf(actor, user))

/** The examine view's context: nothing past what the role shows is read. */
export function examineContext(actor: any, role: ExamineRole) {
  const details = actor.system.details ?? {}
  const marks = marksOf(actor, true)
  return {
    role,
    party: role === 'party',
    roleLabel: t(role === 'party' ? 'Party' : 'Crawler'),
    img: actor.img,
    name: actor.name,
    level: details.level ?? '—',
    race: details.race || '—',
    className: details.className || '—',
    crawlerNumber: crawlerNumber(details),
    ...marks,
    member: role === 'party' ? { ...partyMemberCard(actor, { expanded: true, brief: true, marks: true }), crawlerNumber: crawlerNumber(details) } : null,
  }
}

/**
 * A crawler's ownership dialog: Limited reads Crawler Examine, and Party Examine sits under it on every row
 * (Default and each user). Foundry saves the level (Limited for both); the rows' Party Examine picks go in the flag.
 */
function extendOwnershipDialog(app: any, element: HTMLElement) {
  const actor = app.document
  if (actor?.documentName !== 'Actor' || actor.type !== 'crawler') return
  const flag = actor.getFlag('crawlspace', PARTY_EXAMINE_FLAG) ?? {}
  for (const select of element.querySelectorAll<HTMLSelectElement>('select[data-dtype="Number"]')) {
    const limited = [...select.options].find((option) => Number(option.value) === LIMITED())
    if (!limited || select.querySelector('[data-party-examine]')) continue
    limited.textContent = t('Crawler')
    const party = document.createElement('option')
    party.value = limited.value
    party.textContent = t('Party')
    party.dataset.partyExamine = 'true'
    limited.after(party)
    const level = select.name === 'default' ? actor.ownership.default : actor.ownership[select.name]
    if (picksPartyExamine(flag, select.name, level)) party.selected = true
  }
  // The form outlives its renders: one listener, which reads the picks before Foundry's own handler closes the dialog.
  if (element.dataset.crawlExamine) return
  element.dataset.crawlExamine = 'true'
  element.addEventListener(
    'submit',
    () => {
      const rows: Record<string, { level: number; party: boolean }> = {}
      for (const select of element.querySelectorAll<HTMLSelectElement>('select[data-dtype="Number"]'))
        rows[select.name] = { level: Number(select.value), party: select.selectedOptions[0]?.dataset.partyExamine === 'true' }
      const picked = partyExamineFlag(rows)
      void actor.update({ [`flags.crawlspace.-=${PARTY_EXAMINE_FLAG}`]: null }).then(() => (Object.keys(picked).length ? actor.setFlag('crawlspace', PARTY_EXAMINE_FLAG, picked) : undefined))
    },
    true,
  )
}

export function registerExamine() {
  Hooks.on('renderDocumentOwnershipConfig', extendOwnershipDialog)
  // A change of role redraws the crawler's open sheet as the view that role sees.
  Hooks.on('updateActor', (actor: any, changes: any) => {
    if (actor.type !== 'crawler' || !('ownership' in changes || foundry.utils.hasProperty(changes, `flags.crawlspace.${PARTY_EXAMINE_FLAG}`) || foundry.utils.hasProperty(changes, `flags.crawlspace.-=${PARTY_EXAMINE_FLAG}`))) return
    for (const app of Object.values(actor.apps ?? {}) as any[]) if (app?.rendered) app.render({ force: false })
  })
}
