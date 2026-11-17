export type SpeechErrorCode =
  | 'not-configured'
  | 'empty-audio'
  | 'aborted'
  | 'storage-unavailable'
  | 'insufficient-storage'
  | 'network'
  | 'integrity'
  | 'not-enough-memory'
  | 'model-load'
  | 'worker'
  | 'remote'
  | 'cancelled'
  | 'unknown'

export class SpeechError extends Error {
  readonly code: SpeechErrorCode
  readonly cause?: unknown

  constructor(code: SpeechErrorCode, message: string, cause?: unknown) {
    super(message)
    this.name = 'SpeechError'
    this.code = code
    this.cause = cause
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

export function isMemoryError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /out of memory|oom|cannot allocate|allocation failed|array buffer allocation|memory access out of bounds|not enough memory/i.test(
    message,
  )
}

export function mapSpeechError(error: unknown, stage: SpeechErrorCode): SpeechError {
  if (error instanceof SpeechError) {
    return error
  }
  if (isAbortError(error)) {
    return new SpeechError('aborted', 'Speech operation cancelled', error)
  }
  if (isMemoryError(error)) {
    return new SpeechError(
      'not-enough-memory',
      'Not enough memory to run the on-device speech model',
      error,
    )
  }

  const message = error instanceof Error ? error.message : String(error)
  if (/quota|storage|disk/i.test(message)) {
    return new SpeechError('insufficient-storage', message, error)
  }
  if (/integrity|checksum|sha-?256|size mismatch/i.test(message)) {
    return new SpeechError('integrity', message, error)
  }
  if (/failed to fetch|load failed|network|offline|fetch/i.test(message)) {
    return new SpeechError('network', message, error)
  }
  if (/no available backend|onnx|wasm|session|model/i.test(message)) {
    return new SpeechError('model-load', message, error)
  }
  return new SpeechError(stage, message || 'Speech operation failed', error)
}
