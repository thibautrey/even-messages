/**
 * Message Lens widget server — Beeper Desktop client.
 *
 * Only the read paths the Widget needs: chats (for the inbox summary) and chat
 * metadata (mute/archive state for the notification filter). The Beeper API is
 * local to the computer running Beeper Desktop, which is exactly where this
 * server lives.
 */

const CHAT_LIMIT = 60
const CACHE_TTL_MS = 5 * 60 * 1000

export function createBeeperClient({
  baseUrl,
  token,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
} = {}) {
  if (!baseUrl) throw new Error('Beeper base URL is required')
  const root = String(baseUrl).replace(/\/+$/, '')

  async function request(path) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(`${root}${path}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: controller.signal,
      })
      if (!response.ok) {
        throw new Error(`Beeper ${path} returned HTTP ${response.status}`)
      }
      return await response.json()
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    baseUrl: root,
    token,
    async getInfo() {
      return request('/v1/info')
    },
    async listAccounts() {
      const body = await request('/v1/accounts')
      return Array.isArray(body) ? body : body?.items || []
    },
    async listChats() {
      const body = await request(`/v1/chats?limit=${CHAT_LIMIT}`)
      const items = Array.isArray(body) ? body : body?.items || []
      return items.map(normalizeChat).filter(Boolean)
    },
    async getChat(chatId) {
      return normalizeChat(await request(`/v1/chats/${encodeURIComponent(chatId)}`))
    },
  }
}

function previewText(preview) {
  if (!preview) return ''
  const text = String(preview.text || '').replace(/\s+/g, ' ').trim()
  if (text) return preview.isSender ? `You: ${text}` : text
  const type = String(preview.type || '').toUpperCase()
  if (type.includes('IMAGE')) return '[Photo]'
  if (type.includes('VIDEO')) return '[Video]'
  if (type.includes('AUDIO') || type.includes('VOICE')) return '[Voice note]'
  if (type.includes('FILE')) return '[File]'
  if (preview.attachments?.length) return '[Attachment]'
  return ''
}

export function normalizeChat(raw) {
  if (!raw || !raw.id) return null
  return {
    id: String(raw.id),
    title: String(raw.title || raw.participants?.items?.[0]?.fullName || 'Unknown'),
    accountId: String(raw.accountID || ''),
    unreadCount: Number(raw.unreadCount || 0),
    lastActivity: raw.lastActivity || null,
    isMuted: Boolean(raw.isMuted),
    isArchived: Boolean(raw.isArchived),
    isPinned: Boolean(raw.isPinned),
    type: raw.type || 'single',
    previewText: previewText(raw.preview),
    previewIsSender: Boolean(raw.preview?.isSender),
    previewSenderName: raw.preview?.senderName || '',
  }
}

/**
 * Stream Beeper's websocket so notifications are queued as messages arrive
 * instead of waiting for the next widget refresh.
 */
export function createMessageMonitor({ client, onMessage, onStatus, log = () => {} }) {
  let socket = null
  let closed = false
  let retryMs = 5_000
  const chatCache = new Map()

  async function chatInfo(chatId) {
    const cached = chatCache.get(chatId)
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.chat
    try {
      const chat = await client.getChat(chatId)
      chatCache.set(chatId, { chat, at: Date.now() })
      return chat
    } catch (error) {
      log(`chat lookup failed for ${chatId}: ${error.message}`)
      return null
    }
  }

  async function handleEvent(payload) {
    if (payload?.type !== 'message.upserted') return
    const message = payload.data
    if (!message || !message.id || !message.chatID) return
    if (message.isSender) return
    const chat = await chatInfo(message.chatID)
    if (!chat || chat.isMuted || chat.isArchived) return
    onMessage({
      id: String(message.id),
      chatId: chat.id,
      chatTitle: chat.title,
      senderName: message.senderName || '',
      text: previewText({
        text: message.text,
        type: message.type,
        isSender: false,
        attachments: message.attachments,
      }),
      ts: Date.parse(message.timestamp) || Date.now(),
    })
  }

  function connect() {
    if (closed) return
    const url = `${client.baseUrl.replace(/^http/, 'ws')}/v1/ws?access_token=${encodeURIComponent(client.token || '')}`
    try {
      socket = new WebSocket(url)
    } catch (error) {
      log(`websocket failed: ${error.message}`)
      scheduleReconnect()
      return
    }
    socket.addEventListener('open', () => {
      retryMs = 5_000
      onStatus?.('connected')
      log('beeper websocket connected')
    })
    socket.addEventListener('message', (event) => {
      try {
        void handleEvent(JSON.parse(String(event.data)))
      } catch (error) {
        log(`ignored websocket frame: ${error.message}`)
      }
    })
    socket.addEventListener('close', () => {
      onStatus?.('disconnected')
      scheduleReconnect()
    })
    socket.addEventListener('error', () => {
      onStatus?.('error')
    })
  }

  function scheduleReconnect() {
    if (closed) return
    const wait = retryMs
    retryMs = Math.min(retryMs * 2, 60_000)
    setTimeout(connect, wait)
  }

  connect()
  return {
    close() {
      closed = true
      try {
        socket?.close()
      } catch {
        /* ignore */
      }
    },
  }
}
