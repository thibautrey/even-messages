/**
 * PCM helpers for the 16 kHz / signed 16-bit little-endian / mono stream
 * captured by the Even G2 microphone.
 */

export const PCM_SAMPLE_RATE = 16000
export const PCM_BITS_PER_SAMPLE = 16
export const PCM_CHANNELS = 1
export const PCM_BYTES_PER_SECOND =
  PCM_SAMPLE_RATE * PCM_CHANNELS * (PCM_BITS_PER_SAMPLE / 8)

export function mergeAudioChunks(chunks: readonly Uint8Array[]): Uint8Array {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const merged = new Uint8Array(totalLength)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return merged
}

export function pcm16ToFloat32(pcm: Uint8Array): Float32Array {
  const sampleCount = Math.floor(pcm.length / 2)
  const samples = new Float32Array(sampleCount)
  const view = new DataView(pcm.buffer, pcm.byteOffset, sampleCount * 2)
  for (let index = 0; index < sampleCount; index += 1) {
    samples[index] = view.getInt16(index * 2, true) / 32768
  }
  return samples
}

export function pcm16ChunksToFloat32(chunks: readonly Uint8Array[]): Float32Array {
  const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const sampleCount = Math.floor(totalBytes / 2)
  const samples = new Float32Array(sampleCount)
  let sampleOffset = 0
  for (const chunk of chunks) {
    const chunkSamples = Math.floor(chunk.length / 2)
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunkSamples * 2)
    for (let index = 0; index < chunkSamples; index += 1) {
      samples[sampleOffset + index] = view.getInt16(index * 2, true) / 32768
    }
    sampleOffset += chunkSamples
  }
  return samples
}

export function pcm16DurationSeconds(pcm: Uint8Array): number {
  return pcm.length / PCM_BYTES_PER_SECOND
}

export function float32DurationSeconds(samples: Float32Array): number {
  return samples.length / PCM_SAMPLE_RATE
}

export function maxPcmBytesForSeconds(
  seconds: number,
  bytesPerSecond = PCM_BYTES_PER_SECOND,
): number {
  return Math.max(0, Math.floor(seconds * bytesPerSecond))
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index))
  }
}

export function pcm16ToWavBlob(pcm: Uint8Array): Blob {
  const headerLength = 44
  const wavBuffer = new ArrayBuffer(headerLength + pcm.length)
  const view = new DataView(wavBuffer)
  const byteRate = PCM_SAMPLE_RATE * PCM_CHANNELS * (PCM_BITS_PER_SAMPLE / 8)
  const blockAlign = PCM_CHANNELS * (PCM_BITS_PER_SAMPLE / 8)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + pcm.length, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, PCM_CHANNELS, true)
  view.setUint32(24, PCM_SAMPLE_RATE, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, PCM_BITS_PER_SAMPLE, true)
  writeAscii(view, 36, 'data')
  view.setUint32(40, pcm.length, true)
  new Uint8Array(wavBuffer, headerLength).set(pcm)

  return new Blob([wavBuffer], { type: 'audio/wav' })
}

/**
 * Minimal RIFF/WAVE decoder used by the on-device diagnostic sample.
 * Only PCM signed 16-bit mono/stereo files are supported.
 */
export function decodeWavPcm16(buffer: ArrayBuffer): {
  pcm: Uint8Array
  sampleRate: number
  channels: number
  durationSeconds: number
} {
  const view = new DataView(buffer)
  if (view.byteLength < 44) {
    throw new Error('WAV file is too short')
  }
  const riff = String.fromCharCode(...new Uint8Array(buffer, 0, 4))
  const wave = String.fromCharCode(...new Uint8Array(buffer, 8, 4))
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Unsupported audio container')
  }

  let offset = 12
  let sampleRate = PCM_SAMPLE_RATE
  let channels = 1
  let bitsPerSample = 16
  let dataOffset = -1
  let dataLength = 0

  while (offset + 8 <= view.byteLength) {
    const chunkId = String.fromCharCode(
      ...new Uint8Array(buffer, offset, 4),
    )
    const chunkLength = view.getUint32(offset + 4, true)
    const chunkStart = offset + 8
    if (chunkId === 'fmt ') {
      channels = view.getUint16(chunkStart + 2, true)
      sampleRate = view.getUint32(chunkStart + 4, true)
      bitsPerSample = view.getUint16(chunkStart + 14, true)
    } else if (chunkId === 'data') {
      dataOffset = chunkStart
      dataLength = Math.min(chunkLength, view.byteLength - chunkStart)
      break
    }
    offset = chunkStart + chunkLength + (chunkLength % 2)
  }

  if (dataOffset < 0 || bitsPerSample !== 16) {
    throw new Error('Only 16-bit PCM WAV files are supported')
  }

  const pcm = new Uint8Array(buffer, dataOffset, dataLength)
  return {
    pcm,
    sampleRate,
    channels,
    durationSeconds: dataLength / (sampleRate * channels * 2),
  }
}
