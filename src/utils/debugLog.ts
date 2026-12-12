/**
 * Shared in-app log bus.
 *
 * Both the glasses renderer and the web UI live in the same WebView, so a
 * single bus can show them side by side. Logs are classified into two scopes
 * so the debug console can offer one tab for the glasses app and one for the
 * web UI.
 */

export type DebugScope = 'glasses' | 'web'
export type DebugLevel = 'debug' | 'info' | 'warn' | 'error'
export type DebugSource = 'console' | 'app' | 'network' | 'exception'

export interface DebugEntry {
  id: number
  at: number
  scope: DebugScope
  level: DebugLevel
  source: DebugSource
  message: string
  details?: string
}

const MAX_ENTRIES_PER_SCOPE = 400
const entries: Record<DebugScope, DebugEntry[]> = {
  glasses: [],
  web: [],
}

let nextId = 1
const listeners = new Set<(entry: DebugEntry) => void>()

const GLASSES_PREFIX = /\[(GlassesUI|PageSender|EvenHub|Bridge|GlassBridge|Glasses)\]/i

export function classifyScope(message: string, explicit?: DebugScope): DebugScope {
  if (explicit) return explicit
  return GLASSES_PREFIX.test(message) ? 'glasses' : 'web'
}

export function pushDebugLog(
  scope: DebugScope,
  level: DebugLevel,
  message: string,
  details?: unknown,
  source: DebugSource = 'app',
): DebugEntry {
  const entry: DebugEntry = {
    id: nextId++,
    at: Date.now(),
    scope,
    level,
    source,
    message,
    details: formatDetails(details),
  }
  shipToDevServer(entry)
  const bucket = entries[scope]
  bucket.push(entry)
  if (bucket.length > MAX_ENTRIES_PER_SCOPE) {
    bucket.splice(0, bucket.length - MAX_ENTRIES_PER_SCOPE)
  }
  for (const listener of listeners) {
    try {
      listener(entry)
    } catch {
      // A broken listener must never break logging.
    }
  }
  return entry
}

/** Convenience helper: glasses logs plus an explicit level. */
export function glassesLog(
  level: DebugLevel,
  message: string,
  details?: unknown,
): DebugEntry {
  return pushDebugLog('glasses', level, message, details)
}

/**
 * Dev only: mirror the entry to the Vite dev server so logs from the glasses
 * WebView (on the phone) can be read on the machine running the build.
 */
function shipToDevServer(entry: DebugEntry): void {
  if (typeof window === 'undefined') return
  // import.meta.env.DEV is true only for the Vite dev server: a packaged build
  // never phones home.
  if (!import.meta.env.DEV) return
  let url: string
  try {
    url = new URL('/__debug/log', window.location.href).toString()
  } catch {
    return
  }
  const body = JSON.stringify(entry)
  try {
    if (navigator.sendBeacon?.(url, new Blob([body], { type: 'application/json' }))) {
      return
    }
  } catch {
    // Fall back to fetch below.
  }
  try {
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {})
  } catch {
    // Logging must never break the app.
  }
}

export function getDebugLogs(scope: DebugScope): DebugEntry[] {
  return entries[scope].slice()
}

export function getDebugLogCounts(): Record<DebugScope, number> {
  return { glasses: entries.glasses.length, web: entries.web.length }
}

export function clearDebugLogs(scope?: DebugScope): void {
  if (scope) {
    entries[scope].length = 0
  } else {
    entries.glasses.length = 0
    entries.web.length = 0
  }
  for (const listener of listeners) {
    try {
      listener(null as unknown as DebugEntry)
    } catch {
      // Ignore listener failures.
    }
  }
}

export function subscribeDebugLogs(
  listener: (entry: DebugEntry) => void,
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function formatDetails(details: unknown): string | undefined {
  if (details === undefined || details === null) return undefined
  if (typeof details === 'string') return details
  if (details instanceof Error) return details.stack || details.message
  if (typeof details === 'object') {
    try {
      return JSON.stringify(details, (_key, value) => {
        if (value instanceof Error) return value.stack || value.message
        if (typeof value === 'bigint') return String(value)
        return value
      })
    } catch {
      return String(details)
    }
  }
  return String(details)
}

function formatConsoleArgs(args: unknown[]): string {
  return args
    .map((value) => {
      if (typeof value === 'string') return value
      return formatDetails(value) ?? String(value)
    })
    .join(' ')
}

const captureWindow = globalThis as {
  __evenMessagesDebugCapture__?: boolean
}

/**
 * Wraps console and global error handlers once per page. Log lines coming
 * from the glasses renderer are labelled with their own bracket prefix
 * (`[GlassesUI]`, `[PageSender]`, ...), which drives the scope split.
 */
export function installDebugLogCapture(): void {
  if (captureWindow.__evenMessagesDebugCapture__) return
  captureWindow.__evenMessagesDebugCapture__ = true

  const wrap =
    (
      level: DebugLevel,
      original: (...args: unknown[]) => void,
    ) =>
    (...args: unknown[]) => {
      try {
        const message = formatConsoleArgs(args)
        pushDebugLog(classifyScope(message), level, message, undefined, 'console')
      } catch {
        // Never let logging break the app.
      }
      original(...args)
    }

  console.log = wrap('debug', console.log.bind(console))
  console.info = wrap('info', console.info.bind(console))
  console.debug = wrap('debug', console.debug.bind(console))
  console.warn = wrap('warn', console.warn.bind(console))
  console.error = wrap('error', console.error.bind(console))

  if (typeof window !== 'undefined') {
    window.addEventListener('error', (event) => {
      const message = event.message || 'Uncaught error'
      const details = event.error instanceof Error ? event.error.stack : undefined
      pushDebugLog(
        classifyScope(message),
        'error',
        message,
        details,
        'exception',
      )
    })
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason
      const message =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : 'Unhandled promise rejection'
      const details = reason instanceof Error ? reason.stack : reason
      pushDebugLog(
        classifyScope(message),
        'error',
        message,
        details,
        'exception',
      )
    })
  }
}

export interface RapidTapDetectorOptions {
  count?: number
  windowMs?: number
}

/**
 * Returns a detector that reports `true` when `count` taps happened within
 * `windowMs`. Each call is one tap.
 */
export function createRapidTapDetector({
  count = 5,
  windowMs = 2500,
}: RapidTapDetectorOptions = {}): (now?: number) => boolean {
  let taps: number[] = []
  return (now = Date.now()) => {
    taps.push(now)
    taps = taps.filter((at) => now - at <= windowMs)
    if (taps.length >= count) {
      taps = []
      return true
    }
    return false
  }
}

export function formatDebugLogLine(entry: DebugEntry): string {
  const time = new Date(entry.at).toISOString().slice(11, 23)
  const level = entry.level.toUpperCase().padEnd(5)
  const details = entry.details ? `\n${entry.details}` : ''
  return `${time} ${level} [${entry.scope}] ${entry.message}${details}`
}
