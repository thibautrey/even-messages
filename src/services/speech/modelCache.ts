import {
  SPEECH_MODEL,
  SPEECH_MODEL_ID,
  SPEECH_MODEL_REMOTE_BASE,
  SPEECH_MODEL_REVISION,
} from './modelManifest.ts'
import { SpeechError, mapSpeechError } from './errors.ts'
import type { SpeechEngineProgress } from './types.ts'

/**
 * Model storage lives in IndexedDB, not Cache Storage.
 *
 * WKWebView (and WebKit) may drop Cache Storage entries between launches
 * while IndexedDB survives; the weights must therefore be kept where they are
 * durable. Nothing here is ever written to localStorage or Even SDK storage.
 */
const DB_NAME = 'message-lens-speech'
const DB_VERSION = 1
const FILE_STORE = 'files'
const META_STORE = 'meta'
const META_KEY = `${SPEECH_MODEL_ID}@${SPEECH_MODEL_REVISION}`

export interface CachedModelMetadata {
  modelId: string
  revision: string
  verifiedAt: number
  totalBytes: number
  sha256: Record<string, string>
}

interface StoredModelFile {
  path: string
  bytes: ArrayBuffer
  size: number
  sha256: string
  modelId: string
  revision: string
  storedAt: number
}

export interface ModelCacheStatus {
  cached: boolean
  verifiedFiles: number
  totalFiles: number
  cachedBytes: number
  totalBytes: number
  metadata: CachedModelMetadata | null
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new SpeechError(
        'storage-unavailable',
        'IndexedDB is unavailable in this WebView',
      ),
    )
  }
  return new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(FILE_STORE)) {
          db.createObjectStore(FILE_STORE, { keyPath: 'path' })
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE)
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () =>
        reject(
          new SpeechError(
            'storage-unavailable',
            'Could not open the speech model storage',
            request.error,
          ),
        )
      request.onblocked = () =>
        reject(
          new SpeechError(
            'storage-unavailable',
            'Speech model storage is blocked by another tab',
          ),
        )
    } catch (error) {
      reject(
        new SpeechError(
          'storage-unavailable',
          'Could not open the speech model storage',
          error,
        ),
      )
    }
  })
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, done: (value: T) => void, fail: (error: unknown) => void) => void,
): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      try {
        const tx = db.transaction(storeName, mode)
        let result: T
        let settled = false
        const done = (value: T) => {
          result = value
        }
        const fail = (error: unknown) => {
          if (settled) return
          settled = true
          reject(error)
        }
        tx.oncomplete = () => {
          if (settled) return
          settled = true
          resolve(result)
        }
        tx.onerror = () => fail(tx.error)
        tx.onabort = () => fail(tx.error)
        run(tx.objectStore(storeName), done, fail)
      } catch (error) {
        reject(error)
      }
    })
  } finally {
    db.close()
  }
}

export async function readModelMetadata(): Promise<CachedModelMetadata | null> {
  try {
    return await withStore<CachedModelMetadata | null>(
      META_STORE,
      'readonly',
      (store, done, fail) => {
        const request = store.get(META_KEY)
        request.onsuccess = () => done((request.result as CachedModelMetadata) ?? null)
        request.onerror = () => fail(request.error)
      },
    )
  } catch {
    return null
  }
}

async function writeModelMetadata(metadata: CachedModelMetadata): Promise<void> {
  await withStore<void>(META_STORE, 'readwrite', (store, done, fail) => {
    const request = store.put(metadata, META_KEY)
    request.onsuccess = () => done()
    request.onerror = () => fail(request.error)
  })
}

async function getAllStoredFiles(): Promise<StoredModelFile[]> {
  try {
    return await withStore<StoredModelFile[]>(
      FILE_STORE,
      'readonly',
      (store, done, fail) => {
        const request = store.getAll()
        request.onsuccess = () => done((request.result as StoredModelFile[]) ?? [])
        request.onerror = () => fail(request.error)
      },
    )
  } catch {
    return []
  }
}

/**
 * Reads one verified model file for the worker fetch shim. Returns null when
 * the file is missing or its record does not match the pinned manifest.
 */
export async function readCachedModelFile(
  path: string,
): Promise<ArrayBuffer | null> {
  const expected = SPEECH_MODEL.files.find((file) => file.path === path)
  if (!expected) return null
  try {
    const record = await withStore<StoredModelFile | null>(
      FILE_STORE,
      'readonly',
      (store, done, fail) => {
        const request = store.get(path)
        request.onsuccess = () =>
          done((request.result as StoredModelFile) ?? null)
        request.onerror = () => fail(request.error)
      },
    )
    if (!record) return null
    if (record.size !== expected.bytes) return null
    if (record.sha256 !== expected.sha256) return null
    if (record.modelId !== SPEECH_MODEL_ID) return null
    if (record.revision !== SPEECH_MODEL_REVISION) return null
    if (record.bytes.byteLength !== expected.bytes) return null
    return record.bytes
  } catch {
    return null
  }
}

async function deleteStoredFile(path: string): Promise<void> {
  await withStore<void>(FILE_STORE, 'readwrite', (store, done, fail) => {
    const request = store.delete(path)
    request.onsuccess = () => done()
    request.onerror = () => fail(request.error)
  })
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return null
  try {
    const digest = await subtle.digest('SHA-256', buffer)
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return null
  }
}

export async function getModelCacheStatus(
  verifyHashes = false,
): Promise<ModelCacheStatus> {
  const metadata = await readModelMetadata()
  let cachedBytes = 0
  let verifiedFiles = 0

  if (typeof indexedDB !== 'undefined') {
    const records = await getAllStoredFiles()
    const byPath = new Map(records.map((record) => [record.path, record]))
    for (const file of SPEECH_MODEL.files) {
      const record = byPath.get(file.path)
      if (!record) continue
      if (record.size !== file.bytes) continue
      if (record.sha256 !== file.sha256) continue
      if (record.bytes.byteLength !== file.bytes) continue
      if (verifyHashes) {
        const hash = await sha256Hex(record.bytes)
        if (hash && hash !== file.sha256) continue
      }
      cachedBytes += file.bytes
      verifiedFiles += 1
    }
  }

  return {
    cached: verifiedFiles === SPEECH_MODEL.files.length,
    verifiedFiles,
    totalFiles: SPEECH_MODEL.files.length,
    cachedBytes,
    totalBytes: SPEECH_MODEL.totalBytes,
    metadata,
  }
}

async function ensureStorageBudget(bytesNeeded: number): Promise<void> {
  const storage = navigator.storage
  if (!storage?.estimate) return
  try {
    await storage.persist?.()
    const estimate = await storage.estimate()
    if (
      typeof estimate.quota === 'number' &&
      typeof estimate.usage === 'number'
    ) {
      const available = estimate.quota - estimate.usage
      if (available > 0 && available < bytesNeeded * 1.25) {
        throw new SpeechError(
          'insufficient-storage',
          `Not enough storage for the speech model (${Math.round(
            available / 1024 / 1024,
          )} MB available)`,
        )
      }
    }
  } catch (error) {
    if (error instanceof SpeechError) throw error
  }
}

/**
 * Downloads every missing model file, verifying size and SHA-256 before it is
 * committed to IndexedDB. Safe to call repeatedly.
 */
export async function downloadSpeechModel(
  onProgress?: (progress: SpeechEngineProgress) => void,
  signal?: AbortSignal,
): Promise<ModelCacheStatus> {
  await ensureStorageBudget(SPEECH_MODEL.totalBytes)
  let loadedBytes = 0
  let verified = 0

  for (const file of SPEECH_MODEL.files) {
    if (signal?.aborted) {
      throw new SpeechError('aborted', 'Model download cancelled')
    }

    const cached = await readCachedModelFile(file.path)
    if (cached) {
      loadedBytes += file.bytes
      verified += 1
      onProgress?.({
        phase: 'downloading',
        progress: loadedBytes / SPEECH_MODEL.totalBytes,
        file: file.path,
        loadedBytes,
        totalBytes: SPEECH_MODEL.totalBytes,
      })
      continue
    }

    let response: Response
    try {
      response = await fetch(`${SPEECH_MODEL_REMOTE_BASE}${file.path}`, {
        signal,
        cache: 'no-store',
      })
    } catch (error) {
      throw mapSpeechError(error, 'network')
    }
    if (!response.ok) {
      throw new SpeechError(
        'network',
        `Could not download ${file.path} (HTTP ${response.status})`,
      )
    }

    const reader = response.body?.getReader()
    const declaredSize = Number(response.headers.get('content-length') ?? 0)
    if (!reader || (declaredSize && declaredSize !== file.bytes)) {
      throw new SpeechError('integrity', `Unexpected size for ${file.path}`)
    }

    const buffer = new Uint8Array(file.bytes)
    let received = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (signal?.aborted) {
        void reader.cancel().catch(() => undefined)
        throw new SpeechError('aborted', 'Model download cancelled')
      }
      if (received + value.length > buffer.length) {
        void reader.cancel().catch(() => undefined)
        throw new SpeechError(
          'integrity',
          `${file.path} is larger than expected`,
        )
      }
      buffer.set(value, received)
      received += value.length
      onProgress?.({
        phase: 'downloading',
        progress: (loadedBytes + received) / SPEECH_MODEL.totalBytes,
        file: file.path,
        loadedBytes: loadedBytes + received,
        totalBytes: SPEECH_MODEL.totalBytes,
      })
    }

    if (received !== file.bytes) {
      throw new SpeechError(
        'integrity',
        `${file.path} is incomplete (${received}/${file.bytes} bytes)`,
      )
    }

    const hash = await sha256Hex(buffer.buffer as ArrayBuffer)
    if (!hash) {
      throw new SpeechError(
        'storage-unavailable',
        'SHA-256 verification is unavailable in this WebView',
      )
    }
    if (hash !== file.sha256) {
      throw new SpeechError(
        'integrity',
        `${file.path} failed its integrity check`,
      )
    }

    const record: StoredModelFile = {
      path: file.path,
      bytes: buffer.buffer as ArrayBuffer,
      size: file.bytes,
      sha256: file.sha256,
      modelId: SPEECH_MODEL_ID,
      revision: SPEECH_MODEL_REVISION,
      storedAt: Date.now(),
    }
    await withStore<void>(FILE_STORE, 'readwrite', (store, done, fail) => {
      const request = store.put(record)
      request.onsuccess = () => done()
      request.onerror = () => fail(request.error)
    })

    loadedBytes += file.bytes
    verified += 1
    onProgress?.({
      phase: 'downloading',
      progress: loadedBytes / SPEECH_MODEL.totalBytes,
      file: file.path,
      loadedBytes,
      totalBytes: SPEECH_MODEL.totalBytes,
    })
  }

  const sha256: Record<string, string> = {}
  for (const file of SPEECH_MODEL.files) {
    sha256[file.path] = file.sha256
  }
  await writeModelMetadata({
    modelId: SPEECH_MODEL_ID,
    revision: SPEECH_MODEL_REVISION,
    verifiedAt: Date.now(),
    totalBytes: SPEECH_MODEL.totalBytes,
    sha256,
  })

  const status = await getModelCacheStatus(false)
  if (!status.cached) {
    throw new SpeechError(
      'storage-unavailable',
      'The downloaded model did not persist in IndexedDB',
    )
  }
  return { ...status, verifiedFiles: verified }
}

/** Removes the model and its verification metadata (used by Settings). */
export async function clearSpeechModel(): Promise<void> {
  const records = await getAllStoredFiles()
  for (const record of records) {
    await deleteStoredFile(record.path).catch(() => undefined)
  }
  try {
    await withStore<void>(META_STORE, 'readwrite', (store, done, fail) => {
      const request = store.delete(META_KEY)
      request.onsuccess = () => done()
      request.onerror = () => fail(request.error)
    })
  } catch {
    // Metadata removal is best-effort; file removal already invalidates the model.
  }
}

/**
 * Called before loading: iOS may evict storage at any time. When files are
 * missing we fail fast so the UI can offer a re-download instead of letting
 * the runtime attempt a silent network fetch.
 */
export async function assertSpeechModelCached(): Promise<ModelCacheStatus> {
  const status = await getModelCacheStatus(false)
  if (!status.cached) {
    throw new SpeechError(
      'network',
      'The speech model is not fully stored on this device',
    )
  }
  return status
}
