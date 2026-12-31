// The few calls to GitHub that a review needs. It never checks out or runs any code of the pull request.

const agent = 'oaklm-pull-request-review'

export function github({ api, repository, token }) {
  const call = async (method, path, { body } = {}) => {
    const response = await fetch(`${api}/repos/${repository}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': agent,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) {
      const busy = response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')
      throw Object.assign(new Error(`GitHub answered ${response.status} to ${method} ${path.split('?')[0]}`), { status: response.status, busy })
    }
    return response.json()
  }
  const all = async (path, most) => {
    const found = []
    for (let page = 1; page <= most; page++) {
      const rows = await call('GET', `${path}?per_page=100&page=${page}`)
      found.push(...rows)
      if (rows.length < 100) break
    }
    return found
  }
  return {
    pull: (number) => call('GET', `/pulls/${number}`),
    // GitHub lists at most 3,000 files.
    files: (number) => all(`/pulls/${number}/files`, 30),
    /** The whole repository as one compressed archive, or nothing when it is very large. */
    archive: async (ref) => {
      const response = await fetch(`${api}/repos/${repository}/tarball/${ref}`, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': agent }, signal: AbortSignal.timeout(60_000) })
      if (!response.ok) return
      const parts = []
      let size = 0
      for await (const part of response.body) {
        parts.push(part)
        if ((size += part.length) > 40_000_000) return
      }
      return Buffer.concat(parts)
    },
    /** Changes our earlier comment. Without one it writes the first, unless `onlyChange` is set. */
    async comment(number, mark, body, onlyChange) {
      const mine = (await all(`/issues/${number}/comments`, 100)).find((one) => one.user?.type === 'Bot' && one.body?.startsWith(mark))
      if (mine) await call('PATCH', `/issues/comments/${mine.id}`, { body: { body } })
      else if (!onlyChange) await call('POST', `/issues/${number}/comments`, { body: { body } })
    },
  }
}
