import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { Plugin } from 'vite'

export interface DevLogEntry {
  at?: number
  scope?: string
  level?: string
  message?: unknown
  details?: unknown
}

interface ViteServerLike {
  middlewares: {
    use: (path: string, handler: (req: any, res: any) => void) => void
  }
}

export const DEV_LOG_PATH = 'data/dev-console.log'

/**
 * Dev-only sink for the in-app debug console.
 *
 * The glasses WebView runs on the phone, so its logs are otherwise unreadable
 * from the development machine. This plugin exposes `POST /__debug/log` on the
 * Vite dev server and appends one JSON line per entry, which the terminal can
 * follow with `tail -f data/dev-console.log`.
 */
export function devLogPlugin({ file = DEV_LOG_PATH }: { file?: string } = {}): Plugin {
  const target = resolve(process.cwd(), file)
  return {
    name: 'message-lens-dev-log',
    apply: 'serve' as const,
    configureServer(server: ViteServerLike) {
      // Screenshot sink for the glasses preview: POST a PNG blob and it lands
      // in data/shots/<name>.png on the machine running the dev server.
      server.middlewares.use('/__debug/shot', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end('POST only')
          return
        }
        const name = new URL(req.url ?? '', 'http://localhost').searchParams.get('name') ?? 'shot'
        const safe = name.replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'shot'
        const chunks: Buffer[] = []
        let size = 0
        req.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > 8_000_000) req.destroy()
          chunks.push(chunk)
        })
        req.on('end', () => {
          const target = resolve(process.cwd(), 'data/shots', `${safe}.png`)
          try {
            mkdirSync(dirname(target), { recursive: true })
            writeFileSync(target, Buffer.concat(chunks))
            res.setHeader('Access-Control-Allow-Origin', '*')
            res.statusCode = 204
            res.end()
          } catch (error) {
            res.statusCode = 500
            res.end(String(error))
          }
        })
      })

      server.middlewares.use('/__debug/log', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end('POST only')
          return
        }
        console.log(`[dev-log] POST ${req.url}`)
        let body = ''
        req.on('data', (chunk: Buffer) => {
          body += chunk
          if (body.length > 64_000) req.destroy()
        })
        req.on('end', () => {
          try {
            appendLog(target, JSON.parse(body) as DevLogEntry)
            res.setHeader('Access-Control-Allow-Origin', '*')
            res.statusCode = 204
            res.end()
          } catch (error) {
            res.statusCode = 400
            res.end(String(error))
          }
        })
      })
    },
  }
}

/** Append one entry, trimming oversized detail payloads. */
export function appendLog(file: string, entry: DevLogEntry) {
  mkdirSync(dirname(file), { recursive: true })
  const line = JSON.stringify({
    at: entry.at ?? Date.now(),
    scope: entry.scope ?? 'glasses',
    level: entry.level ?? 'debug',
    message: String(entry.message ?? '').slice(0, 2000),
    details: entry.details ? String(entry.details).slice(0, 2000) : undefined,
  })
  appendFileSync(file, `${line}\n`)
}