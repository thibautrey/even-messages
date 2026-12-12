import test from 'node:test'
import assert from 'node:assert/strict'
import * as layout from '../src/glasses/inboxLayout.ts'

const chats = Array.from({ length: 5 }, (_, i) => ({
  id: `c${i}`, title: `Chat ${i}`, accountId: 'signal', unreadCount: i,
  lastActivity: '2026-12-11T08:00:00Z', avatarUrl: `avatar${i}`,
}))
const messages = Array.from({ length: 6 }, (_, i) => ({
  id: `m${i}`, senderName: `Alice ${i}`, timestamp: '2026-12-11T08:00:00Z',
  text: `Message ${i}`, isSender: i % 2 === 0,
}))

for (const withAvatars of [true, false]) {
  test(`thread and inbox share one page skeleton (avatars=${withAvatars})`, () => {
    const inbox = layout.buildInboxPage({ chats, highlightedIndex: 0, textCapture: true, withAvatars, menuAccounts: ['signal'] }).page
    const thread = layout.buildThreadOnGrid({ chatTitle: 'Chat 0', platformTag: 'SI', messages, selectedIndex: 5, withAvatars, menuAccounts: ['signal'] })
    assert.equal(
      layout.pageStructureSignature(thread),
      layout.pageStructureSignature(inbox),
      'a chat must be drawable by rebuilding the page the host already holds',
    )
    assert.ok(layout.auditPage(thread).ok)
    assert.equal(thread.texts.filter((t) => t.capture).length, 1)
  })
}

test('the thread shows the selected message on the grid', () => {
  const thread = layout.buildThreadOnGrid({ chatTitle: 'Chat 0', platformTag: 'SI', messages, selectedIndex: 5, withAvatars: true })
  const cards = thread.texts.filter((t) => t.name.startsWith('inbox-card'))
  assert.equal(cards.length, 4)
  assert.ok(cards.some((c) => c.content.includes('▶') && c.content.includes('Message 5')))
  assert.equal(thread.images.length, 4)
  assert.ok(thread.images.every((i) => i.imageKey === 'blank'))
  assert.ok(thread.texts.find((t) => t.id === layout.PAGE_CONTAINER.FOOTER_ID).content.includes('6/6'))
})
