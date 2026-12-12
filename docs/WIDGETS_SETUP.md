# Dashboard widget and notifications

Message Lens can show your unread inbox on the Even G2 **Dashboard** and push a
notification when a message needs your attention.

Both features were added by Even Realities in App **2.5.0** (SDK `0.0.16`), and
both need a small server next to Beeper Desktop: the Even Realities App fetches
widget data itself, without running this WebView, so the phone must be able to
reach a URL that can read your Beeper inbox.

---

## How it fits together

```
┌──────────────────┐   HTTPS    ┌───────────────┐  Bluetooth  ┌────────────┐
│ Widget server    │ ◄───────── │ Phone         │ ──────────► │ Even G2    │
│ (next to Beeper) │ ─────────► │ Even Realities│             │ Dashboard  │
└──────────────────┘  JSON      │ App           │             │ + pop-up   │
        ▲                       └───────────────┘             └────────────┘
        │ localhost:23373
┌──────────────────┐
│ Beeper Desktop   │
└──────────────────┘
```

- **Widget data** — the App calls `data.endpoint` every 5 minutes and renders
  the `card`/`expanded` strings inside the layout declared in
  `public/widget/layout.json`.
- **Notifications** — the App calls `notify.endpoint` every 60 seconds. The
  server answers with at most one queued message and acknowledges the IDs the
  App already delivered.
- **Pair code** — the App sends `?pair=<code>` on every data request and an
  `X-EvenHub-Recipient-Id` header on every notification request. The code is
  what stops anyone else on the network from reading your summaries.

The server lives in `server/` and has no dependencies outside Node 18+.

---

## 1. Configure the server

Create `.env.local` in the repository (it is git-ignored):

```bash
BEEPER_BASE_URL=http://localhost:23373
BEEPER_TOKEN=paste-your-beeper-api-token
WIDGET_PAIR_CODE=some-long-secret-word
# Only needed while building the app, see step 3:
WIDGET_BASE_URL=https://your-machine.tailnet-xxxx.ts.net
```

| Variable | Meaning |
|----------|---------|
| `BEEPER_BASE_URL` | Where Beeper Desktop listens. `http://localhost:23373` when the server runs on the same computer as Beeper. |
| `BEEPER_TOKEN` | Token from Beeper Desktop → Settings → Integrations (read access is enough). |
| `WIDGET_PAIR_CODE` | Shared secret typed in the app settings. Pick something unguessable. |
| `WIDGET_BASE_URL` | Public HTTPS base URL the phone will use, written into the widget manifest at build time. |
| `WIDGET_PORT` | Optional, defaults to `8787`. |
| `WIDGET_STATE_FILE` | Optional, defaults to `data/widget-state.json`. |

Start it:

```bash
npm run widget        # or: npm run widget:dev  for auto-reload
```

Check it locally:

```bash
curl -s "http://127.0.0.1:8787/widget?pair=some-long-secret-word"
curl -s http://127.0.0.1:8787/health
```

You should get JSON with `headline`, `card` and `expanded`. `Widget code refused`
means the `pair` value does not match `WIDGET_PAIR_CODE`.

---

## 2. Make it reachable from the phone

The phone is already on your tailnet if Message Lens works away from home. Give
the widget server an HTTPS name on that tailnet:

```bash
tailscale serve --bg --https=443 http://127.0.0.1:8787
tailscale serve status
```

Tailscale prints the URL to use, for example
`https://your-machine.tailnet-xxxx.ts.net`. Verify it from the phone browser
before continuing:

```
https://your-machine.tailnet-xxxx.ts.net/health
```

> The Even Realities App fetches widget data over its native network path, so
> the URL must be reachable while the phone is locked and Tailscale is on.
> Store builds require HTTPS; `http://` only works for Private builds on the
> same network.

---

## 3. Build the app for that URL

The manifest is generated at build time because the host lives inside the
packaged `.ehpk`:

```bash
WIDGET_BASE_URL=https://your-machine.tailnet-xxxx.ts.net npm run pack
```

`npm run pack` rewrites `public/widget/manifest.json` (via the `prebuild` hook),
validates it with `npm run widget:check`, builds, then packages
`messages.ehpk`.

Commit nothing about your host: the generated manifest is meant to be rewritten
per deployment. A build without `WIDGET_BASE_URL` keeps a `.invalid` placeholder
and the app settings page warns about it.

---

## 4. Pair the app

1. Install the build (Private build through Even Hub → Developer hub).
2. Open **Message Lens → Settings → Widget**.
3. Paste the same `WIDGET_PAIR_CODE` and press **Save widget code**.
4. Press **Test connection**: the pane shows the headline and rows the glasses
   will display, and reports whether the server refused the code.

The code is written to Even App storage under `lensWidgetPair`, which is exactly
what the widget manifest reads (`config.pair.source.localStorage`).

---

## 5. Add the widget to the Dashboard

In the Even Realities App: **Even Hub → your app → Widget preview → Add to
Dashboard**. The Dashboard has five shared slots; the Card view is 352×288 and
the Expanded view 576×288, both fed by the same response.

Refresh happens every 5 minutes while the Even Realities App is running. When
the app is closed the glasses keep the last content.

---

## 6. Enable notifications

1. Install a **Private build** (QR preview never delivers notifications).
2. Open the plugin once so the App asks for permission → **Enable**.
3. In the Even Realities App: **Settings → General → Notifications → Glasses →
   Sources → Plugins → Message Lens** must be on, and **Display →
   Notification pop-ups** must be on to see the pop-up.
4. Send yourself a message from another account.

The server queues every message that is not yours, not muted and not archived,
then hands one over per poll, oldest chat first. A burst in one chat collapses
to its newest message, and an acknowledged ID is never repeated.

Notifications keep working when the widget is not on the Dashboard, as long as
the app is installed, logged in and glasses are bound.

---

## What the widget shows

| View | Content |
|------|---------|
| Card | Headline (`3 unread in 2 chats`) plus up to 6 rows: platform tag, chat name, age, unread count |
| Expanded | The same rows with a message preview per chat |

Unread, unmuted chats come first by recency; read chats fill the remaining rows
so the widget is never blank. Content is generated server-side, so date
formatting and truncation stay in one tested place (`server/lib/digest.mjs`).

Limits enforced by `npm run widget:check`:

- fixed 20px text, 28px line pitch, 32 ASCII columns per card row, 50 per
  expanded row;
- at most 8 text containers and 4 images per view;
- 32 UTF-8 bytes of initial content per container, 512 bytes once refreshed;
- `data.interval` and `notify.interval` at least 60 seconds.

---

## Troubleshooting

| Symptom | Cause |
|---------|-------|
| Glasses show **Pair the widget in Settings** | No code saved yet, or the widget never fetched. Save the code, then reopen the Dashboard. |
| **Widget code refused** | `WIDGET_PAIR_CODE` and the saved code differ (case, trailing space). |
| **Cannot reach Beeper** | Beeper Desktop closed, token revoked, or wrong `BEEPER_BASE_URL`. |
| Widget stays empty after a successful Test | The phone cannot reach the URL while locked: check Tailscale on the phone and `tailscale serve status`. |
| App missing from the Widget list | The manifest was rejected on install (invalid `notify` or layout). Re-run `npm run widget:check`. |
| No notifications | QR preview build, permission refused, one of the two notification switches off, or the App is foregrounded in the plugin. |
| Same notification twice | The server did not receive the acknowledgment. It is idempotent: repeated IDs are harmless. |

Server logs go to stdout: `queued <chat>` when a message is stored, and
`notification → <recipient>` when one is handed to the phone.

---

## Privacy

- The Beeper token never leaves the computer running the widget server.
- The phone only ever sends the pair code and receives display strings; no
  message history is stored on the phone by this feature.
- `data/widget-state.json` keeps queued events for one hour (cap 300) and the
  last 256 acknowledged IDs per recipient. Delete the file to reset.
- Serve the server through Tailscale rather than exposing a port on the
  internet.
