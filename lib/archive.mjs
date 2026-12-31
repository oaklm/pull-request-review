// The repository as it is after the change, from one download. Nothing is written to the disk and nothing runs.
import { gunzipSync } from 'node:zlib'

/** Reads the text files of a tar archive. GitHub puts everything into one folder, which is left out of the paths. */
export function* entries(tar) {
  const text = (from, length) => tar.toString('utf8', from, from + length).replace(/\0.*$/s, '')
  let long
  for (let at = 0; at + 512 <= tar.length && tar[at]; ) {
    const size = parseInt(text(at + 124, 12), 8) || 0
    if (size < 0) return
    const type = text(at + 156, 1)
    const start = at + 512
    // A long path stands in an entry of its own before the file.
    if (type === 'x') long = /\d+ path=(.*)\n/.exec(tar.toString('utf8', start, start + size))?.[1]
    else if (type === '0' || type === '') {
      const [folder, name] = [text(at + 345, 155), text(at, 100)]
      const path = (long ?? (folder ? `${folder}/${name}` : name)).replace(/^[^/]*\//, '')
      long = undefined
      yield { path, size, text: () => tar.toString('utf8', start, start + size) }
    } else if (type !== 'g') long = undefined
    at = start + Math.ceil(size / 512) * 512
  }
}

export const unpack = (archive) => entries(gunzipSync(archive, { maxOutputLength: 200_000_000 }))

const largest = 60_000
const names = (text) =>
  [...text.matchAll(/\b(?:def|function|class|const|let|var|func|fn|type|interface|struct|enum|trait|module|sub)\s+\*?([A-Za-z_$][\w$]{2,})/g)].map(([, name]) => name)
const stem = (path) => path.split('/').at(-1).replace(/\.[^.]*$/, '')
const folder = (path) => path.split('/').slice(0, -1).join('/')

/**
 * The files that explain a change best: those that use what it touches, those that it uses, then its neighbours.
 * `changed` maps the path of each changed file to its rows, `files` are the entries of the repository.
 */
export function around(changed, files, { skip, room }) {
  const all = []
  for (const file of files) if (!changed.has(file.path) && file.size > 0 && file.size < largest && !skip(file.path)) all.push({ path: file.path, text: file.text() })
  const readable = all.filter(({ text }) => !text.includes('\0') && !text.includes('\uFFFD'))
  const rows = [...changed.values()].flat()
  // Names on and near the changed lines, also from the headings of the hunks.
  const touched = new Set(names(rows.map(({ text }) => text).join('\n')))
  const stems = new Set([...changed.keys()].map(stem).filter((name) => name.length > 2))
  const used = new Set(rows.flatMap(({ text }) => (/\b(import|from|require|use|include|using)\b/.test(text) ? text.match(/[\w$-]{3,}/g) ?? [] : [])))
  const near = new Set([...changed.keys()].map(folder))
  const score = ({ path, text }) => {
    const words = new Set(text.match(/[A-Za-z_$][\w$-]*/g))
    let points = [...touched].filter((name) => words.has(name)).length * 3
    if ([...stems].some((name) => words.has(name))) points += 2
    if (used.has(stem(path))) points += 4
    if (near.has(folder(path))) points += 1
    return points
  }
  const picked = []
  for (const file of readable.map((file) => ({ ...file, points: score(file) })).sort((a, b) => b.points - a.points || a.path.localeCompare(b.path))) {
    if (file.text.length > room) continue
    room -= file.text.length
    picked.push(file)
  }
  return picked
}
