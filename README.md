# Message Lens

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Even%20G2%20Glasses-6366f1?style=for-the-badge" alt="Platform">
  <img src="https://img.shields.io/badge/Framework-React-61dafb?style=for-the-badge" alt="Framework">
  <img src="https://img.shields.io/badge/Backend-Beeper%20API-e1306c?style=for-the-badge" alt="Backend">
  <img src="https://img.shields.io/badge/License-MIT-green?style=for-the-badge" alt="License">
</p>

<p align="center">
  Read and reply to messages from WhatsApp, Signal, Telegram, and more — directly from your Even G2 smart glasses.
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/evenrealities/.github/main/even-g2.png" alt="Even G2 Glasses" width="400">
</p>

---

## ✨ Features

- **📱 Multi-Platform Support** — Connect WhatsApp, Signal, Telegram, and any Beeper-supported messaging service
- **👓 Glasses-First UX** — Bordered inbox cards and reply bubbles sized for Even G2's 576×288 display
- **📥 Inbox First** — Chats open straight away; platform filters live in the native menu, no account screen
- **⚡ Quick Replies** — Tap any bubble to reply to that message
- **🔔 Unread Badges** — Per-chat counts plus the relative age of the last message
- **🔄 Real-time Sync** — Messages update automatically via Beeper Desktop API
- **🗂️ Dashboard Widget** — Unread summary on the glasses Dashboard, Card and Expanded views
- **🔕 Choose What Interrupts You** — Optional per-message notifications, muted chats stay quiet
- **💻 Dev Mode** — Full web interface for development and testing

---

## 📸 Screenshots

<p align="center">
  <img src="./docs/screenshots/inbox.png" alt="Inbox on the glasses" width="46%">
  <img src="./docs/screenshots/thread.png" alt="Conversation on the glasses" width="46%">
</p>
<p align="center">
  <img src="./docs/screenshots/reply.png" alt="Quick replies on the glasses" width="46%">
</p>

Generated from the dev harness with mock conversations and CC0 portraits
(`/?lens-preview=inbox|thread|reply`).

---

## 🚀 Quick Start

### Prerequisites

- Node.js 18+
- [Beeper Desktop](https://www.beeper.com/) running locally
- Even G2 smart glasses (optional, works in browser for dev)

### Installation

```bash
# Clone the repository
git clone git@github.com:thibautrey/even-messages.git
cd even-messages

# Install dependencies
npm install

# Run the app locally
npm run dev
```

### Configuration

#### Set up Beeper Desktop

1. In Beeper Desktop, open **Settings → Integrations**.
2. Under **Beeper Desktop API**, turn on **Allow connections**.
3. Under **Approved connections**, select the plus button to **Create a new token for Beeper Desktop API**.
4. **Allow sensitive actions** lets the token send messages and modify your account. Enable it only if you want Message Lens to send replies, then create and copy the token.

<p align="center">
  <img src="./public/beeper-desktop-setup/01-integrations.png" alt="Beeper Desktop Integrations settings with Allow connections enabled" width="700">
</p>

<p align="center">
  <img src="./public/beeper-desktop-setup/02-approved-connections.png" alt="Beeper Desktop Approved connections with the add button" width="700">
</p>

<p align="center">
  <img src="./public/beeper-desktop-setup/03-create-access-token.png" alt="Beeper Desktop dialog with a callout that Allow sensitive actions can send messages and modify your account; enable it only for replies" width="700">
</p>

> **Support note:** Please do not ask the Beeper Developer Community for help using Message Lens. It is for people building integrations, not end-user support.

#### Connect Message Lens

1. Open the app at `http://localhost:5173`.
2. Click **Settings** in the top-right corner.
3. Enter your Beeper Desktop API credentials:
   - **Base URL**: `http://localhost:23373`
   - **Token**: The access token you created above

---

## 📖 Usage

### Glasses Controls

| Gesture | Action |
|---------|--------|
| Scroll Up/Down | Navigate list |
| Tap | Select / Confirm |
| Double-tap | Go back |

### Screen Flow

```
┌─────────────┐
│    INBOX    │  Bordered cards: avatar, name, platform
└──────┬──────┘  tag, relative time, preview, unread badge
       │
       ▼
┌─────────────┐
│   THREAD    │  Bubbles: incoming left, outgoing right
└──────┬──────┘
       │ tap a bubble
       ▼
┌─────────────┐
│    REPLY    │  Presets, dictation or typed text
└─────────────┘
```

The account list is gone: the native menu (up to 9 accounts) filters the
inbox in place while keeping the card geometry stable.

### Display Conventions

```
Inbox - 3 new                         14:30   ← Header, unread + clock
┌──────────────────────────────────────────┐
│ (WA) ▸ Alice          WA            2m   │   ← Selected card
│      Hey! Are you coming tonight?     3  │
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐
│ (TG)   Bob            TG           15m   │
│      The meeting is at 3pm            1  │
└──────────────────────────────────────────┘
▲▼ scroll 1/12  Click:open  2x:exit         ← Footer hints
```

**Inbox card:** platform avatar, `▸` selection marker, chat title, two-letter
platform tag (`WA`, `TG`, `DC`, `SI`, …), relative time (`now`, `2m`, `1h`,
`2d`, `1w`), one-line last-message preview and an unread count.

```
‹ Alice                                WA 3/8   ← Header, position in thread
 ┌────────────────────────────┐
 │ ▸ Alice - 09:38            │                   ← Incoming, left aligned
 │   Hey! Are you coming?     │
 └────────────────────────────┘
              ┌────────────────────────────┐
              │   You - 09:41              │      ← Outgoing, right aligned
              │   Yes, 8pm.                │
              └────────────────────────────┘
Click:reply  2x:back
```

**Thread bubble:** sender plus `HH:MM`, wrapped body limited to three lines,
bordered box. Tapping a bubble opens the reply screen for that message.

**Emoji:** the firmware has no emoji font. Each family is mapped to a
geometric shape it can draw (`👍 → ▲`, `❤ → ◆`, `✅ → ■`, `❌ → ×`,
`⚠ → !`…), punctuation that renders badly is normalised (`… → ...`,
curly quotes → straight), and any pictograph without a sensible stand-in is
dropped rather than shown as a tofu box.

**Media in the thread:** photos are scaled into the bubble as a dithered
green thumbnail (five brightness levels + Bayer kernel, so gradients survive
the monochrome display). Videos use their poster frame and GIFs their first
decoded frame; when no frame can be decoded the bubble falls back to a
`[Photo]` / `[Video]` line. At most four thumbnails are drawn per page, the
firmware image-container limit.

---

## 🏗️ Architecture

```
even-messages/
├── src/
│   ├── glasses/
│   │   ├── GlassesUI.tsx     # Even G2 state machine and bridge wiring
│   │   ├── inboxLayout.ts    # Pure page specs: inbox cards + thread bubbles
│   │   └── pageRenderer.ts   # Container rebuild vs. text upgrade
│   ├── components/
│   │   └── DevModeUI.tsx    # Web interface for dev
│   └── services/
│       └── beeperClient.ts   # Beeper API integration
├── public/widget/            # Dashboard widget: manifest, layout, icon
├── server/                   # Widget + notification backend (no deps)
├── scripts/                  # Manifest generation, widget validation
├── dist/                     # Production build
└── package.json
```

The Dashboard widget and its notifications are served by `server/`, a small
Node process that runs next to Beeper Desktop. See
[docs/WIDGETS_SETUP.md](docs/WIDGETS_SETUP.md).

### Key Technologies

| Technology | Purpose |
|------------|---------|
| [@evenrealities/even_hub_sdk](https://www.npmjs.com/package/@evenrealities/even_hub_sdk) | Page container API used to draw the glasses UI |
| [even-toolkit](https://www.npmjs.com/package/even-toolkit) | Gesture mapping, keyboard binding, keep-alive |
| [Vite](https://vitejs.dev/) | Build tooling |
| [TypeScript](https://www.typescriptlang.org/) | Type safety |
| CSS Modules with the semantic color tokens in `src/styles/variables.css` | Styling |

---

## 🔧 Development

### Available Scripts

```bash
npm run dev        # Start dev server with hot reload
npm run build      # Production build
npm run preview    # Preview production build
npm run pack       # Build and package messages.ehpk
npm run type-check # TypeScript only
npm test           # Node test runner (layout, widget, notification checks)
npm run widget     # Start the widget/notification server next to Beeper
npm run widget:check    # Validate the widget manifest and layout
npm run widget:manifest # Rewrite the manifest for WIDGET_BASE_URL
```

`/?lens-preview=inbox` (or `thread`, `reply`) renders the glasses pages on a
576×288 canvas in the browser, so layout changes can be checked without the
headset.

Packaging uses CLI `0.2.0` and explicitly selects our pinned SDK `0.0.16`
with `--sdk-ver`, so a newer npm SDK cannot silently change the required
Even App version. The minimum Even App version is `2.5.0`, the first release
that supports Dashboard widgets and widget notifications. Update the SDK pin,
packaging argument, and manifest floor together when upgrading the SDK.

### Testing on Glasses

1. Build the project: `npm run build`
2. Serve the `dist/` folder (or deploy to Even App)
3. Connect your Even G2 glasses
4. Navigate using tap and scroll gestures

### Browser Simulation

When running in a browser (outside Even App), keyboard controls simulate glasses:

| Key | Action |
|-----|--------|
| ↑ / ↓ | Navigate |
| Enter | Select |
| Escape | Back |

### Web Interface

The browser build mirrors the glasses structure so both surfaces stay legible
in the same way:

- **Inbox** is the default screen: account chips filter in place, and each row
  shows the platform icon, chat title, platform tag, relative time,
  last-message preview and unread badge.
- **Thread** shows bordered bubbles — incoming on the left, outgoing on the
  right — with a `Sender — HH:MM` heading and a **Reply** action that quotes
  the message you reply to.
- The existing light theme, Settings modal and Disclaimer are unchanged.

---

## 📡 API Reference

### Beeper Desktop API

The app connects to Beeper Desktop's local API:

```
Base URL: http://localhost:23373
Headers:  Authorization: Bearer <token>
```

**Endpoints Used:**
- `GET /v1/accounts` — List connected accounts
- `GET /v1/chats` — List conversations
- `GET /v1/messages/:chatId` — Fetch messages
- `POST /v1/messages/:chatId` — Send message

---

## 🎙️ Voice replies (on-device)

Message Lens transcribes voice replies locally in the Even App WebView.

- **Engine:** [Transformers.js](https://github.com/huggingface/transformers.js) with
  **Whisper Tiny multilingual** (`Xenova/whisper-tiny`, revision
  `5332fcc35e32a33b86612b9a57a89be7906102b1`), ONNX Runtime Web (WASM), q8 weights.
- **Model size:** 41.6 MB across 7 files, verified by SHA-256 on download.
- **Runtime:** module Web Worker on the phone. WASM/SIMD is required; threads are used only
  when `SharedArrayBuffer` and cross-origin isolation are both available. WebGPU is detected
  but never required.
- **Languages:** French (default), English, or automatic detection.
- **Privacy:** audio is never uploaded or persisted. The engine blocks every non-local
  request after initialization; only the initial model download uses the network.
- **Legacy provider:** an existing OpenAI-compatible transcription configuration is kept and
  automatically selected after upgrading. Switch back to Local in **Settings → Speech**.

### Model preparation

Nothing needs to be committed or built manually. On first use of **Voice**, the glasses show
`Downloading model... 42%` while the 7 pinned files are fetched, size- and hash-checked, and
stored in IndexedDB (Cache Storage is not durable across WebKit launches). Later launches reuse
the stored weights; if iOS evicts them, the next recording reports `Model download needed` and
clicking retries the download.

The bundled ONNX Runtime WASM binary is part of the `.ehpk`; no CDN request is made at runtime.

### On-device diagnostics

**Settings → Speech** exposes the real measurements: worker boot, model load, first and latest
transcription, processed audio duration and Real-Time Factor (`compute / audio`). It can run a
bundled 5-second French sample twice and export the report as JSON.

```json
{
  "schemaVersion": 1,
  "createdAt": "2026-11-17T20:15:00.000Z",
  "model": {
    "id": "Xenova/whisper-tiny",
    "revision": "5332fcc35e32a33b86612b9a57a89be7906102b1",
    "label": "Whisper Tiny multilingual (q8)",
    "dtype": "q8",
    "totalBytes": 43622127,
    "totalLabel": "41.6 MB"
  },
  "capabilities": {
    "webAssembly": true,
    "simd": true,
    "threads": false,
    "sharedArrayBuffer": true,
    "crossOriginIsolated": false,
    "worker": true,
    "moduleWorker": true,
    "webgpu": false,
    "secureContext": true
  },
  "runtime": {
    "backend": "wasm",
    "threads": 1,
    "simd": true,
    "webgpuAvailable": false,
    "sharedArrayBuffer": true,
    "crossOriginIsolated": false
  },
  "cache": { "cached": true, "verifiedFiles": 7, "totalFiles": 7, "cachedBytes": 43622127 },
  "timings": {
    "workerBootMs": 435,
    "modelDownloadMs": 18400,
    "modelLoadMs": 411,
    "firstTranscriptionMs": 1367,
    "lastTranscriptionMs": 1301,
    "lastAudioSeconds": 5.56,
    "lastRealTimeFactor": 0.23,
    "blockedExternalRequests": 0
  },
  "runs": [
    { "label": "bundled-fr-1", "audioSeconds": 5.56, "computeMs": 1367, "realTimeFactor": 0.25, "empty": false },
    { "label": "bundled-fr-2", "audioSeconds": 5.56, "computeMs": 1301, "realTimeFactor": 0.23, "empty": false }
  ],
  "errors": []
}
```

These figures come from desktop Chromium; treat them as a smoke benchmark only. The numbers
that matter are those exported from the iPhone WebView.

### In-app debug console

Tap the footer of the web UI **five times quickly** (anywhere on
"Message Lens" or the status badges; the Settings button is excluded) to open an
in-app console with two tabs:

- **Glasses app** — every `[GlassesUI]`, `[PageSender]` and bridge line,
  including the `createStartUpPageContainer` result.
- **Web UI** — app startup, config storage and network failures.

`Retry glasses` recreates the start-up page and redraws, `Problems` filters to
warnings/errors, and `Copy` puts the visible tab on the clipboard. Nothing is
tracked beyond the last 400 lines per tab, and no audio or message text is
logged.

### G2 validation protocol

1. Install the `.ehpk` on the Even App (iPhone, iOS 18.7) with Beeper configured.
2. Open **Settings → Speech**, keep **Local**, press **Download model**, then **Run 5 s French sample**.
   The result line must show real text (no red error) and a plausible RTF.
3. Export the JSON and confirm `cache.cached = true`, `runtime.backend = "wasm"`.
4. With Wi-Fi and cellular data disabled, reopen the app and repeat the sample. It must
   transcribe without any error; `timings.blockedExternalRequests` must be `0`.
5. On glasses: open a message → **Voice** → speak → tap. The glasses must show
   `Transcribing locally...` then the transcript with `Ready to send`; nothing is sent until
   the explicit **Send** tap. Double-tap cancels without sending.

Steps requiring a physical iPhone/G2 are not claimed as verified in this repository.

---

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

---

## 📄 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.

---

## 🙏 Acknowledgments

- [Even Realities](https://evenrealities.com/) for the G2 smart glasses platform
- [Beeper](https://www.beeper.com/) for unified messaging API
- [even-toolkit](https://www.npmjs.com/package/even-toolkit) contributors

---

<p align="center">
  Made with ❤️ for Even G2 glasses
</p>
