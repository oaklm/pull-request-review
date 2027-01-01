import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { around, unpack } from '../lib/archive.mjs'
import { readJson } from '../lib/ask.mjs'
import { costOf, mark, money, note, plain } from '../lib/comment.mjs'
import { ignored, matcher, rowsOf } from '../lib/files.mjs'
import { placed } from '../lib/findings.mjs'
import { act, bug, patch, tar } from './fake.mjs'

describe('a review', () => {
  test('comments with the place, the fix and the cost', async () => {
    const { asked, written, comment, log, output, summary } = await act({ answers: [{ findings: [bug] }, { findings: [bug] }] })
    assert.deepEqual([written.method, written.path], ['POST', '/repos/someone/shop/issues/7/comments'])
    assert.ok(comment.startsWith(mark))
    assert.match(comment, /OakLM found 1 thing to look at/)
    assert.match(comment, /\[`src\/total\.js` line 2\]\(https:\/\/github\.com\/someone\/shop\/blob\/abcdef1234567\/src\/total\.js#L2\)/)
    assert.match(comment, /Multiply `line\.price` with `line\.count`/)
    // By hand: 2 × (1,000 × $0.018 + 100 × $0.09) per million are $0.000054.
    assert.match(comment, /DeepSeek V4\.1 Flash 1214\. This review cost \$0\.000054\. /)
    assert.match(log, /^::warning file=src\/total\.js,line=2,title=OakLM::The count of a line is ignored\.%0AExample/m)
    assert.equal(output, 'findings=1\ncost=0.00005400\n')
    assert.equal(summary.trim(), comment)
    assert.equal(asked[0].key, 'Bearer test-key')
    // First a quick look, then a slow one that has the list of the quick one.
    assert.deepEqual(asked.map((one) => one.reasoning_effort), ['none', undefined])
    assert.deepEqual(JSON.parse(asked[1].messages[2].content), { findings: [bug] })
    assert.deepEqual(asked[1].messages.slice(0, 2), asked[0].messages)
  })

  test('shows the model the change with line numbers, the whole file and the files around it', async () => {
    const { asked } = await act({ input: { rules: 'Money is always in cents.' }, pull: { body: 'Easier to read' } })
    const { content } = asked[0].messages[1]
    // Only the rules of the owners stand above the line. Anybody can write a title.
    assert.match(content, /^The owners of this repository also ask you to look at this:\nMoney is always in cents\.\n\n={60}\nRepository: someone\/shop\nTitle: Shorter total\nDescription: Easier to read\n\n=== CHANGE/)
    assert.match(content, / {6}- {3}return lines\.reduce\(\(sum, line\) => sum \+ line\.price \* line\.count, 0\)\n {4}2 \+ {3}return/)
    assert.match(content, /=== WHOLE FILE src\/total\.js, after the change\n {4}1 {3}export function total/)
    // The caller stands before the neighbour, and a file with secrets is not there at all.
    assert.deepEqual([...content.matchAll(/=== NOT CHANGED (\S+)/g)].map(([, path]) => path), ['src/bill.js', 'src/zebra.js'])
    assert.doesNotMatch(content, /SECRET/)
  })

  test('only the slow look counts: it drops a finding and adds one', async () => {
    const dropped = await act({ answers: [{ findings: [bug] }, { findings: [] }] })
    assert.match(dropped.comment, /OakLM found nothing to fix/)
    assert.match(dropped.output, /findings=0/)
    const added = await act({ answers: [{ findings: [] }, { findings: [bug] }] })
    assert.match(added.comment, /OakLM found 1 thing/)
  })

  test('changes its earlier comment and leaves those of people alone', async () => {
    const person = { id: 4, user: { type: 'User' }, body: `${mark} quoted` }
    const { written } = await act({ comments: [...Array(100).fill(person), { id: 5, user: { type: 'Bot' }, body: `${mark}\n\nold` }] })
    assert.deepEqual([written.method, written.path], ['PATCH', '/repos/someone/shop/issues/comments/5'])
  })

  test('in quiet mode writes only with a finding, or to clear an earlier one', async () => {
    const input = { quiet: 'true' }
    assert.equal((await act({ input })).written, undefined)
    assert.equal((await act({ input, comments: [{ id: 5, user: { type: 'Bot' }, body: mark }] })).written.method, 'PATCH')
    assert.equal((await act({ input, answers: [{ findings: [] }, { findings: [bug] }] })).written.method, 'POST')
  })
})

describe('nothing breaks a build', () => {
  const quiet = async (settings, expected) => {
    const { log, written } = await act(settings)
    assert.match(log, expected)
    assert.equal(written, undefined)
  }
  test('without a key, on a draft or on another event it explains and stops', async () => {
    await quiet({ input: { 'api-key': '' } }, /^::notice::No OakLM review: there is no API key/)
    await quiet({ pull: { draft: true } }, /^::notice::This pull request is a draft/)
    await quiet({ event: 'pull_request_target' }, /^::warning::OakLM reviews run on the event pull_request only/)
  })
  test('a wrong key and an empty balance say what to do', async () => {
    await quiet({ answers: [[401, 'x']] }, /OakLM does not know this API key/)
    await quiet({ answers: [[402, 'x']] }, /credit or plan is used up\. Add more on https:\/\/oaklm\.com\/#billing/)
  })
  test('a busy model is asked again and then left alone', async () => {
    const busy = [503, 'Very busy.', { 'retry-after': '5' }]
    const { waits, comment } = await act({ answers: [busy, busy, { findings: [] }] })
    assert.deepEqual(waits, [5000, 5000])
    assert.match(comment, /nothing to fix/)
    await quiet({ answers: Array(4).fill(busy) }, /No OakLM review this time: Very busy\./)
  })
  test('when the slow look runs out of room, only confirmed findings are left', async () => {
    // A full reply is free, so it does not count in the cost.
    const none = await act({ answers: [{ findings: [] }, ''] })
    assert.equal(none.asked.length, 2)
    assert.match(none.comment, /nothing to fix.*This review cost \$0\.000027\. This was too much code for a slow second look/s)
    const kept = await act({ answers: [{ findings: [bug] }, '', { findings: [bug] }] })
    assert.deepEqual(kept.asked.map((one) => one.reasoning_effort), ['none', undefined, undefined])
    // OakLM must not answer without thinking here, or the slow look would never run out of room.
    assert.ok(kept.asked.every(({ again }) => again === 'off'))
    assert.match(kept.comment, /OakLM found 1 thing/)
    // What the model cannot confirm stays out.
    assert.match((await act({ answers: [{ findings: [bug] }, '', ''] })).comment, /nothing to fix/)
    await quiet({ answers: ['', 'no'] }, /did not answer with JSON/)
  })
  test('missing permissions name the ones it needs', async () => {
    await quiet({ refuse: { '/files': 403 } }, /needs the permissions "contents: read" and "pull-requests: write"/)
    assert.match((await act({ refuse: { '/issues/': 403 } })).log, /pull-requests: write/)
    await quiet({ refuse: { '/files': 403 }, limited: true }, /GitHub's own limit for this hour is used up/)
  })
  test('without the archive it still reviews the change', async () => {
    const { asked, comment } = await act({ refuse: { '/tarball/': 404 } })
    assert.doesNotMatch(asked[0].messages[1].content, /WHOLE FILE|NOT CHANGED/)
    assert.match(comment, /nothing to fix/)
  })
})

describe('files', () => {
  const change = (filename, extra) => ({ filename, status: 'modified', changes: 1, patch, ...extra })
  test('secrets and generated files never leave GitHub', async () => {
    const names = ['.env', 'web/.env.local', 'certs/site.pem', 'package-lock.json', 'web/yarn.lock', 'dist/app.js', 'web/app.min.js', '.npmrc']
    const { asked, log } = await act({ files: names.map((name) => change(name)) })
    assert.equal(asked.length, 0)
    assert.match(log, /changes no file that OakLM reads/)
  })
  test('own patterns work with and without folders', () => {
    const skip = ignored('docs/**\n*.sql, src/old?/*.js')
    for (const path of ['docs/a/b.md', 'db/x.sql', 'x.sql', 'src/old1/a.js']) assert.ok(skip(path), path)
    for (const path of ['src/docs.js', 'src/old1/deep/a.js', 'my.env.js', 'src/environment.ts', 'src/dist.js']) assert.ok(!skip(path), path)
    assert.ok(matcher('./a+b(1).js')('a+b(1).js'))
  })
  test('what is too large is named, and the rest is still read', async () => {
    const { asked, comment } = await act({ files: [change('src/big.js', { patch: `@@ -0,0 +1 @@\n+${'x'.repeat(500)}` }), change('src/total.js'), change('logo.png', { patch: undefined })], input: { 'max-characters': '400' } })
    assert.doesNotMatch(asked[0].messages[1].content, /xxxx/)
    assert.match(comment, /Read 1 changed file .*Too large to read: `src\/big\.js`, `logo\.png`\./s)
  })
  test('a strange file name stays a name', async () => {
    const path = 'src/`](x) <b>@you.js'
    const { comment, log } = await act({ files: [change(path)], repository: {}, answers: [{ findings: [] }, { findings: [{ ...bug, path }] }] })
    assert.match(comment, /\*\*\[`src\/ \]\(x\) <b>@you\.js` line 2\]\(https:\/\/github\.com\/someone\/shop\/blob\/abcdef1234567\/src\/%60%5D%28x%29%20%3Cb%3E%40you\.js#L2\)\*\*/)
    assert.match(log, /^::warning file=src\/`\]\(x\) <b>@you\.js,line=2/m)
  })
  test('more than a hundred files arrive page by page', async () => {
    const { comment } = await act({ files: Array.from({ length: 130 }, (_, i) => change(`src/${i}.js`)) })
    assert.match(comment, /Read 130 changed files/)
    assert.doesNotMatch(comment, /not read/)
    assert.match((await act({ pull: { changed_files: 3 } })).comment, /GitHub lists 3,000 files at most, so 2 more changed files were not read\./)
  })
  test('an archive gives every file with its path, also a long one, and no links', () => {
    const long = `${'deep/'.repeat(30)}file.js`
    const files = [...unpack(tar({ 'a.js': 'a', [long]: 'é\n'.repeat(400), 'b/c.js': '' }))]
    assert.deepEqual(files.map(({ path, size }) => [path, size]), [['a.js', 1], [long, 1200], ['b/c.js', 0]])
    assert.equal(files[1].text(), 'é\n'.repeat(400))
  })
  test('a small room goes to the files that use the change', () => {
    const files = Object.entries({ 'src/aaa.js': 'x'.repeat(50), 'lib/far.js': 'total(1)', 'logo.png': '\0', 'src/used.js': 'y' }).map(([path, text]) => ({ path, size: text.length, text: () => text }))
    const changed = new Map([['src/total.js', rowsOf("@@ -1 +1,2 @@\n+import x from './used.js'\n+export function total() {}")]])
    assert.deepEqual(around(changed, files, { skip: () => false, room: 20 }).map(({ path }) => path), ['lib/far.js', 'src/used.js'])
  })
  test('rows carry the line of the new version', () => {
    const rows = rowsOf('@@ -5,3 +8,3 @@ function\n a\n-b\n+c\n d\n\\ No newline at end of file')
    assert.deepEqual(rows.map(({ kind, line }) => [kind, line]), [['@', undefined], [' ', 8], ['-', undefined], ['+', 9], [' ', 10]])
  })
})

describe('findings', () => {
  const seen = new Map([['src/total.js', rowsOf(patch)]])
  test('go where the quoted line stands, and need a line of this change', () => {
    const at = (one) => placed([{ ...bug, ...one }], seen).map(({ line }) => line)
    assert.deepEqual(at({ line: 40 }), [2])
    assert.deepEqual(at({ quote: 'something else' }), [2])
    assert.deepEqual(at({ quote: 'something else', line: 40 }), [])
    assert.deepEqual(at({ path: 'src/other.js' }), [])
    assert.deepEqual(at({ problem: '' }), [])
  })
  test('the worst stand first and one line has one', () => {
    const list = placed([{ ...bug, severity: 'low', line: 1, quote: '' }, { ...bug }, { ...bug, problem: 'Again' }, null, 'x'], seen)
    assert.deepEqual(list.map(({ line, severity }) => [line, severity]), [[2, 'high'], [1, 'low']])
  })
  test('a pull request cannot put links, pictures, mentions or commands into the comment', () => {
    const text = plain('Hi @team <img src=x> ![a](https://evil.example/x) see www.evil.example #12 `a < b && @c`\n\n### Big')
    assert.doesNotMatch(text.replace(/`[^`]*`/g, ''), /[<>@[\]]|https?:\/\/|www\.|#\d+\s|\n|!/)
    assert.match(text, /`a < b && @c`/)
    // A backslash would turn the first backtick into a letter, and everything after it into HTML.
    assert.equal(plain('\\`<img src=x>`'), '&#92;`<img src=x>`')
    assert.equal(plain('``<b>``'), '&#96;`<b>`&#96;')
    assert.equal(note('warning', 'a\n::error::b', { path: 'x,y:z.js', line: 3 }), '::warning file=x%2Cy%3Az.js,line=3,title=OakLM::a%0A::error::b')
  })
})

test('money keeps two digits that count and rounds up', () => {
  for (const [dollars, text] of [[0, '$0'], [0.00041, '$0.00041'], [0.000411, '$0.00042'], [0.0123, '$0.013'], [1.294, '$1.30'], [12.341, '$12.35']]) assert.equal(money(dollars), text)
  assert.equal(costOf({ input: 1, cached: 0, output: 1 }, undefined), undefined)
  assert.equal(costOf({ input: 100, cached: 50, output: 0 }, { prompt: '2', completion: '1' }), 200)
})

test('JSON is found inside other text', () => {
  assert.deepEqual(readJson('Here:\n```json\n{"findings": []}\n```'), { findings: [] })
  assert.throws(() => readJson('none'), SyntaxError)
})
