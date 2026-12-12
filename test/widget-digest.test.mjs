import assert from "node:assert/strict";
import test from "node:test";

const digest = await import("../server/lib/digest.mjs");
const {
  CARD_COLUMNS,
  EXPANDED_COLUMNS,
  MAX_CONTAINER_BYTES,
  buildDigest,
  clip,
  composeRow,
  formatRelativeTime,
  platformTag,
} = digest;

const NOW = Date.parse("2026-12-11T09:00:00Z");
const minutesAgo = (minutes) =>
  new Date(NOW - minutes * 60_000).toISOString();

function chat(overrides = {}) {
  return {
    id: "c1",
    title: "Blandine",
    accountId: "whatsapp",
    unreadCount: 1,
    lastActivity: minutesAgo(3),
    isMuted: false,
    isArchived: false,
    previewText: "Tu es dispo ce soir ?",
    ...overrides,
  };
}

test("relative time matches the glasses inbox buckets", () => {
  assert.equal(formatRelativeTime(minutesAgo(0), NOW), "now");
  assert.equal(formatRelativeTime(minutesAgo(9), NOW), "9m");
  assert.equal(formatRelativeTime(minutesAgo(60), NOW), "1h");
  assert.equal(formatRelativeTime(minutesAgo(60 * 30), NOW), "1d");
  assert.equal(formatRelativeTime(minutesAgo(60 * 24 * 9), NOW), "1w");
  assert.equal(formatRelativeTime(undefined, NOW), "");
  assert.equal(formatRelativeTime("nope", NOW), "");
});

test("platform tags cover the accounts a Beeper user has", () => {
  assert.equal(platformTag("whatsapp"), "WA");
  assert.equal(platformTag("signal"), "SI");
  assert.equal(platformTag("telegram"), "TG");
  assert.equal(platformTag("imessage"), "IM");
  assert.equal(platformTag("discord"), "DC");
  assert.equal(platformTag("beeper"), "BP");
  assert.equal(platformTag(""), "--");
  assert.equal(platformTag("zulip"), "ZU");
});

test("rows never exceed the column budget", () => {
  for (const columns of [20, CARD_COLUMNS, EXPANDED_COLUMNS]) {
    const row = composeRow({
      tag: "WA",
      name: "Blandine Dupont",
      time: "12m",
      count: 3,
      preview: "Tu es dispo ce soir ?",
      columns,
    });
    assert.ok(row.length <= columns, `${row.length} > ${columns}: ${row}`);
  }
  assert.match(
    composeRow({ tag: "WA", name: "Hugo", time: "2m", count: 2, columns: CARD_COLUMNS }),
    /2$/,
    "unread count is appended when above one",
  );
  assert.doesNotMatch(
    composeRow({ tag: "WA", name: "Hugo", time: "2m", count: 1, columns: CARD_COLUMNS }),
    /1$/,
    "a single unread message needs no count",
  );
});

test("long names are clipped instead of pushing the time off the row", () => {
  const row = composeRow({
    tag: "TG",
    name: "Famille Élargie de Montclar",
    time: "2w",
    count: 9,
    columns: CARD_COLUMNS,
  });
  assert.equal(row.length, CARD_COLUMNS);
  assert.ok(row.endsWith("2w 9"), `time column lost: ${row}`);
});

test("digest puts unread chats first and counts them", () => {
  const result = buildDigest({
    now: NOW,
    chats: [
      chat({ id: "read", title: "Hugo", unreadCount: 0, lastActivity: minutesAgo(1) }),
      chat({ id: "unread-old", title: "Blandine", unreadCount: 2, lastActivity: minutesAgo(40) }),
      chat({ id: "unread-new", title: "Famille", accountId: "telegram", unreadCount: 1, lastActivity: minutesAgo(4) }),
    ],
  });

  assert.equal(result.unreadTotal, 3);
  assert.equal(result.unreadChats, 2);
  assert.equal(result.headline, "3 unread in 2 chats");
  const first = result.card.split("\n")[0];
  assert.ok(first.includes("TG"), `newest unread chat first: ${first}`);
  assert.ok(result.card.split("\n").length <= 6);
});

test("muted and archived chats never bump the headline", () => {
  const result = buildDigest({
    now: NOW,
    chats: [
      chat({ id: "muted", isMuted: true, unreadCount: 5 }),
      chat({ id: "archived", isArchived: true, unreadCount: 4 }),
    ],
  });
  assert.equal(result.unreadTotal, 0);
  assert.equal(result.headline, "Inbox clear");
});

test("the card and expanded views carry different detail", () => {
  const result = buildDigest({
    now: NOW,
    chats: [chat({ previewText: "Le colis est arrivé à la maison" })],
  });
  assert.equal(result.card.split("\n")[0].includes("colis"), false);
  assert.equal(result.expanded.split("\n")[0].includes("colis"), true);
  assert.ok(result.expanded.split("\n")[0].length <= EXPANDED_COLUMNS);
});

test("a clear inbox still lists recent chats", () => {
  const result = buildDigest({
    now: NOW,
    chats: [chat({ unreadCount: 0, previewText: "merci !" })],
  });
  assert.equal(result.headline, "Inbox clear");
  assert.ok(result.card.includes("Blandine"));
});

test("no chats renders a placeholder instead of an empty container", () => {
  const result = buildDigest({ chats: [], now: NOW });
  assert.equal(result.headline, "No chats yet");
  assert.ok(result.card.length > 0);
  assert.ok(result.expanded.length > 0);
});

test("container text stays inside the 512-byte refresh budget", () => {
  const chats = Array.from({ length: 20 }, (_, index) =>
    chat({
      id: `c${index}`,
      title: `Conversation très longue numéro ${index}`,
      unreadCount: index + 1,
      previewText: "un message assez long pour peser dans le budget".repeat(3),
    }),
  );
  const result = buildDigest({ now: NOW, chats });
  assert.ok(Buffer.byteLength(result.card, "utf8") <= MAX_CONTAINER_BYTES);
  assert.ok(Buffer.byteLength(result.expanded, "utf8") <= MAX_CONTAINER_BYTES);
});

test("clip collapses whitespace and marks the cut", () => {
  assert.equal(clip("  hello   there ", 20), "hello there");
  assert.equal(clip("abcdefghij", 5), "abcd~");
  assert.equal(clip("abc", 0), "");
});
