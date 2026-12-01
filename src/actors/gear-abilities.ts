/**
 * On-use abilities of weapons and equipment (data/items.ts gearAbilities): a jacket that turns its wearer invisible
 * once per floor. While the item is equipped and unbroken, each ability is a row in the Actions or Interrupt Actions
 * table, named "Ability (Item)" with its cooldown. Using it posts the ability and can put one of the item's effects
 * on the user or their targets; its cooldown runs like a skill's (effects/cooldowns.ts).
 */
import { cooldownFor, cooldownLabel, withCooldowns, type CooldownUse } from '../effects/cooldowns'
import { applyCondition } from '../effects/use-conditions'
import { fireTriggers } from '../effects/triggers'
import { speakerFor } from '../dice/rolls'
import { actionKinds } from '../rules/hotlist'

const GEAR = ['weapon', 'equipment']

/** "Once per floor" and the like, as the cooldown texts the cooldown system knows. */
export function cooldownDuration(text: string) {
  const value = String(text ?? '').trim()
  const lower = value.toLowerCase()
  if (!lower) return ''
  if (/floor/.test(lower)) return 'until you leave this floor'
  if (/combat|fight|encounter/.test(lower)) return 'until end of combat'
  if (/long rest/.test(lower)) return 'until you complete a long rest'
  if (/safe ?room/.test(lower)) return 'until you enter a saferoom'
  if (/^(?:once\s+)?(?:per|a|each)\s+day$|^1\s*\/\s*day$/.test(lower)) return '1 day'
  return value
}

export function gearCooldown(item: any, ability: any): CooldownUse {
  return { key: `gear:${item.id}:${ability.id}`, name: `${ability.name} (${item.name})`, duration: cooldownDuration(ability.cooldown), img: item.img }
}

const usable = (item: any) => GEAR.includes(item.type) && item.system?.abilitiesOn && item.system?.equipped && !item.system?.broken

/** Rows the equipped gear adds to the Actions and Interrupt Actions tables. */
export function gearActionRows(actor: any) {
  return [...actor.items].filter(usable).flatMap((item: any) =>
    (item.system.abilities ?? [])
      .filter((ability: any) => String(ability.name ?? '').trim())
      .flatMap((ability: any) =>
        actionKinds({ id: item.id, type: 'ability', name: ability.name, system: { actionKind: ability.kind, description: ability.description } }).map((kind) => ({
          id: `gear-${kind}-${item.id}-${ability.id}`,
          kind,
          name: ability.name,
          img: item.img,
          sourceId: '',
          sourceName: item.name,
          notes: ability.description ? `<p>${foundry.utils.escapeHTML(ability.description)}</p>` : '',
          gear: { itemId: item.id, abilityId: ability.id },
          auto: true,
        })),
      ),
  )
}

/** The cooldown shown on a gear ability's row: its live timer, Used, or its cooldown text while ready. */
export function gearCooldownState(actor: any, gear: { itemId: string; abilityId: string }) {
  const item = actor.items.get(gear.itemId)
  const ability = (item?.system.abilities ?? []).find((entry: any) => entry.id === gear.abilityId)
  if (!item || !ability) return null
  const running = cooldownFor(actor, gearCooldown(item, ability).key)
  if (running) {
    const timed = running.getFlag('crawlspace', 'cooldownEnd') != null
    return { text: timed ? cooldownLabel(running) : game.i18n.localize('CRAWLSPACE.GearAbility.Used'), effectId: timed ? running.id : '', running: true }
  }
  return ability.cooldown ? { text: ability.cooldown, effectId: '', running: false } : null
}

/** Use an equipped item's ability. */
export async function useGearAbility(actor: any, gear: { itemId: string; abilityId: string }) {
  const item = actor.items.get(gear.itemId)
  const ability = (item?.system.abilities ?? []).find((entry: any) => entry.id === gear.abilityId)
  if (!item || !ability) return null
  if (item.system.broken) return ui.notifications.warn(game.i18n.format('CRAWLSPACE.Warn.Broken', { name: item.name }))
  const effect = ability.effectId ? item.effects.get(ability.effectId) : null
  const targets = ability.target === 'targets' ? [...game.user.targets].map((token: any) => token.actor).filter(Boolean) : [actor]
  if (effect && !targets.length) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Condition.NoTargets'))
  return withCooldowns(actor, [gearCooldown(item, ability)], async () => {
    const esc = foundry.utils.escapeHTML
    const who = speakerFor(actor)
    const used = game.i18n.format('CRAWLSPACE.Item.UsedLine', { actor: who.alias || actor.name, item: `${ability.name} (${item.name})` })
    const content = `<h3>${esc(ability.name)} <small>(${esc(item.name)})</small></h3><p class="card-used">${esc(used)}</p>${ability.description ? `<p>${esc(ability.description)}</p>` : ''}`
    await ChatMessage.implementation.create({ speaker: who, content })
    if (effect) await applyCondition(effect, targets)
    await fireTriggers(actor, ['onUse'], { timing: 'before', afterPhase: false, sources: [item.name, ability.name] })
    return true
  })
}
