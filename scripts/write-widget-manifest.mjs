#!/usr/bin/env node
/**
 * Generate public/widget/manifest.json for one deployment.
 *
 * The Even Realities App fetches the widget endpoints itself, so the host must
 * be written into the packaged manifest. WIDGET_BASE_URL (env, .env or
 * .env.local) is that host, e.g. https://lens-host.tailnet-xxxx.ts.net
 *
 * Run automatically by `npm run dev` / `npm run build`; run it by hand after
 * moving the widget server to a new address.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TARGET = resolve(ROOT, 'public/widget/manifest.json')

function readEnvFile(path) {
  try {
    const values = {}
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      let value = trimmed.slice(eq + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      values[trimmed.slice(0, eq).trim()] = value
    }
    return values
  } catch {
    return {}
  }
}

export function widgetBaseUrl(env = process.env) {
  const fileEnv = {
    ...readEnvFile(resolve(ROOT, '.env')),
    ...readEnvFile(resolve(ROOT, '.env.local')),
  }
  const raw = env.WIDGET_BASE_URL ?? fileEnv.WIDGET_BASE_URL ?? ''
  if (!raw) return ''
  return raw.trim().replace(/\/+$/, '')
}

export function buildManifest(baseUrl) {
  const base = baseUrl || 'https://message-lens.invalid'
  return {
    layout: 'layout.json',
    icon: 'icon.png',
    config: {
      pair: {
        type: 'string',
        source: { localStorage: 'lensWidgetPair' },
        required: true,
      },
    },
    interval: { seconds: 300 },
    data: {
      interval: 300,
      endpoint: `${base}/widget`,
      request: {
        method: 'GET',
        url: `${base}/widget`,
        query: { pair: { from: 'config.pair' } },
      },
      responseMap: {
        headline: '$.headline',
        card: '$.card',
        expanded: '$.expanded',
      },
    },
    defaultData: {
      // Even App rejects a required setting whose defaultData example is empty
      // ("violates config constraints"). This sample is replaced by the saved
      // localStorage value (lensWidgetPair) at runtime.
      config: { pair: 'example-pair-code' },
      response: {
        headline: 'Message Lens',
        card: 'Pair the widget in Settings',
        expanded: 'Pair it in Settings > Widget',
      },
    },
    bindings: {
      headline: { from: 'data.headline' },
      cardBody: { from: 'data.card' },
      expandedBody: { from: 'data.expanded' },
    },
    notify: {
      interval: 60,
      endpoint: `${base}/notify`,
    },
  }
}

function main() {
  const base = widgetBaseUrl()
  if (base && !/^https?:\/\//.test(base)) {
    console.error(`[widget] WIDGET_BASE_URL must start with http(s)://: ${base}`)
    process.exit(1)
  }
  if (base && base.startsWith('http://')) {
    console.warn(
      '[widget] WIDGET_BASE_URL uses http:// — fine for a Private build on your own network, but the store requires HTTPS.',
    )
  }
  const manifest = buildManifest(base)
  mkdirSync(dirname(TARGET), { recursive: true })
  writeFileSync(TARGET, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(
    base
      ? `[widget] manifest written for ${base}`
      : `[widget] WIDGET_BASE_URL is unset — manifest uses a placeholder host. Set it before packaging.`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) main()
