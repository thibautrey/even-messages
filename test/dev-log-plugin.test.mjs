import { readFileSync, rmSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { appendLog, devLogPlugin } from '../scripts/dev-log-plugin.ts'

const FILE = '/tmp/lens-dev-log-test.log'

test('the dev log sink appends one JSON line per entry', () => {
  rmSync(FILE, { force: true })
  appendLog(FILE, { at: 1, scope: 'glasses', level: 'debug', message: 'Event text type=2' })
  appendLog(FILE, { at: 2, message: 'Inbox timing: wait 12 ms' })
  const lines = readFileSync(FILE, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(lines.length, 2)
  assert.equal(lines[0].message, 'Event text type=2')
  assert.equal(lines[1].scope, 'glasses', 'defaults are filled in')
  rmSync(FILE, { force: true })
})

test('oversized detail payloads are clipped instead of filling the disk', () => {
  rmSync(FILE, { force: true })
  appendLog(FILE, { message: 'x'.repeat(5000), details: 'y'.repeat(5000) })
  const entry = JSON.parse(readFileSync(FILE, 'utf8').trim())
  assert.equal(entry.message.length, 2000)
  assert.equal(entry.details.length, 2000)
  rmSync(FILE, { force: true })
})

test('the plugin only applies to the dev server', () => {
  const plugin = devLogPlugin({ file: FILE })
  assert.equal(plugin.apply, 'serve')
  assert.equal(typeof plugin.configureServer, 'function')
})
