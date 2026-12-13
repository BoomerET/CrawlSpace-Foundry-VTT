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

type AnimatedTarget = { combatantId: string; response?: { kind?: string; hit?: boolean } }

/**
 * Which of a declared attack's targets its animation shows as hit: those it hit, and those who met it with a Shield
 * Block or a Blade Clap (the weapon or shield takes the blow). A crawler who never answered takes it, as the damage
 * does. The rest evaded it and see a miss.
 */
export function animationHitIds(targets: AnimatedTarget[]) {
  return targets
    .filter(({ response }) => !response || response.hit || response.kind === 'block' || response.kind === 'clap')
    .map((target) => target.combatantId)
}

/** A declared attack every target has answered without being hit: it's over with no damage to roll. */
export function attackAvoided(targets: AnimatedTarget[]) {
  return targets.length > 0 && targets.every((target) => target.response && !target.response.hit)
}
