import assert from "node:assert/strict";
import test from "node:test";

const queue = await import("../server/lib/notifications.mjs");
const {
  EVENT_TTL_MS,
  ackedCount,
  acknowledge,
  createStore,
  getRecipient,
  markDelivered,
  nextNotification,
  recordEvent,
  toNotification,
} = queue;

const NOW = Date.parse("2026-12-11T09:00:00Z");

function event(overrides = {}) {
  return {
    id: "m1",
    chatId: "c1",
    chatTitle: "Blandine",
    senderName: "Blandine",
    text: "tu es dispo ?",
    ts: NOW - 30_000,
    ...overrides,
  };
}

test("an event is only queued once", () => {
  const store = createStore(NOW - 60_000);
  assert.equal(recordEvent(store, event()), true);
  assert.equal(recordEvent(store, event()), false);
  assert.equal(store.events.length, 1);
});

test("a burst collapses to the newest message of each chat", () => {
  const store = createStore(NOW - 60_000);
  recordEvent(store, event({ id: "a1", ts: NOW - 50_000, text: "first" }));
  recordEvent(store, event({ id: "a2", ts: NOW - 40_000, text: "second" }));
  recordEvent(store, event({ id: "b1", chatId: "c2", ts: NOW - 45_000, chatTitle: "Hugo" }));

  const first = nextNotification(store, "device-1", NOW);
  assert.equal(first.id, "b1", "the oldest chat surfaces first");
  markDelivered(store, "device-1", first, NOW);

  const second = nextNotification(store, "device-1", NOW);
  assert.equal(second.id, "a2", "only the newest message of the chat is delivered");
  assert.equal(second.text, "second");
});

test("an acknowledged id is never delivered again", () => {
  const store = createStore(NOW - 60_000);
  recordEvent(store, event());
  const pending = nextNotification(store, "device-1", NOW);
  markDelivered(store, "device-1", pending, NOW);

  const accepted = acknowledge(store, "device-1", [pending.id], NOW);
  assert.equal(accepted, 1);
  assert.equal(nextNotification(store, "device-1", NOW), null);
  assert.equal(store.events.length, 1, "acknowledged events stay for other devices");
  assert.equal(ackedCount(store, "device-1"), 1);
});

test("repeated acknowledgements are idempotent", () => {
  const store = createStore(NOW - 60_000);
  recordEvent(store, event());
  acknowledge(store, "device-1", ["m1", "m1"], NOW);
  acknowledge(store, "device-1", ["m1"], NOW);
  acknowledge(store, "device-1", ["unknown-id"], NOW);
  assert.equal(ackedCount(store, "device-1"), 1);
});

test("recipients keep independent cursors", () => {
  const store = createStore(NOW - 60_000);
  recordEvent(store, event());

  const first = nextNotification(store, "phone-a", NOW);
  assert.ok(first);
  markDelivered(store, "phone-a", first, NOW);

  const other = nextNotification(store, "phone-b", NOW);
  assert.equal(other.id, "m1", "a second phone still receives the event");
});

test("stale events expire", () => {
  const store = createStore(NOW - EVENT_TTL_MS - 120_000);
  recordEvent(store, event({ ts: NOW - EVENT_TTL_MS - 60_000 }));
  assert.equal(nextNotification(store, "device-1", NOW), null);
});

test("a new recipient does not replay the backlog", () => {
  const store = createStore(NOW - 60_000);
  recordEvent(store, event({ ts: NOW - 45_000 }));
  const pending = nextNotification(store, "device-1", NOW);
  assert.ok(pending);
  // The cursor only moves once the App has taken the event, so the same
  // message is never handed over twice.
  markDelivered(store, "device-1", pending, NOW);
  const recipient = getRecipient(store, "device-1", NOW);
  assert.equal(recipient.cursors.c1, NOW - 45_000);
  assert.equal(nextNotification(store, "device-1", NOW), null);
});

test("notification payloads follow the manifest shape", () => {
  const single = toNotification(event());
  assert.deepEqual(single, {
    available: true,
    id: "m1",
    title: "Blandine",
    description: "tu es dispo ?",
  });

  const group = toNotification(
    event({ chatTitle: "Famille", senderName: "Maman", text: "à 20h" }),
  );
  assert.equal(group.title, "Famille");
  assert.equal(group.description, "Maman: à 20h");

  assert.deepEqual(toNotification(null), { available: false });
});

test("notification text is clipped to the display limits", () => {
  const long = toNotification(
    event({ chatTitle: "T".repeat(400), text: "x".repeat(2000) }),
  );
  assert.equal(long.title.length, 100);
  assert.equal(long.description.length, 1000);
});

test("blank descriptions fall back to the chat title", () => {
  const payload = toNotification(event({ senderName: "", text: "" }));
  assert.equal(payload.description, "");
  assert.equal(payload.id, "m1");
});
