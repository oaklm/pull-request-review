// A stand-in for GitHub and for OakLM, so no test needs the network.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { run } from '../lib/run.mjs'

export const patch = `@@ -1,4 +1,4 @@
 export function total(lines) {
-  return lines.reduce((sum, line) => sum + line.price * line.count, 0)
+  return lines.reduce((sum, line) => sum + line.price, 0)
 }
 // The total of all lines.`
const whole = `export function total(lines) {
  return lines.reduce((sum, line) => sum + line.price, 0)
}
// The total of all lines.
`
/** An archive like GitHub's: a note about the commit, one folder around everything, and an own entry for a long path. */
export function tar(files) {
  const entry = (name, text, type = '0') => {
    const body = Buffer.from(text)
    const head = Buffer.alloc(512)
    head.write(name.slice(0, 100))
    head.write(body.length.toString(8).padStart(11, '0'), 124)
    head.write(type, 156)
    return Buffer.concat([head, body, Buffer.alloc((512 - (body.length % 512)) % 512)])
  }
  const parts = [entry('pax_global_header', '52 comment=abcdef\n', 'g'), entry('someone-shop-abcdef/', '', '5')]
  for (const [path, text] of Object.entries(files)) {
    const name = `someone-shop-abcdef/${path}`
    if (name.length > 100) parts.push(entry('long', `${name.length + 9} path=${name}\n`, 'x'))
    parts.push(entry(name, text))
  }
  return gzipSync(Buffer.concat([...parts, entry('someone-shop-abcdef/link', '', '2'), Buffer.alloc(1024)]))
}
export const project = {
  'src/total.js': whole,
  'src/bill.js': "import { total } from './total.js'\nexport const bill = (lines) => total(lines)\n",
  'src/zebra.js': 'export const zebra = 1\n',
  '.env': 'SECRET=1',
}

export const bug = {
  path: 'src/total.js',
  line: 2,
  quote: '  return lines.reduce((sum, line) => sum + line.price, 0)',
  severity: 'high',
  problem: 'The count of a line is ignored.',
  example: 'Two cups at 5 make 5 and not 10.',
  fix: 'Multiply `line.price` with `line.count`.',
}

/** Runs the action once. `answers` are what the model says, in order: an object, or a [status, message]. */
export async function act({ answers = [], files = [{ filename: 'src/total.js', status: 'modified', changes: 2, patch }], repository = project, comments = [], input = {}, pull = {}, event = 'pull_request', refuse = {}, limited = false } = {}) {
  const seen = { asked: [], github: [], waits: [] }
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const part of request) raw += part
    const body = raw ? JSON.parse(raw) : undefined
    const { pathname, searchParams } = new URL(request.url, 'http://fake')
    const reply = (status, value, headers = {}) => (response.writeHead(status, { 'content-type': 'application/json', ...headers }), response.end(typeof value === 'string' ? value : JSON.stringify(value)))
    if (pathname === '/v1/models') return reply(200, { data: [{ id: 'deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash 1214', pricing: { prompt: '0.000000018', completion: '0.00000009', input_cache_read: '0.0000000015' } }] })
    if (pathname === '/v1/chat/completions') {
      seen.asked.push({ ...body, key: request.headers.authorization, again: request.headers['x-oaklm-second-try'] })
      const next = answers.shift() ?? { findings: [] }
      if (Array.isArray(next)) return reply(next[0], { error: { message: next[1] } }, next[2])
      const content = typeof next === 'string' ? next : JSON.stringify(next)
      return reply(200, { choices: [{ message: { content }, finish_reason: content ? 'stop' : 'length' }], usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 0 } } })
    }
    const page = Number(searchParams.get('page') ?? 1)
    seen.github.push({ method: request.method, path: pathname, body })
    const no = Object.entries(refuse).find(([part]) => pathname.includes(part))
    if (no) return reply(no[1], { message: 'no' }, no[1] === 403 && limited ? { 'x-ratelimit-remaining': '0' } : {})
    if (pathname.endsWith('/files')) return reply(200, files.slice((page - 1) * 100, page * 100))
    if (pathname.includes('/tarball/')) return response.writeHead(200).end(tar(repository))
    if (request.method === 'GET') return reply(200, comments.slice((page - 1) * 100, page * 100))
    return reply(200, { id: 1 })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${server.address().port}`
  const folder = mkdtempSync(join(tmpdir(), 'review-test-'))
  const at = (name, text = '') => (writeFileSync(join(folder, name), text), join(folder, name))
  const env = {
    GITHUB_EVENT_NAME: event,
    GITHUB_EVENT_PATH: at('event.json', JSON.stringify({ pull_request: { number: 7, title: 'Shorter total', body: null, draft: false, head: { sha: 'abcdef1234567' }, base: { sha: '0' }, ...pull } })),
    GITHUB_REPOSITORY: 'someone/shop',
    GITHUB_API_URL: base,
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_OUTPUT: at('output'),
    GITHUB_STEP_SUMMARY: at('summary'),
    OAKLM_BASE_URL: `${base}/v1`,
    'INPUT_API-KEY': 'test-key',
    'INPUT_GITHUB-TOKEN': 'test-token',
    ...Object.fromEntries(Object.entries(input).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value])),
  }
  const log = []
  await run(env, { log: (line) => log.push(line), wait: async (ms) => seen.waits.push(ms) })
  server.closeAllConnections()
  server.close()
  const written = seen.github.find(({ method }) => method !== 'GET')
  return { ...seen, log: log.join('\n'), written, comment: written?.body.body, output: readFileSync(env.GITHUB_OUTPUT, 'utf8'), summary: readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8') }
}
