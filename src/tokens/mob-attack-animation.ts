/**
 * Mob attacks for Automated Animations. A mob attack is a row in `system.attacks`, not an item, so it goes to the
 * module as a stand-in item, and the module's flag-source hook keeps its settings on the mob (tokens/animations.ts).
 */

/** Where a mob attack's own animation settings live on its actor (beside the attack row, which has no flags). */
export const mobAttackFlagPath = (attackId: string) => `flags.crawlspace.attackAnimations.${attackId}`

/**
 * A mob attack (a row in a mob's `system.attacks`, not an item) as the stand-in item Automated Animations works
 * with: its name for the module's name matching, and the animation the GM set for this attack in its flags.
 */
export function mobAttackAnimationItem(actor: any, attack: any) {
  return {
    name: String(attack.name ?? ''),
    id: attack.id,
    uuid: `${actor.uuid}.MobAttack.${attack.id}`,
    img: actor.img,
    type: 'mobAttack',
    documentName: 'MobAttack',
    parent: actor,
    actor,
    flags: { autoanimations: foundry.utils.getProperty(actor, mobAttackFlagPath(attack.id))?.autoanimations },
    crawlMobAttack: { actor, attackId: attack.id },
  }
}

/** The module's `aa.flagSource` hook: a stand-in mob attack's settings are kept on its mob, under the attack's id. */
export function mobAttackFlagSource(doc: any, source: any) {
  const link = doc?.crawlMobAttack
  if (!link?.actor) return
  source.document = link.actor
  source.path = mobAttackFlagPath(link.attackId)
  source.key = `${link.actor.uuid}.MobAttack.${link.attackId}`
}
