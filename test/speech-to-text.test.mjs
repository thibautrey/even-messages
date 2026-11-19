import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  decodeWavPcm16,
  maxPcmBytesForSeconds,
  mergeAudioChunks,
  pcm16DurationSeconds,
  pcm16ToFloat32,
  pcm16ToWavBlob,
  PCM_BYTES_PER_SECOND,
} from "../src/services/speech/audio.ts";
import {
  detectSpeechCapabilities,
  resolveRuntimeInfo,
} from "../src/services/speech/capabilities.ts";
import {
  isAbortError,
  isMemoryError,
  mapSpeechError,
  SpeechError,
} from "../src/services/speech/errors.ts";
import {
  formatBytes,
  SPEECH_MODEL,
  SPEECH_MODEL_ID,
  SPEECH_MODEL_ORIGIN,
  SPEECH_MODEL_REVISION,
  speechModelPathFromUrl,
  speechModelUrl,
} from "../src/services/speech/modelManifest.ts";
import {
  isRemoteSpeechConfigured,
  RemoteSpeechTranscriber,
} from "../src/services/speech/remoteTranscriber.ts";
import { selectSpeechTranscriber } from "../src/services/speech/index.ts";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readRepositoryFile = (relativePath) =>
  readFileSync(resolve(repositoryRoot, relativePath), "utf8");

function pcmFromSamples(samples) {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  samples.forEach((sample, index) => view.setInt16(index * 2, sample, true));
  return new Uint8Array(buffer);
}

test("PCM 16-bit little-endian converts to normalized Float32", () => {
  const pcm = pcmFromSamples([0, 32767, -32768, 16384, -16384]);
  const samples = pcm16ToFloat32(pcm);

  assert.equal(samples.length, 5);
  assert.equal(samples[0], 0);
  assert.ok(Math.abs(samples[1] - 32767 / 32768) < 1e-6);
  assert.equal(samples[2], -1);
  assert.ok(Math.abs(samples[3] - 0.5) < 1e-6);
  assert.ok(Math.abs(samples[4] + 0.5) < 1e-6);
  assert.ok(samples instanceof Float32Array);
});

test("Float32 conversion handles empty and odd-length buffers", () => {
  assert.equal(pcm16ToFloat32(new Uint8Array()).length, 0);
  // A trailing orphan byte is ignored instead of producing a bogus sample.
  assert.equal(pcm16ToFloat32(new Uint8Array([1, 2, 3])).length, 1);
});

test("Audio chunks merge without extra copies changing data", () => {
  const a = pcmFromSamples([1, 2]);
  const b = pcmFromSamples([3, 4]);

  const merged = mergeAudioChunks([a, b]);
  assert.deepEqual(Array.from(pcm16ToFloat32(merged)), [
    1 / 32768,
    2 / 32768,
    3 / 32768,
    4 / 32768,
  ]);
  assert.equal(mergeAudioChunks([]).length, 0);
});

test("PCM duration and recording caps are computed from the real sample rate", () => {
  assert.equal(PCM_BYTES_PER_SECOND, 32_000);
  assert.equal(pcm16DurationSeconds(new Uint8Array(64_000)), 2);
  assert.equal(maxPcmBytesForSeconds(30), 960_000);
  assert.equal(maxPcmBytesForSeconds(1.5), 48_000);
});

test("WAV wrapping round-trips through the bundled decoder", async () => {
  const pcm = pcmFromSamples([0, 1000, -1000, 2000]);
  const blob = pcm16ToWavBlob(pcm);
  assert.equal(blob.type, "audio/wav");

  const decoded = decodeWavPcm16(await blob.arrayBuffer());
  assert.equal(decoded.sampleRate, 16_000);
  assert.equal(decoded.channels, 1);
  assert.deepEqual(Array.from(decoded.pcm), Array.from(pcm));
});

test("The bundled French diagnostic sample is a 16 kHz mono WAV", () => {
  const wav = readFileSync(
    resolve(repositoryRoot, "public/speech-test/french-5s.wav"),
  );
  const buffer = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
  const decoded = decodeWavPcm16(buffer);

  assert.equal(decoded.sampleRate, 16_000);
  assert.equal(decoded.channels, 1);
  assert.ok(decoded.durationSeconds >= 4.5);
  assert.ok(decoded.durationSeconds <= 7);
});

test("The pinned model manifest is complete and matches Whisper Tiny q8", () => {
  assert.equal(SPEECH_MODEL_ID, "Xenova/whisper-tiny");
  assert.equal(SPEECH_MODEL_ID.includes(".en"), false, "must stay multilingual");
  assert.equal(SPEECH_MODEL_REVISION.length, 40);
  assert.equal(SPEECH_MODEL.dtype, "q8");
  assert.equal(SPEECH_MODEL.files.length, 7);

  const paths = SPEECH_MODEL.files.map((file) => file.path);
  for (const required of [
    "config.json",
    "preprocessor_config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "generation_config.json",
    "onnx/encoder_model_quantized.onnx",
    "onnx/decoder_model_merged_quantized.onnx",
  ]) {
    assert.ok(paths.includes(required), `missing model file ${required}`);
  }
  for (const file of SPEECH_MODEL.files) {
    assert.match(file.sha256, /^[a-f0-9]{64}$/);
    assert.ok(file.bytes > 0);
  }
  assert.equal(
    SPEECH_MODEL.totalBytes,
    SPEECH_MODEL.files.reduce((sum, file) => sum + file.bytes, 0),
  );
  const modelUrl = new URL(speechModelUrl("onnx/encoder_model_quantized.onnx"));
  assert.equal(modelUrl.origin, SPEECH_MODEL_ORIGIN);
  assert.equal(
    speechModelPathFromUrl(modelUrl),
    "onnx/encoder_model_quantized.onnx",
  );
  assert.equal(
    speechModelPathFromUrl(new URL("https://huggingface.co/Xenova/whisper-tiny/config.json")),
    null,
    "real network URLs must never be treated as stored files",
  );
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(SPEECH_MODEL.totalBytes), "41.6 MB");
});

test("Capability detection selects WASM and respects thread isolation", () => {
  const capabilities = detectSpeechCapabilities();
  assert.equal(typeof capabilities.webAssembly, "boolean");
  assert.equal(typeof capabilities.simd, "boolean");
  assert.equal(typeof capabilities.worker, "boolean");

  const info = resolveRuntimeInfo({
    ...capabilities,
    threads: false,
    sharedArrayBuffer: false,
    crossOriginIsolated: false,
    hardwareConcurrency: 6,
    webgpu: false,
  });
  assert.equal(info.backend, "wasm");
  assert.equal(info.threads, 1);
  assert.equal(info.webgpuAvailable, false);

  const isolated = resolveRuntimeInfo(
    {
      ...capabilities,
      threads: true,
      sharedArrayBuffer: true,
      crossOriginIsolated: true,
      hardwareConcurrency: 12,
      webgpu: false,
    },
    null,
  );
  assert.equal(isolated.threads, 4);
});

test("Speech errors map to actionable codes", () => {
  assert.equal(isAbortError(new DOMException("x", "AbortError")), true);
  assert.equal(
    isAbortError(Object.assign(new Error("x"), { name: "AbortError" })),
    true,
  );
  assert.equal(isAbortError(new Error("other")), false);
  assert.equal(isMemoryError(new Error("Out of memory: allocation failed")), true);
  assert.equal(
    mapSpeechError(new Error("QuotaExceededError"), "storage-unavailable").code,
    "insufficient-storage",
  );
  assert.equal(
    mapSpeechError(new Error("size mismatch on file"), "network").code,
    "integrity",
  );
  assert.equal(
    mapSpeechError(new Error("Failed to fetch"), "model-load").code,
    "network",
  );
  assert.equal(
    mapSpeechError(new Error("no available backend found"), "network").code,
    "model-load",
  );
  assert.equal(mapSpeechError(new SpeechError("aborted", "x"), "network").code, "aborted");
});

test("Provider selection keeps the remote provider usable and defaults to local design", () => {
  const remoteSettings = {
    engine: "remote",
    language: "fr",
    maxRecordingSeconds: 45,
    remote: { baseUrl: "http://localhost:8000/v1", token: "token", model: "whisper-1" },
  };
  assert.equal(isRemoteSpeechConfigured(remoteSettings.remote), true);
  const remote = selectSpeechTranscriber(remoteSettings);
  assert.ok(remote instanceof RemoteSpeechTranscriber);

  assert.equal(
    isRemoteSpeechConfigured({ baseUrl: "", token: "", model: "" }),
    false,
  );
  assert.throws(
    () =>
      selectSpeechTranscriber({
        engine: "remote",
        language: "fr",
        maxRecordingSeconds: 45,
        remote: null,
      }),
    (error) => error instanceof SpeechError && error.code === "not-configured",
  );
});

test("Local transcriber uses a single shared engine instance", () => {
  const settings = {
    engine: "local",
    language: "fr",
    maxRecordingSeconds: 45,
    remote: null,
  };
  const first = selectSpeechTranscriber(settings);
  const second = selectSpeechTranscriber(settings);
  assert.equal(first, second);
  assert.notEqual(first, new RemoteSpeechTranscriber({
    baseUrl: "http://x",
    token: "t",
    model: "m",
  }));
});

test("Remote transcription still posts the legacy OpenAI-compatible request", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({
      url: String(url),
      method: init?.method,
      authorization: init?.headers?.Authorization,
      body: init?.body,
    });
    return new Response(JSON.stringify({ text: "  bonjour  " }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const transcriber = new RemoteSpeechTranscriber({
      baseUrl: "http://localhost:8000/v1/",
      token: "secret",
      model: "whisper-1",
    });
    const text = await transcriber.transcribe(pcmFromSamples([0, 1, 2]), {
      language: "en",
    });
    assert.equal(text, "bonjour");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "http://localhost:8000/v1/audio/transcriptions");
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].authorization, "Bearer secret");
    assert.ok(calls[0].body instanceof FormData);
    assert.equal(calls[0].body.get("model"), "whisper-1");
    assert.equal(
      calls[0].body.get("language"),
      null,
      "the legacy request must not gain new form fields",
    );
    assert.ok(calls[0].body.get("file") instanceof Blob);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Remote transcription rejects empty audio without any request", async () => {
  let requested = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    requested = true;
    return new Response("{}", { status: 200 });
  };
  try {
    const transcriber = new RemoteSpeechTranscriber({
      baseUrl: "http://localhost:8000/v1",
      token: "secret",
      model: "whisper-1",
    });
    await assert.rejects(
      () => transcriber.transcribe(new Uint8Array()),
      (error) => error instanceof SpeechError && error.code === "empty-audio",
    );
    assert.equal(requested, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Remote transcription reports provider failures", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response("model overloaded", { status: 503 });
  try {
    const transcriber = new RemoteSpeechTranscriber({
      baseUrl: "http://localhost:8000/v1",
      token: "secret",
      model: "whisper-1",
    });
    await assert.rejects(
      () => transcriber.transcribe(pcmFromSamples([1])),
      (error) =>
        error instanceof SpeechError &&
        error.code === "remote" &&
        /model overloaded/.test(error.message),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Glasses voice flow never auto-sends after transcription", () => {
  const glasses = readRepositoryFile("src/glasses/GlassesUI.tsx");

  assert.match(
    glasses,
    /const transcript = await transcriber\.transcribe\(/,
    "transcription must use the shared engine abstraction",
  );
  const transcribeToSend = glasses.slice(
    glasses.indexOf("const transcript = await transcriber.transcribe("),
    glasses.indexOf("const handleVoiceReplySelect"),
  );
  assert.doesNotMatch(
    transcribeToSend,
    /void sendMessage\(|await sendMessage\(/,
    "transcription must not send the message automatically",
  );
  assert.match(
    glasses,
    /voiceStatus: transcript \? VOICE_READY_STATUS : VOICE_NO_SPEECH_STATUS/,
    "a successful transcription must wait for explicit user action",
  );
  assert.match(
    glasses,
    /submitVoiceReply[\s\S]*?const sent = await sendMessage\(transcript\)/,
    "sending must stay in the explicit submit path",
  );
  assert.match(
    glasses,
    /VOICE_DOWNLOADING_STATUS|Downloading model\.\.\./,
    "download progress must be surfaced on the glasses",
  );
  assert.match(glasses, /VOICE_NOT_ENOUGH_MEMORY_STATUS/);
  assert.match(glasses, /VOICE_TRANSCRIBING_LOCAL_STATUS/);
});

test("Voice cancellation aborts stale work without disposing the model", () => {
  const glasses = readRepositoryFile("src/glasses/GlassesUI.tsx");

  assert.match(
    glasses,
    /voiceAbortRef\.current\?\.abort\(\)/,
    "cancel must abort in-flight engine work",
  );
  assert.match(
    glasses,
    /voiceRunIdRef\.current \+= 1/,
    "a monotonically increasing run id must fence stale updates",
  );
  assert.match(
    glasses,
    /if \(voiceRunIdRef\.current !== runId\)/,
    "stale completions must be ignored",
  );
  assert.doesNotMatch(
    glasses,
    /dispose\(\)/,
    "dismissing a reply must not dispose the shared local engine",
  );
  assert.match(
    glasses,
    /maxPcmBytesForSeconds\(settings\.maxRecordingSeconds\)/,
    "recording buffers must be bounded",
  );
  assert.match(glasses, /voiceAudioChunksRef\.current = \[\]/);
});

test("Configuration migration preserves legacy remote settings", async () => {
  const config = await import("../src/services/config.ts");

  // LocationService lookup should fall back to localStorage in Node.
  const legacy = {
    apiBaseUrl: "http://localhost:23373",
    apiToken: "beeper",
    speechApiBaseUrl: "http://localhost:8000/v1",
    speechApiToken: "speech-token",
    speechApiModel: "whisper-large-v3",
  };
  const migrated = config.resolveSpeechSettings(legacy);
  assert.equal(migrated.engine, "remote");
  assert.equal(migrated.language, "fr");
  assert.equal(migrated.maxRecordingSeconds, 45);
  assert.deepEqual(migrated.remote, {
    baseUrl: "http://localhost:8000/v1",
    token: "speech-token",
    model: "whisper-large-v3",
  });
  assert.equal(migrated.remote?.token, legacy.speechApiToken);

  const fresh = config.resolveSpeechSettings({});
  assert.equal(fresh.engine, "local", "new installs default to on-device");
  assert.equal(fresh.remote, null);

  const explicitLocal = config.resolveSpeechSettings({
    speechEngine: "local",
    speechApiBaseUrl: "http://localhost:8000/v1",
    speechApiToken: "speech-token",
    speechApiModel: "whisper-large-v3",
  });
  assert.equal(explicitLocal.engine, "local");
  assert.equal(explicitLocal.remote?.model, "whisper-large-v3");

  const clamped = config.resolveSpeechSettings({
    speechMaxRecordingSeconds: 1000,
    speechLanguage: "auto",
  });
  assert.equal(clamped.maxRecordingSeconds, 120);
  assert.equal(clamped.language, "auto");

  const tooSmall = config.resolveSpeechSettings({
    speechMaxRecordingSeconds: 1,
  });
  assert.equal(tooSmall.maxRecordingSeconds, 5);
});

test("App routes the resolved settings to the glasses and settings UI", () => {
  const app = readRepositoryFile("src/App.tsx");
  assert.match(app, /getSpeechSettings\(\)/);
  assert.match(app, /updateSpeechSettings\(next\)/);
  assert.match(app, /<GlassesUI beeperConfig=\{apiConfig\} speechSettings=/);
  assert.match(app, /speechSettings=\{speechSettings\}/);
});

test("Local engine is lazy, worker-based, and loads from the verified cache", () => {
  const worker = readRepositoryFile("src/workers/speechWorker.ts");
  const local = readRepositoryFile("src/services/speech/localTranscriber.ts");

  assert.match(worker, /env\.allowLocalModels = false/);
  assert.match(worker, /env\.useBrowserCache = false/);
  assert.match(worker, /readCachedModelFile\(path\)/);
  assert.match(worker, /url\.origin !== scope\.location\.origin/);
  assert.match(worker, /ort-wasm-simd-threaded\.wasm\?url/);
  assert.match(worker, /new InterruptableStoppingCriteria\(\)/);
  assert.match(worker, /dtype: 'q8'/);
  assert.doesNotMatch(worker, /device: 'webgpu'/);

  assert.match(local, /new Worker\(/);
  assert.match(local, /type: 'module'/);
  assert.match(local, /let singleton: LocalSpeechTranscriber \| null = null/);
  assert.match(local, /singleton \?\?= new LocalSpeechTranscriber\(\)/);
  assert.doesNotMatch(local, /navigator\.gpu\.requestAdapter/);
});

test("Packaging keeps the microphone permission and app identity", () => {
  const manifest = JSON.parse(readRepositoryFile("app.json"));
  assert.equal(manifest.package_id, "solutions.pleiades.evenmessages");
  assert.ok(
    manifest.permissions.some((permission) => permission.name === "g2-microphone"),
  );
});

test("Production logging never records dictated content", () => {
  const glasses = readRepositoryFile("src/glasses/GlassesUI.tsx");
  const local = readRepositoryFile("src/services/speech/localTranscriber.ts");
  const worker = readRepositoryFile("src/workers/speechWorker.ts");

  for (const source of [glasses, local, worker]) {
    assert.doesNotMatch(source, /console\.log\([^)]*\b(transcript|text)\b/);
  }
  const existingSendLog = glasses.match(
    /console\.log\("\[GlassesUI\] Message sent, reloading messages:", text\)/,
  );
  assert.equal(
    existingSendLog,
    null,
    "must not log outgoing message contents",
  );
});

class FakeSpeechWorker {
  constructor() {
    this.posted = [];
    this.terminated = false;
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
  }

  postMessage(message) {
    this.posted.push(message);
    if (message.type === "init") {
      setTimeout(() => {
        this.onmessage?.({
          data: {
            type: "ready",
            loadMs: 12,
            runtime: {
              backend: "wasm",
              threads: 1,
              simd: true,
              webgpuAvailable: false,
              sharedArrayBuffer: false,
              crossOriginIsolated: false,
              hardwareConcurrency: 4,
              wasmAssetFetchMs: null,
            },
          },
        });
      }, 0);
    }
  }

  terminate() {
    this.terminated = true;
  }

  emit(data) {
    this.onmessage?.({ data });
  }

  fail(message) {
    this.onerror?.({ message });
  }
}

async function createFakeClient() {
  const { SpeechWorkerClient } = await import(
    "../src/services/speech/workerClient.ts"
  );
  const worker = new FakeSpeechWorker();
  const client = new SpeechWorkerClient(() => worker);
  return { client, worker };
}

test("Worker client reuses one worker and reports real transcription telemetry", async () => {
  const { client, worker } = await createFakeClient();
  await client.initialize(1);
  assert.equal(
    worker.posted.filter((message) => message.type === "init").length,
    1,
  );

  const first = client.transcribe(pcmFromSamples([0, 1, 2]), 1, {
    language: "fr",
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const request = worker.posted.find((message) => message.type === "transcribe");
  assert.equal(request.language, "fr");
  worker.emit({
    type: "result",
    id: request.id,
    text: " bonjour ",
    computeMs: 900,
    audioSeconds: 3,
    realTimeFactor: 0.3,
    cancelled: false,
    blockedExternalRequests: 0,
  });
  assert.equal((await first).text, " bonjour ");

  const second = client.transcribe(pcmFromSamples([0, 1]), 1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const requests = worker.posted.filter(
    (message) => message.type === "transcribe",
  );
  assert.equal(requests.length, 2);
  worker.emit({
    type: "result",
    id: requests[1].id,
    text: "salut",
    computeMs: 500,
    audioSeconds: 2,
    realTimeFactor: 0.25,
    cancelled: false,
  });
  assert.equal((await second).text, "salut");
  const stats = client.getStats();
  assert.equal(stats.firstComputeMs, 900);
  assert.equal(stats.lastComputeMs, 500);
  assert.equal(typeof stats.workerBootMs, "number");
  assert.equal(stats.runtime?.backend, "wasm");
});

test("Worker client aborts a transcription without terminating the worker", async () => {
  const { client, worker } = await createFakeClient();
  await client.initialize(1);

  const controller = new AbortController();
  const pending = client.transcribe(pcmFromSamples([0, 1]), 1, {
    signal: controller.signal,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const request = worker.posted.find((message) => message.type === "transcribe");
  controller.abort();
  await assert.rejects(
    () => pending,
    (error) => error instanceof SpeechError && error.code === "aborted",
  );
  assert.ok(
    worker.posted.some(
      (message) => message.type === "cancel" && message.id === request.id,
    ),
    "the worker must receive a cancel message",
  );
  assert.equal(worker.terminated, false, "the model worker must stay alive");

  // The worker's late result must be ignored, not crash the client.
  worker.emit({
    type: "result",
    id: request.id,
    text: "late",
    computeMs: 1,
    audioSeconds: 1,
    realTimeFactor: 1,
    cancelled: true,
  });
});

test("Worker client maps worker crashes and empty audio", async () => {
  const { client, worker } = await createFakeClient();
  await client.initialize(1);
  await assert.rejects(
    () => client.transcribe(new Uint8Array(), 1),
    (error) => error instanceof SpeechError && error.code === "empty-audio",
  );
  worker.fail("boom");
  client.dispose();
  assert.equal(worker.terminated, true);
});

test("Worker client rejects a second load failure and allows retry", async () => {
  const { SpeechWorkerClient } = await import(
    "../src/services/speech/workerClient.ts"
  );
  let attempts = 0;
  const failing = {
    postMessage(message) {
      if (message.type === "init") {
        setTimeout(() => {
          this.onmessage?.({
            data: { type: "error", code: "model-load", message: "no backend" },
          });
        }, 0);
      }
    },
    terminate() {},
    onmessage: null,
    onerror: null,
    onmessageerror: null,
  };
  const client = new SpeechWorkerClient(() => {
    attempts += 1;
    return failing;
  });
  await assert.rejects(
    () => client.initialize(1),
    (error) => error instanceof SpeechError && error.code === "model-load",
  );
  assert.equal(attempts, 1);
  await assert.rejects(() => client.initialize(1));
  assert.equal(attempts, 2, "a failed load must not stay memoized");
});

test("Debug console splits glasses and web logs and opens on five quick taps", async () => {
  const debug = await import("../src/utils/debugLog.ts");

  const glassesEntry = debug.pushDebugLog(
    "glasses",
    "error",
    "[GlassesUI] Startup page: invalid (12ms)",
  );
  const webEntry = debug.pushDebugLog("web", "info", "App ready");
  assert.equal(glassesEntry.scope, "glasses");
  assert.equal(webEntry.scope, "web");
  assert.deepEqual(debug.getDebugLogs("glasses").at(-1)?.scope, "glasses");
  assert.deepEqual(debug.getDebugLogs("web").at(-1)?.scope, "web");

  // Console lines from the glasses renderer are routed to the glasses tab.
  assert.equal(
    debug.classifyScope("[PageSender] page rejected"),
    "glasses",
  );
  assert.equal(debug.classifyScope("[App] Connected to API"), "web");

  // Five taps inside the window open the console once; a slow sequence does not.
  const fast = debug.createRapidTapDetector();
  const results = [0, 100, 200, 300, 400].map((offset) => fast(1000 + offset));
  assert.deepEqual(results, [false, false, false, false, true]);

  const slow = debug.createRapidTapDetector();
  assert.deepEqual(
    [0, 900, 1800, 2700, 3600, 4500].map((offset) => slow(offset)),
    [false, false, false, false, false, false],
  );

  // After firing, the detector needs another full sequence.
  assert.equal(fast(1000 + 450), false);

  debug.clearDebugLogs("glasses");
  assert.equal(debug.getDebugLogs("glasses").length, 0);

  const devMode = readRepositoryFile("src/components/DevModeUI.tsx");
  assert.match(devMode, /createRapidTapDetector\(\)/);
  assert.match(devMode, /data-testid="footer-debug-trigger"/);
  assert.match(devMode, /<DebugConsole onClose=/);
  assert.match(devMode, /event\.stopPropagation\(\)/);

  const console_ = readRepositoryFile("src/components/DebugConsole.tsx");
  assert.match(console_, /Glasses app/);
  assert.match(console_, /Web UI/);
  assert.match(console_, /message-lens:retry-glasses/);
});

test("Glasses rendering creates the required start-up page first", () => {
  const glasses = readRepositoryFile("src/glasses/GlassesUI.tsx");

  assert.match(
    glasses,
    /bridge\.createStartUpPageContainer\(/,
    "the host requires a start-up page before any rebuild",
  );
  assert.match(glasses, /StartUpPageCreateResult\.normalize\(result\)/);
  assert.match(
    glasses,
    /step = await createStartupPage\(bridge\)/,
    "the first render must create the start-up page",
  );
  assert.match(
    glasses,
    /startupPageReadyRef\.current = step === "ready"/,
    "only an accepted page marks the start-up as done",
  );
  assert.match(
    glasses,
    /startupPageReadyRef\.current = false;[\s\S]*?void flushGlassesDisplayRef\.current\(\);/,
    "the debug console must be able to retry the launch",
  );
  assert.match(glasses, /glassesLog\("error", "Failed to render glasses display"/);

  // The debug capture must be installed before React mounts.
  const main = readRepositoryFile("src/main.tsx");
  assert.match(main, /installDebugLogCapture\(\)/);
  assert.ok(
    main.indexOf("installDebugLogCapture()") <
      main.indexOf("ReactDOM.createRoot"),
    "console capture must be installed before rendering",
  );
});

test("Start-up attempts wait for a live glasses link", () => {
  const glasses = readRepositoryFile("src/glasses/GlassesUI.tsx");

  assert.match(
    glasses,
    /async function getGlassesLinkState\(bridge: EvenAppBridge\): Promise<LinkState>/,
    "the link state must distinguish connected, connecting and unreported",
  );
  assert.match(
    glasses,
    /if \(link === "connecting"\) \{[\s\S]*?return "deferred";/,
    "a page must not be sent while the glasses are still connecting",
  );
  assert.match(
    glasses,
    /if \(link === "unknown"\) \{[\s\S]*?return "unknown-link";/,
    "an unreported host must still attempt, without burning the layout rotation",
  );
  assert.match(
    glasses,
    /MAX_UNKNOWN_LINK_ATTEMPTS/,
    "an unreported host that keeps refusing must eventually rotate and give up",
  );
  assert.match(
    glasses,
    /step === "deferred" \|\| step === "unknown-link"[\s\S]*?\}, nextStartupPollDelayMs\);/,
    "both early states retry on their own, without using the rejection backoff",
  );
  assert.match(
    glasses,
    /MAX_STARTUP_RESUMES/,
    "a reconnect must not re-run a full rotation forever",
  );
});

test("Glasses start-up page retries with backoff and reacts to device status", () => {
  const glasses = readRepositoryFile("src/glasses/GlassesUI.tsx");

  assert.match(
    glasses,
    /startupRetryTimeoutRef\.current = setTimeout\(/,
    "a rejected start-up page must be retried instead of looping immediately",
  );
  assert.match(
    glasses,
    /Math\.min\(\s*8000,\s*500 \* 2 \*\* \(startupAttemptRef\.current - 1\),\s*\)/,
    "retries must back off instead of hammering the host",
  );
  assert.match(
    glasses,
    /bridge\.onDeviceStatusChanged\(/,
    "the app must retry as soon as the glasses report connected",
  );
  assert.match(glasses, /Glasses connected; creating start-up page/);
  assert.match(
    glasses,
    /Glasses connection at rejection: \$\{await describeGlassesConnection\(\s*bridge,\s*\)\}/,
    "a rejected page must log the device connection state",
  );
  assert.match(glasses, /bridge\.getDeviceInfo\(\)/);
  assert.match(
    glasses,
    /const STARTUP_CANDIDATES: StartupCandidate\[\] = \[/,
    "the host rejection must be worked around by trying known layouts",
  );
  assert.match(glasses, /message-lens:probe-startup/);
  assert.match(
    glasses,
    /startupCandidateIndex =\s*\(startupCandidateIndex \+ 1\) % STARTUP_CANDIDATES\.length/,
    "a rejected layout must advance to the next one",
  );
  assert.doesNotMatch(
    glasses,
    /resetGlassesPage/,
    "the app must not close the page before each create attempt",
  );
  assert.match(
    glasses,
    /startupGaveUp = true/,
    "a full rotation of rejected layouts must stop the retry loop",
  );
  assert.doesNotMatch(
    glasses,
    /navigator\.userAgent/,
    "layout rotation must not depend on a User-Agent guess",
  );
});
