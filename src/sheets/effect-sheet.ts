/** The CrawlSpace effect sheet: condition fields on one side, the shared rules editor for its changes. */
import { effectDuration } from '../import/convert'
import { bindRulesEditor, rulesContext, rulesDatalists, ruleTypeChoices } from '../effects/rules'
import { documentIds } from './ids'
import { CHOICE_KINDS } from '../effects/benefit-rules'
import { ZONE_AFFECTS, applyStateOf, applyUpdate, zoneAffects } from '../rules/area-zones'

const { HandlebarsApplicationMixin, DocumentSheetV2 } = foundry.applications.api

/** The Applies and Affects choices for an item's effect. */
function appliesContext(effect: any) {
  const itemName = effect.parent?.name ?? ''
  const state = applyStateOf(effect, itemName)
  const self = effect.parent?.type === 'spell' ? 'CRAWLSPACE.Effect.OnCast' : 'CRAWLSPACE.Effect.OnSelf'
  const label: Record<string, string> = { self, target: 'CRAWLSPACE.Effect.OnTarget', area: 'CRAWLSPACE.Effect.InArea' }
  const affects = zoneAffects(effect, itemName)
  return {
    states: ['self', 'target', 'area'].map((value) => ({ value, label: game.i18n.localize(label[value]), selected: value === state })),
    affects: affects ? ZONE_AFFECTS.map((value) => ({ value, label: game.i18n.localize(`CRAWLSPACE.Aura.Targets.${value}`), selected: value === affects })) : null,
  }
}

export class CrawlEffectSheet extends HandlebarsApplicationMixin(DocumentSheetV2) {
  static DEFAULT_OPTIONS: any = {
    classes: ['crawlspace', 'effect-sheet'],
    position: { width: 600, height: 680 },
    form: { submitOnChange: true },
    window: { resizable: true },
    actions: { toggleDisabled: CrawlEffectSheet.#onToggleDisabled, copyId: CrawlEffectSheet.#onCopyId },
  }

  static PARTS = {
    body: { template: 'systems/crawlspace/templates/effects/effect-sheet.hbs', scrollable: [''] },
  }

  get effect() {
    return this.document
  }

  get title() {
    return `${game.i18n.localize('CRAWLSPACE.Effect.Effect')}: ${this.effect.name}`
  }

  async _prepareContext(options: any) {
    const context = await super._prepareContext(options)
    const effect = this.effect
    const system = effect.system ?? {}
    return Object.assign(context, {
      effect,
      system,
      source: effect._source,
      systemSource: effect._source.system ?? {},
      onItem: effect.parent?.documentName === 'Item',
      // On an item: where it applies (on the owner, on a target, in the item's area), and whom it affects in the area.
      applies: effect.parent?.documentName === 'Item' ? appliesContext(effect) : null,
      benefit: benefitContext(effect),
      conditionChoices: { '': 'CRAWLSPACE.Effect.Plain', buff: 'CRAWLSPACE.Effect.Buff', debuff: 'CRAWLSPACE.Effect.Debuff' },
      shieldLeft: shieldLeft(effect),
      ids: documentIds(effect),
      rules: rulesContext(effect),
      ruleTypes: ruleTypeChoices(),
      datalists: rulesDatalists(),
      enrichedDescription: await foundry.applications.ux.TextEditor.implementation.enrichHTML(effect.description ?? '', { relativeTo: effect }),
    })
  }

  async _onRender(context: any, options: any) {
    await super._onRender(context, options)
    bindRulesEditor(this.element, () => this.effect, this.isEditable)
    if (!this.isEditable) return
    const root = this.element as HTMLElement
    const itemName = this.effect.parent?.name ?? ''
    root.querySelector<HTMLSelectElement>('select[data-applies]')?.addEventListener('change', (event) => {
      event.stopPropagation()
      this.effect.update(applyUpdate((event.target as HTMLSelectElement).value as any, itemName))
    })
    root.querySelector<HTMLSelectElement>('select[data-area-affects]')?.addEventListener('change', (event) => {
      event.stopPropagation()
      this.effect.update(applyUpdate('area', itemName, (event.target as HTMLSelectElement).value as any))
    })
  }

  _processFormData(event: any, form: any, formData: any) {
    const data = super._processFormData(event, form, formData)
    // A benefit's choice: no kind means no choice; its fixed options are typed as a comma-separated list.
    const choice = data.flags?.crawlspace?.choice
    if (choice) {
      if (!choice.kind) {
        delete data.flags.crawlspace.choice
        data.flags.crawlspace['-=choice'] = null
      } else {
        choice.options = String(choice.options ?? '').split(',').map((option: string) => option.trim()).filter(Boolean)
        choice.count = Math.max(1, Math.floor(Number(choice.count) || 1))
      }
    }
    const durationText = data.system?.durationText
    if (durationText !== undefined && durationText !== this.effect.system.durationText) {
      data.duration = { value: null, units: 'seconds', expiry: null, ...effectDuration(durationText), expired: false }
      if (this.effect.actor) data.start = foundry.documents.ActiveEffect.getEffectStart()
    }
    return data
  }

  static async #onToggleDisabled(this: CrawlEffectSheet) {
    await this.effect.update({ disabled: !this.effect.disabled })
  }

  static async #onCopyId(this: CrawlEffectSheet, _event: PointerEvent, target: HTMLElement) {
    game.clipboard.copyPlainText(target.dataset.value ?? '')
    ui.notifications.info(game.i18n.format('CRAWLSPACE.Ids.Copied', { value: target.dataset.value }))
  }
}

/**
 * On a race or class: which benefit this effect's rules belong to (they go on that benefit's ability when the race
 * or class is applied) and the choice it asks for. Null anywhere else.
 */
function benefitContext(effect: any) {
  const item = effect.parent?.documentName === 'Item' ? effect.parent : null
  if (!item || !['race', 'class'].includes(item.type)) return null
  const names = [...(item.system.benefits ?? []), ...(item.system.detriments ?? [])].map((entry: any) => String(entry.name ?? '').trim()).filter(Boolean)
  const current = String(effect.flags?.crawlspace?.benefit ?? '')
  const choice = effect.flags?.crawlspace?.choice ?? {}
  return {
    benefits: Object.fromEntries([['', game.i18n.localize('CRAWLSPACE.Build.WholeBuild')], ...[...new Set([...names, current].filter(Boolean))].map((name) => [name, name])]),
    current,
    kinds: Object.fromEntries([['', '—'], ...CHOICE_KINDS.map((kind) => [kind, game.i18n.localize(`CRAWLSPACE.Build.ChoiceKind.${kind}`)])]),
    choice: { kind: choice.kind ?? '', filter: choice.filter ?? '', options: (choice.options ?? []).join(', '), count: choice.count ?? 1, prompt: choice.prompt ?? '' },
  }
}

/** On an applied condition with a Condition Shield rule: how many slots are left. */
function shieldLeft(effect: any) {
  const actor = effect.parent?.documentName === 'Actor' ? effect.parent : null
  const shield = actor?.conditionShields?.().find((entry: any) => entry.id === effect.id)
  return shield ? game.i18n.format('CRAWLSPACE.Effect.ShieldLeft', { remaining: shield.remaining, total: shield.total, perSlot: shield.perSlot }) : ''
}
