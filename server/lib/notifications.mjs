/**
 * Message Lens widget server — notification queue.
 *
 * The Even Realities App polls `notify.endpoint` with the IDs it accepted in
 * `receivedIds` and expects at most one pending event per request. This module
 * keeps that queue in plain data so it can be unit tested:
 *
 *   - events hold every interesting message seen since the server started;
 *   - each recipient keeps a cursor per chat, so a burst collapses to the
 *     newest message of that chat instead of replaying the backlog;
 *   - accepted IDs are remembered (the App dedupes the last 256, we mirror it).
 */

export const MAX_EVENTS = 300
export const MAX_ACKED = 256
/** How long an event stays eligible for delivery. */
export const EVENT_TTL_MS = 60 * 60 * 1000

export function createStore(now = Date.now()) {
  return { startedAt: now, events: [], recipients: {} }
}

export function getRecipient(store, recipientId, now = Date.now()) {
  const key = recipientId || 'unbound'
  if (!store.recipients[key]) {
    store.recipients[key] = { cursors: {}, acked: [], createdAt: now }
  }
  return store.recipients[key]
}

/** Register one interesting message. Returns false when it was already known. */
export function recordEvent(store, event) {
  const id = String(event?.id || '')
  if (!id) return false
  if (store.events.some((known) => known.id === id)) return false
  store.events.push({
    id,
    chatId: String(event.chatId || ''),
    chatTitle: String(event.chatTitle || 'Message Lens'),
    senderName: String(event.senderName || ''),
    text: String(event.text || ''),
    ts: Number(event.ts) || Date.now(),
  })
  if (store.events.length > MAX_EVENTS) {
    store.events.splice(0, store.events.length - MAX_EVENTS)
  }
  return true
}

/** Drop events nobody can be notified about any more. */
export function pruneEvents(store, now = Date.now()) {
  const floor = now - EVENT_TTL_MS
  store.events = store.events.filter((event) => event.ts >= floor)
  if (store.events.length > MAX_EVENTS) {
    store.events.splice(0, store.events.length - MAX_EVENTS)
  }
}

/**
 * Mark IDs as accepted by the App. Unknown IDs are ignored (normal retries).
 *
 * Events are kept: a second phone bound to the same account has its own
 * cursors and must still see what the first one consumed.
 */
export function acknowledge(store, recipientId, ids = [], now = Date.now()) {
  const recipient = getRecipient(store, recipientId, now)
  const incoming = ids.map(String).filter(Boolean)
  if (!incoming.length) return 0
  let accepted = 0
  for (const id of incoming) {
    if (recipient.acked.includes(id)) continue
    const event = store.events.find((candidate) => candidate.id === id)
    if (!event) continue
    recipient.acked.push(id)
    accepted += 1
    recipient.cursors[event.chatId] = Math.max(
      recipient.cursors[event.chatId] || 0,
      event.ts,
    )
  }
  if (recipient.acked.length > MAX_ACKED) {
    recipient.acked.splice(0, recipient.acked.length - MAX_ACKED)
  }
  return accepted
}

/** How many acknowledged IDs the App is currently tracking. */
export function ackedCount(store, recipientId) {
  return getRecipient(store, recipientId).acked.length
}

/**
 * Pick the next notification: newest eligible event per chat, oldest chat
 * first, so every chat eventually surfaces.
 */
export function nextNotification(store, recipientId, now = Date.now()) {
  const recipient = getRecipient(store, recipientId, now)
  pruneEvents(store, now)
  const floor = now - EVENT_TTL_MS
  const eligible = store.events.filter((event) => {
    if (event.ts < floor) return false
    if (recipient.acked.includes(event.id)) return false
    const cursor = recipient.cursors[event.chatId] || 0
    return event.ts > cursor
  })
  if (!eligible.length) return null

  const newestPerChat = new Map()
  for (const event of eligible) {
    const current = newestPerChat.get(event.chatId)
    if (!current || event.ts > current.ts) newestPerChat.set(event.chatId, event)
  }
  const candidates = [...newestPerChat.values()].sort((a, b) => a.ts - b.ts)
  return candidates[0] || null
}

/** Shape one queued event into the notification the manifest expects. */
export function toNotification(event) {
  if (!event) return { available: false }
  const title = clipText(event.chatTitle, 100)
  const sender = event.senderName && event.senderName !== event.chatTitle
    ? `${event.senderName}: `
    : ''
  return {
    available: true,
    id: event.id,
    title,
    description: clipText(`${sender}${event.text || ''}`.trim(), 1000),
  }
}

/** Advance the recipient past an event the App accepted. */
export function markDelivered(store, recipientId, event, now = Date.now()) {
  const recipient = getRecipient(store, recipientId, now)
  recipient.cursors[event.chatId] = Math.max(
    recipient.cursors[event.chatId] || 0,
    event.ts,
  )
  return recipient
}

export function clipText(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1))}~`
}
