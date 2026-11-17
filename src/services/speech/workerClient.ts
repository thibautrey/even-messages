import { SpeechError, isAbortError } from './errors.ts'
import type {
  SpeechEngineRuntimeInfo,
  SpeechLanguage,
  SpeechTranscriptionOptions,
} from './types.ts'

/** Structural subset of `Worker` used by the client (fakeable in tests). */
export interface SpeechWorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void
  terminate(): void
  onmessage: ((event: MessageEvent) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  onmessageerror: ((event: MessageEvent) => void) | null
}

export type SpeechWorkerFactory = () => SpeechWorkerLike

export type SpeechWorkerEvent =
  | { type: 'ready'; loadMs: number; runtime?: SpeechEngineRuntimeInfo }
  | { type: 'progress'; phase: string; progress: number; message?: string }
  | {
      type: 'result'
      id: number
      text: string
      computeMs: number
      audioSeconds: number
      realTimeFactor: number
      cancelled: boolean
      blockedExternalRequests?: number
    }
  | { type: 'error'; id?: number; code: string; message: string }

export interface SpeechWorkerClientStats {
  workerBootMs: number | null
  modelLoadMs: number | null
  runtime: SpeechEngineRuntimeInfo | null
  lastComputeMs: number | null
  lastAudioSeconds: number | null
  lastRealTimeFactor: number | null
  firstComputeMs: number | null
  blockedExternalRequests: number
}

export interface SpeechWorkerProgress {
  phase: 'preparing' | 'loading'
  progress: number
  message?: string
}

export interface SpeechWorkerResult {
  text: string
  computeMs: number
  audioSeconds: number
  realTimeFactor: number
  blockedExternalRequests: number
}

interface PendingTranscription {
  resolve: (result: SpeechWorkerResult) => void
  reject: (error: unknown) => void
  detach?: () => void
}

let nextRequestId = 1

/**
 * Owns one inference worker: boot, request correlation, cancellation and
 * telemetry. Keeping this separate from cache/download logic makes the
 * concurrency rules testable without a WebView.
 */
export class SpeechWorkerClient {
  private readonly factory: SpeechWorkerFactory
  private worker: SpeechWorkerLike | null = null
  private initializePromise: Promise<void> | null = null
  private pending = new Map<number, PendingTranscription>()
  private stats: SpeechWorkerClientStats = {
    workerBootMs: null,
    modelLoadMs: null,
    runtime: null,
    lastComputeMs: null,
    lastAudioSeconds: null,
    lastRealTimeFactor: null,
    firstComputeMs: null,
    blockedExternalRequests: 0,
  }

  constructor(factory: SpeechWorkerFactory) {
    this.factory = factory
  }

  getStats(): SpeechWorkerClientStats {
    return { ...this.stats, runtime: this.stats.runtime }
  }

  initialize(
    threads: number,
    onProgress?: (progress: SpeechWorkerProgress) => void,
  ): Promise<void> {
    if (!this.initializePromise) {
      this.initializePromise = this.doInitialize(threads, onProgress).catch(
        (error: unknown) => {
          this.initializePromise = null
          throw error
        },
      )
    }
    return this.initializePromise
  }

  private doInitialize(
    threads: number,
    onProgress?: (progress: SpeechWorkerProgress) => void,
  ): Promise<void> {
    const startedAt = performance.now()
    const worker = this.factory()
    this.worker = worker

    return new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: unknown) => {
        if (settled) return
        settled = true
        if (error) {
          worker.terminate()
          if (this.worker === worker) this.worker = null
          reject(error)
        } else {
          resolve()
        }
      }

      worker.onerror = (event) => {
        finish(
          new SpeechError(
            'worker',
            event.message || 'Speech worker crashed',
            event,
          ),
        )
      }
      worker.onmessageerror = () => {
        finish(new SpeechError('worker', 'Speech worker message failed'))
      }
      worker.onmessage = (event: MessageEvent<SpeechWorkerEvent>) => {
        const data = event.data
        switch (data.type) {
          case 'ready':
            this.stats.workerBootMs = Math.round(
              performance.now() - startedAt,
            )
            this.stats.modelLoadMs = data.loadMs
            if (data.runtime) {
              this.stats.runtime = data.runtime
            }
            finish()
            break
          case 'progress':
            onProgress?.({
              phase: data.phase === 'loading' ? 'loading' : 'preparing',
              progress: data.progress,
              message: data.message,
            })
            break
          case 'result': {
            const pending = this.pending.get(data.id)
            if (!pending) return
            this.pending.delete(data.id)
            pending.detach?.()
            if (data.cancelled) {
              pending.reject(
                new SpeechError('aborted', 'Transcription cancelled'),
              )
              return
            }
            this.stats.lastComputeMs = data.computeMs
            this.stats.lastAudioSeconds = data.audioSeconds
            this.stats.lastRealTimeFactor = data.realTimeFactor
            this.stats.firstComputeMs ??= data.computeMs
            this.stats.blockedExternalRequests =
              data.blockedExternalRequests ?? 0
            pending.resolve({
              text: data.text,
              computeMs: data.computeMs,
              audioSeconds: data.audioSeconds,
              realTimeFactor: data.realTimeFactor,
              blockedExternalRequests: data.blockedExternalRequests ?? 0,
            })
            break
          }
          case 'error': {
            const error = new SpeechError(
              (data.code as SpeechError['code']) || 'model-load',
              data.message,
            )
            if (typeof data.id === 'number') {
              const pending = this.pending.get(data.id)
              if (pending) {
                this.pending.delete(data.id)
                pending.detach?.()
                pending.reject(error)
                return
              }
            }
            finish(error)
            break
          }
        }
      }

      worker.postMessage({ type: 'init', threads })
    })
  }

  async transcribe(
    pcm: Uint8Array,
    threads: number,
    options?: SpeechTranscriptionOptions,
  ): Promise<SpeechWorkerResult> {
    if (pcm.length < 2) {
      throw new SpeechError('empty-audio', 'No audio was captured')
    }
    if (options?.signal?.aborted) {
      throw new SpeechError('aborted', 'Transcription cancelled')
    }
    await this.initialize(threads)
    const worker = this.worker
    if (!worker) {
      throw new SpeechError('worker', 'Speech worker is not available')
    }

    const id = nextRequestId
    nextRequestId += 1
    // Transfer only buffers this call exclusively owns.
    const ownsBuffer =
      pcm.byteOffset === 0 && pcm.byteLength === pcm.buffer.byteLength
    const payload = ownsBuffer ? pcm : pcm.slice()

    return new Promise<SpeechWorkerResult>((resolve, reject) => {
      const pending: PendingTranscription = { resolve, reject }
      if (options?.signal) {
        const signal = options.signal
        const onAbort = () => {
          if (!this.pending.has(id)) return
          this.pending.delete(id)
          worker.postMessage({ type: 'cancel', id })
          reject(new SpeechError('aborted', 'Transcription cancelled'))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        pending.detach = () => signal.removeEventListener('abort', onAbort)
      }
      this.pending.set(id, pending)
      worker.postMessage(
        {
          type: 'transcribe',
          id,
          pcm: payload,
          language: (options?.language as SpeechLanguage) ?? 'fr',
        },
        [payload.buffer],
      )
    }).catch((error: unknown) => {
      if (isAbortError(error)) {
        throw new SpeechError('aborted', 'Transcription cancelled', error)
      }
      throw error
    })
  }

  dispose(): void {
    const worker = this.worker
    this.worker = null
    this.initializePromise = null
    for (const [id, pending] of this.pending) {
      pending.detach?.()
      pending.reject(new SpeechError('cancelled', 'Speech engine was disposed'))
      this.pending.delete(id)
    }
    if (worker) {
      try {
        worker.postMessage({ type: 'dispose' })
      } catch {
        // Ignore: the worker may already be gone.
      }
      worker.terminate()
    }
  }
}
