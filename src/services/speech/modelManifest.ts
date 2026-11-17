import type { SpeechModelFile, SpeechModelInfo } from './types.ts'

/**
 * Pinned Whisper Tiny (multilingual) ONNX export, q8 quantized.
 *
 * Files are fetched from the Hugging Face Hub once, verified by size and
 * SHA-256, and stored in IndexedDB. The worker exposes them through a virtual
 * origin so Transformers.js can load them without any network access.
 */
export const SPEECH_MODEL_ID = 'Xenova/whisper-tiny'
export const SPEECH_MODEL_REVISION =
  '5332fcc35e32a33b86612b9a57a89be7906102b1'
export const SPEECH_MODEL_LABEL = 'Whisper Tiny multilingual (q8)'
export const SPEECH_MODEL_DTYPE = 'q8' as const
export const SPEECH_MODEL_PATH_PREFIX = '/models/'
export const SPEECH_MODEL_ORIGIN = 'https://message-lens.local'
export const SPEECH_MODEL_REMOTE_BASE = `https://huggingface.co/${SPEECH_MODEL_ID}/resolve/${SPEECH_MODEL_REVISION}/`

const FILES: readonly SpeechModelFile[] = [
  {
    path: 'config.json',
    bytes: 2248,
    sha256: '2b2e4e519084e0ea028b19b153f95202735a971870d6844aa26e559edd292e94',
  },
  {
    path: 'preprocessor_config.json',
    bytes: 339,
    sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  },
  {
    path: 'tokenizer.json',
    bytes: 2480466,
    sha256: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
  },
  {
    path: 'tokenizer_config.json',
    bytes: 282683,
    sha256: '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
  },
  {
    path: 'generation_config.json',
    bytes: 3716,
    sha256: '68ac791fcb4999461a313472125042934656240ba1cba7d1c2627fcbb19ac24c',
  },
  {
    path: 'onnx/encoder_model_quantized.onnx',
    bytes: 10124910,
    sha256: 'fd9d995b9dcb0520f0dbf6cf68651af639fc385f594d9d876e69ca2802dc438e',
  },
  {
    path: 'onnx/decoder_model_merged_quantized.onnx',
    bytes: 30727765,
    sha256: '6c0c125986b007d2e3734bec84c18bda0152071b90b87fadac6d7764499927a0',
  },
]

export const SPEECH_MODEL: SpeechModelInfo = {
  id: SPEECH_MODEL_ID,
  revision: SPEECH_MODEL_REVISION,
  label: SPEECH_MODEL_LABEL,
  dtype: SPEECH_MODEL_DTYPE,
  files: FILES,
  totalBytes: FILES.reduce((sum, file) => sum + file.bytes, 0),
}

/** Virtual origin used by the worker fetch shim for stored model files. */
export function speechModelUrl(filePath: string): string {
  return `${SPEECH_MODEL_ORIGIN}${SPEECH_MODEL_PATH_PREFIX}${SPEECH_MODEL_ID}/${filePath}`
}

/** Extracts the manifest-relative path from a shimmed model URL. */
export function speechModelPathFromUrl(url: URL): string | null {
  const prefix = `${SPEECH_MODEL_PATH_PREFIX}${SPEECH_MODEL_ID}/`
  if (url.origin !== SPEECH_MODEL_ORIGIN || !url.pathname.startsWith(prefix)) {
    return null
  }
  return decodeURIComponent(url.pathname.slice(prefix.length))
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const exponent = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  )
  const value = bytes / 1024 ** exponent
  return `${value.toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`
}
