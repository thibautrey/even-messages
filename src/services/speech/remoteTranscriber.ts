import { pcm16ToWavBlob } from './audio.ts'
import { SpeechError, mapSpeechError } from './errors.ts'
import type {
  SpeechInitializeOptions,
  SpeechTranscriber,
  SpeechTranscriptionOptions,
} from './types.ts'

export interface RemoteSpeechConfig {
  baseUrl: string
  token: string
  model: string
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

export function isRemoteSpeechConfigured(
  config: RemoteSpeechConfig | null | undefined,
): config is RemoteSpeechConfig {
  return Boolean(
    config?.baseUrl?.trim() &&
      config?.token?.trim() &&
      config?.model?.trim(),
  )
}

/**
 * Legacy OpenAI-compatible transcription provider. Wraps the previous HTTP
 * behaviour unchanged so existing configurations keep working.
 */
export class RemoteSpeechTranscriber implements SpeechTranscriber {
  private readonly config: RemoteSpeechConfig

  constructor(config: RemoteSpeechConfig) {
    this.config = config
  }

  async initialize(
    onProgress?: (progress: {
      phase: 'preparing' | 'downloading' | 'loading' | 'ready'
      progress: number
      message?: string
    }) => void,
    _options?: SpeechInitializeOptions,
  ): Promise<void> {
    if (!isRemoteSpeechConfigured(this.config)) {
      throw new SpeechError(
        'not-configured',
        'Remote speech provider is not configured',
      )
    }
    onProgress?.({ phase: 'ready', progress: 1 })
  }

  async transcribe(
    pcm: Uint8Array,
    options?: SpeechTranscriptionOptions,
  ): Promise<string> {
    if (pcm.length === 0) {
      throw new SpeechError('empty-audio', 'No audio was captured')
    }
    if (options?.signal?.aborted) {
      throw new SpeechError('aborted', 'Transcription cancelled')
    }

    // Keep the legacy request shape unchanged: some OpenAI-compatible
    // providers reject extra form fields. Language selection applies to the
    // on-device engine only.
    const formData = new FormData()
    formData.append('model', this.config.model)
    formData.append('file', pcm16ToWavBlob(pcm), 'voice-reply.wav')

    try {
      const response = await fetch(
        `${normalizeBaseUrl(this.config.baseUrl)}/audio/transcriptions`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.config.token}`,
          },
          body: formData,
          signal: options?.signal,
        },
      )

      if (!response.ok) {
        const body = await response.text().catch(() => '')
        throw new SpeechError(
          'remote',
          body || `Transcription request failed (${response.status})`,
        )
      }

      const json = (await response.json()) as { text?: string }
      return (json.text || '').trim()
    } catch (error) {
      throw mapSpeechError(error, 'remote')
    }
  }

  async dispose(): Promise<void> {
    // Nothing to release: each request owns its own resources.
  }
}
