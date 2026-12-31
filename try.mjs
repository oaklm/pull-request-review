// Shows the review of any pull request you can read, and posts nothing.
// OAKLM_API_KEY=… GITHUB_TOKEN=… node try.mjs owner/repository 123
import { github } from './lib/github.mjs'
import { explain, review } from './lib/run.mjs'

const [repository, number, model] = process.argv.slice(2)
const { OAKLM_API_KEY: key, GITHUB_TOKEN: token, OAKLM_BASE_URL: url } = process.env
if (!/^[^/]+\/[^/]+$/.test(repository ?? '') || !Number(number) || !key || !token) {
  console.error('Usage: OAKLM_API_KEY=… GITHUB_TOKEN=… node try.mjs owner/repository 123 [model]\nWith the GitHub CLI the token is $(gh auth token).')
  process.exit(2)
}
try {
  const hub = github({ api: 'https://api.github.com', repository, token })
  const done = await review({ hub, repository, pull: await hub.pull(number), key, url, model })
  console.log(done ? done.comment.split('\n').slice(2).join('\n') : 'This pull request changes no file that OakLM reads.')
} catch (error) {
  console.error(explain(error))
  process.exit(1)
}
