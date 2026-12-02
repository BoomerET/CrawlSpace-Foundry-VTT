/**
 * Writes each skill's and spell's Rank upgrades into its description (src/rules/rank-upgrade-text.ts), so they can be
 * read without opening the editor. Safe to run again: the old section is replaced.
 *
 *   node tools/rank-upgrade-text.mjs [<packs-src folder>...]   JSON sources (default: homebrew-skills, homebrew-spells)
 *   node tools/rank-upgrade-text.mjs --pack <LevelDB pack>...    compiled packs, rewritten in place
 *
 * The homebrew packs build calls applyToSourceDir; the private game modules build calls applyToPack on the content
 * module's skills and spells, so book text stays in that module.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compilePack, extractPack } from '@foundryvtt/foundryvtt-cli'
import { withRankUpgradeText } from '../src/rules/rank-upgrade-text.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RANKED = new Set(['skill', 'spell'])

/** Rewrites one document's description; returns whether it changed. */
export function applyToDoc(doc) {
  if (!RANKED.has(doc?.type) || !doc.system) return false
  const description = withRankUpgradeText(doc.system)
  if (description === (doc.system.description ?? '')) return false
  doc.system.description = description
  return true
}

/** Every skill and spell JSON file in a packs-src folder. Returns { documents, changed }. */
export function applyToSourceDir(dir) {
  const counts = { documents: 0, changed: 0 }
  if (!fs.existsSync(dir)) return counts
  for (const name of fs.readdirSync(dir).filter((file) => file.endsWith('.json'))) {
    const file = path.join(dir, name)
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!RANKED.has(doc.type)) continue
    counts.documents++
    if (!applyToDoc(doc)) continue
    fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`)
    counts.changed++
  }
  return counts
}

/** A compiled (LevelDB) pack: extracted, rewritten and compiled back in place. Returns { documents, changed }. */
export async function applyToPack(packDir) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-upgrades-'))
  try {
    await extractPack(packDir, temp, { log: false })
    const counts = applyToSourceDir(temp)
    if (counts.changed) {
      fs.rmSync(packDir, { recursive: true, force: true })
      await compilePack(temp, packDir, { log: false })
    }
    return counts
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const packs = args[0] === '--pack'
  const targets = packs ? args.slice(1) : args.length ? args : ['homebrew-skills', 'homebrew-spells'].map((pack) => path.join(ROOT, 'packs-src', pack))
  for (const target of targets) {
    const { documents, changed } = packs ? await applyToPack(target) : applyToSourceDir(target)
    console.log(`${path.basename(target)}: ${changed} of ${documents} skills and spells given Rank upgrade text`)
  }
}
