import { getLocalSpeechTranscriber } from './localTranscriber.ts'
import { RemoteSpeechTranscriber, isRemoteSpeechConfigured } from './remoteTranscriber.ts'
import { SpeechError } from './errors.ts'
import type { SpeechSettings, SpeechTranscriber } from './types.ts'

export * from './types.ts'
export * from './errors.ts'
export * from './audio.ts'
export * from './capabilities.ts'
export * from './modelManifest.ts'
export * from './modelCache.ts'
export { RemoteSpeechTranscriber, isRemoteSpeechConfigured } from './remoteTranscriber.ts'
export {
  LocalSpeechTranscriber,
  getLocalSpeechTranscriber,
  resetLocalSpeechTranscriber,
} from './localTranscriber.ts'
export { SpeechWorkerClient } from './workerClient.ts'
export type { SpeechWorkerLike, SpeechWorkerFactory } from './workerClient.ts'

/**
 * Returns the transcriber for the active settings. Local mode always uses the
 * shared singleton so the model and worker are loaded at most once.
 */
export function selectSpeechTranscriber(
  settings: SpeechSettings,
): SpeechTranscriber {
  if (settings.engine === 'remote') {
    if (!isRemoteSpeechConfigured(settings.remote)) {
      throw new SpeechError(
        'not-configured',
        'Remote speech provider is not configured',
      )
    }
    return new RemoteSpeechTranscriber(settings.remote)
  }
  return getLocalSpeechTranscriber()
}

export function isSpeechConfigured(settings: SpeechSettings): boolean {
  if (settings.engine === 'remote') {
    return isRemoteSpeechConfigured(settings.remote)
  }
  return true
}
