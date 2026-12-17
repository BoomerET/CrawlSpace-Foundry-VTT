/**
 * Bestiary art: the Game Content compendium's mobs take the bestiary module's portraits, and tokens made from them by
 * the token maker (its own fit and export, with no window). It runs by itself the first time a bestiary source (the
 * private CrawlSpace Bestiary module) is active in a world, on the active GM's client, and again after the content
 * module or the bestiary is updated, since an update replaces the compendium. A small window shows its progress and
 * can pause it (it carries on next time the world loads) or skip it; the CrawlSpace settings have a button that opens
 * the same window to run it again.
 *
 * Mobs with their own portrait or token are left alone, so a resumed or repeated run only fills what's missing. The
 * compendiums are unlocked for the run and locked again after, as the homebrew import does. Token files go in a
 * data folder shared by every world on the server and are used again when they're already there.
 * An index file beside them records each token's look, so after an update the run only links each mob to its token
 * again, without loading and fitting the picture, and the window says it's checking the links.
 */
import { exportTokenBlob, popOutSelection, tokenFrameScale } from '../tokens/token-render'
import { defaultTokenLook, fitToken, uploadTokenPng } from './token-maker'
import { bestiaryApi, type BestiarySource, type BestiaryEntry } from './bestiary'
import {
  ART_VERSION,
  BESTIARY_TOKEN_ROOT,
  TOKEN_INDEX_FILE,
  autoRunReason,
  knownToken,
  needsArt,
  parseTokenIndex,
  styleFolder,
  tokenFileName,
  type ArtRecord,
  type ArtState,
  type TokenIndex,
} from '../rules/bestiary-art'

const SETTING = 'bestiaryArt'
/** The Game Content module, whose mobs get the art. */
const CONTENT_PACKAGE = 'crawlspace-content'
const TOKEN_ROOT = BESTIARY_TOKEN_ROOT
const MOB_CATEGORIES = new Set(['Mob', 'Boss', 'Crawler'])
/** Every token uses this portrait style when the source has it, whatever style the GM browses the bestiary in. */
const TOKEN_STYLE = 'anime'

const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.BestiaryArt.${key}`, data) : game.i18n.localize(`CRAWLSPACE.BestiaryArt.${key}`))
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))

const readState = (): ArtState => foundry.utils.deepClone(game.settings.get('crawlspace', SETTING) ?? {})
async function saveRecord(sourceId: string, record: ArtRecord) {
  await game.settings.set('crawlspace', SETTING, { ...readState(), [sourceId]: record })
}

/** Sources that can supply art: a stat actor to put it on and a picture for the token maker. */
const artSources = () => (bestiaryApi.sources() as BestiarySource[]).filter((source) => source.statActor && source.tokenOptions)

/** The versions a finished run is tied to: the content module's, the source module's and the tokens' look. */
function versionsFor(source: BestiarySource) {
  const versions: Record<string, string> = { art: ART_VERSION }
  for (const id of [CONTENT_PACKAGE, source.id]) {
    const version = game.modules.get(id)?.active ? game.modules.get(id).version : undefined
    if (version) versions[id] = String(version)
  }
  return versions
}

type Job = {
  sourceId: string
  label: string
  phase: 'gathering' | 'making' | 'finishing'
  total: number
  index: number
  made: number
  reused: number
  kept: number
  failed: number
  current: string
  stop: null | 'pause' | 'skip'
  /** After an update: the run is checking the mobs' links to tokens already made, so it says so. */
  checking: boolean
}

/** The run in progress on this client (one at a time). */
let job: Job | null = null

interface Target {
  entry: BestiaryEntry
  uuid: string
  pack: any
  id: string
  name: string
}

/** The content module's mob actors the source's entries match, each once (the first entry that matches it). */
async function gatherTargets(source: BestiarySource, style: string | undefined, folder: string) {
  const entries = (await source.load(style)).map((entry) => ({ ...entry, id: String(entry.id), source: source.id, key: `${source.id}:${entry.id}` }) as BestiaryEntry)
  const targets: Target[] = []
  const seen = new Set<string>()
  let kept = 0
  const indexes = new Map<string, Map<string, any>>()
  const indexOf = async (pack: any) => {
    let index = indexes.get(pack.collection)
    if (!index) {
      const rows = await pack.getIndex({ fields: ['img', 'prototypeToken.texture.src', 'system.kind'] })
      index = new Map(rows.map((row: any) => [row._id, row]))
      indexes.set(pack.collection, index)
    }
    return index
  }
  for (const entry of entries) {
    if (!MOB_CATEGORIES.has(entry.category) || !entry.img) continue
    const uuid = await source.statActor!(entry)
    if (!uuid || seen.has(uuid)) continue
    const parsed = foundry.utils.parseUuid(uuid) as any
    const pack = parsed?.collection
    if (!pack?.metadata || pack.metadata.packageName !== CONTENT_PACKAGE || pack.documentName !== 'Actor') continue
    const row = (await indexOf(pack)).get(parsed.id)
    if (!row || row.type !== 'mob') continue
    seen.add(uuid)
    const art = { img: row.img, tokenSrc: foundry.utils.getProperty(row, 'prototypeToken.texture.src') }
    if (!needsArt(art, { root: TOKEN_ROOT, current: folder, portraits: `modules/${source.id}/` })) {
      kept++
      continue
    }
    targets.push({ entry, uuid, pack, id: parsed.id, name: row.name })
  }
  return { targets, kept }
}

/** The token folder's index (see TOKEN_INDEX_FILE); empty when there's none yet. */
async function readTokenIndex(directory: string, files: Set<string>): Promise<TokenIndex> {
  if (!files.has(TOKEN_INDEX_FILE)) return {}
  try {
    const response = await fetch(foundry.utils.getRoute(`${directory}/${TOKEN_INDEX_FILE}`), { cache: 'no-store' })
    return response.ok ? parseTokenIndex(await response.text()) : {}
  } catch {
    return {}
  }
}

/** Saves the index beside the tokens. A failure only means the next run fits those pictures again. */
async function writeTokenIndex(directory: string, index: TokenIndex) {
  try {
    const file = new File([JSON.stringify(index)], TOKEN_INDEX_FILE, { type: 'application/json' })
    const FilePicker = foundry.applications.apps.FilePicker.implementation
    await FilePicker.upload('data', directory, file, {}, { notify: false })
  } catch (error) {
    console.warn('CrawlSpace | bestiary art: saving the token index', error)
  }
}

/** The token files already in a folder, by name. */
async function existingFiles(directory: string) {
  const FilePicker = foundry.applications.apps.FilePicker.implementation
  try {
    const result: any = await FilePicker.browse('data', directory)
    return new Set<string>((result?.files ?? []).map((path: string) => decodeURIComponent(path.split('/').pop() ?? '')))
  } catch {
    return new Set<string>()
  }
}

/**
 * Draws the token with the token maker's pieces and uploads it: the creature without its background (the source's
 * cut-out layer) on a light grey fill, fitted for pop-out, its top half (head, raised hands, weapons) reaching past the
 * ring with whatever hangs down from it outside the ring (arms, claws), as Auto-select makes it. A picture with no cut-out gets a plain ring.
 */
async function makeToken(source: BestiarySource, target: Target, style: string | undefined, directory: string, files: Set<string>, index: TokenIndex) {
  const name = tokenFileName(target.name, target.uuid)
  // A token drawn before (an update only replaced the compendium) is linked again without touching the picture.
  const known = knownToken(name, files, index)
  if (known) return { path: `${directory}/${name}`, reused: true, popOut: known.popOut }
  const options = source.tokenOptions!(target.entry, style) ?? { source: target.entry.img }
  if (!options.source) throw new Error(`No picture for ${target.name}`)
  const fitted = await fitToken(options.source, { foreground: options.foreground, pixelArt: options.pixelArt ?? target.entry.pixelArt })
  const popOut = !!fitted.cutout
  index[name] = popOut
  if (files.has(name)) return { path: `${directory}/${name}`, reused: true, popOut }
  const placement = popOut ? fitted.homes.popOut : fitted.homes.ring
  const look = { ...fitted.look, fill: defaultTokenLook.fill, popOut }
  const selection = popOut ? popOutSelection(fitted.image, fitted.cutout!, placement, { border: look.border }) : null
  const blob = await exportTokenBlob(fitted.image, placement, look, selection, 512)
  const path = await uploadTokenPng(blob, directory, name)
  files.add(name)
  return { path, reused: false, popOut }
}

async function lockAgain(collections: string[]) {
  for (const collection of collections) {
    const pack = game.packs.get(collection)
    if (pack && !pack.locked) await pack.configure({ locked: true }).catch((error: unknown) => console.error(`CrawlSpace | bestiary art: relocking ${collection}`, error))
  }
}

/** Fills one source's mobs. Resolves when finished, paused or skipped. */
async function runSource(source: BestiarySource, reason?: string | null) {
  const state = readState()
  const record: ArtRecord = { ...(state[source.id] ?? { status: 'running' }), status: 'running' }
  // A run the page cut short left compendiums unlocked; lock them again at the end of this one.
  const unlocked = new Set(record.unlocked ?? [])
  await saveRecord(source.id, record)
  const style = source.styles?.some((option) => option.value === TOKEN_STYLE) ? TOKEN_STYLE : source.getStyle?.()
  // The look is part of the folder, so tokens an earlier version made are told apart and redone.
  const directory = `${TOKEN_ROOT}/${styleFolder(style)}-popout-v${ART_VERSION}`
  job = { sourceId: source.id, label: source.label, phase: 'gathering', total: 0, index: 0, made: 0, reused: 0, kept: 0, failed: 0, current: '', stop: null, checking: reason === 'update' }
  renderWindows()
  let finished = false
  let index: TokenIndex = {}
  let indexBefore = '{}'
  try {
    const { targets, kept } = await gatherTargets(source, style, directory)
    job.kept = kept
    job.total = targets.length
    job.phase = 'making'
    renderWindows()
    const files = targets.length ? await existingFiles(directory) : new Set<string>()
    index = await readTokenIndex(directory, files)
    indexBefore = JSON.stringify(index)
    for (const target of targets) {
      if (job.stop) break
      job.current = target.name
      renderWindows()
      try {
        if (target.pack.locked) {
          unlocked.add(target.pack.collection)
          await saveRecord(source.id, { ...record, unlocked: [...unlocked] })
          await target.pack.configure({ locked: false })
        }
        const token = await makeToken(source, target, style, directory, files, index)
        // A pop-out token is drawn larger than its square so the ring fills it, as the token maker's Use Token does.
        const scale = token.popOut ? tokenFrameScale : 1
        await Actor.implementation.updateDocuments(
          [
            {
              _id: target.id,
              img: target.entry.img,
              'prototypeToken.texture.src': token.path,
              'prototypeToken.texture.fit': 'contain',
              'prototypeToken.texture.scaleX': scale,
              'prototypeToken.texture.scaleY': scale,
              'prototypeToken.ring.enabled': false,
            },
          ],
          { pack: target.pack.collection },
        )
        if (token.reused) job.reused++
        else job.made++
      } catch (error) {
        console.error(`CrawlSpace | bestiary art: ${target.name}`, error)
        job.failed++
      }
      job.index++
    }
    finished = !job.stop
  } catch (error) {
    console.error('CrawlSpace | bestiary art', error)
    ui.notifications.error(t('Failed', { source: source.label }))
  } finally {
    job.phase = 'finishing'
    renderWindows()
    if (JSON.stringify(index) !== indexBefore) await writeTokenIndex(directory, index)
    await lockAgain([...unlocked])
    const status: ArtRecord['status'] = job.stop === 'skip' ? 'skipped' : job.stop === 'pause' ? 'paused' : finished ? 'done' : 'paused'
    await saveRecord(source.id, { status, ...(status === 'done' ? { versions: versionsFor(source) } : {}) })
    const counts = { made: job.made + job.reused, kept: job.kept, failed: job.failed, source: source.label }
    if (status === 'done' && job.checking && !job.failed) ui.notifications.info(t('Checked', counts))
    else if (status === 'done') ui.notifications[job.failed ? 'warn' : 'info'](t(job.failed ? 'DoneFailures' : 'Done', counts), { permanent: true })
    else if (status === 'paused') ui.notifications.info(t('Paused', counts))
    else ui.notifications.info(t('Skipped', counts))
  }
}

/** Runs every source that can supply art, one after another. */
export async function runBestiaryArt(only?: string[], reasons: Record<string, string | null> = {}) {
  if (job || !game.user.isGM) return
  try {
    for (const source of artSources()) {
      if (only && !only.includes(source.id)) continue
      await runSource(source, reasons[source.id])
      // runSource leaves the job in place until this loop ends.
      if ((job as Job | null)?.stop) break
    }
  } finally {
    job = null
    renderWindows()
  }
}

/** On load: the sources the active GM's client runs by itself, and why. */
function autoRuns() {
  const state = readState()
  return artSources()
    .map((source) => ({ source, reason: autoRunReason(state[source.id], versionsFor(source)) }))
    .filter((run) => run.reason)
}

/** Open windows follow the run: the progress bar and line change in place, so the buttons stay put to be clicked. */
function renderWindows() {
  for (const app of foundry.applications.instances.values()) if (app instanceof BestiaryArtWindow && app.rendered) app.follow()
}

const progressOf = (current: Job) => (current.total ? Math.floor((current.index / current.total) * 100) : 0)
const progressLine = (current: Job) =>
  current.phase === 'gathering'
    ? t('Gathering', { source: current.label })
    : current.phase === 'finishing'
      ? t('Finishing')
      : t('Progress', { index: current.index, total: current.total, name: current.current })

const { ApplicationV2 } = foundry.applications.api

/** The progress window, and the settings button's window to run it again. */
class BestiaryArtWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    classes: ['crawlspace', 'crawl-bestiary-art'],
    position: { width: 420, height: 'auto' as const },
    window: { title: 'CRAWLSPACE.BestiaryArt.Title', icon: 'fa-solid fa-dragon' },
    actions: {
      run: BestiaryArtWindow.#onRun,
      pause: BestiaryArtWindow.#onPause,
      skip: BestiaryArtWindow.#onSkip,
    },
  }

  /** Shows the run's progress: in place while the same source runs, otherwise drawn afresh. */
  follow() {
    const body = (this.element as HTMLElement | null)?.querySelector<HTMLElement>('.bestiary-art-body')
    const progress = body?.querySelector('progress')
    if (!job || !body || !progress || body.dataset.source !== job.sourceId) return void this.render()
    progress.value = progressOf(job)
    body.querySelector('.hint')!.textContent = progressLine(job)
    for (const button of body.querySelectorAll<HTMLButtonElement>('footer button')) button.disabled = !!job.stop
  }

  /** The one window (the settings button opens it too). */
  static open() {
    const existing = [...foundry.applications.instances.values()].find((app) => app instanceof BestiaryArtWindow) as BestiaryArtWindow | undefined
    return (existing ?? new BestiaryArtWindow()).render({ force: true })
  }

  async _renderHTML() {
    const root = document.createElement('div')
    root.className = 'bestiary-art-body'
    const sources = artSources()
    if (job) {
      root.dataset.source = job.sourceId
      root.innerHTML = `
        <p>${esc(t(job.checking ? 'Checking' : 'Running', { source: job.label }))}</p>
        <progress max="100" value="${progressOf(job)}" style="width: 100%"></progress>
        <p class="hint" aria-live="polite">${esc(progressLine(job))}</p>
        <footer class="form-footer">
          <button type="button" data-action="pause" ${job.stop ? 'disabled' : ''}><i class="fa-solid fa-pause"></i> ${esc(t('Pause'))}</button>
          <button type="button" data-action="skip" ${job.stop ? 'disabled' : ''}><i class="fa-solid fa-forward"></i> ${esc(t('Skip'))}</button>
        </footer>`
      return root
    }
    const state = readState()
    const rows = sources
      .map((source) => {
        const status = state[source.id]?.status
        return `<li><b>${esc(source.label)}</b> <span>${esc(t(`Status.${status ?? 'none'}`))}</span></li>`
      })
      .join('')
    root.innerHTML = sources.length
      ? `<p>${esc(t('Intro'))}</p><ul class="bestiary-art-sources">${rows}</ul>
         <footer class="form-footer"><button type="button" data-action="run"><i class="fa-solid fa-wand-magic-sparkles"></i> ${esc(t('Run'))}</button></footer>`
      : `<p>${esc(t('NoSource'))}</p>`
    return root
  }

  _replaceHTML(result: HTMLElement, content: HTMLElement) {
    content.replaceChildren(result)
  }

  static #onRun() {
    void runBestiaryArt()
  }

  static #onPause() {
    if (job) job.stop = 'pause'
    renderWindows()
  }

  static #onSkip() {
    if (job) job.stop = 'skip'
    renderWindows()
  }
}

/** The settings button opens the one window rather than a second copy. */
class BestiaryArtMenu extends BestiaryArtWindow {
  render(options?: any) {
    const existing = [...foundry.applications.instances.values()].find((app) => app instanceof BestiaryArtWindow && app !== this)
    if (existing) return (existing as BestiaryArtWindow).render({ force: true })
    return super.render(options)
  }
}

export function registerBestiaryArt() {
  game.settings.register('crawlspace', SETTING, { scope: 'world', config: false, type: Object, default: {} })
  game.settings.registerMenu('crawlspace', 'bestiaryArtMenu', {
    name: 'CRAWLSPACE.BestiaryArt.MenuName',
    label: 'CRAWLSPACE.BestiaryArt.MenuLabel',
    hint: 'CRAWLSPACE.BestiaryArt.MenuHint',
    icon: 'fa-solid fa-dragon',
    type: BestiaryArtMenu,
    restricted: true,
  })
  // Modules register their bestiary sources at setup, so by ready they're known.
  Hooks.once('ready', () => {
    if (!game.user.isActiveGM) return
    const runs = autoRuns()
    if (!runs.length) return
    BestiaryArtWindow.open()
    void runBestiaryArt(
      runs.map((run) => run.source.id),
      Object.fromEntries(runs.map((run) => [run.source.id, run.reason])),
    )
  })
}

export const bestiaryArtApi = { run: runBestiaryArt, open: () => BestiaryArtWindow.open() }
