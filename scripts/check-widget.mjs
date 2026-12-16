#!/usr/bin/env node
/**
 * Validate the Widget files against the Even Hub limits before packaging.
 *
 * The Portal rejects a Widget declaration silently in some paths (an installed
 * package can simply never appear), so these checks catch the expensive
 * mistakes locally: container counts, canvas overflow, the 32-byte initial text
 * budget, binding names and the two minimum intervals.
 *
 * Run: npm run widget:check
 */

import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const WIDGET_DIR = resolve(ROOT, 'public/widget')

export const LIMITS = {
  card: { width: 352, height: 288 },
  expanded: { width: 576, height: 288 },
  maxTextContainers: 8,
  maxImageContainers: 4,
  maxImageSide: 100,
  minImageSide: 20,
  initialTextBytes: 32,
  refreshedTextBytes: 512,
  minIntervalSeconds: 60,
}

const bytes = (text) => Buffer.byteLength(String(text ?? ''), 'utf8')

function isAbsoluteUrl(value) {
  try {
    const url = new URL(String(value))
    return Boolean(url.hostname) && /^https?:$/.test(url.protocol)
  } catch {
    return false
  }
}

function readPngSize(buffer) {
  if (buffer.length < 24 || buffer.toString('ascii', 1, 4) !== 'PNG') return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

export function validateWidget({ manifest, layout, iconSize, files = [] }) {
  const issues = []
  const warn = []
  const names = { card: new Set(), expanded: new Set() }

  for (const view of ['card', 'expanded']) {
    const spec = layout?.[view]
    if (!spec) {
      issues.push(`layout.${view} is missing (both views are required)`)
      continue
    }
    const texts = Array.isArray(spec.textObject) ? spec.textObject : []
    const images = Array.isArray(spec.imageObject) ? spec.imageObject : []
    if (!texts.length && !images.length) {
      issues.push(`layout.${view} has no containers`)
    }
    if (Number(spec.containerTotalNum) !== texts.length + images.length) {
      issues.push(
        `layout.${view}.containerTotalNum=${spec.containerTotalNum} but there are ${texts.length + images.length} containers`,
      )
    }
    if (texts.length > LIMITS.maxTextContainers) {
      issues.push(`layout.${view} has ${texts.length} text containers (max ${LIMITS.maxTextContainers})`)
    }
    if (images.length > LIMITS.maxImageContainers) {
      issues.push(`layout.${view} has ${images.length} image containers (max ${LIMITS.maxImageContainers})`)
    }

    const ids = new Set()
    for (const container of [...texts, ...images]) {
      const label = `${view}.${container.containerName || container.containerID}`
      if (ids.has(container.containerID)) {
        issues.push(`${label}: duplicate containerID ${container.containerID}`)
      }
      ids.add(container.containerID)
      if (names[view].has(container.containerName)) {
        issues.push(`${label}: duplicate containerName`)
      }
      names[view].add(container.containerName)

      const { width, height } = LIMITS[view]
      const x = Number(container.xPosition)
      const y = Number(container.yPosition)
      const w = Number(container.width)
      const h = Number(container.height)
      if (![x, y, w, h].every(Number.isFinite)) {
        issues.push(`${label}: x/y/width/height must be numbers`)
        continue
      }
      if (x < 0 || y < 0 || w < 1 || h < 1) {
        issues.push(`${label}: negative or empty geometry`)
      }
      if (x + w > width || y + h > height) {
        issues.push(
          `${label}: ${w}x${h} at ${x},${y} overflows the ${width}x${height} canvas`,
        )
      }
      if (texts.includes(container) && bytes(container.content) > LIMITS.initialTextBytes) {
        issues.push(
          `${label}: initial content is ${bytes(container.content)} bytes (max ${LIMITS.initialTextBytes})`,
        )
      }
      if (images.includes(container)) {
        for (const side of [w, h]) {
          if (side > LIMITS.maxImageSide || side < LIMITS.minImageSide) {
            issues.push(
              `${label}: image side ${side}px must be ${LIMITS.minImageSide}-${LIMITS.maxImageSide}px`,
            )
          }
        }
      }
    }
  }

  // ── manifest ───────────────────────────────────────────────────────
  if (!manifest?.layout) {
    issues.push('manifest.layout is missing')
  } else if (/[\\/]|\.\./.test(String(manifest.layout))) {
    issues.push('manifest.layout must be a bare filename inside widget/')
  } else if (!files.includes(String(manifest.layout))) {
    warn.push(`manifest.layout points at ${manifest.layout}, absent from widget/`)
  }

  if (manifest?.icon) {
    if (/[\\/]|\.\./.test(String(manifest.icon))) {
      issues.push('manifest.icon must be a bare filename inside widget/')
    } else if (!files.includes(String(manifest.icon))) {
      issues.push(`manifest.icon ${manifest.icon} is missing from widget/`)
    } else if (iconSize && (iconSize.width !== 24 || iconSize.height !== 24)) {
      issues.push(`manifest.icon must be 24x24, got ${iconSize.width}x${iconSize.height}`)
    } else if (!iconSize) {
      warn.push('manifest.icon is not a readable PNG')
    }
  } else {
    warn.push('manifest.icon is not declared: no Dashboard status icon')
  }

  const interval = Number(manifest?.data?.interval)
  if (!Number.isInteger(interval) || interval < LIMITS.minIntervalSeconds) {
    issues.push(`data.interval must be an integer >= ${LIMITS.minIntervalSeconds} (got ${manifest?.data?.interval})`)
  }
  if (!isAbsoluteUrl(manifest?.data?.endpoint)) {
    issues.push(`data.endpoint must be an absolute URL (got ${manifest?.data?.endpoint})`)
  }
  if (manifest?.data?.request?.url && manifest.data.request.url !== manifest.data.endpoint) {
    warn.push('data.request.url differs from data.endpoint (older Portal validators may reject it)')
  }

  const configKeys = new Set(Object.keys(manifest?.config || {}))
  for (const [key, spec] of Object.entries(manifest?.config || {})) {
    const source = spec?.source || {}
    if (source.localStorage) {
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(source.localStorage)) {
        issues.push(`config.${key}.source.localStorage is not a valid storage key`)
      }
    } else if (!Array.isArray(source.values) && source.value === undefined) {
      warn.push(`config.${key} has no source: the App cannot fill it`)
    }
    const sample = manifest?.defaultData?.config?.[key]
    const sampleMissing = sample === undefined || sample === null || sample === ''
    if (spec?.required && sampleMissing) {
      issues.push(
        `defaultData.config.${key} must be a non-empty representative value for required config.${key}`,
      )
    }
    if (sample !== undefined && sample !== null) {
      const expectedType = spec?.type
      const actualType = Array.isArray(sample) ? 'array' : typeof sample
      if (expectedType && actualType !== expectedType) {
        issues.push(
          `defaultData.config.${key} is ${actualType}, expected ${expectedType} for config.${key}`,
        )
      }
      if (Array.isArray(spec?.enum) && !spec.enum.includes(sample)) {
        issues.push(
          `defaultData.config.${key} is not one of config.${key}.enum`,
        )
      }
    }
  }

  const query = manifest?.data?.request?.query || {}
  for (const [name, spec] of Object.entries(query)) {
    const from = String(spec?.from || '')
    if (!from.startsWith('config.')) {
      issues.push(`data.request.query.${name} must map config.<key>`)
      continue
    }
    if (!configKeys.has(from.slice('config.'.length))) {
      issues.push(`data.request.query.${name} references unknown config key ${from}`)
    }
  }

  const responseMap = manifest?.data?.responseMap || {}
  const bindings = manifest?.bindings || {}
  if (!Object.keys(bindings).length) issues.push('manifest.bindings is empty')
  for (const [containerName, binding] of Object.entries(bindings)) {
    if (!names.card.has(containerName) && !names.expanded.has(containerName)) {
      issues.push(`binding "${containerName}" does not match any container name`)
    }
    const from = String(binding?.from || '')
    const key = from.replace(/^data\./, '')
    if (!from.startsWith('data.')) {
      issues.push(`binding "${containerName}" must use data.<key> (got ${from})`)
    } else if (!(key in responseMap)) {
      issues.push(`binding "${containerName}" reads ${from} but responseMap has no "${key}"`)
    }
  }

  for (const [key, value] of Object.entries(manifest?.defaultData?.response || {})) {
    if (bytes(value) > LIMITS.initialTextBytes) {
      issues.push(
        `defaultData.response.${key} is ${bytes(value)} bytes (max ${LIMITS.initialTextBytes} for initial content)`,
      )
    }
  }

  if (manifest?.notify) {
    const notifyInterval = Number(manifest.notify.interval)
    if (!Number.isInteger(notifyInterval) || notifyInterval < LIMITS.minIntervalSeconds) {
      issues.push(
        `notify.interval must be an integer >= ${LIMITS.minIntervalSeconds} (got ${manifest.notify.interval})`,
      )
    }
    if (!isAbsoluteUrl(manifest.notify.endpoint)) {
      issues.push(`notify.endpoint must be an absolute URL (got ${manifest.notify.endpoint})`)
    }
    if (manifest.notify.endpoint === manifest?.data?.endpoint) {
      warn.push('notify.endpoint equals data.endpoint: they must not overlap for GET data requests')
    }
  } else {
    warn.push('notify is not declared: the app cannot send notifications')
  }

  return { issues, warnings: warn }
}

function main() {
  const manifestPath = resolve(WIDGET_DIR, 'manifest.json')
  const layoutPath = resolve(WIDGET_DIR, 'layout.json')
  if (!existsSync(manifestPath)) {
    console.error(`[widget:check] ${manifestPath} is missing — run npm run widget:manifest`)
    process.exit(1)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const layout = JSON.parse(readFileSync(layoutPath, 'utf8'))
  const iconPath = manifest.icon ? resolve(WIDGET_DIR, manifest.icon) : null
  const iconSize = iconPath && existsSync(iconPath) ? readPngSize(readFileSync(iconPath)) : null
  const files = ['manifest.json', 'layout.json', manifest.icon].filter(Boolean)

  const { issues, warnings } = validateWidget({ manifest, layout, iconSize, files })

  for (const warning of warnings) console.warn(`  ! ${warning}`)
  if (issues.length) {
    for (const issue of issues) console.error(`  x ${issue}`)
    console.error(`[widget:check] ${issues.length} problem(s) found`)
    process.exit(1)
  }
  console.log('[widget:check] widget files are valid')
}

if (import.meta.url === `file://${process.argv[1]}`) main()
