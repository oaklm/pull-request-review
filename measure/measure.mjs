// How many planted bugs does a review find, and how often does it cry wolf?
// The 12 small projects come from https://github.com/oaklm/bug-hunt. Each has one bug and one known fix, which makes
// four pull requests: one that brings the bug in, one that fixes it, and the whole project as new files, with and
// without the bug. OAKLM_API_KEY=… node measure/measure.mjs <bug-hunt folder> [repeats] [model]
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { client } from '../lib/ask.mjs'
import { costOf } from '../lib/comment.mjs'
import { describe, ignored, rowsOf } from '../lib/files.mjs'
import { placed } from '../lib/findings.mjs'

const [hunt, repeats = '1', model = 'deepseek-v4.1-flash-1214', out = 'results.jsonl', only] = process.argv.slice(2)
const url = process.env.OAKLM_BASE_URL || 'https://api.oaklm.com/v1'
const walk = (folder, at = '') => readdirSync(join(folder, at)).flatMap((name) => (statSync(join(folder, at, name)).isDirectory() ? walk(folder, join(at, name)) : [join(at, name)]))

/** Files as GitHub's API lists them, with the first folder as the old version. */
function listed(before, after) {
  const names = [...new Set([...(before ? walk(before) : []), ...walk(after)])].sort()
  return names.flatMap((filename) => {
    const [a, b] = [before && existsSync(join(before, filename)) ? join(before, filename) : '/dev/null', join(after, filename)]
    const { stdout } = spawnSync('diff', ['-U3', a, b], { encoding: 'utf8' })
    if (!stdout) return []
    const patch = stdout.split('\n').slice(2).join('\n').replace(/\n$/, '')
    return [{ filename, status: a === '/dev/null' ? 'added' : 'modified', changes: 1, patch }]
  })
}

process.setMaxListeners(100)
const jobs = []
for (const task of readdirSync(join(hunt, 'tasks')).sort()) {
  if (only && !only.split(',').some((id) => task.startsWith(id))) continue
  const folder = mkdtempSync(join(tmpdir(), 'review-'))
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }))
  for (const name of ['buggy', 'fixed']) cpSync(join(hunt, 'tasks', task, 'project'), join(folder, name), { recursive: true })
  execFileSync('patch', ['-s', '-p1', '-i', resolve(hunt, 'tasks', task, 'solution.patch')], { cwd: join(folder, 'fixed') })
  const [buggy, fixed] = [join(folder, 'buggy'), join(folder, 'fixed')]
  // Where the bug sits in the buggy version: the lines that the fix changes, and one line around them.
  const places = new Map(listed(fixed, buggy).map(({ filename, patch }) => {
    const rows = rowsOf(patch), lines = new Set()
    rows.forEach((row, i) => { if (row.kind === '+') lines.add(row.line); if (row.kind === '-') for (const near of [rows[i - 1], rows[i + 1]]) if (near?.line) lines.add(near.line) })
    return [filename, lines]
  }))
  for (let turn = 1; turn <= Number(repeats); turn++)
    for (const [kind, before, after] of [['bug comes in', fixed, buggy], ['bug is fixed', buggy, fixed], ['new project with the bug', null, buggy], ['new project without it', null, fixed]])
      if (!process.env.KINDS || process.env.KINDS.split(',').includes(kind)) jobs.push({ task, turn, kind, files: listed(before, after), repository: new Map(walk(after).map((path) => [path, { path, size: statSync(join(after, path)).size, text: () => readFileSync(join(after, path), 'utf8') }])), places })
}

const price = (await client({ url, key: process.env.OAKLM_API_KEY, model }).model())?.pricing
async function work() {
  for (let job; (job = jobs.shift()); ) {
    const started = Date.now()
    const { text, seen } = describe(job.files, { skip: ignored(), room: 400_000, repository: job.repository })
    const api = client({ url, key: process.env.OAKLM_API_KEY, model })
    const row = { task: job.task, turn: job.turn, kind: job.kind, model }
    try {
      let first = []
      const { findings, slow } = await api.review({ about: `Repository: example/${job.task.slice(3)}\nTitle: Update\nDescription: none`, code: text, place: (list) => (first = placed(list, seen)) })
      const hit = (one) => Boolean(job.places.get(one.path)?.has(one.line) || [...(job.places.get(one.path) ?? [])].some((line) => Math.abs(line - one.line) <= 3))
      Object.assign(row, { slow, first: first.map((one) => ({ ...one, hit: hit(one) })), findings: findings.map((one) => ({ ...one, hit: hit(one) })), usage: api.usage, cost: costOf(api.usage, price), seconds: (Date.now() - started) / 1000 })
    } catch (error) { row.error = String(error.message) }
    appendFileSync(out, JSON.stringify(row) + '\n')
    const sign = (list) => list.map((one) => (one.hit ? 'H' : 'x')).join('') || '-'
    console.log(row.task.padEnd(20), row.kind.padEnd(26), row.error ?? `${sign(row.first)} > ${sign(row.findings)} ${row.seconds.toFixed(0)}s`)
  }
}
await Promise.all(Array.from({ length: Number(process.env.PARALLEL ?? 4) }, work))
