// A small stand-in for OakLM on port 8787, for the check on a real GitHub runner. It always reports the first added line.
import { createServer } from 'node:http'

createServer(async (request, response) => {
  let raw = ''
  for await (const part of request) raw += part
  const reply = (value) => (response.writeHead(200, { 'content-type': 'application/json' }), response.end(JSON.stringify(value)))
  if (request.url === '/v1/models') return reply({ data: [] })
  const text = JSON.parse(raw).messages[1].content
  const path = /=== CHANGE (\S+)/.exec(text)[1]
  const [, line, quote] = /^ *(\d+) \+ (.*)$/m.exec(text)
  const whole = (text.match(/=== NOT CHANGED/g) ?? []).length
  const finding = { path, line: Number(line), quote, severity: 'low', problem: `This is a check of the action and no real finding. It read ${whole} files around the change.`, example: '', fix: '' }
  reply({ choices: [{ message: { content: JSON.stringify({ findings: [finding] }) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } })
}).listen(8787, '127.0.0.1')

export const two = 2
export const three = 3
