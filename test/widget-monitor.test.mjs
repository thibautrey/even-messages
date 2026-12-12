import assert from "node:assert/strict";
import test from "node:test";

const { createMessageMonitor } = await import("../server/lib/beeper.mjs");

/** Minimal stand-in for the browser WebSocket the monitor opens. */
class FakeSocket {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.listeners = new Map();
    FakeSocket.instances.push(this);
  }
  addEventListener(type, handler) {
    const list = this.listeners.get(type) || [];
    list.push(handler);
    this.listeners.set(type, list);
  }
  emit(type, event) {
    for (const handler of this.listeners.get(type) || []) handler(event);
  }
  close() {
    this.emit("close", {});
  }
}

function setup(chats, { silent = false } = {}) {
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  const events = [];
  const logs = silent ? [] : null;
  const client = {
    baseUrl: "http://127.0.0.1:23373",
    token: "tok",
    async getChat(id) {
      const chat = chats[id];
      if (!chat) throw new Error("unknown chat");
      return chat;
    },
  };
  const monitor = createMessageMonitor({
    client,
    onMessage: (event) => events.push(event),
    log: (line) => logs?.push(line),
  });
  const socket = FakeSocket.instances[0];
  socket.emit("open", {});
  return { events, socket, monitor };
}

const message = (overrides = {}) => ({
  id: "m1",
  chatID: "wa-1",
  senderName: "Blandine",
  text: "tu es dispo ?",
  type: "TEXT",
  isSender: false,
  timestamp: "2026-12-11T09:00:00.000Z",
  ...overrides,
});

const chats = {
  "wa-1": { id: "wa-1", title: "Blandine", isMuted: false, isArchived: false },
  "wa-muted": { id: "wa-muted", title: "Promos", isMuted: true, isArchived: false },
  "wa-archived": { id: "wa-archived", title: "Vieux", isMuted: false, isArchived: true },
};

test("the monitor connects to the Beeper websocket with the token", () => {
  const { monitor } = setup(chats);
  assert.match(FakeSocket.instances[0].url, /^ws:\/\/127\.0\.0\.1:23373\/v1\/ws\?access_token=tok$/);
  monitor.close();
});

test("an incoming message becomes a notification event", async () => {
  const { events, socket, monitor } = setup(chats);
  socket.emit("message", { data: JSON.stringify({ type: "message.upserted", data: message() }) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    id: "m1",
    chatId: "wa-1",
    chatTitle: "Blandine",
    senderName: "Blandine",
    text: "tu es dispo ?",
    ts: Date.parse("2026-12-11T09:00:00.000Z"),
  });
  monitor.close();
});

test("own messages, muted chats and archived chats are ignored", async () => {
  const { events, socket, monitor } = setup(chats);
  const frames = [
    { type: "message.upserted", data: message({ id: "own", isSender: true }) },
    { type: "message.upserted", data: message({ id: "muted", chatID: "wa-muted" }) },
    { type: "message.upserted", data: message({ id: "archived", chatID: "wa-archived" }) },
    { type: "chat.upserted", data: { id: "wa-1" } },
  ];
  for (const frame of frames) socket.emit("message", { data: JSON.stringify(frame) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, []);
  monitor.close();
});

test("media messages are described instead of dropped", async () => {
  const { events, socket, monitor } = setup(chats);
  socket.emit("message", {
    data: JSON.stringify({
      type: "message.upserted",
      data: message({ id: "img", text: "", type: "IMAGE", attachments: [{ type: "img" }] }),
    }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events[0].text, "[Photo]");
  monitor.close();
});

test("a malformed frame never breaks the stream", async () => {
  const { events, socket, monitor } = setup(chats);
  socket.emit("message", { data: "{not json" });
  socket.emit("message", { data: JSON.stringify({ type: "message.upserted", data: { id: "" } }) });
  socket.emit("message", { data: JSON.stringify({ type: "message.upserted", data: message({ id: "ok" }) }) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.length, 1);
  assert.equal(events[0].id, "ok");
  monitor.close();
});
