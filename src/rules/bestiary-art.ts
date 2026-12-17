/**
 * The rules behind filling the Game Content mobs with the bestiary module's portraits and tokens, kept free of Foundry
 * so they can be tested: which pictures are placeholders, when a world runs it by itself, and the token files' names.
 */

/** How far a world got, by bestiary source id (the `crawlspace.bestiaryArt` world setting). */
export interface ArtRecord {
  /** running: started and not finished (the page closed); paused and skipped: by the GM; done: finished. */
  status: 'running' | 'paused' | 'skipped' | 'done'
  /** The package versions it last finished with (the content module's and the bestiary's). */
  versions?: Record<string, string>
  /** Compendiums it unlocked and still has to lock again (kept in case the page closes mid-run). */
  unlocked?: string[]
}

export type ArtState = Record<string, ArtRecord>

/** Where the run's token files go (a data folder shared by every world on the server). */
export const BESTIARY_TOKEN_ROOT = 'crawlspace-tokens/bestiary'

/** Core's placeholder pictures (the mystery man and the other `icons/svg` icons) and no picture at all. */
export function isPlaceholderArt(path: string | null | undefined) {
  const value = String(path ?? '').trim()
  return !value || /^icons\/svg\//i.test(value)
}

/**
 * Whether a mob already has its own picture, so the run leaves it alone: a real portrait, or a token picture that
 * isn't a placeholder and isn't just the placeholder portrait.
 */
export function hasOwnArt(actor: { img?: string | null; tokenSrc?: string | null }) {
  if (!isPlaceholderArt(actor.img)) return true
  return !isPlaceholderArt(actor.tokenSrc) && actor.tokenSrc !== actor.img
}

/**
 * The look of the tokens the run makes. Raising it makes every world run again (see `autoRunReason`) and redo the
 * tokens an earlier version made. 4: the anime cut-out on a light grey fill, standing 1.25 rings tall with its top
 * half popping out of the ring, and the arms and claws hanging down from it outside the ring popping out too (3
 * popped only the top half; 2 was fitted smaller).
 */
export const ART_VERSION = '4'

/**
 * Whether the run (re)does a mob. Tokens it made before (under `root`) are redone unless they're in the current
 * look's folder, or the GM has since given the mob a portrait of their own (not a placeholder or one of the source's
 * portraits). Anything else is done only when the mob has no art of its own.
 */
export function needsArt(
  actor: { img?: string | null; tokenSrc?: string | null },
  folders: { root: string; current: string; portraits: string },
) {
  const token = String(actor.tokenSrc ?? '')
  if (token.startsWith(`${folders.current}/`)) return false
  if (token.startsWith(`${folders.root}/`)) return isPlaceholderArt(actor.img) || String(actor.img).startsWith(folders.portraits)
  return !hasOwnArt(actor)
}

/**
 * Why a world runs it by itself once it loads, or null when it doesn't: the first time the bestiary is there, to
 * finish a run that was paused or cut short, or because the content module or the bestiary was updated (an update
 * replaces the compendium, and with it the pictures). A GM's Skip is kept until they run it from the settings.
 */
export function autoRunReason(record: ArtRecord | undefined, versions: Record<string, string>): 'first' | 'resume' | 'update' | null {
  if (!record) return 'first'
  if (record.status === 'skipped') return null
  if (record.status === 'running' || record.status === 'paused') return 'resume'
  const before = record.versions ?? {}
  return Object.entries(versions).some(([pkg, version]) => before[pkg] !== version) ? 'update' : null
}

/**
 * A mob's token file: its name and the end of its compendium id, so it's the same in every world on the server and an
 * existing file is used again rather than drawn twice. The portrait style is part of the folder.
 */
export function tokenFileName(name: string, uuid: string) {
  const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'mob'
  const id = String(uuid).split('.').pop()!.replace(/[^A-Za-z0-9]/g, '').slice(-8)
  return `${slug}-${id}.png`
}

/**
 * The token folder's index file: for each token file the run made, whether it pops out of its ring. With it, a later
 * run (after an update replaced the compendium) links a mob to its existing token without loading and fitting the
 * picture again, which is the slow part.
 */
export const TOKEN_INDEX_FILE = 'index.json'

/** Token file name → whether the token pops out of its ring. */
export type TokenIndex = Record<string, boolean>

/** Reads the index file's text; anything that isn't a name → true/false map gives an empty index. */
export function parseTokenIndex(text: string | null | undefined): TokenIndex {
  try {
    const data = JSON.parse(String(text ?? ''))
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    return Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value === 'boolean')) as TokenIndex
  } catch {
    return {}
  }
}

/** A token the run can link again without drawing: its file is there and the index knows its look. */
export function knownToken(name: string, files: Set<string>, index: TokenIndex): { popOut: boolean } | null {
  return files.has(name) && typeof index[name] === 'boolean' ? { popOut: index[name] } : null
}

/** The style folder's name, safe for a path. */
export function styleFolder(style: string | null | undefined) {
  return String(style || 'default').toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'default'
}
