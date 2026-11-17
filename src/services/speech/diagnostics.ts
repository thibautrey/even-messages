import { detectSpeechCapabilities } from './capabilities.ts'
import { getModelCacheStatus } from './modelCache.ts'
import { SPEECH_MODEL, SPEECH_MODEL_ID, SPEECH_MODEL_REVISION, formatBytes } from './modelManifest.ts'
import { getLocalSpeechTranscriber } from './localTranscriber.ts'
import {
  decodeWavPcm16,
  pcm16DurationSeconds,
  pcm16ToFloat32,
} from './audio.ts'
import type { SpeechEngineStats, SpeechLanguage } from './types.ts'

export interface SpeechDiagnosticRun {
  label: string
  audioSeconds: number
  computeMs: number
  realTimeFactor: number
  textLength: number
  empty: boolean
}

export interface SpeechDiagnosticReport {
  schemaVersion: 1
  createdAt: string
  model: {
    id: string
    revision: string
    label: string
    dtype: string
    totalBytes: number
    totalLabel: string
  }
  capabilities: ReturnType<typeof detectSpeechCapabilities>
  runtime: SpeechEngineStats['runtime']
  cache: {
    cached: boolean
    verifiedFiles: number
    totalFiles: number
    cachedBytes: number
    cacheHit: boolean | null
  }
  timings: {
    workerBootMs: number | null
    modelDownloadMs: number | null
    modelLoadMs: number | null
    firstTranscriptionMs: number | null
    lastTranscriptionMs: number | null
    lastAudioSeconds: number | null
    lastRealTimeFactor: number | null
    blockedExternalRequests: number
  }
  runs: SpeechDiagnosticRun[]
  errors: string[]
  memory: {
    deviceMemoryGb: number | null
    storageQuotaBytes: number | null
    storageUsageBytes: number | null
  }
  definition: {
    realTimeFactor: string
  }
}

export async function collectSpeechDiagnostics(options: {
  runs: SpeechDiagnosticRun[]
  errors: string[]
}): Promise<SpeechDiagnosticReport> {
  const transcriber = getLocalSpeechTranscriber()
  const stats = transcriber.getStats()
  const cache = await getModelCacheStatus(false).catch(() => null)
  const capabilities = detectSpeechCapabilities()
  let quota: number | null = null
  let usage: number | null = null
  if (navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate()
      quota = estimate.quota ?? null
      usage = estimate.usage ?? null
    } catch {
      // Estimate is optional.
    }
  }

  return {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    model: {
      id: SPEECH_MODEL_ID,
      revision: SPEECH_MODEL_REVISION,
      label: SPEECH_MODEL.label,
      dtype: SPEECH_MODEL.dtype,
      totalBytes: SPEECH_MODEL.totalBytes,
      totalLabel: formatBytes(SPEECH_MODEL.totalBytes),
    },
    capabilities,
    runtime: stats.runtime,
    cache: {
      cached: Boolean(cache?.cached),
      verifiedFiles: cache?.verifiedFiles ?? 0,
      totalFiles: cache?.totalFiles ?? SPEECH_MODEL.files.length,
      cachedBytes: cache?.cachedBytes ?? 0,
      cacheHit: stats.cacheHit,
    },
    timings: {
      workerBootMs: stats.workerBootMs,
      modelDownloadMs: stats.modelDownloadMs,
      modelLoadMs: stats.modelLoadMs,
      firstTranscriptionMs: stats.firstTranscriptionMs,
      lastTranscriptionMs: stats.lastTranscriptionMs,
      lastAudioSeconds: stats.lastAudioSeconds,
      lastRealTimeFactor: stats.lastRealTimeFactor,
      blockedExternalRequests: stats.blockedExternalRequests,
    },
    runs: options.runs,
    errors: options.errors,
    memory: {
      deviceMemoryGb: capabilities.deviceMemoryGb,
      storageQuotaBytes: quota,
      storageUsageBytes: usage,
    },
    definition: {
      realTimeFactor: 'RTF = compute duration / audio duration (lower is faster)',
    },
  }
}

export interface DiagnosticSampleRunResult {
  run: SpeechDiagnosticRun
  report: SpeechDiagnosticReport
}

async function runSample(
  transcriber: ReturnType<typeof getLocalSpeechTranscriber>,
  pcm: Uint8Array,
  language: SpeechLanguage,
  label: string,
): Promise<SpeechDiagnosticRun> {
  const startedAt = performance.now()
  const text = await transcriber.transcribe(pcm, { language })
  const computeMs = Math.round(performance.now() - startedAt)
  const audioSeconds = pcm16DurationSeconds(pcm)
  return {
    label,
    audioSeconds,
    computeMs,
    realTimeFactor: audioSeconds > 0 ? computeMs / 1000 / audioSeconds : 0,
    textLength: text.length,
    empty: text.trim().length === 0,
  }
}

/**
 * Runs the bundled 5-second French sample followed by a second pass to expose
 * steady-state performance. All timings come from the real engine.
 */
export async function runBundledSpeechDiagnostics(
  language: SpeechLanguage = 'fr',
): Promise<DiagnosticSampleRunResult> {
  const errors: string[] = []
  const runs: SpeechDiagnosticRun[] = []
  const transcriber = getLocalSpeechTranscriber()

  try {
    await transcriber.initialize()
    const response = await fetch('/speech-test/french-5s.wav', {
      cache: 'force-cache',
    })
    if (!response.ok) {
      throw new Error(`Sample audio unavailable (HTTP ${response.status})`)
    }
    const buffer = await response.arrayBuffer()
    const sample = decodeWavPcm16(buffer).pcm
    runs.push(await runSample(transcriber, sample, language, 'bundled-fr-1'))
    runs.push(await runSample(transcriber, sample, language, 'bundled-fr-2'))
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
  }

  const report = await collectSpeechDiagnostics({ runs, errors })
  return {
    run: runs[0] ?? {
      label: 'bundled-fr-1',
      audioSeconds: 0,
      computeMs: 0,
      realTimeFactor: 0,
      textLength: 0,
      empty: true,
    },
    report,
  }
}

export function downloadDiagnostics(report: SpeechDiagnosticReport): void {
  const blob = new Blob([JSON.stringify(report, null, 2)], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `message-lens-speech-diagnostics-${Date.now()}.json`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function summarizeSamples(samples: Float32Array): {
  peak: number
  rms: number
} {
  let peak = 0
  let sum = 0
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.abs(samples[index])
    peak = Math.max(peak, value)
    sum += value * value
  }
  return {
    peak,
    rms: samples.length > 0 ? Math.sqrt(sum / samples.length) : 0,
  }
}

export function safePcmPreview(pcm: Uint8Array): {
  bytes: number
  durationSeconds: number
  rms: number
} {
  const samples = pcm16ToFloat32(pcm)
  return {
    bytes: pcm.byteLength,
    durationSeconds: pcm16DurationSeconds(pcm),
    rms: summarizeSamples(samples).rms,
  }
}
