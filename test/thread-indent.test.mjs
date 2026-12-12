import test from 'node:test'
import assert from 'node:assert/strict'
import { buildThreadOnGrid, THREAD_INDENT, wrapMessage } from '../src/glasses/inboxLayout.ts'

const messages = [
  { id: 'm1', senderName: 'Alice', timestamp: '2026-12-11T08:00:00Z', text: 'salut', isSender: false },
  { id: 'm2', senderName: 'Moi', timestamp: '2026-12-11T08:01:00Z', text: 'ca va ?', isSender: true },
]

test('received messages sit left, our own are pushed right', () => {
  const page = buildThreadOnGrid({ chatTitle: 'Chat', platformTag: 'SI', messages, selectedIndex: 1, withAvatars: true })
  const rows = page.texts.filter((t) => t.name.startsWith('inbox-card')).map((t) => t.content)
  assert.equal(rows[0].startsWith('Alice'), true, 'received row starts at the left edge');
  assert.equal(rows[1].startsWith(' '.repeat(THREAD_INDENT)), true, 'our row is indented')
  assert.match(rows[1], /You/)
  for (const row of rows.filter(Boolean)) {
    for (const line of row.split('\n')) assert.ok(line.length <= 46, `line too long: ${line}`)
  }
})

test('indentation survives a narrow (avatar-less) layout', () => {
  const page = buildThreadOnGrid({ chatTitle: 'Chat', messages, selectedIndex: 0, withAvatars: false })
  const rows = page.texts.filter((t) => t.name.startsWith('inbox-card')).map((t) => t.content)
  assert.equal(rows[1].startsWith(' '.repeat(THREAD_INDENT)), true)
})

test('a long message wraps over two lines and marks the cut', () => {
  const long = 'Ceci est un message vraiment tres long qui ne tient pas sur une seule ligne et qui doit continuer proprement sans couper les mots au hasard'.repeat(2)
  const wrapped = wrapMessage(`▶ Alice: ${long}`, '', 46, 2)
  const lines = wrapped.split('\n')
  assert.equal(lines.length, 2)
  for (const line of lines) assert.ok(line.length <= 46, `too long: ${line}`)
  assert.ok(lines[1].endsWith('~'), 'truncation is signalled')
})

test('a short message keeps its single line', () => {
  assert.equal(wrapMessage('▶ Alice: salut', '', 46, 2), '▶ Alice: salut')
})
