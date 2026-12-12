#!/usr/bin/env node
/**
 * Message Lens widget server.
 *
 * Even Hub Widgets cannot read Beeper from the phone: the Even Realities App
 * fetches `data.endpoint` and `notify.endpoint` itself, over HTTPS, while the
 * Plugin WebView is closed. This server therefore runs next to Beeper Desktop,
 * reads the local API, and answers the two endpoints declared by
 * public/widget/manifest.json.
 *
 *   GET  /widget?pair=CODE   → { headline, card, expanded }
 *   POST /notify             → { notification: { available, id, title, description } }
 *   GET  /health             → liveness for tailscale/external checks
 *
 * Run:  BEEPER_TOKEN=... WIDGET_PAIR_CODE=... npm run widget
 */

import http from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { loadConfig, loadState, saveState, flushState } from './lib/config.mjs'
import { createBeeperClient, createMessageMonitor } from './lib/beeper.mjs'
import { buildDigest } from './lib/digest.mjs'
import {
  createStore,
  recordEvent,
  acknowledge,
  nextNotification,
  toNotification,
  markDelivered,
} from './lib/notifications.mjs'

const MAX_BODY_BYTES = 64 * 1024
const PAIR_REFUSED = {
  headline: 'Widget code refused',
  card: 'Open Message Lens > Settings > Widget and paste the widget code',
  expanded:
    'Open Message Lens > Settings > Widget and paste the widget code from the computer running the widget server.',
}

function log(message) {
  console.log(`[widget ${new Date().toISOString()}] ${message}`)
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-EvenHub-Recipient-Id',
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export function createWidgetServer({
  config,
  beeper,
  store,
  now = () => Date.now(),
}) {
  let beeperStatus = 'unknown'
  let lastWidgetError = ''

  async function widgetPayload(pair) {
    if (!config.pairCode) {
      return {
        headline: 'Widget server not paired',
        card: 'Set WIDGET_PAIR_CODE on the computer',
        expanded:
          'The widget server is running without a pair code. Set WIDGET_PAIR_CODE and restart it.',
      }
    }
    if (!safeEqual(pair || '', config.pairCode)) {
      return PAIR_REFUSED
    }
    try {
      const chats = await beeper.listChats()
      beeperStatus = 'ok'
      lastWidgetError = ''
      return buildDigest({ chats, now: now() })
    } catch (error) {
      beeperStatus = 'error'
      lastWidgetError = error.message
      log(`widget data failed: ${error.message}`)
      return {
        headline: 'Cannot reach Beeper',
        card: 'Check that Beeper Desktop is running',
        expanded:
          'Message Lens could not read Beeper Desktop. Check that it is open and that the API token is valid.',
      }
    }
  }

  async function handleNotify(req) {
    const recipientId = String(req.headers['x-evenhub-recipient-id'] || 'unbound')
    let payload = {}
    try {
      const raw = await readBody(req)
      payload = raw ? JSON.parse(raw) : {}
    } catch (error) {
      log(`notify body rejected: ${error.message}`)
      return { status: 400, body: { error: 'invalid JSON body' } }
    }

    const received = Array.isArray(payload?.receivedIds)
      ? payload.receivedIds.slice(0, 64)
      : []
    if (received.length) {
      acknowledge(store, recipientId, received, now())
    }

    const event = nextNotification(store, recipientId, now())
    if (!event) {
      saveState(config.stateFile, store)
      return { status: 200, body: { available: false } }
    }
    markDelivered(store, recipientId, event, now())
    saveState(config.stateFile, store)
    log(
      `notification → ${recipientId.slice(0, 8)}… ${event.chatTitle}: ${event.text.slice(0, 40)}`,
    )
    return { status: 200, body: { notification: toNotification(event) } }
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-EvenHub-Recipient-Id',
        'Access-Control-Max-Age': '600',
      })
      res.end()
      return
    }

    try {
      if (url.pathname === '/widget' && req.method === 'GET') {
        sendJson(res, 200, await widgetPayload(url.searchParams.get('pair')))
        return
      }

      if (url.pathname === '/notify' && req.method === 'POST') {
        const result = await handleNotify(req)
        sendJson(res, result.status, result.body)
        return
      }

      if (url.pathname === '/health' && req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          beeper: beeperStatus,
          beeperError: lastWidgetError || undefined,
          pairConfigured: Boolean(config.pairCode),
          queuedEvents: store.events.length,
          recipients: Object.keys(store.recipients).length,
          startedAt: new Date(store.startedAt).toISOString(),
        })
        return
      }

      if (url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(
          [
            'Message Lens widget server',
            '',
            'GET  /widget?pair=<widget code>   widget summary for the glasses',
            'POST /notify                      notification poll',
            'GET  /health                      status',
            '',
            'Serve this privately with: tailscale serve --bg --https=443 http://127.0.0.1:' +
              config.port,
          ].join('\n'),
        )
        return
      }

      sendJson(res, 404, { error: 'not found' })
    } catch (error) {
      log(`unhandled error: ${error.stack || error.message}`)
      sendJson(res, 500, { error: 'internal error' })
    }
  })
}

async function main() {
  const config = loadConfig()
  if (!config.beeperToken) {
    console.error(
      '[widget] BEEPER_TOKEN is missing. Create a token in Beeper Desktop → Settings → Integrations.',
    )
    process.exit(1)
  }
  if (!config.pairCode) {
    console.error(
      '[widget] WIDGET_PAIR_CODE is missing. Set it to any secret word; paste the same value in Message Lens → Settings → Widget.',
    )
    process.exit(1)
  }

  const beeper = createBeeperClient({
    baseUrl: config.beeperBaseUrl,
    token: config.beeperToken,
  })
  const store = loadState(config.stateFile, { log })
  const server = createWidgetServer({ config, beeper, store })

  const monitor = createMessageMonitor({
    client: beeper,
    log,
    onStatus: (status) => log(`beeper websocket ${status}`),
    onMessage: (event) => {
      if (recordEvent(store, event)) {
        saveState(config.stateFile, store)
        log(`queued ${event.chatTitle}: ${event.text.slice(0, 40)}`)
      }
    },
  })

  server.listen(config.port, config.host, () => {
    log(`listening on http://${config.host}:${config.port}`)
    log(`beeper at ${config.beeperBaseUrl}`)
    if (config.widgetUrl) log(`widget manifest should point at ${config.widgetUrl}`)
  })

  const shutdown = () => {
    log('shutting down')
    monitor.close()
    flushState(config.stateFile)
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 2_000).unref()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(`[widget] fatal: ${error.stack || error.message}`)
    process.exit(1)
  })
}
