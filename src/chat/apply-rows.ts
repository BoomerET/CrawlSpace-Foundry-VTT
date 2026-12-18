import { shieldBlockAllowed, shieldBlockFor } from '../rules/shield-block'

/**
 * A damage or healing card's apply rows (templates/chat/card-footer.hbs): one per recorded target, with its Shield
 * Block toggle and a failed Evade's note, then a row for the selected tokens. Used under the damage card itself and
 * on a mob attack's declaration card once its damage is rolled (combat/combat.ts).
 */
export function applyRows(flags: any) {
  const blocked = new Set(flags.blocked ?? [])
  const rows: any[] = (flags.targets ?? []).map((uuid: string) => {
    const actor = fromUuidSync(uuid)
    const block = flags.kind === 'damage' ? shieldBlockFor(actor) : null
    return {
      uuid,
      name: actor?.name ?? uuid,
      canBlock: !!block,
      blockAllowed: !!block && shieldBlockAllowed({ area: flags.area, types: flags.types }, block.rank),
      blocked: blocked.has(uuid),
      note: targetModOf(flags, uuid).note ?? '',
    }
  })
  // Always offer the controlled tokens too, so a GM can apply the card to someone else.
  const own = flags.kind === 'damage' ? shieldBlockFor(game.user.character) : null
  rows.push({ uuid: '', name: '', canBlock: !!own, blockAllowed: !!own && shieldBlockAllowed({ area: flags.area, types: flags.types }, own.rank), blocked: false })
  return rows
}

/**
 * One target's extras on a damage card (a failed Evade's extra damage, a catcher's DR). They're keyed by the actor's
 * UUID, whose dots Foundry turns into nested objects when it saves the flags, so read them back by path.
 */
export function targetModOf(flags: any, uuid: string): { bonus?: number; multiplier?: number; note?: string; dr?: number } {
  const mods = flags?.targetMods ?? {}
  return (uuid && (mods[uuid] ?? foundry.utils.getProperty(mods, uuid))) || {}
}

/** The apply rows' HTML for a damage or healing card's flags. */
export const renderApplyRows = (flags: any) =>
  foundry.applications.handlebars.renderTemplate('systems/crawlspace/templates/chat/card-footer.hbs', {
    isAttack: false,
    healing: flags.kind === 'healing',
    rows: applyRows(flags),
  })
