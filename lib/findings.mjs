// Keeps only findings that point at a line of this pull request.

const levels = ['high', 'medium', 'low']
const bare = (text) => text.replace(/\s+/g, '')
const words = (value, most = 700) => (typeof value === 'string' ? value.trim().slice(0, most) : '')

/**
 * `seen` holds the rows of each changed file. Models often name a line that is a little off, so the quoted text
 * decides, and the number only chooses between several places with the same text.
 */
export function placed(listed, seen) {
  const found = []
  for (const one of listed) {
    const rows = seen.get(one?.path)?.filter(({ line }) => line)
    const problem = words(one?.problem)
    if (!rows?.length || !problem) continue
    const named = Number(one.line)
    const near = (list) => list.reduce((best, row) => (best && Math.abs(best.line - named) <= Math.abs(row.line - named) ? best : row), undefined)
    const quote = bare(words(one.quote).split('\n')[0])
    const row = near(quote ? rows.filter(({ text }) => bare(text) === quote) : []) ?? rows.find(({ line }) => line === named)
    if (!row) continue
    if (found.some(({ path, line }) => path === one.path && line === row.line)) continue
    const severity = levels.includes(one.severity) ? one.severity : 'medium'
    found.push({ path: one.path, line: row.line, severity, problem, example: words(one.example), fix: words(one.fix) })
  }
  return found.sort((a, b) => levels.indexOf(a.severity) - levels.indexOf(b.severity))
}
