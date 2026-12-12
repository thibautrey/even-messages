import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { createWidgetServer } = await import("../server/index.mjs");
const { createStore, recordEvent } = await import("../server/lib/notifications.mjs");

const NOW = Date.parse("2026-12-11T09:00:00Z");

const chats = [
  {
    id: "wa-1",
    title: "Blandine",
    accountId: "whatsapp",
    unreadCount: 2,
    lastActivity: new Date(NOW - 4 * 60_000).toISOString(),
    isMuted: false,
    isArchived: false,
    previewText: "Tu es dispo ce soir ?",
  },
  {
    id: "tg-1",
    title: "Famille",
    accountId: "telegram",
    unreadCount: 0,
    lastActivity: new Date(NOW - 90 * 60_000).toISOString(),
    isMuted: false,
    isArchived: false,
    previewText: "à 20h",
  },
];

async function withServer(run) {
  const config = {
    pairCode: "correct-horse",
    stateFile: join(mkdtempSync(join(tmpdir(), "lens-")), "state.json"),
    port: 0,
  };
  const beeper = {
    async listChats() {
      return chats;
    },
    async getChat() {
      return chats[0];
    },
  };
  const store = createStore(NOW - 60 * 60_000);
  const server = createWidgetServer({ config, beeper, store, now: () => NOW });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    await run({ base, store, config });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("the widget endpoint returns the summary for a paired phone", async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/widget?pair=correct-horse`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.headline, "2 unread in 1 chat");
    assert.match(body.card, /WA Blandine/);
    assert.match(body.expanded, /Tu es dispo/);
    assert.ok(Buffer.byteLength(body.card, "utf8") <= 512);
  });
});

test("a wrong or missing pair code never leaks the inbox", async () => {
  await withServer(async ({ base }) => {
    for (const query of ["?pair=nope", ""]) {
      const body = await (await fetch(`${base}/widget${query}`)).json();
      assert.equal(body.headline, "Widget code refused");
      assert.doesNotMatch(JSON.stringify(body), /Blandine/);
    }
  });
});

test("the widget server without a pair code refuses to serve data", async () => {
  const config = { pairCode: "", stateFile: join(tmpdir(), "unused.json"), port: 0 };
  const server = createWidgetServer({
    config,
    beeper: { listChats: async () => chats },
    store: createStore(NOW),
    now: () => NOW,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const body = await (await fetch(`http://127.0.0.1:${port}/widget?pair=`)).json();
    assert.match(body.headline, /not paired/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("notify hands over one event then keeps it until acknowledged", async () => {
  await withServer(async ({ base, store }) => {
    recordEvent(store, {
      id: "msg-1",
      chatId: "wa-1",
      chatTitle: "Blandine",
      senderName: "Blandine",
      text: "tu es dispo ?",
      ts: NOW - 30_000,
    });

    const first = await fetch(`${base}/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-EvenHub-Recipient-Id": "phone-1" },
      body: JSON.stringify({ receivedIds: [] }),
    });
    assert.equal(first.status, 200);
    const delivered = await first.json();
    assert.equal(delivered.notification.id, "msg-1");
    assert.equal(delivered.notification.title, "Blandine");

    // The App has not accepted it yet: the same event must not be resent.
    const second = await fetch(`${base}/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-EvenHub-Recipient-Id": "phone-1" },
      body: JSON.stringify({ receivedIds: [] }),
    });
    assert.equal((await second.json()).available, false);

    // Acknowledged: queue empty for that recipient.
    const ack = await fetch(`${base}/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-EvenHub-Recipient-Id": "phone-1" },
      body: JSON.stringify({ receivedIds: ["msg-1"] }),
    });
    assert.equal((await ack.json()).available, false);
  });
});

test("a second phone still receives an event the first one consumed", async () => {
  await withServer(async ({ base, store }) => {
    recordEvent(store, {
      id: "msg-2",
      chatId: "wa-1",
      chatTitle: "Blandine",
      senderName: "Blandine",
      text: "coucou",
      ts: NOW - 20_000,
    });
    for (const phone of ["phone-a", "phone-b"]) {
      const response = await fetch(`${base}/notify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-EvenHub-Recipient-Id": phone },
        body: JSON.stringify({ receivedIds: [] }),
      });
      const body = await response.json();
      assert.equal(body.notification.id, "msg-2", `${phone} missed the event`);
      await fetch(`${base}/notify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-EvenHub-Recipient-Id": phone },
        body: JSON.stringify({ receivedIds: ["msg-2"] }),
      });
    }
  });
});

test("bad JSON is rejected without breaking the next poll", async () => {
  await withServer(async ({ base }) => {
    const bad = await fetch(`${base}/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{oops",
    });
    assert.equal(bad.status, 400);
    const ok = await fetch(`${base}/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receivedIds: [] }),
    });
    assert.equal(ok.status, 200);
  });
});

test("the settings page can probe the endpoint cross-origin", async () => {
  await withServer(async ({ base }) => {
    const preflight = await fetch(`${base}/widget?pair=correct-horse`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173" },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    const response = await fetch(`${base}/health`);
    const health = await response.json();
    assert.equal(health.ok, true);
    assert.equal(health.pairConfigured, true);
  });
});

test("beeper failures degrade to a readable message", async () => {
  const config = { pairCode: "code", stateFile: join(tmpdir(), "unused.json"), port: 0 };
  const server = createWidgetServer({
    config,
    beeper: {
      async listChats() {
        throw new Error("ECONNREFUSED");
      },
    },
    store: createStore(NOW),
    now: () => NOW,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const body = await (await fetch(`http://127.0.0.1:${port}/widget?pair=code`)).json();
    assert.equal(body.headline, "Cannot reach Beeper");
    assert.match(body.card, /Beeper Desktop/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
