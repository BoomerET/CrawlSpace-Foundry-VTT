/**
 * Homebrew settings window: the homebrew and house-rule settings (settings/groups.ts HOMEBREW_SETTINGS) leave the
 * CrawlSpace list and sit behind one "Homebrew" button, as core's User Interface and Dice settings do. Each setting
 * keeps its key and value; only where it is shown changes. The fields are built the way core's Configure Settings
 * builds them, and saving follows core too (a setting that needs a reload asks for one).
 */
import { HOMEBREW_SETTINGS } from './groups'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api

const settingOf = (key: string) => game.settings.settings.get(`crawlspace.${key}`)

/** Core's DataField for a setting registered with a plain type (client/applications/settings/config.mjs). */
function fieldFor(setting: any) {
  const fields = foundry.data.fields
  if (setting.type instanceof fields.DataField) return setting.type
  if (setting.type === Boolean) return new fields.BooleanField({ initial: setting.default ?? false })
  if (setting.type === Number) {
    const { min, max, step } = setting.range ?? {}
    return new fields.NumberField({ required: true, choices: setting.choices, initial: setting.default, min, max, step })
  }
  return new fields.StringField({ required: true, choices: setting.choices })
}

class HomebrewSettings extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'crawl-homebrew-settings',
    tag: 'form',
    window: { contentClasses: ['standard-form'], title: 'CRAWLSPACE.Settings.HomebrewMenu.Title', icon: 'fa-solid fa-flask', resizable: true },
    position: { width: 680, height: 720 },
    form: { closeOnSubmit: true, handler: HomebrewSettings.onSubmit },
  }

  static PARTS = {
    body: { template: 'systems/crawlspace/templates/settings/homebrew.hbs', root: true, scrollable: [''] },
    footer: { template: 'templates/generic/form-footer.hbs' },
  }

  async _prepareContext() {
    const entries = HOMEBREW_SETTINGS.map(settingOf)
      .filter(Boolean)
      .map((setting: any) => {
        const field = fieldFor(setting)
        field.name = setting.id
        field.label ||= game.i18n.localize(setting.name ?? '')
        field.hint ||= game.i18n.localize(setting.hint ?? '')
        return { field, input: setting.input, value: game.settings.get(setting.namespace, setting.key) }
      })
    return { entries, rootId: this.id, buttons: [{ type: 'submit', icon: 'fa-solid fa-floppy-disk', label: 'SETTINGS.Save' }] }
  }

  static async onSubmit(_event: Event, _form: HTMLFormElement, formData: any) {
    let reloadWorld = false
    for (const [id, value] of Object.entries(formData.object)) {
      const setting = game.settings.settings.get(id)
      if (!setting || setting.namespace !== 'crawlspace') continue
      if (game.settings.get(setting.namespace, setting.key) === value) continue
      try {
        await game.settings.set(setting.namespace, setting.key, value)
      } catch (error) {
        ui.notifications.error(String(error))
        continue
      }
      reloadWorld ||= !!setting.requiresReload
    }
    if (reloadWorld) await foundry.applications.settings.SettingsConfig.reloadConfirm({ world: true })
  }
}

export function registerHomebrewMenu() {
  game.settings.registerMenu('crawlspace', 'homebrewMenu', {
    name: 'CRAWLSPACE.Settings.HomebrewMenu.Name',
    label: 'CRAWLSPACE.Settings.HomebrewMenu.Label',
    hint: 'CRAWLSPACE.Settings.HomebrewMenu.Hint',
    icon: 'fa-solid fa-flask',
    type: HomebrewSettings,
    restricted: true,
  })
  // Every setting is registered by now (all at init): take the homebrew ones off the CrawlSpace list.
  Hooks.once('setup', () => {
    for (const key of HOMEBREW_SETTINGS) {
      const setting = settingOf(key)
      if (setting) setting.config = false
    }
  })
}
