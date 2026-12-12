/**
 * App Configuration
 * 
 * Manages configuration including API settings.
 * Uses Even SDK storage when available, with localStorage fallback for development.
 */

import { waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { SpeechSettings } from './speech/types'

export type SpeechEngineSetting = 'local' | 'remote'
export type SpeechLanguageSetting = 'fr' | 'en' | 'auto'

export interface AppConfig {
  apiBaseUrl?: string
  apiToken?: string
  speechEngine?: SpeechEngineSetting
  speechLanguage?: SpeechLanguageSetting
  speechMaxRecordingSeconds?: number
  speechApiBaseUrl?: string
  speechApiToken?: string
  speechApiModel?: string
  widgetPairCode?: string
  lastOpened?: {
    accountId: string | null
    chatId: string | null
    view: 'chats' | 'messages'
  }
  disclaimerAcknowledged?: number
}

const CONFIG_KEY = 'even-messages-config'
/**
 * Storage key the Widget manifest reads through config.pair.source.localStorage.
 * It lives outside CONFIG_KEY because the Even Realities App resolves it on its
 * own, without running this WebView.
 */
export const WIDGET_PAIR_STORAGE_KEY = 'lensWidgetPair'

// Bridge instance for storage
let bridgeInstance: EvenAppBridge | null = null

async function getBridge(): Promise<EvenAppBridge | null> {
  if (bridgeInstance) {
    console.log('[Config] Using cached bridge instance')
    return bridgeInstance
  }
  try {
    console.log('[Config] Waiting for Even App Bridge...')
    bridgeInstance = await waitForEvenAppBridge()
    console.log('[Config] Even App Bridge obtained:', typeof bridgeInstance)
    
    // Verify bridge has required methods
    if (bridgeInstance) {
      const hasGetLocalStorage = typeof bridgeInstance.getLocalStorage === 'function'
      const hasSetLocalStorage = typeof bridgeInstance.setLocalStorage === 'function'
      console.log('[Config] Bridge capabilities - getLocalStorage:', hasGetLocalStorage, 'setLocalStorage:', hasSetLocalStorage)
      
      if (!hasGetLocalStorage || !hasSetLocalStorage) {
        console.warn('[Config] Bridge missing storage methods')
      }
    }
    
    return bridgeInstance
  } catch (e) {
    console.warn('[Config] Failed to get Even bridge:', e)
    return null
  }
}

/**
 * Get current configuration from Even SDK storage (with localStorage fallback)
 */
export async function getConfig(): Promise<AppConfig> {
  console.log('[Config] Getting config...')
  try {
    const bridge = await getBridge()
    if (bridge) {
      console.log('[Config] Bridge available, reading from Even SDK storage with key:', CONFIG_KEY)
      try {
        const stored = await bridge.getLocalStorage(CONFIG_KEY)
        console.log('[Config] Raw stored data from Even SDK:', stored === null ? 'null' : stored === undefined ? 'undefined' : typeof stored)
        if (stored) {
          const parsed = JSON.parse(stored)
          console.log('[Config] Parsed config from Even SDK keys:', Object.keys(parsed))
          return parsed
        }
      } catch (storageError) {
        console.error('[Config] Error calling getLocalStorage:', storageError)
      }
    } else {
      console.log('[Config] Bridge not available, will try localStorage fallback')
    }
  } catch (e) {
    console.warn('[Config] Failed to get config from Even SDK:', e)
  }
  
  // Fallback to localStorage for development
  try {
    console.log('[Config] Trying localStorage fallback...')
    const stored = localStorage.getItem(CONFIG_KEY)
    console.log('[Config] Raw stored data from localStorage:', stored ? 'found' : 'not found')
    if (stored) {
      const parsed = JSON.parse(stored)
      console.log('[Config] Parsed config from localStorage:', Object.keys(parsed))
      return parsed
    }
  } catch (e) {
    console.error('[Config] Failed to parse localStorage config:', e)
  }
  
  console.log('[Config] No config found, returning empty object')
  return {}
}

/**
 * Get config synchronously (localStorage only - for non-async contexts)
 */
export function getConfigSync(): AppConfig {
  try {
    const stored = localStorage.getItem(CONFIG_KEY)
    if (stored) {
      return JSON.parse(stored)
    }
  } catch (e) {
    console.error('[Config] Failed to parse localStorage config:', e)
  }
  return {}
}

/**
 * Save configuration to Even SDK storage (with localStorage fallback)
 */
export async function saveConfig(config: AppConfig): Promise<void> {
  const data = JSON.stringify(config)
  console.log('[Config] Saving config with keys:', Object.keys(config))
  console.log('[Config] Config data length:', data.length, 'bytes')
  
  try {
    const bridge = await getBridge()
    if (bridge) {
      console.log('[Config] Bridge available, saving to Even SDK storage with key:', CONFIG_KEY)
      try {
        await bridge.setLocalStorage(CONFIG_KEY, data)
        console.log('[Config] Successfully saved to Even SDK storage')
        
        // Verify the save worked by immediately reading back
        const verify = await bridge.getLocalStorage(CONFIG_KEY)
        console.log('[Config] Verification readback:', verify ? 'data found' : 'no data', 'length:', verify?.length)
        return
      } catch (storageError) {
        console.error('[Config] Error calling setLocalStorage:', storageError)
      }
    } else {
      console.log('[Config] Bridge not available, will use localStorage fallback')
    }
  } catch (e) {
    console.warn('[Config] Failed to save to Even SDK, using fallback:', e)
  }
  
  // Fallback to localStorage
  localStorage.setItem(CONFIG_KEY, data)
  console.log('[Config] Saved to localStorage (fallback)')
}

/**
 * Update API configuration (base URL and token)
 */
export async function updateApiConfig(baseUrl: string, token: string): Promise<void> {
  const config = await getConfig()
  config.apiBaseUrl = baseUrl
  config.apiToken = token
  await saveConfig(config)
}

/**
 * Get API configuration
 */
export async function getApiConfig(): Promise<{ baseUrl: string; token: string } | null> {
  const config = await getConfig()
  if (config.apiBaseUrl && config.apiToken) {
    return { baseUrl: config.apiBaseUrl, token: config.apiToken }
  }
  return null
}

/**
 * Get API config synchronously (localStorage only)
 */
export function getApiConfigSync(): { baseUrl: string; token: string } | null {
  const config = getConfigSync()
  if (config.apiBaseUrl && config.apiToken) {
    return { baseUrl: config.apiBaseUrl, token: config.apiToken }
  }
  return null
}

/**
 * Clear API configuration
 */
export async function clearApiConfig(): Promise<void> {
  const config = await getConfig()
  delete config.apiBaseUrl
  delete config.apiToken
  await saveConfig(config)
}

export interface SpeechApiConfig {
  baseUrl: string
  token: string
  model: string
}

export async function updateSpeechApiConfig(
  baseUrl: string,
  token: string,
  model: string,
): Promise<void> {
  const config = await getConfig()
  config.speechApiBaseUrl = baseUrl
  config.speechApiToken = token
  config.speechApiModel = model
  await saveConfig(config)
}

export async function getSpeechApiConfig(): Promise<SpeechApiConfig | null> {
  const config = await getConfig()
  if (config.speechApiBaseUrl && config.speechApiToken) {
    return {
      baseUrl: config.speechApiBaseUrl,
      token: config.speechApiToken,
      model: config.speechApiModel || '',
    }
  }
  return null
}

export function getSpeechApiConfigSync(): SpeechApiConfig | null {
  const config = getConfigSync()
  if (config.speechApiBaseUrl && config.speechApiToken) {
    return {
      baseUrl: config.speechApiBaseUrl,
      token: config.speechApiToken,
      model: config.speechApiModel || '',
    }
  }
  return null
}

export async function clearSpeechApiConfig(): Promise<void> {
  const config = await getConfig()
  delete config.speechApiBaseUrl
  delete config.speechApiToken
  delete config.speechApiModel
  await saveConfig(config)
}

const DEFAULT_MAX_RECORDING_SECONDS = 45
const MIN_MAX_RECORDING_SECONDS = 5
const MAX_MAX_RECORDING_SECONDS = 120

function normalizeMaxRecordingSeconds(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_MAX_RECORDING_SECONDS
  return Math.min(
    MAX_MAX_RECORDING_SECONDS,
    Math.max(MIN_MAX_RECORDING_SECONDS, Math.round(numeric)),
  )
}

/**
 * Resolve the effective speech settings.
 *
 * New installations default to on-device transcription. A configuration that
 * already holds a complete remote provider is migrated to `remote` unless the
 * user has explicitly chosen an engine, so existing setups keep working.
 */
export function resolveSpeechSettings(config: AppConfig): SpeechSettings {
  const remoteConfigured = Boolean(
    config.speechApiBaseUrl && config.speechApiToken && config.speechApiModel,
  )
  const engine: SpeechEngineSetting =
    config.speechEngine === 'local' || config.speechEngine === 'remote'
      ? config.speechEngine
      : remoteConfigured
        ? 'remote'
        : 'local'
  const language: SpeechLanguageSetting =
    config.speechLanguage === 'en' ||
    config.speechLanguage === 'auto' ||
    config.speechLanguage === 'fr'
      ? config.speechLanguage
      : 'fr'

  return {
    engine,
    language,
    maxRecordingSeconds: normalizeMaxRecordingSeconds(
      config.speechMaxRecordingSeconds,
    ),
    remote: remoteConfigured
      ? {
          baseUrl: config.speechApiBaseUrl || '',
          token: config.speechApiToken || '',
          model: config.speechApiModel || '',
        }
      : null,
  }
}

export async function getSpeechSettings(): Promise<SpeechSettings> {
  return resolveSpeechSettings(await getConfig())
}

export function getSpeechSettingsSync(): SpeechSettings {
  return resolveSpeechSettings(getConfigSync())
}

export async function updateSpeechSettings(
  patch: Partial<SpeechSettings>,
): Promise<SpeechSettings> {
  const config = await getConfig()
  if (patch.engine === 'local' || patch.engine === 'remote') {
    config.speechEngine = patch.engine
  }
  if (
    patch.language === 'fr' ||
    patch.language === 'en' ||
    patch.language === 'auto'
  ) {
    config.speechLanguage = patch.language
  }
  if (typeof patch.maxRecordingSeconds === 'number') {
    config.speechMaxRecordingSeconds = normalizeMaxRecordingSeconds(
      patch.maxRecordingSeconds,
    )
  }
  if (patch.remote) {
    config.speechApiBaseUrl = patch.remote.baseUrl.trim()
    config.speechApiToken = patch.remote.token.trim()
    config.speechApiModel = patch.remote.model.trim()
  }
  await saveConfig(config)
  return resolveSpeechSettings(config)
}

// ── Widget (Dashboard card + notifications) ─────────────────────────────
//
// The Widget manifest reads the pair code straight out of Even App storage
// (`config.pair.source.localStorage = lensWidgetPair`), so saving it here must
// write that exact key and verify it, not just update the app config blob.

export interface WidgetManifestInfo {
  endpoint: string | null
  notifyEndpoint: string | null
  /** True when the package was built without WIDGET_BASE_URL. */
  isPlaceholder: boolean
}

/** Read the pair code the Widget itself will use. */
export async function getWidgetPairCode(): Promise<string> {
  try {
    const bridge = await getBridge()
    if (bridge) {
      const stored = await bridge.getLocalStorage(WIDGET_PAIR_STORAGE_KEY)
      if (stored) return stored
    }
  } catch (e) {
    console.warn('[Config] Failed to read widget pair code from Even SDK:', e)
  }
  try {
    const fallback = localStorage.getItem(WIDGET_PAIR_STORAGE_KEY)
    if (fallback) return fallback
  } catch {
    /* ignore */
  }
  return (await getConfig()).widgetPairCode || ''
}

/**
 * Save the pair code for the Dashboard Widget.
 * Throws when Even App storage refuses the write, so the settings page can tell
 * the user instead of silently keeping a Widget that cannot fetch.
 */
export async function saveWidgetPairCode(code: string): Promise<void> {
  const value = code.trim()
  const config = await getConfig()
  config.widgetPairCode = value
  await saveConfig(config)

  try {
    const bridge = await getBridge()
    if (bridge) {
      const saved = await bridge.setLocalStorage(WIDGET_PAIR_STORAGE_KEY, value)
      if (!saved) {
        throw new Error('Even App storage refused the widget code')
      }
      return
    }
  } catch (e) {
    console.warn('[Config] Failed to save widget pair code to Even SDK:', e)
    throw e
  }
  localStorage.setItem(WIDGET_PAIR_STORAGE_KEY, value)
}

/**
 * Read the endpoints the packaged Widget will call. The manifest ships inside
 * the app bundle, so this always reflects the build actually installed.
 */
export async function getWidgetManifestInfo(): Promise<WidgetManifestInfo> {
  try {
    const url = new URL('widget/manifest.json', window.location.href)
    const response = await fetch(url.toString(), { cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const manifest = await response.json()
    const endpoint: string | null = manifest?.data?.endpoint || null
    return {
      endpoint,
      notifyEndpoint: manifest?.notify?.endpoint || null,
      isPlaceholder: Boolean(endpoint && /\.invalid(\/|:|$)/.test(endpoint)),
    }
  } catch (e) {
    console.warn('[Config] Widget manifest unavailable:', e)
    return { endpoint: null, notifyEndpoint: null, isPlaceholder: false }
  }
}

/**
 * Ask the widget server for a summary with this pair code.
 * The server answers cross-origin, so this also proves the phone can reach it.
 */
export async function probeWidgetServer(
  endpoint: string,
  pairCode: string,
  timeoutMs = 8000,
): Promise<{ headline: string; card: string; expanded: string }> {
  const url = new URL(endpoint)
  url.searchParams.set('pair', pairCode)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url.toString(), {
      signal: controller.signal,
      cache: 'no-store',
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const body = await response.json()
    return {
      headline: String(body.headline || ''),
      card: String(body.card || ''),
      expanded: String(body.expanded || ''),
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Save the last opened conversation state
 */
export async function saveLastOpenedState(state: { accountId: string | null; chatId: string | null; view: 'chats' | 'messages' }): Promise<void> {
  const config = await getConfig()
  config.lastOpened = state
  await saveConfig(config)
}

/**
 * Get the last opened conversation state
 */
export async function getLastOpenedState(): Promise<{ accountId: string | null; chatId: string | null; view: 'chats' | 'messages' } | null> {
  const config = await getConfig()
  return config.lastOpened || null
}

/**
 * Clear the last opened conversation state
 */
export async function clearLastOpenedState(): Promise<void> {
  const config = await getConfig()
  delete config.lastOpened
  await saveConfig(config)
}

/**
 * Get the number of times the disclaimer has been acknowledged
 * Returns 0 if never acknowledged
 */
export async function getDisclaimerAcknowledgedCount(): Promise<number> {
  const config = await getConfig()
  return config.disclaimerAcknowledged || 0
}

/**
 * Increment the disclaimer acknowledgment count
 */
export async function acknowledgeDisclaimer(): Promise<void> {
  const config = await getConfig()
  config.disclaimerAcknowledged = (config.disclaimerAcknowledged || 0) + 1
  await saveConfig(config)
}

// Legacy compatibility - these sync functions are used in DevModeUI for display only
// The actual storage now uses async Even SDK methods
export function getBeeperConfig(): { baseUrl: string; token: string } | null {
  return getApiConfigSync()
}

export const getStoredToken = (): string | null => getApiConfigSync()?.token || null

export async function storeToken(token: string): Promise<void> {
  const config = await getConfig()
  config.apiToken = token
  await saveConfig(config)
}

export function clearBeeperConfig(): void {
  // Keep legacy sync behavior for development fallback reads.
  try {
    const stored = localStorage.getItem(CONFIG_KEY)
    if (!stored) return

    const config = JSON.parse(stored)
    delete config.apiBaseUrl
    delete config.apiToken
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config))
  } catch (e) {
    console.error('[Config] Failed to clear config:', e)
  }
}

export async function clearToken(): Promise<void> {
  const config = await getConfig()
  delete config.apiToken
  await saveConfig(config)
}

export async function updateBeeperConfig(baseUrl: string, token: string): Promise<void> {
  await updateApiConfig(baseUrl, token)
}
