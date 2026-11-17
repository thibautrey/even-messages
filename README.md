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
- **💻 Dev Mode** — Full web interface for development and testing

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
├── dist/                     # Production build
└── package.json
```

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
npm test           # Node test runner (layout + setup checks)
```

`/?lens-preview=inbox` (or `thread`, `reply`) renders the glasses pages on a
576×288 canvas in the browser, so layout changes can be checked without the
headset.

Packaging uses CLI `0.2.0` and explicitly selects our pinned SDK `0.0.16`
with `--sdk-ver`, so a newer npm SDK cannot silently change the required
Even App version. The minimum Even App version is `2.2.10`, matching this
SDK's published `minAppVersion`. Update the SDK pin, packaging argument, and
manifest floor together when upgrading the SDK.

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
