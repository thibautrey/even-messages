/// <reference lib="webworker" />
/**
 * On-device Whisper Tiny inference worker.
 *
 * Runs Transformers.js + ONNX Runtime Web entirely in a module worker so the
 * WebView UI stays responsive. Model files are read from IndexedDB through a
 * virtual origin handled by the fetch shim below; any other off-origin request
 * is refused before it can reach the network.
 */

import {
  InterruptableStoppingCriteria,
  pipeline,
  env,
  type AutomaticSpeechRecognitionPipeline,
} from '@huggingface/transformers'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import ortFactoryUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import { pcm16ToFloat32 } from '../services/speech/audio.ts'
import { readCachedModelFile } from '../services/speech/modelCache.ts'
import {
  SPEECH_MODEL_ID,
  SPEECH_MODEL_ORIGIN,
  speechModelPathFromUrl,
} from '../services/speech/modelManifest.ts'
import type {
  SpeechEngineRuntimeInfo,
  SpeechLanguage,
} from '../services/speech/types.ts'

type WorkerRequest =
  | { type: 'init'; threads: number }
  | {
      type: 'transcribe'
      id: number
      pcm: Uint8Array
      language: SpeechLanguage
    }
  | { type: 'cancel'; id: number }
  | { type: 'dispose' }

type WorkerResponse =
  | { type: 'ready'; loadMs: number; runtime: SpeechEngineRuntimeInfo }
  | { type: 'progress'; phase: string; progress: number; message?: string }
  | {
      type: 'result'
      id: number
      text: string
      computeMs: number
      audioSeconds: number
      realTimeFactor: number
      cancelled: boolean
      blockedExternalRequests: number
    }
  | { type: 'error'; id?: number; code: string; message: string }

const scope = self as unknown as DedicatedWorkerGlobalScope
const nativeFetch = globalThis.fetch.bind(globalThis)

// Fail closed: model files come from IndexedDB through a virtual origin, and
// the only other allowed requests are the bundled same-origin WASM assets.
let blockedExternalRequests = 0

function requestedUrl(input: RequestInfo | URL): URL {
  return new URL(
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
    scope.location.href,
  )
}

async function serveStoredModelFile(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  if (init?.method && init.method.toUpperCase() !== 'GET') {
    return new Response(null, { status: 405, statusText: 'Method Not Allowed' })
  }
  const url = requestedUrl(input)
  const path = speechModelPathFromUrl(url)
  if (!path) {
    return new Response(null, { status: 404, statusText: 'Not Found' })
  }
  const bytes = await readCachedModelFile(path)
  if (!bytes) {
    // Missing storage is a hard failure: the caller must re-download rather
    // than silently reaching the network.
    return new Response(null, { status: 404, statusText: 'Model missing' })
  }
  // IDB already hands us a fresh ArrayBuffer; passing it avoids a 30 MB copy.
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-length': String(bytes.byteLength),
      'content-type': 'application/octet-stream',
    },
  })
}

env.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = requestedUrl(input)
  if (url.origin === SPEECH_MODEL_ORIGIN) {
    return serveStoredModelFile(input, init)
  }
  if (url.origin !== scope.location.origin) {
    // Transformers.js probes optional metadata with Range requests. Answering
    // 404 keeps those probes harmless while guaranteeing that no audio or
    // model byte can be fetched from the network after initialization.
    blockedExternalRequests += 1
    return Promise.resolve(
      new Response(null, { status: 404, statusText: 'Blocked' }),
    )
  }
  return nativeFetch(input, init)
}) as typeof fetch

// Model bytes are served by the fetch shim from IndexedDB. Transformers.js
// resolves them through its "remote" path, but the host is a virtual origin
// handled locally: no request can reach the network.
env.allowRemoteModels = true
env.allowLocalModels = false
env.useBrowserCache = false
env.useWasmCache = true
env.remoteHost = SPEECH_MODEL_ORIGIN
env.remotePathTemplate = '/models/{model}/'

const runtimeEnvironment = env.backends.onnx
const wasmRuntime = runtimeEnvironment.wasm ?? ({} as NonNullable<typeof runtimeEnvironment.wasm>)
if (!runtimeEnvironment.wasm) {
  (runtimeEnvironment as { wasm?: typeof wasmRuntime }).wasm = wasmRuntime
}
wasmRuntime.wasmPaths = {
  wasm: ortWasmUrl,
  mjs: ortFactoryUrl,
}
wasmRuntime.proxy = false

let transcriber: AutomaticSpeechRecognitionPipeline | null = null
let activeInterrupt: InterruptableStoppingCriteria | null = null
let activeRequestId: number | null = null
let runtimeInfo: SpeechEngineRuntimeInfo | null = null

const SILENCE_RMS_THRESHOLD = 0.0035

// Minimal valid module containing one v128 instruction, used to detect SIMD
// inside the worker without importing the main-thread capability helpers.
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1,
  8, 0, 65, 0, 253, 15, 253, 98, 11,
])

function post(message: WorkerResponse, transfer: Transferable[] = []): void {
  scope.postMessage(message, transfer)
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  const stride = Math.max(1, Math.floor(samples.length / 32000))
  let counted = 0
  for (let index = 0; index < samples.length; index += stride) {
    const value = samples[index]
    sum += value * value
    counted += 1
  }
  return counted > 0 ? Math.sqrt(sum / counted) : 0
}

async function initialize(threads: number): Promise<void> {
  if (transcriber && runtimeInfo) {
    post({ type: 'ready', loadMs: 0, runtime: runtimeInfo })
    return
  }

  wasmRuntime.numThreads = Math.max(1, Math.floor(threads))
  runtimeInfo = {
    backend: 'wasm',
    threads: wasmRuntime.numThreads ?? 1,
    simd: WebAssembly.validate(SIMD_PROBE),
    webgpuAvailable: false,
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    crossOriginIsolated: Boolean(scope.crossOriginIsolated),
    hardwareConcurrency:
      typeof navigator !== 'undefined' &&
      typeof navigator.hardwareConcurrency === 'number'
        ? navigator.hardwareConcurrency
        : null,
    wasmAssetFetchMs: null,
  }

  const startedAt = performance.now()
  let lastReport = 0
  let loadingReported = false

  transcriber = (await pipeline(
    'automatic-speech-recognition',
    SPEECH_MODEL_ID,
    {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (event: {
        status: string
        file?: string
        progress?: number
      }) => {
        if (event.status === 'progress' || event.status === 'progress_total') {
          const progress = (event.progress ?? 0) / 100
          const now = performance.now()
          if (now - lastReport < 120) return
          lastReport = now
          post({
            type: 'progress',
            phase: 'loading',
            progress: Math.min(1, Math.max(0, progress)),
            message: event.file,
          })
          return
        }
        if (event.status === 'ready' && !loadingReported) {
          loadingReported = true
          post({ type: 'progress', phase: 'loading', progress: 1 })
        }
      },
    },
  )) as AutomaticSpeechRecognitionPipeline

  post({
    type: 'ready',
    loadMs: Math.round(performance.now() - startedAt),
    runtime: runtimeInfo ?? {
      backend: 'wasm',
      threads: 1,
      simd: false,
      webgpuAvailable: false,
      sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
      crossOriginIsolated: Boolean(scope.crossOriginIsolated),
      hardwareConcurrency: null,
      wasmAssetFetchMs: null,
    },
  })
}

async function transcribe(
  id: number,
  pcm: Uint8Array,
  language: SpeechLanguage,
): Promise<void> {
  if (!transcriber) {
    post({
      type: 'error',
      id,
      code: 'model-load',
      message: 'Speech model is not loaded',
    })
    return
  }

  const samples = pcm16ToFloat32(pcm)
  const audioSeconds = samples.length / 16000

  if (audioSeconds < 0.25 || computeRms(samples) < SILENCE_RMS_THRESHOLD) {
    post({
      type: 'result',
      id,
      text: '',
      computeMs: 0,
      audioSeconds,
      realTimeFactor: 0,
      cancelled: false,
      blockedExternalRequests,
    })
    return
  }

  activeRequestId = id
  const interrupt = new InterruptableStoppingCriteria()
  activeInterrupt = interrupt

  const startedAt = performance.now()
  try {
    const output = (await transcriber(samples, {
      language: language === 'auto' ? undefined : language,
      task: 'transcribe',
      max_new_tokens: 224,
      stopping_criteria: interrupt,
    })) as { text?: string } | { text?: string }[]

    const computeMs = Math.round(performance.now() - startedAt)
    const text = Array.isArray(output)
      ? (output[0]?.text ?? '')
      : (output?.text ?? '')

    post({
      type: 'result',
      id,
      text: text.trim(),
      computeMs,
      audioSeconds,
      realTimeFactor: audioSeconds > 0 ? computeMs / 1000 / audioSeconds : 0,
      cancelled: interrupt.interrupted,
      blockedExternalRequests,
    })
  } catch (error) {
    post({
      type: 'error',
      id,
      code: 'model-load',
      message: error instanceof Error ? error.message : String(error),
    })
  } finally {
    if (activeRequestId === id) {
      activeRequestId = null
      activeInterrupt = null
    }
  }
}

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data
  switch (request.type) {
    case 'init':
      void initialize(request.threads).catch((error: unknown) => {
        post({
          type: 'error',
          code: 'model-load',
          message: error instanceof Error ? error.message : String(error),
        })
      })
      break
    case 'transcribe':
      void transcribe(request.id, request.pcm, request.language)
      break
    case 'cancel':
      if (activeRequestId === request.id) {
        activeInterrupt?.interrupt()
      }
      break
    case 'dispose':
      activeInterrupt?.interrupt()
      activeInterrupt = null
      activeRequestId = null
      transcriber = null
      scope.close()
      break
  }
}
