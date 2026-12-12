/**
 * Message Lens widget server — pure text formatting helpers.
 *
 * Converts normalized Beeper chats into the two text blocks a Widget view can
 * display. Everything here is dependency-free and synchronous so the same
 * strings can be unit tested without HTTP or a real Beeper instance.
 *
 * Display facts that drive the limits below (Even Hub docs, 2026-12):
 *   - Widget text is fixed at 20px with a 28px line pitch.
 *   - Card canvas 352x288, Expanded canvas 576x288.
 *   - Refreshed container content is capped at 512 UTF-8 bytes.
 *   - The G2 glyph pitch is ~9.7px, so card rows fit ~32 ASCII columns and
 *     expanded rows ~50.
 */

export const CARD_COLUMNS = 32
export const EXPANDED_COLUMNS = 50
/** Width of the tag+name column in the expanded view, so previews line up. */
export const EXPANDED_NAME_COLUMN = 18
export const CARD_ROWS = 6
export const EXPANDED_ROWS = 6
/** Refreshed container budget from the Widget manifest limits. */
export const MAX_CONTAINER_BYTES = 512

const PLATFORM_TAGS = [
  ['whatsapp', 'WA'],
  ['signal', 'SI'],
  ['telegram', 'TG'],
  ['discord', 'DC'],
  ['slack', 'SL'],
  ['instagram', 'IG'],
  ['facebook', 'FB'],
  ['messenger', 'MS'],
  ['imessage', 'IM'],
  ['sms', 'SM'],
  ['matrix', 'MX'],
  ['beeper', 'BP'],
  ['googlechat', 'GC'],
  ['linkedin', 'LI'],
  ['twitter', 'TW'],
  ['x', 'X'],
  ['email', 'EM'],
]

/** Two-letter platform tag, matching the glasses inbox. */
export function platformTag(accountId) {
  const id = String(accountId || '').toLowerCase()
  if (!id) return '--'
  for (const [needle, tag] of PLATFORM_TAGS) {
    if (id.includes(needle)) return tag
  }
  const letters = id.replace(/[^a-z]/g, '')
  return (letters.slice(0, 2) || '--').toUpperCase()
}

/** Compact relative age used on the widget rows (now, 2m, 3h, 4d, 2w). */
export function formatRelativeTime(iso, now = Date.now()) {
  const timestamp = Date.parse(String(iso || ''))
  if (!Number.isFinite(timestamp)) return ''
  const minutes = Math.max(0, Math.round((now - timestamp) / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d`
  return `${Math.round(days / 7)}w`
}

/** Cut a string to `max` characters, marking the cut with a tilde. */
export function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (max <= 0) return ''
  if (value.length <= max) return value
  if (max < 2) return value.slice(0, max)
  return `${value.slice(0, max - 1)}~`
}

/**
 * One widget row: `WA Blandine        2m 2`.
 * Long names are clipped instead of pushing the right column off the canvas.
 * When a preview is shown (expanded view) the name column is padded so the
 * previews line up under each other.
 */
export function composeRow({
  tag,
  name,
  time,
  count = 0,
  preview = '',
  columns,
  nameColumn = 0,
}) {
  const right = [time, count > 1 ? String(count) : ''].filter(Boolean).join(' ')
  const leftFull = `${tag} ${name}`.trim()
  const usePreview = Boolean(preview) && columns - right.length - 10 >= 6
  const left = usePreview && nameColumn
    ? clip(leftFull, nameColumn).padEnd(nameColumn, ' ')
    : leftFull

  let gap = columns - left.length - right.length
  if (gap < 2) {
    const clipped = clip(leftFull, Math.max(1, columns - right.length - 1))
    return `${clipped}${' '.repeat(Math.max(1, columns - clipped.length - right.length))}${right}`
  }
  if (usePreview) {
    const room = columns - left.length - right.length - 3
    if (room >= 6) {
      const shown = clip(preview, room)
      const pad = Math.max(1, columns - left.length - 2 - shown.length - right.length)
      return `${left}  ${shown}${' '.repeat(pad)}${right}`
    }
  }
  return `${left}${' '.repeat(gap)}${right}`
}

function isUnreadChat(chat) {
  return (
    !chat.isArchived &&
    !chat.isMuted &&
    Number(chat.unreadCount || 0) > 0
  )
}

function byRecency(a, b) {
  const at = Date.parse(a.lastActivity || '') || 0
  const bt = Date.parse(b.lastActivity || '') || 0
  return bt - at
}

/**
 * Build the headline and both view bodies.
 *
 * Unread, unmuted chats come first by recency; read chats fill the remaining
 * rows so the Widget never looks empty while the inbox is clear.
 */
export function buildDigest({
  chats = [],
  now = Date.now(),
  cardRows = CARD_ROWS,
  expandedRows = EXPANDED_ROWS,
  cardColumns = CARD_COLUMNS,
  expandedColumns = EXPANDED_COLUMNS,
} = {}) {
  const visible = chats.filter((chat) => chat && chat.id && !chat.isArchived)
  const unread = visible.filter(isUnreadChat).sort(byRecency)
  const rest = visible.filter((chat) => !isUnreadChat(chat)).sort(byRecency)
  const ordered = [...unread, ...rest]

  const unreadTotal = unread.reduce(
    (sum, chat) => sum + Number(chat.unreadCount || 0),
    0,
  )

  const headline = unread.length
    ? `${unreadTotal} unread in ${unread.length} chat${unread.length > 1 ? 's' : ''}`
    : visible.length
      ? 'Inbox clear'
      : 'No chats yet'

  const row = (chat, columns, withPreview) =>
    composeRow({
      tag: platformTag(chat.accountId),
      name: chat.title || 'Unknown',
      time: formatRelativeTime(chat.lastActivity, now),
      count: Number(chat.unreadCount || 0),
      preview: withPreview ? chat.previewText || '' : '',
      columns,
      nameColumn: withPreview ? EXPANDED_NAME_COLUMN : 0,
    })

  const card = ordered
    .slice(0, cardRows)
    .map((chat) => row(chat, cardColumns, false))
    .join('\n')
  const expanded = ordered
    .slice(0, expandedRows)
    .map((chat) => row(chat, expandedColumns, true))
    .join('\n')

  return {
    headline: clip(headline, 28),
    card: clampBytes(card || 'Nothing to show', MAX_CONTAINER_BYTES),
    expanded: clampBytes(
      expanded || 'Message Lens has no conversations to summarise',
      MAX_CONTAINER_BYTES,
    ),
    unreadTotal,
    unreadChats: unread.length,
  }
}

/** Keep a text block inside the manifest byte budget without splitting a glyph. */
export function clampBytes(text, maxBytes) {
  const value = String(text ?? '')
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value
  let out = ''
  for (const char of value) {
    if (Buffer.byteLength(out + char, 'utf8') > maxBytes) break
    out += char
  }
  return out
}
