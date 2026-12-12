/**
 * Message Lens widget server — configuration and persisted state.
 *
 * Secrets stay in the environment (or a local .env file); the pair code is the
 * only value the phone sends, and it only unlocks read access to the summaries.
 */

import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = resolve(HERE, '..', '..')

/** Tiny .env reader: KEY=value, # comments, optional quotes. */
export function readEnvFile(path) {
  try {
    const text = readFileSync(path, 'utf8')
    const values = {}
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const key = trimmed.slice(0, eq).trim()
      let value = trimmed.slice(eq + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      values[key] = value
    }
    return values
  } catch {
    return {}
  }
}

export function loadConfig(env = process.env) {
  const fileEnv = {
    ...readEnvFile(resolve(REPO_ROOT, '.env')),
    ...readEnvFile(resolve(REPO_ROOT, '.env.local')),
  }
  const pick = (key) => env[key] ?? fileEnv[key]
  const port = Number(pick('WIDGET_PORT') || pick('PORT') || 8787)
  return {
    port: Number.isFinite(port) ? port : 8787,
    host: pick('WIDGET_HOST') || '0.0.0.0',
    beeperBaseUrl: pick('BEEPER_BASE_URL') || 'http://localhost:23373',
    beeperToken: pick('BEEPER_TOKEN') || '',
    pairCode: pick('WIDGET_PAIR_CODE') || '',
    stateFile: resolve(
      REPO_ROOT,
      pick('WIDGET_STATE_FILE') || 'data/widget-state.json',
    ),
    widgetUrl: pick('WIDGET_BASE_URL') || '',
  }
}

/** Read the persisted queue state, starting fresh when absent or corrupt. */
export function loadState(path, { log = () => {} } = {}) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.events)) {
      parsed.recipients ||= {}
      return parsed
    }
  } catch {
    /* first run */
  }
  return { startedAt: Date.now(), events: [], recipients: {} }
}

let saveTimer = null
let pendingState = null

/** Debounced atomic write so a crash never leaves a half-written JSON file. */
export function saveState(path, state, { delay = 400 } = {}) {
  pendingState = state
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    const snapshot = pendingState
    if (!snapshot) return
    try {
      mkdirSync(dirname(path), { recursive: true })
      const tmp = `${path}.tmp`
      writeFileSync(tmp, JSON.stringify(snapshot))
      renameSync(tmp, path)
    } catch (error) {
      console.error(`[widget] state save failed: ${error.message}`)
    }
  }, delay)
  saveTimer.unref?.()
}

export function flushState(path) {
  if (!pendingState) return
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(pendingState))
  } catch (error) {
    console.error(`[widget] state flush failed: ${error.message}`)
  }
}
