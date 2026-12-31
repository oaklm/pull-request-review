// Prints the table for the README. node measure/summary.mjs measure/results.jsonl
import { readFileSync } from 'node:fs'

const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map((line) => JSON.parse(line))
const middle = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)]
console.log('| The pull request | Reviews | With a finding | Cost, middle | Seconds, middle |\n| --- | --- | --- | --- | --- |')
for (const kind of new Set(rows.map((row) => row.kind))) {
  const some = rows.filter((row) => row.kind === kind && !row.error)
  const found = some.filter(({ findings }) => findings.length).length
  console.log(`| ${kind} | ${some.length} | ${found} | $${middle(some.map(({ cost }) => cost)).toFixed(5)} | ${middle(some.map(({ seconds }) => seconds)).toFixed(0)} |`)
}
