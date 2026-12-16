import { COMBAT_PHASES } from '../config'
import { combatantSide, promptDeclaration, promptDeclareAll, type CrawlCombat } from './combat'
import { combatAction } from '../socket'
import { partyOrder } from '../actors/companions'
import { mobCrawlerCount } from '../actors/elite'
import { mobActionsPerRound } from '../rules/mob-kinds'
import { mobMoveActions, onEconomyControl, renderEconomy } from './economy'
import { isSurpriseRound, roundText, startSurpriseRound } from './surprise'
import { surpriseRoundOf } from '../rules/surprise'
import { PVP_SKIPS, pvpActingIds, pvpSkipsMobPhases } from './pvp'
import { comparePvpInitiative } from '../rules/crb-rules'

const SURPRISE_SKIPS = ['mobDeclaration', 'crawlerReaction', 'mobResolution']

/** Core tracker plus a phase strip: the five phases, who still has to act, and phase controls. */
export function createCombatTracker() {
  const Base = foundry.applications.sidebar.tabs.CombatTracker
  return class CrawlCombatTracker extends Base {
    static DEFAULT_OPTIONS = {
      classes: ['crawl-tracker'],
      actions: {
        crawlPhase: CrawlCombatTracker.#onPhase,
        crawlDone: CrawlCombatTracker.#onDone,
        crawlDeclare: CrawlCombatTracker.#onDeclare,
        crawlDeclareAll: CrawlCombatTracker.#onDeclareAll,
        crawlEconomy: CrawlCombatTracker.#onEconomy,
        crawlSurprise: CrawlCombatTracker.#onSurprise,
      },
    }

    static PARTS = {
      header: Base.PARTS.header,
      phases: { template: 'systems/crawlspace/templates/combat/phases.hbs' },
      tracker: Base.PARTS.tracker,
      footer: Base.PARTS.footer,
    }

    async _preparePartContext(partId: string, context: any, options: any) {
      context = await super._preparePartContext(partId, context, options)
      if (partId !== 'phases') return context
      const combat = this.viewed as CrawlCombat | null
      if (!combat?.started) return { ...context, crawl: null }
      const current = combat.crawl.phase
      const side = COMBAT_PHASES[current]?.side
      // PvP mode: crawlers wait in initiative order, and the one whose turn it is is marked.
      const acting = pvpActingIds(combat)
      const waiting = combat.combatants
        .filter((combatant: any) => side && !combatant.defeated && combatantSide(combatant) === side)
        .sort((a: any, b: any) => (acting.length ? comparePvpInitiative(a.initiative, b.initiative) : 0))
        .map((combatant: any) => ({
          pvpTurn: side === 'crawler' && acting.includes(combatant.id),
          initiative: acting.length && combatant.initiative != null ? combatant.initiative : null,
          id: combatant.id,
          name: combatant.name,
          img: combatant.img,
          done: combat.isDone(combatant.id),
          canToggle: game.user.isGM || combatant.isOwner,
          // Bosses, deities and Elites: attacks declared this round out of one per crawler.
          actions: side === 'mob' ? actionsUsed(combat, combatant) : null,
        }))
      const surprise = isSurpriseRound(combat)
      const pvpSkip = pvpSkipsMobPhases(combat)
      // Only before anything has happened in the first round can it still become the Surprise Round.
      const canSurprise =
        game.user.isGM &&
        !surprise &&
        !surpriseRoundOf(combat.flags?.crawlspace) &&
        combat.round === 1 &&
        current === 0 &&
        !combat.crawl.declarations.length &&
        combat.combatants.some((combatant: any) => combatantSide(combatant) === 'crawler')
      return {
        ...context,
        crawl: {
          round: combat.round,
          roundLabel: roundText(combat),
          surprise,
          canSurprise,
          // The Surprise Round skips the mobs' phases and the Reaction Phase.
          phases: COMBAT_PHASES.map((phase, index) => ({ ...phase, index, number: index + 1, active: index === current, past: index < current, skipped: (surprise && SURPRISE_SKIPS.includes(phase.id)) || (pvpSkip && PVP_SKIPS.includes(phase.id)) })),
          current: COMBAT_PHASES[current],
          waiting,
          isMobPhase: side === 'mob',
          canDeclare: game.user.isGM && COMBAT_PHASES[current]?.id === 'mobDeclaration',
          isGM: game.user.isGM,
        },
      }
    }

    /** Mark each combatant row with its side and done state for styling. */
    async _prepareTurnContext(combat: any, combatant: any, index: number) {
      const turn = await super._prepareTurnContext(combat, combatant, index)
      const side = combatantSide(combatant)
      const phaseSide = COMBAT_PHASES[combat.crawl?.phase ?? 0]?.side
      const pvpTurn = phaseSide === 'crawler' && pvpActingIds(combat).includes(combatant.id)
      turn.css = [turn.css, `side-${side}`, partyOrder(combatant.actor).follower ? 'crawl-follower' : '', combat.isDone?.(combatant.id) ? 'crawl-done' : '', phaseSide === side ? 'crawl-acting' : '', pvpTurn ? 'crawl-pvp-turn' : '']
        .filter(Boolean)
        .join(' ')
      return turn
    }

    /** Each combatant's Actions used and Step/Move left (combat/economy.ts), under its name. */
    async _onRender(context: any, options: any) {
      await super._onRender(context, options)
      const combat = this.viewed as CrawlCombat | null
      if (!combat?.started) return
      // The header counts rounds from the one after a Surprise Round, which is itself called the Surprise Round.
      const title = this.element.querySelector('.encounter-title')
      if (title && combat.round) title.textContent = roundText(combat)
      for (const row of this.element.querySelectorAll('li.combatant[data-combatant-id]')) {
        const combatant = combat.combatants.get((row as HTMLElement).dataset.combatantId)
        const html = combatant && !combatant.defeated ? await renderEconomy(combat, combatant) : ''
        row.querySelector('.crawl-economy')?.remove()
        if (html) row.querySelector('.token-name')?.insertAdjacentHTML('beforeend', html)
      }
    }

    /** Initiative isn't rolled, so its menu entries go. */
    _getEntryContextOptions() {
      const initiative = ['COMBATANT.ACTIONS.Clear', 'COMBATANT.ACTIONS.Reroll']
      return super._getEntryContextOptions().filter((entry: any) => !initiative.includes(entry.label))
    }

    static async #onPhase(this: any, _event: Event, target: HTMLElement) {
      const combat = this.viewed
      if (!combat || !game.user.isGM) return
      await combat.setPhase(Number(target.dataset.phase))
    }

    static async #onDone(this: any, _event: Event, target: HTMLElement) {
      const combat = this.viewed
      if (!combat) return
      await combatAction(combat, 'markDone', target.dataset.combatantId)
    }

    static async #onEconomy(this: any, event: Event, target: HTMLElement) {
      event.stopPropagation()
      await onEconomyControl(target)
    }

    static async #onSurprise(this: any) {
      const combat = this.viewed
      if (combat && game.user.isGM) await startSurpriseRound(combat)
    }

    static async #onDeclare(this: any) {
      const combat = this.viewed
      if (combat && game.user.isGM) await promptDeclaration(combat)
    }

    static async #onDeclareAll(this: any) {
      const combat = this.viewed
      if (combat && game.user.isGM) await promptDeclareAll(combat)
    }
  }
}

/** A boss's, deity's or Elite's actions this round: attacks declared so far, out of one per crawler. Null for others. */
export function actionsUsed(combat: any, combatant: any) {
  const total = mobActionsPerRound(combatant.actor?.system, mobCrawlerCount(combatant.actor, combat))
  if (!total) return null
  // Actions spent moving count as used, like declared attacks.
  const declared = (combat.crawl?.declarations ?? []).filter((entry: any) => entry.round === combat.round && entry.mobCombatantId === combatant.id).length + mobMoveActions(combat, combatant.id)
  return { declared, total, spent: declared >= total }
}
