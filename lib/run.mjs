// One review from start to end. Whatever goes wrong here ends in a note and never in a failed check.
import { appendFileSync, readFileSync } from 'node:fs'
import { unpack } from './archive.mjs'
import { ApiError, client } from './ask.mjs'
import { costOf, mark, note, write } from './comment.mjs'
import { describe, ignored } from './files.mjs'
import { placed } from './findings.mjs'
import { github } from './github.mjs'

const billing = 'https://oaklm.com/#billing'

/** Reads one pull request and returns the comment. Without a file to read it returns nothing. */
export async function review({ hub, repository, server = 'https://github.com', pull, key, url, wait, model, ignore, rules, room }) {
  const { number, title, body, head } = pull
  // Without the archive, or with one that is far too large, the model still reads every change.
  const project = hub.archive(head.sha).then((archive) => new Map(archive && [...unpack(archive)].map((file) => [file.path, file]))).catch(() => new Map())
  const files = await hub.files(number)
  const { text, seen, left } = describe(files, {
    skip: ignored(ignore),
    room: Number(room) || 400_000,
    repository: await project,
  })
  if (!seen.size) return
  const missing = (pull.changed_files ?? 0) - files.length
  const id = model || 'deepseek-v4.1-flash-1214'
  const api = client({ url: url || 'https://api.oaklm.com/v1', key, model: id, wait })
  const about = `Repository: ${repository}\nTitle: ${title}\nDescription: ${(body ?? '').slice(0, 4000) || 'none'}`
  const { findings, slow } = await api.review({ about, code: text, rules, place: (list) => placed(list, seen) })
  const known = await api.model()
  const cost = costOf(api.usage, known?.pricing)
  const link = (path, line) => `${server}/${repository}/blob/${head.sha}/${path.split('/').map((part) => encodeURIComponent(part).replace(/[()'!*]/g, (one) => `%${one.charCodeAt(0).toString(16)}`)).join('/')}#L${line}`
  const comment = write({ findings, files: seen.size, left, head: head.sha, model: known?.name ?? id, cost, link, slow, missing })
  return { findings, slow, comment, cost, files: seen.size, usage: api.usage }
}

export async function run(env, { log = console.log, wait } = {}) {
  const input = (name) => (env[`INPUT_${name.toUpperCase()}`] ?? '').trim()
  const append = (file, text) => file && appendFileSync(file, text + '\n')
  try {
    if (env.GITHUB_EVENT_NAME !== 'pull_request') return log(note('warning', 'OakLM reviews run on the event pull_request only, so that a fork never gets near your key.'))
    const pull = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).pull_request
    if (pull.draft) return log(note('notice', 'This pull request is a draft, so OakLM waits until it is ready.'))
    const key = input('api-key')
    if (!key) return log(note('notice', 'No OakLM review: there is no API key. GitHub keeps secrets from forks and from Dependabot. In your own branches, add the secret OAKLM_API_KEY to the repository.'))

    const repository = env.GITHUB_REPOSITORY
    const hub = github({ api: env.GITHUB_API_URL, repository, token: input('github-token') })
    const done = await review({ hub, repository, server: env.GITHUB_SERVER_URL, pull, key, url: env.OAKLM_BASE_URL, wait, model: input('model'), ignore: input('ignore'), rules: input('rules'), room: input('max-characters') })
    if (!done) return log(note('notice', 'This pull request changes no file that OakLM reads.'))

    const { findings, comment, cost, files, usage } = done
    append(env.GITHUB_STEP_SUMMARY, comment)
    append(env.GITHUB_OUTPUT, `findings=${findings.length}\ncost=${cost?.toFixed(8) ?? ''}`)
    for (const one of findings) log(note('warning', [one.problem, one.example && `Example: ${one.example}`, one.fix && `Fix: ${one.fix}`].filter(Boolean).join('\n'), one))
    log(`OakLM review: ${findings.length} found, ${files} changed files read, ${usage.input} tokens in, ${usage.output} out.`)
    // Quiet still changes an earlier comment, or solved findings would stay there.
    await hub.comment(pull.number, mark, comment, input('quiet') === 'true' && !findings.length)
  } catch (error) {
    log(note('warning', explain(error)))
  }
}

export function explain(error) {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'No OakLM review: OakLM does not know this API key. Look at the secret OAKLM_API_KEY, or create a new key on https://oaklm.com/#keys'
    if (error.status === 402) return `No OakLM review: your credit or plan is used up. Add more on ${billing}`
    return `No OakLM review this time: ${error.message}`
  }
  if (error.busy) return `No OakLM review this time: GitHub's own limit for this hour is used up.`
  if (error.status === 403 || error.status === 404) return `${error.message}. The workflow needs the permissions "contents: read" and "pull-requests: write".`
  return `No OakLM review this time: ${error.message}`
}
