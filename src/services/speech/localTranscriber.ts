import {
  detectSpeechCapabilities,
  resolveRuntimeInfo,
  type SpeechCapabilities,
} from './capabilities.ts'
import {
  assertSpeechModelCached,
  downloadSpeechModel,
  type ModelCacheStatus,
} from './modelCache.ts'
import { SPEECH_MODEL } from './modelManifest.ts'
import { SpeechError, mapSpeechError } from './errors.ts'
import { SpeechWorkerClient } from './workerClient.ts'
import type {
  SpeechEngineProgress,
  SpeechInitializeOptions,
  SpeechStatHistory,
  SpeechTranscriber,
  SpeechTranscriptionOptions,
} from './types.ts'

export class LocalSpeechTranscriber implements SpeechTranscriber {
  private capabilities: SpeechCapabilities
  private client: SpeechWorkerClient | null = null
  private initializePromise: Promise<void> | null = null
  private progressHandler: ((progress: SpeechEngineProgress) => void) | null =
    null
  private cacheStatus: ModelCacheStatus | null = null
  private disposed = false
  private stats: SpeechStatHistory = {
    modelDownloadMs: null,
    cacheHit: null,
    cacheBytes: null,
  }

  constructor(capabilities = detectSpeechCapabilities()) {
    this.capabilities = capabilities
  }

  getCapabilities(): SpeechCapabilities {
    return this.capabilities
  }

  getStats() {
    const worker = this.client?.getStats()
    return {
      workerBootMs: worker?.workerBootMs ?? null,
      modelDownloadMs: this.stats.modelDownloadMs,
      modelLoadMs: worker?.modelLoadMs ?? null,
      firstTranscriptionMs: worker?.firstComputeMs ?? null,
      lastTranscriptionMs: worker?.lastComputeMs ?? null,
      lastAudioSeconds: worker?.lastAudioSeconds ?? null,
      lastRealTimeFactor: worker?.lastRealTimeFactor ?? null,
      runtime: worker?.runtime ?? resolveRuntimeInfo(this.capabilities),
      cacheHit: this.stats.cacheHit,
      cacheBytes: this.stats.cacheBytes,
      blockedExternalRequests: worker?.blockedExternalRequests ?? 0,
    }
  }

  getCacheStatus(): ModelCacheStatus | null {
    return this.cacheStatus
  }

  async initialize(
    onProgress?: (progress: SpeechEngineProgress) => void,
    options?: SpeechInitializeOptions,
  ): Promise<void> {
    if (this.disposed) {
      throw new SpeechError('cancelled', 'Speech engine was disposed')
    }
    this.progressHandler = onProgress ?? null

    if (!this.initializePromise) {
      this.initializePromise = this.doInitialize(options?.signal).catch(
        (error: unknown) => {
          this.initializePromise = null
          throw error
        },
      )
    }
    return this.initializePromise
  }

  private report(progress: SpeechEngineProgress): void {
    this.progressHandler?.(progress)
  }

  private async doInitialize(signal?: AbortSignal): Promise<void> {
    if (!this.capabilities.webAssembly) {
      throw new SpeechError(
        'model-load',
        'WebAssembly is not available in this WebView',
      )
    }
    if (!this.capabilities.moduleWorker) {
      throw new SpeechError(
        'worker',
        'Module Web Workers are not available in this WebView',
      )
    }

    this.report({ phase: 'preparing', progress: 0 })
    const cached = await assertSpeechModelCached().catch(() => null)
    this.cacheStatus = cached

    if (!cached) {
      this.report({
        phase: 'downloading',
        progress: 0,
        message: SPEECH_MODEL.label,
      })
      const startedAt = performance.now()
      this.cacheStatus = await downloadSpeechModel((progress) => {
        this.progressHandler?.(progress)
      }, signal)
      this.stats.modelDownloadMs = Math.round(performance.now() - startedAt)
      this.stats.cacheHit = false
      this.stats.cacheBytes = this.cacheStatus.cachedBytes
    } else {
      this.stats.cacheHit = true
      this.stats.cacheBytes = cached.cachedBytes
    }

    if (signal?.aborted) {
      throw new SpeechError('aborted', 'Speech engine initialization cancelled')
    }

    this.report({ phase: 'loading', progress: 0 })
    const runtime = resolveRuntimeInfo(this.capabilities)

    this.client ??= new SpeechWorkerClient(
      () =>
        new Worker(new URL('../../workers/speechWorker.ts', import.meta.url), {
          type: 'module',
          name: 'message-lens-speech',
        }),
    )

    await this.client.initialize(runtime.threads, (progress) => {
      this.report({
        phase: 'loading',
        progress: progress.progress,
        message: progress.message,
      })
    })
  }

  async transcribe(
    pcm: Uint8Array,
    options?: SpeechTranscriptionOptions,
  ): Promise<string> {
    let result
    try {
      if (!this.client) {
        await this.initialize(this.progressHandler ?? undefined)
      }
      if (!this.client) {
        throw new SpeechError('worker', 'Speech worker is not available')
      }
      result = await this.client.transcribe(
        pcm,
        resolveRuntimeInfo(this.capabilities).threads,
        options,
      )
    } catch (error) {
      throw mapSpeechError(error, 'model-load')
    }
    return result.text
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.initializePromise = null
    this.client?.dispose()
    this.client = null
  }
}

let singleton: LocalSpeechTranscriber | null = null

export function getLocalSpeechTranscriber(): LocalSpeechTranscriber {
  singleton ??= new LocalSpeechTranscriber()
  return singleton
}

/** Test hook: release the shared engine without affecting unrelated code. */
export async function resetLocalSpeechTranscriber(): Promise<void> {
  if (singleton) {
    await singleton.dispose()
    singleton = null
  }
}
