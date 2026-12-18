/**
 * Edit JSON (advanced): an actor's or item's data as JSON, from the Edit JSON entry in its sheet's menu (the only way
 * in). Copy it, save it as a .json file, or paste or load another document's JSON and replace this one with it, the
 * way core's Import Data does (fromImport migrates older data; fromCompendium and preserveOnImport keep this
 * document's id, folder, sort and ownership). Unlike core's, it works on items an actor owns too.
 */
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api

const t = (key: string, data?: Record<string, unknown>) => game.i18n.format(`CRAWLSPACE.JsonEditor.${key}`, data ?? {})

/** The document as core exports it, with where it came from. */
export function documentJson(doc: any) {
  const data = doc.toCompendium(null, { clearSource: false })
  data._stats ??= {}
  data._stats.exportSource = { worldId: game.world.id, uuid: doc.uuid, coreVersion: game.version, systemId: game.system.id, systemVersion: game.system.version }
  return JSON.stringify(data, null, 2)
}

/** Why this JSON can't replace `doc` (not one document, or another kind of document), or '' when it can. */
export function jsonProblem(doc: any, parsed: any) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return t('NotADocument')
  const types = doc.constructor.TYPES ?? []
  if (parsed.type && types.length && !types.includes(parsed.type)) return t('WrongKind', { type: parsed.type, kind: doc.documentName })
  return ''
}

/** Replace `doc` with the document in `json`: same steps as core's importFromJSON, for world and embedded documents. */
export async function replaceFromJson(doc: any, json: string) {
  const parsed = JSON.parse(json)
  const problem = jsonProblem(doc, parsed)
  if (problem) throw new Error(problem)
  const cls = doc.constructor
  const imported = await cls.fromImport(parsed)
  const collection = doc.documentName === 'Actor' ? game.actors : game.items
  const data = collection.fromCompendium(imported)
  for (const key of cls.metadata.preserveOnImport) delete data[key]
  await doc.update(data, { diff: false, recursive: false, noHook: true })
}

export class JsonEditorApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    classes: ['crawlspace', 'json-editor'],
    position: { width: 640, height: 720 },
    window: { icon: 'fa-solid fa-code', resizable: true },
    actions: {
      copy: JsonEditorApp.#onCopy,
      exportFile: JsonEditorApp.#onExport,
      importFile: JsonEditorApp.#onImportFile,
      reload: JsonEditorApp.#onReload,
      apply: JsonEditorApp.#onApply,
    },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/json-editor.hbs' } }

  static open(doc: any) {
    const id = `crawl-json-${doc.uuid.replace(/\./g, '-')}`
    const app = (foundry.applications.instances.get(id) as JsonEditorApp | undefined) ?? new JsonEditorApp(doc, { id })
    return app.render({ force: true })
  }

  doc: any

  constructor(doc: any, options: any = {}) {
    super(options)
    this.doc = doc
  }

  get title() {
    return `${t('Title')}: ${this.doc.name}`
  }

  get editable() {
    return !!this.doc.sheet?.isEditable && this.doc.canUserModify(game.user, 'update')
  }

  async _prepareContext() {
    return { json: documentJson(this.doc), editable: this.editable, kind: this.doc.documentName === 'Actor' ? t('Actor') : t('Item') }
  }

  get #editor() {
    return (this.element as HTMLElement).querySelector<any>('code-mirror')
  }

  get #text(): string {
    return String(this.#editor?.value ?? '')
  }

  #filename() {
    return ['fvtt', this.doc.documentName, this.doc.name?.slugify(), this.doc.id].filter(Boolean).join('-') + '.json'
  }

  static async #onCopy(this: JsonEditorApp) {
    game.clipboard.copyPlainText(this.#text)
    ui.notifications.info(t('Copied'))
  }

  static #onExport(this: JsonEditorApp) {
    foundry.utils.saveDataToFile(this.#text, 'application/json', this.#filename())
  }

  static #onImportFile(this: JsonEditorApp) {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.addEventListener('change', async () => {
      const file = input.files?.[0]
      if (!file) return
      const text = await foundry.utils.readTextFromFile(file)
      const editor = this.#editor
      if (editor) editor.value = text
      ui.notifications.info(t('Loaded', { file: file.name }))
    })
    input.click()
  }

  static #onReload(this: JsonEditorApp) {
    return this.render()
  }

  static async #onApply(this: JsonEditorApp) {
    if (!this.editable) return
    const text = this.#text
    let parsed: any
    try {
      parsed = JSON.parse(text)
    } catch (error: any) {
      return ui.notifications.error(t('BadJson', { error: error.message }))
    }
    const problem = jsonProblem(this.doc, parsed)
    if (problem) return ui.notifications.error(problem)
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t('ApplyTitle') },
      content: `<p>${foundry.utils.escapeHTML(t('ApplyConfirm', { name: this.doc.name }))}</p>`,
      rejectClose: false,
    })
    if (!ok) return
    try {
      await replaceFromJson(this.doc, text)
      ui.notifications.info(t('Applied', { name: this.doc.name }))
      this.render()
    } catch (error: any) {
      console.error(error)
      ui.notifications.error(t('ApplyFailed', { error: error.message }))
    }
  }
}

/** Edit JSON in every actor and item sheet's menu, for the document's owners. */
export function registerJsonEditor() {
  const add = (sheet: any, controls: any[]) => {
    const doc = sheet.document
    if (!doc?.isOwner) return
    controls.push({ icon: 'fa-solid fa-code', label: 'CRAWLSPACE.JsonEditor.Open', action: 'crawlspaceJson', onClick: () => JsonEditorApp.open(doc) })
  }
  Hooks.on('getHeaderControlsActorSheetV2', add)
  Hooks.on('getHeaderControlsItemSheetV2', add)
}
