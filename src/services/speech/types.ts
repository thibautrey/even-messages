/**
 * Shared speech-to-text contracts.
 *
 * The local engine and the legacy remote provider both implement this
 * interface so the glasses UI does not need to know where inference runs.
 */

export type SpeechEngine = 'local' | 'remote'
export type SpeechLanguage = 'fr' | 'en' | 'auto'

export type SpeechEnginePhase =
  | 'preparing'
  | 'downloading'
  | 'loading'
  | 'ready'

export interface SpeechEngineProgress {
  phase: SpeechEnginePhase
  /** 0..1 */
  progress: number
  file?: string
  loadedBytes?: number
  totalBytes?: number
  message?: string
}

export interface SpeechTranscriptionOptions {
  language?: SpeechLanguage | string
  signal?: AbortSignal
}

export interface SpeechInitializeOptions {
  signal?: AbortSignal
}

export interface SpeechTranscriber {
  initialize(
    onProgress?: (progress: SpeechEngineProgress) => void,
    options?: SpeechInitializeOptions,
  ): Promise<void>

  transcribe(
    pcm: Uint8Array,
    options?: SpeechTranscriptionOptions,
  ): Promise<string>

  dispose(): Promise<void>
}

export interface SpeechModelFile {
  path: string
  bytes: number
  sha256: string
}

export interface SpeechModelInfo {
  id: string
  revision: string
  label: string
  dtype: 'q8'
  files: readonly SpeechModelFile[]
  totalBytes: number
}

export interface SpeechEngineRuntimeInfo {
  backend: 'wasm'
  threads: number
  simd: boolean
  webgpuAvailable: boolean
  sharedArrayBuffer: boolean
  crossOriginIsolated: boolean
  hardwareConcurrency: number | null
  wasmAssetFetchMs: number | null
}

export interface SpeechEngineStats {
  workerBootMs: number | null
  modelDownloadMs: number | null
  modelLoadMs: number | null
  firstTranscriptionMs: number | null
  lastTranscriptionMs: number | null
  lastAudioSeconds: number | null
  lastRealTimeFactor: number | null
  runtime: SpeechEngineRuntimeInfo | null
  cacheHit: boolean | null
  cacheBytes: number | null
  blockedExternalRequests: number
}

/** Cache and download telemetry that survives worker restarts. */
export interface SpeechStatHistory {
  modelDownloadMs: number | null
  cacheHit: boolean | null
  cacheBytes: number | null
}

export interface SpeechSettings {
  engine: SpeechEngine
  language: SpeechLanguage
  maxRecordingSeconds: number
  remote: {
    baseUrl: string
    token: string
    model: string
  } | null
}
