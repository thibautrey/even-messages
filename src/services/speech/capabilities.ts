import type { SpeechEngineRuntimeInfo } from './types.ts'

// Minimal valid module containing a single v128 function (SIMD opcode).
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1,
  8, 0, 65, 0, 253, 15, 253, 98, 11,
])

export interface SpeechCapabilities {
  webAssembly: boolean
  simd: boolean
  threads: boolean
  sharedArrayBuffer: boolean
  crossOriginIsolated: boolean
  worker: boolean
  moduleWorker: boolean
  webgpu: boolean
  storageEstimate: boolean
  secureContext: boolean
  hardwareConcurrency: number | null
  deviceMemoryGb: number | null
}

function supportsModuleWorker(): boolean {
  if (typeof Worker === 'undefined') return false
  try {
    const source =
      'self.onmessage=function(){self.postMessage("ok")}'
    const url = URL.createObjectURL(
      new Blob([source], { type: 'text/javascript' }),
    )
    const worker = new Worker(url, { type: 'module' })
    worker.terminate()
    URL.revokeObjectURL(url)
    return true
  } catch {
    return false
  }
}

export function detectSpeechCapabilities(): SpeechCapabilities {
  const hasWebAssembly = typeof WebAssembly !== 'undefined'
  let simd = false
  if (hasWebAssembly) {
    try {
      simd = WebAssembly.validate(SIMD_PROBE)
    } catch {
      simd = false
    }
  }

  const sharedArrayBuffer = typeof SharedArrayBuffer !== 'undefined'
  const crossOriginIsolated =
    typeof globalThis.crossOriginIsolated === 'boolean'
      ? globalThis.crossOriginIsolated
      : typeof self !== 'undefined' && Boolean(self.crossOriginIsolated)

  const navigatorLike = typeof navigator !== 'undefined' ? navigator : null
  const worker = typeof Worker !== 'undefined'
  const hasModuleWorker = worker ? supportsModuleWorker() : false

  return {
    webAssembly: hasWebAssembly,
    simd,
    threads:
      sharedArrayBuffer &&
      crossOriginIsolated &&
      typeof Atomics !== 'undefined',
    sharedArrayBuffer,
    crossOriginIsolated,
    worker,
    moduleWorker: hasModuleWorker,
    webgpu:
      typeof navigator !== 'undefined' &&
      'gpu' in navigator &&
      Boolean((navigator as Navigator & { gpu?: unknown }).gpu),
    storageEstimate:
      typeof navigator !== 'undefined' &&
      typeof navigator.storage?.estimate === 'function',
    secureContext:
      typeof globalThis.isSecureContext === 'boolean'
        ? globalThis.isSecureContext
        : true,
    hardwareConcurrency:
      navigatorLike && typeof navigatorLike.hardwareConcurrency === 'number'
        ? navigatorLike.hardwareConcurrency
        : null,
    deviceMemoryGb:
      navigatorLike &&
      typeof (navigatorLike as Navigator & { deviceMemory?: number })
        .deviceMemory === 'number'
        ? (navigatorLike as Navigator & { deviceMemory?: number })
            .deviceMemory! / 1
        : null,
  }
}

/**
 * WASM is the guaranteed backend. Threads are only enabled when the WebView
 * exposes SharedArrayBuffer *and* cross-origin isolation; WebGPU is reported
 * but never required.
 */
export function resolveRuntimeInfo(
  capabilities: SpeechCapabilities,
  wasmAssetFetchMs: number | null = null,
): SpeechEngineRuntimeInfo {
  return {
    backend: 'wasm',
    threads: capabilities.threads ? Math.min(4, capabilities.hardwareConcurrency ?? 2) : 1,
    simd: capabilities.simd,
    webgpuAvailable: capabilities.webgpu,
    sharedArrayBuffer: capabilities.sharedArrayBuffer,
    crossOriginIsolated: capabilities.crossOriginIsolated,
    hardwareConcurrency: capabilities.hardwareConcurrency,
    wasmAssetFetchMs,
  }
}
