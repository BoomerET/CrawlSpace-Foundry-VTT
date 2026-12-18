/**
 * GM: Declare selected mobs. A window that follows the canvas: the crawlers the GM targets are the targets, the mob
 * tokens the GM selects are the attackers, each with a picker per Action it has left. Declare posts their attacks on
 * one card against those crawlers (CrawlCombat#declareAttacks) and the window stays open, so the GM targets the next
 * crawler, selects other mobs and declares again. A targeted crawler not yet in the fight joins it on Declare.
 * Opened from the combat tracker, the GM Macros compendium, `game.crawlspace.declareSelected()`, or a mob's attack
 * used with no crawler targeted (opened on that mob and attack).
 */
import { combatantSide, targetedCrawlers, targetedCrawlerTokens, type CrawlCombat } from './combat'
import { mobMoveActions } from './economy'
import { actionsLeft } from '../rules/declaration-groups'
import { mobActionsPerRound } from '../rules/mob-kinds'
import { mobCrawlerCount } from '../actors/elite'
import type { RollModeName } from '../dice/rolls'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api
const ID = 'crawl-declare-selected'
const MODES = ['auto', 'normal', 'advantage', 'disadvantage']

export class DeclareSelectedApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    id: ID,
    classes: ['crawlspace', 'crawl-declare-selected'],
    position: { width: 520, height: 'auto' },
    window: { title: 'CRAWLSPACE.Combat.DeclareSelected.Title', icon: 'fa-solid fa-bullhorn', resizable: true },
    actions: { declare: DeclareSelectedApp.#onDeclare },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/declare-selected.hbs' } }

  /** The GM's picks, kept while the selection changes: `mobId:slot` → attack id ('' for none), and the mode. */
  #picks = new Map<string, string>()
  #mode = 'auto'

  static open(pick?: { mobCombatantId: string; attackId: string }) {
    if (!game.user.isGM) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Combat.DeclareSelected.GmOnly'))
    const app = (foundry.applications.instances.get(ID) as DeclareSelectedApp | undefined) ?? new DeclareSelectedApp()
    // A mob's attack used from its sheet or the hotbar: that mob selected, its next Action on that attack.
    if (pick) {
      const token = game.combat?.combatants.get(pick.mobCombatantId)?.token?.object
      if (token && !token.controlled) token.control({ releaseOthers: false })
      app.#picks.set(`${pick.mobCombatantId}:0`, pick.attackId)
    }
    return app.render({ force: true })
  }

  get combat(): CrawlCombat | null {
    return game.combat ?? null
  }

  async _prepareContext() {
    const combat = this.combat
    if (!combat) return { combat: null }
    // Targeted crawlers in the fight, and those who join it on Declare. Defeated ones are left out.
    const targets = targetedCrawlerTokens(combat)
      .map((token: any) => ({ token, combatant: combat.combatants.find((c: any) => c.tokenId === token.id) }))
      .filter((entry: any) => !entry.combatant?.defeated)
    const controlled = (canvas?.tokens?.controlled ?? []) as any[]
    const mobs: any[] = []
    const skipped: string[] = []
    for (const token of controlled) {
      const mob = combat.combatants.find((c: any) => c.tokenId === token.id && c.sceneId === token.scene?.id)
      if (!mob || combatantSide(mob) !== 'mob' || mob.defeated || !mob.actor?.system?.attacks?.length) {
        skipped.push(token.name)
        continue
      }
      const total = mobActionsPerRound(mob.actor.system, mobCrawlerCount(mob.actor, combat))
      const declared = combat.crawl.declarations.filter((entry) => entry.round === combat.round && entry.mobCombatantId === mob.id).length
      const left = actionsLeft(total, declared, mobMoveActions(combat, mob.id))
      const attacks = mob.actor.system.attacks.map((attack: any) => ({ id: attack.id, name: attack.name, toHit: attack.toHit ?? '—', damage: attack.damage }))
      mobs.push({
        id: mob.id,
        name: mob.name,
        img: mob.img ?? mob.actor.img,
        // Bosses and Elites: how many of their Actions are still to declare.
        left: (total ?? 0) > 1 ? game.i18n.format('CRAWLSPACE.Combat.DeclareAllLeft', { left }) : '',
        attacks,
        // Each Action left starts on the mob's first attack (or what the GM picked); "No attack" skips it.
        slots: Array.from({ length: left }, (_entry, index) => this.#picks.get(`${mob.id}:${index}`) ?? attacks[0]?.id ?? ''),
      })
    }
    return {
      combat,
      targets: targets.map(({ token, combatant }: any) => ({ name: token.name, img: combatant?.img ?? token.document.texture?.src ?? token.actor?.img, joins: !combatant })),
      mobs,
      skipped: skipped.length ? game.i18n.format('CRAWLSPACE.Combat.DeclareSelected.Skipped', { names: skipped.join(', ') }) : '',
      modes: MODES.map((value) => ({ value, label: game.i18n.localize(`CRAWLSPACE.Combat.MobModeChoice.${value}`), selected: value === this.#mode })),
      canDeclare: targets.length > 0 && mobs.some((mob) => mob.slots.length),
    }
  }

  _onRender(context: any, options: any) {
    super._onRender?.(context, options)
    // Remember the pickers, so a new selection or target doesn't undo them.
    this.element.querySelector('form')?.addEventListener('change', (event: Event) => {
      const select = event.target as HTMLSelectElement
      if (select.name === 'attack') this.#picks.set(`${select.dataset.mob}:${select.dataset.slot}`, select.value)
      if (select.name === 'mode') this.#mode = select.value
    })
  }

  static async #onDeclare(this: DeclareSelectedApp) {
    const combat = this.combat
    if (!combat) return
    const form = this.element.querySelector('form') as HTMLFormElement
    const picks = [...form.querySelectorAll<HTMLSelectElement>('select[name=attack]')].filter((select) => select.value).map((select) => ({ mobCombatantId: select.dataset.mob ?? '', attackId: select.value }))
    if (!picks.length || !targetedCrawlerTokens(combat).length) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Combat.DeclareAllNothing'))
    const targets = await targetedCrawlers(combat, { join: true })
    if (!targets.length) return ui.notifications.warn(game.i18n.localize('CRAWLSPACE.Combat.DeclareAllNothing'))
    const mode = this.#mode !== 'auto' ? (this.#mode as RollModeName) : undefined
    // The slots these mobs used are spent: their next picks start fresh.
    for (const pick of picks) for (const key of [...this.#picks.keys()]) if (key.startsWith(`${pick.mobCombatantId}:`)) this.#picks.delete(key)
    await combat.declareAttacks(picks, targets, mode)
    this.render()
  }
}

/** Redraw the open window when the GM's selection, targets or the fight change. */
export function registerDeclareSelected() {
  const refresh = foundry.utils.debounce(() => {
    const app = foundry.applications.instances.get(ID) as DeclareSelectedApp | undefined
    if (app?.rendered) void app.render()
  }, 100)
  for (const hook of ['controlToken', 'targetToken', 'updateCombat', 'createCombat', 'deleteCombat', 'createCombatant', 'deleteCombatant', 'updateCombatant', 'canvasReady'])
    Hooks.on(hook, () => game.user?.isGM && refresh())
}
