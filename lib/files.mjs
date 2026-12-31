// Which files the model gets to see, and how.
import { around } from './archive.mjs'

// The most characters of files that the pull request does not change.
const most = 120_000

// Generated files, and files that often hold secrets. These never leave GitHub.
const never = `
**/package-lock.json **/npm-shrinkwrap.json **/yarn.lock **/pnpm-lock.yaml **/bun.lock **/bun.lockb **/deno.lock
**/Cargo.lock **/poetry.lock **/uv.lock **/Pipfile.lock **/Gemfile.lock **/composer.lock **/go.sum **/flake.lock
**/node_modules/** **/vendor/** **/dist/** **/*.min.js **/*.min.css **/*.map **/*.snap **/*.svg **/*.csv
**/.env **/.env.* **/*.pem **/*.key **/*.p12 **/*.pfx **/*.jks **/*.keystore **/id_rsa **/id_ed25519 **/.npmrc **/.netrc
`

/** Turns a pattern such as `docs/**` into a test for a path. Without a slash it fits in every folder. */
export function matcher(pattern) {
  const full = (pattern.includes('/') ? pattern.replace(/^\.?\//, '') : `**/${pattern}`).replace(/(?:\*\*\/)+/g, '**/')
  const source = full.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (part) =>
    part === '**/' ? '(?:.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : `\\${part}`,
  )
  const test = new RegExp(`^${source}$`)
  return (path) => test.test(path)
}

export const ignored = (own = '') => {
  const tests = [...never.trim().split(/\s+/), ...own.split(/[\n,]/).map((line) => line.trim()).filter(Boolean)].map(matcher)
  return (path) => tests.some((fits) => fits(path))
}

/** The patch of one file as rows, each with its line in the new version. A removed row has none. */
export function rowsOf(patch) {
  const rows = []
  let line = 0
  for (const text of patch.split('\n')) {
    const start = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if (start) {
      line = Number(start[1])
      rows.push({ kind: '@', text })
    } else if (text.startsWith('-')) rows.push({ kind: '-', text: text.slice(1) })
    else if (text.startsWith('\\')) continue
    else rows.push({ kind: text.startsWith('+') ? '+' : ' ', text: text.slice(1), line: line++ })
  }
  return rows
}

const show = ({ kind, text, line }) => (kind === '@' ? text : `${String(line ?? '').padStart(5)} ${kind} ${text}`)
const numbered = (text) => text.replace(/\n$/, '').split('\n').map((row, i) => `${String(i + 1).padStart(5)}   ${row}`).join('\n')

/**
 * Everything the model reads: first every change, then the changed files as a whole, then files around them.
 * `files` are the entries of GitHub's API. `repository` holds the files of the project after the change, by path.
 */
export function describe(files, { skip, room, repository = new Map() }) {
  const parts = []
  const seen = new Map()
  const left = []
  for (const file of files) {
    if (skip(file.filename)) continue
    // GitHub sends no patch for a binary or a very large file.
    if (!file.patch) {
      if (file.changes) left.push(file.filename)
      continue
    }
    const rows = rowsOf(file.patch)
    const from = file.previous_filename ? ` (was ${file.previous_filename})` : ''
    const part = `=== CHANGE ${file.filename} (${file.status})${from}\n${rows.map(show).join('\n')}\n`
    if (part.length > room) {
      left.push(file.filename)
      continue
    }
    room -= part.length
    parts.push(part)
    seen.set(file.filename, rows)
  }
  const add = (part) => {
    if (part.length > room) return
    room -= part.length
    parts.push(part)
  }
  for (const { filename, status } of files) {
    // A new file is complete in its change.
    const text = seen.has(filename) && !['added', 'removed'].includes(status) && repository.get(filename)?.text()
    if (text) add(`=== WHOLE FILE ${filename}, after the change\n${numbered(text)}\n`)
  }
  for (const { path, text } of around(seen, repository.values(), { skip, room: Math.min(room, most) })) add(`=== NOT CHANGED ${path}\n${text}\n`)
  return { text: parts.join('\n'), seen, left }
}
