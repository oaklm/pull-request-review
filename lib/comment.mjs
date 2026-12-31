// The text of the one comment, and the notes beside the changed lines.

export const mark = '<!-- oaklm-pull-request-review -->'
const home = 'https://github.com/oaklm/pull-request-review'

const codes = { '\\': 92, '&': 38, '<': 60, '>': 62, '@': 64, '#': 35, '[': 91, ']': 93, '`': 96, '!': 33 }
/**
 * A model writes this text, and the pull request can influence it. So nothing in it may become HTML, a picture, a link
 * or a mention. GitHub shows text between two backticks as it is, so that stays.
 */
export const plain = (text) =>
  text
    .replace(/\s+/g, ' ')
    .split(/(`[^`]+`)/)
    .map((part, i) => (i % 2 ? part : part.replace(/[\\&<>@#[\]`!]/g, (one) => `&#${codes[one]};`).replace(/(https?):\/\//gi, '$1&#58;//').replace(/www\./gi, 'www&#46;')))
    .join('')

/** Two digits that count, rounded up: $0.00041, $0.012, $1.30. */
export function money(dollars) {
  if (!(dollars > 0)) return '$0'
  const digits = Math.max(2, 1 - Math.floor(Math.log10(dollars)))
  return `$${(Math.ceil(dollars * 10 ** digits - 1e-9) / 10 ** digits).toFixed(digits)}`
}

/** What the tokens cost by the price list. Without a price list there is no figure. */
export function costOf({ input, cached, output }, pricing) {
  const [fresh, again, written] = [pricing?.prompt, pricing?.input_cache_read ?? pricing?.prompt, pricing?.completion].map(Number)
  if (![fresh, again, written].every(Number.isFinite)) return undefined
  return (input - cached) * fresh + cached * again + output * written
}

/** A path between backticks, whatever stands in its name. */
const named = (path) => `\`${path.replace(/[`\s]+/g, ' ')}\``

const count = (many, one, more = `${one}s`) => `${many} ${many === 1 ? one : more}`

export function write({ findings, files, left, head, model, cost, link, slow = true, missing = 0 }) {
  const title = findings.length ? `OakLM found ${count(findings.length, 'thing')} to look at` : 'OakLM found nothing to fix'
  const list = findings.map(({ path, line, severity, problem, example, fix }) =>
    [
      `**[${named(path)} line ${line}](${link(path, line)})** (${severity})`,
      plain(problem),
      example && `Example: ${plain(example)}`,
      fix && `Fix: ${plain(fix)}`,
    ].filter(Boolean).join('\n\n'),
  )
  const parts = [`Read ${count(files, 'changed file')} at ${head.slice(0, 7)} with ${model}.`]
  if (cost !== undefined) parts.push(`This review cost ${money(cost)}.`)
  if (!slow) parts.push('This was too much code for a slow second look, so the quick one has to do.')
  if (missing > 0) parts.push(`GitHub lists 3,000 files at most, so ${count(missing, 'more changed file')} ${missing === 1 ? 'was' : 'were'} not read.`)
  parts.push('A model can miss a bug or be wrong, so this never blocks a merge.')
  if (left.length) parts.push(`Too large to read: ${left.slice(0, 10).map(named).join(', ')}${left.length > 10 ? ` and ${left.length - 10} more` : ''}.`)
  return [mark, `### ${title}`, ...list, '---', `<sub>${parts.join(' ')} [About this review](${home})</sub>`].join('\n\n')
}

const escaped = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
/** A line for the log of GitHub Actions that shows up beside the code. */
export const note = (kind, text, { path, line } = {}) => {
  const place = path ? ` file=${escaped(path).replace(/:/g, '%3A').replace(/,/g, '%2C')},line=${line},title=OakLM` : ''
  return `::${kind}${place}::${escaped(text)}`
}
