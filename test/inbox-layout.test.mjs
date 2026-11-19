import assert from "node:assert/strict";
import test from "node:test";

const layout = await import("../src/glasses/inboxLayout.ts");
const { describeChatPreview } = await import("../src/utils/chatPreview.ts");
const { normalizeChat } = await import("../src/services/beeperClient.ts");
const { buildBeeperAssetUrl, isBeeperOwnedUrl } = await import(
  "../src/utils/beeperAssets.ts",
);

const {
  alignRow,
  auditPage,
  buildBubbleLines,
  buildInboxPage,
  buildThreadPage,
  formatClockTime,
  formatRelativeTime,
  getInboxWindow,
  getPlatformTag,
  packThreadBubbles,
  fromFullwidth,
  stripUnsupportedChars,
  GLASSES_HEIGHT,
  GLASSES_WIDTH,
  INBOX_CARD_COUNT,
  MAX_PAGE_CONTAINERS,
  MAX_PAGE_IMAGE_CONTAINERS,
  MAX_PAGE_TEXT_CONTAINERS,
  PAGE_COLUMNS,
  THREAD_MEDIA_HEIGHT,
  THREAD_MEDIA_WIDTH,
  THREAD_BUBBLE_MAX_LINES,
  truncateName,
} = layout;

const NOW = Date.parse("2026-11-17T09:41:00Z");
const minutesAgo = (minutes) =>
  new Date(NOW - minutes * 60_000).toISOString();

function chat(overrides = {}) {
  return {
    id: "chat-1",
    title: "Alice",
    accountId: "whatsapp",
    unreadCount: 0,
    lastActivity: minutesAgo(2),
    previewText: "Hey! Are you coming tonight?",
    ...overrides,
  };
}

test("relative time buckets match the inbox style", () => {
  assert.equal(formatRelativeTime(minutesAgo(0), NOW), "now");
  assert.equal(formatRelativeTime(new Date(NOW - 30_000).toISOString(), NOW), "now");
  assert.equal(formatRelativeTime(minutesAgo(2), NOW), "2m");
  assert.equal(formatRelativeTime(minutesAgo(59), NOW), "59m");
  assert.equal(formatRelativeTime(minutesAgo(60), NOW), "1h");
  assert.equal(formatRelativeTime(minutesAgo(60 * 23), NOW), "23h");
  assert.equal(formatRelativeTime(minutesAgo(60 * 24), NOW), "1d");
  assert.equal(formatRelativeTime(minutesAgo(60 * 24 * 6), NOW), "6d");
  assert.equal(formatRelativeTime(minutesAgo(60 * 24 * 7), NOW), "1w");
});

test("relative time ignores missing or invalid timestamps", () => {
  assert.equal(formatRelativeTime(undefined, NOW), "");
  assert.equal(formatRelativeTime("not a date", NOW), "");
  assert.equal(formatRelativeTime("", NOW), "");
});

test("relative time clamps future timestamps to now", () => {
  const future = new Date(NOW + 5 * 60_000).toISOString();
  assert.equal(formatRelativeTime(future, NOW), "now");
});

test("clock time is HH:MM", () => {
  assert.match(formatClockTime(minutesAgo(5)), /^\d{2}:\d{2}$/);
  assert.equal(formatClockTime(undefined), "");
  assert.equal(formatClockTime("nope"), "");
});

test("platform tags cover known accounts and fall back predictably", () => {
  assert.equal(getPlatformTag("whatsapp"), "WA");
  assert.equal(getPlatformTag("telegram"), "TG");
  assert.equal(getPlatformTag("Discord"), "DC");
  assert.equal(getPlatformTag("signal"), "SI");
  assert.equal(getPlatformTag("beeper"), "BP");
  assert.equal(getPlatformTag("matrix"), "MX");
  assert.equal(getPlatformTag("whatsapp-local"), "WA");
  assert.equal(getPlatformTag("zulip"), "ZU");
  assert.equal(getPlatformTag(""), "--");
});

test("chat preview prefers text and explains media", () => {
  assert.equal(describeChatPreview(undefined), "No messages yet");
  assert.equal(describeChatPreview({}), "No messages yet");
  assert.equal(
    describeChatPreview({ text: "  hello   there " }),
    "hello there",
  );
  assert.equal(
    describeChatPreview({ text: "on my way", isSender: true }),
    "You: on my way",
  );
  assert.equal(describeChatPreview({ type: "IMAGE" }), "[Photo]");
  assert.equal(describeChatPreview({ type: "voice" }), "[Voice note]");
  assert.equal(describeChatPreview({ type: "FILE" }), "[File]");
  assert.equal(describeChatPreview({ type: "LOCATION" }), "[Location]");
  assert.equal(describeChatPreview({ hasAttachment: true }), "[Attachment]");
});

test("chat normalization keeps a preview only when populated", () => {
  const withPreview = normalizeChat({
    id: "c1",
    preview: {
      text: "hi",
      senderName: "Alice",
      isSender: false,
      type: "TEXT",
      attachments: [{ type: "image" }],
    },
  });
  assert.deepEqual(withPreview.preview, {
    text: "hi",
    senderName: "Alice",
    isSender: false,
    type: "TEXT",
    hasAttachment: true,
  });

  const empty = normalizeChat({ id: "c2", preview: {} });
  assert.equal(empty.preview, undefined);
  assert.equal(normalizeChat(null), null);
});

test("names truncate to the first word plus initial", () => {
  assert.equal(truncateName("Alice", 10), "Alice");
  assert.equal(truncateName("Alice Wonderland", 10), "Alice W");
  assert.equal(truncateName("Christopher", 5), "Chri~");
});

test("alignRow pads to the requested column width", () => {
  const row = alignRow("left", "2m", PAGE_COLUMNS);
  assert.equal(row.length, PAGE_COLUMNS);
  assert.ok(row.startsWith("left"));
  assert.ok(row.endsWith("2m"));

  const overflowing = alignRow("a".repeat(40), "2m", PAGE_COLUMNS);
  assert.equal(overflowing.length, PAGE_COLUMNS);
});

test("inbox window keeps the selection visible", () => {
  assert.deepEqual(getInboxWindow(0, 0), { start: 0, visibleCount: 0 });
  assert.deepEqual(getInboxWindow(2, 1), { start: 0, visibleCount: 2 });
  assert.deepEqual(getInboxWindow(10, 0), {
    start: 0,
    visibleCount: INBOX_CARD_COUNT,
  });
  assert.deepEqual(getInboxWindow(10, 9), {
    start: 10 - INBOX_CARD_COUNT,
    visibleCount: INBOX_CARD_COUNT,
  });
  const middle = getInboxWindow(10, 5);
  assert.ok(middle.start <= 5);
  assert.ok(middle.start + middle.visibleCount > 5);
});

test("inbox page renders bordered cards with avatars and metadata", () => {
  const chats = Array.from({ length: 6 }, (_, index) =>
    chat({ id: `c${index}`, title: `Chat ${index}`, unreadCount: index }),
  );
  const result = buildInboxPage({
    chats,
    highlightedIndex: 4,
    now: NOW,
  });

  assert.equal(result.visibleCount, INBOX_CARD_COUNT);
  assert.ok(result.windowStart <= 4);
  assert.ok(result.windowStart + result.visibleCount > 4);
  assert.equal(result.page.images.length, INBOX_CARD_COUNT);

  const audit = auditPage(result.page);
  assert.deepEqual(audit.issues, []);
  assert.ok(audit.textContainers <= MAX_PAGE_TEXT_CONTAINERS);
  assert.ok(audit.imageContainers <= MAX_PAGE_IMAGE_CONTAINERS);
  assert.ok(audit.totalContainers <= MAX_PAGE_CONTAINERS);

  const cards = result.page.texts.filter((text) =>
    text.name.startsWith("inbox-card"),
  );
  assert.equal(cards.length, INBOX_CARD_COUNT);
  for (const card of cards) {
    assert.equal(card.borderWidth, 1);
    assert.ok(card.borderRadius > 0);
  }

  const selected = cards.find((card) => card.brightness === 4);
  assert.ok(selected, "selected card is highlighted");
  assert.ok(fromFullwidth(selected.content).includes("\u25B6"));
  assert.ok(fromFullwidth(cards[0].content).includes("WA"));
  assert.ok(fromFullwidth(cards[0].content).includes("2m"));
});

test("inbox page without avatars widens cards and drops images", () => {
  const result = buildInboxPage({
    chats: [chat()],
    highlightedIndex: 0,
    now: NOW,
    withAvatars: false,
  });
  assert.equal(result.page.images.length, 0);
  const audit = auditPage(result.page);
  assert.deepEqual(audit.issues, []);
});

test("inbox page exposes loading, error and empty states", () => {
  const loading = buildInboxPage({
    chats: [],
    highlightedIndex: 0,
    now: NOW,
    loading: true,
  });
  assert.ok(
    fromFullwidth(loading.page.texts.map((t) => t.content).join("\n")).includes(
      "Loading inbox",
    ),
  );

  const failed = buildInboxPage({
    chats: [],
    highlightedIndex: 0,
    now: NOW,
    loadFailed: true,
  });
  assert.ok(
    fromFullwidth(failed.page.texts.map((t) => t.content).join("\n")).includes(
      "Cannot reach Beeper",
    ),
  );

  const empty = buildInboxPage({
    chats: [],
    highlightedIndex: 0,
    now: NOW,
  });
  assert.ok(
    fromFullwidth(empty.page.texts.map((t) => t.content).join("\n")).includes(
      "Inbox empty",
    ),
  );
  assert.deepEqual(auditPage(empty.page).issues, []);
});

test("inbox menu lists all chats plus accounts, capped at ten", () => {
  const accounts = Array.from({ length: 15 }, (_, index) => `acct-${index}`);
  const result = buildInboxPage({
    chats: [chat({ accountId: "whatsapp" })],
    highlightedIndex: 0,
    now: NOW,
    menuAccounts: accounts,
  });
  assert.equal(result.page.menu[0].label, "All chats");
  assert.equal(result.page.menu[0].accountId, null);
  assert.ok(result.page.menu.length <= 10);
  assert.equal(result.menuAccountIds[0], null);
  assert.ok(result.menuAccountIds.includes("acct-0"));
});

const message = (overrides) => ({
  id: "m1",
  senderID: "u1",
  senderName: "Alice",
  timestamp: minutesAgo(5),
  isSender: false,
  text: "Hello there",
  ...overrides,
});

test("thread page builds bordered bubbles above each other", () => {
  const messages = [
    message({ id: "m1", text: "Hi!" }),
    message({ id: "m2", text: "Coming tonight?", timestamp: minutesAgo(3) }),
    message({ id: "m3", isSender: true, text: "Yes, 8pm.", timestamp: minutesAgo(2) }),
  ];
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages,
    selectedIndex: 1,
  });

  const audit = auditPage(page);
  assert.deepEqual(audit.issues, []);
  const bubbles = page.texts.filter((text) =>
    text.name.startsWith("thread-bubble"),
  );
  assert.equal(bubbles.length, 3);
  for (const bubble of bubbles) {
    assert.equal(bubble.borderWidth, 1);
    assert.ok(bubble.x >= 0);
    assert.ok(bubble.x + bubble.width <= GLASSES_WIDTH);
  }

  // Incoming bubbles hug the left edge, outgoing bubbles hug the right edge.
  assert.equal(bubbles[0].x, 8);
  assert.ok(bubbles[2].x > bubbles[0].x);

  const header = fromFullwidth(
    page.texts.find((text) => text.name === "page-header").content,
  );
  assert.ok(header.includes("Alice"));
  assert.ok(header.includes("WA"));
});

test("thread bubbles truncate long bodies and keep the selection visible", () => {
  const longText = "word ".repeat(200);
  const messages = [
    message({ id: "m1", text: longText }),
    message({ id: "m2", text: longText }),
    message({ id: "m3", text: longText }),
  ];
  const packed = packThreadBubbles(messages, 2);
  assert.ok(packed.bubbles.length >= 1);
  const selected = packed.bubbles.find((bubble) => bubble.messageIndex === 2);
  assert.ok(selected, "selected message is packed");
  assert.ok(selected.selected);
  for (const bubble of packed.bubbles) {
    const lines = fromFullwidth(bubble.content).split("\n");
    assert.ok(lines.length <= THREAD_BUBBLE_MAX_LINES + 1);
  }
});

test("packing prefers the selected message when it fills the area", () => {
  const packed = packThreadBubbles(
    [message({ id: "m1" }), message({ id: "m2" })],
    1,
    40,
    12,
  );
  assert.equal(packed.bubbles.length, 1);
  assert.equal(packed.bubbles[0].messageIndex, 1);
  assert.ok(packed.hasMoreAbove);
});

test("thread page reports empty, loading and error states", () => {
  for (const [options, expected] of [
    [{ loading: true }, "Loading messages"],
    [{ loadFailed: true }, "Cannot load messages"],
    [{}, "No messages yet"],
  ]) {
    const page = buildThreadPage({
      chatTitle: "Alice",
      platformTag: "WA",
      messages: [],
      selectedIndex: 0,
      ...options,
    });
    assert.ok(
      fromFullwidth(page.texts.map((t) => t.content).join("\n")).includes(
        expected,
      ),
      `expected ${expected}`,
    );
    assert.deepEqual(auditPage(page).issues, []);
  }
});

test("auditPage rejects oversized and overflowing pages", () => {
  const base = buildInboxPage({
    chats: [chat()],
    highlightedIndex: 0,
    now: NOW,
  }).page;

  const tooManyTexts = {
    ...base,
    texts: Array.from({ length: MAX_PAGE_TEXT_CONTAINERS + 1 }, () => ({
      ...base.texts[0],
    })),
  };
  assert.ok(auditPage(tooManyTexts).issues.some((issue) => issue.includes("text containers")));

  const overflowing = {
    ...base,
    texts: base.texts.map((text, index) =>
      index === 0 ? { ...text, y: 280, height: 40 } : text,
    ),
  };
  assert.ok(auditPage(overflowing).issues.some((issue) => issue.includes("overflows")));
});

test("inbox has no title bar and starts cards at the top", () => {
  const page = buildInboxPage({
    chats: [chat()],
    highlightedIndex: 0,
    now: NOW,
  }).page;

  const header = page.texts.find((text) => text.name === "page-header");
  assert.equal(header, undefined, "inbox must not render a title bar");

  const card = page.texts.find((text) =>
    text.name.startsWith("inbox-card"),
  );
  assert.ok(card.y <= 6, `cards start at the top, got y=${card.y}`);
  assert.ok(card.y + card.height <= 260, "cards stay above the footer");

  const overlay = page.texts[0];
  assert.equal(overlay.capture, true, "the capture container is painted first");
  assert.equal(overlay.brightness, 0, "the capture container is invisible");
  assert.ok(
    overlay.content.split("\n").length * 27 > GLASSES_HEIGHT,
    "the capture container overflows so the firmware emits scroll events",
  );

  const footer = page.texts.find((text) => text.name === "page-footer");
  assert.ok(!fromFullwidth(footer.content).match(/\d{2}:\d{2}/), "no clock in the inbox");
  assert.deepEqual(auditPage(page).issues, []);
});

test("inbox footer carries the active platform filter", () => {
  const page = buildInboxPage({
    chats: [chat()],
    highlightedIndex: 0,
    now: NOW,
    filterTag: "TG",
  }).page;
  const footer = page.texts.find((text) => text.name === "page-footer");
  assert.ok(fromFullwidth(footer.content).includes("TG"));
});

test("chat avatars fall back from chat image to participant image", () => {
  const result = buildInboxPage({
    chats: [
      chat({ avatarUrl: "http://localhost:23373/v1/assets/serve?url=a" }),
      chat({ id: "b", avatarUrl: null }),
    ],
    highlightedIndex: 0,
    now: NOW,
  });

  assert.equal(
    result.page.images[0].imageKey,
    "http://localhost:23373/v1/assets/serve?url=a",
  );
  assert.equal(result.page.images[0].fallbackKey, "whatsapp");
  assert.equal(result.page.images[1].imageKey, "whatsapp");
});

test("asset URLs route mxc, local files and http through the API", () => {
  const base = "http://localhost:23373";
  assert.equal(
    buildBeeperAssetUrl(base, "mxc://example.org/abc"),
    `${base}/v1/assets/serve?url=${encodeURIComponent("mxc://example.org/abc")}`,
  );
  assert.equal(
    buildBeeperAssetUrl(base, "localmxc://example.org/abc"),
    `${base}/v1/assets/serve?url=${encodeURIComponent("localmxc://example.org/abc")}`,
  );
  assert.equal(
    buildBeeperAssetUrl(base, "/Users/me/Library/avatar.png"),
    `${base}/v1/assets/serve?url=${encodeURIComponent("file:///Users/me/Library/avatar.png")}`,
  );
  assert.equal(
    buildBeeperAssetUrl(`${base}/v1`, "file:///tmp/a.png"),
    `${base}/v1/assets/serve?url=${encodeURIComponent("file:///tmp/a.png")}`,
  );
  assert.equal(
    buildBeeperAssetUrl(base, "https://cdn.example.com/a.png"),
    "https://cdn.example.com/a.png",
  );
  assert.equal(buildBeeperAssetUrl(base, ""), "");
});

test("the bearer token never leaves the Beeper origin", () => {
  const base = "http://localhost:23373";
  assert.equal(isBeeperOwnedUrl(`${base}/v1/assets/serve?url=x`, base), true);
  assert.equal(isBeeperOwnedUrl("https://cdn.example.com/a.png", base), false);
  assert.equal(
    isBeeperOwnedUrl("http://localhost:23373.evil.test/a.png", base),
    false,
  );
});
test("outgoing bubbles never draw a You label", () => {
  const messages = [
    message({ id: "m1", isSender: true, text: "see you at 8" }),
  ];
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages,
    selectedIndex: 0,
  });
  const bubble = page.texts.find((text) =>
    text.name.startsWith("thread-bubble"),
  );
  const content = fromFullwidth(bubble.content);
  assert.ok(!/\bYou\b/.test(content), `unexpected You label: ${content}`);
  assert.match(content, /\d{2}:\d{2}/, "the clock stays visible");
});

test("the speaker name is drawn once for a run of messages", () => {
  const messages = [
    message({ id: "m1", text: "first" }),
    message({ id: "m2", text: "second" }),
    message({ id: "m3", senderName: "Bob", text: "third" }),
  ];
  const first = buildBubbleLines(messages, 0, false);
  const second = buildBubbleLines(messages, 1, false);
  const third = buildBubbleLines(messages, 2, false);

  assert.ok(first[0].includes("Alice"), "first bubble names the speaker");
  assert.ok(!second.join("\n").includes("Alice"), "repeat is not re-labelled");
  assert.ok(third[0].includes("Bob"), "a new speaker is labelled");
});

test("the clock sits on the last body line when it fits", () => {
  const messages = [message({ id: "m1", isSender: true, text: "ok" })];
  const lines = buildBubbleLines(messages, 0, false);
  assert.equal(lines.length, 1, "single line carries both text and clock");
  assert.ok(lines[0].includes("ok"));
  assert.match(lines[0], /\d{2}:\d{2}$/);
});

test("thread bubbles stay inside the display and never overlap", () => {
  const messages = Array.from({ length: 8 }, (_, index) =>
    message({
      id: `m${index}`,
      text: "a fairly long message that wraps over several lines",
      isSender: index % 2 === 1,
    }),
  );
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages,
    selectedIndex: 7,
  });
  const bubbles = page.texts.filter((text) =>
    text.name.startsWith("thread-bubble"),
  );
  assert.ok(bubbles.length >= 2, "several bubbles fit on screen");

  let previousBottom = 0;
  for (const bubble of bubbles) {
    assert.ok(bubble.x >= 0, "bubble starts inside the display");
    assert.ok(
      bubble.x + bubble.width <= GLASSES_WIDTH,
      "bubble ends inside the display",
    );
    assert.ok(
      bubble.y + bubble.height <= 260,
      "bubble stays above the footer",
    );
    assert.ok(bubble.y >= previousBottom, "bubbles do not overlap");
    previousBottom = bubble.y + bubble.height;
  }
  assert.deepEqual(auditPage(page).issues, []);
});

test("bubble width follows the longest line and stays within limits", () => {
  const messages = [
    message({ id: "m1", text: "short" }),
    message({
      id: "m2",
      text: "a much longer message that should widen the bubble",
    }),
  ];
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages,
    selectedIndex: 0,
  });
  const bubbles = page.texts.filter((text) =>
    text.name.startsWith("thread-bubble"),
  );
  assert.ok(bubbles[1].width >= bubbles[0].width);
  assert.ok(bubbles[1].width <= 496);
});
const photoMessage = (overrides = {}) =>
  message({
    text: "",
    hasImage: true,
    mediaUrl: "http://localhost:23373/v1/assets/serve?url=x",
    mediaKind: "photo",
    ...overrides,
  });

test("a photo message draws a thumbnail inside its bubble", () => {
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages: [photoMessage()],
    selectedIndex: 0,
  });

  assert.equal(page.images.length, 1);
  const image = page.images[0];
  assert.equal(image.role, "media");
  assert.equal(image.height, THREAD_MEDIA_HEIGHT);
  assert.ok(image.width > 0);

  const bubble = page.texts.find((text) =>
    text.name.startsWith("thread-bubble"),
  );
  // The picture sits inside the bubble, under its header line.
  assert.ok(image.x >= bubble.x);
  assert.ok(image.x + image.width <= bubble.x + bubble.width);
  assert.ok(image.y >= bubble.y);
  assert.ok(image.y + image.height <= bubble.y + bubble.height);
  assert.deepEqual(auditPage(page).issues, []);
});

test("a video message shows a still frame instead of a label", () => {
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages: [photoMessage({ mediaKind: "video" })],
    selectedIndex: 0,
  });
  assert.equal(page.images.length, 1);
  assert.equal(page.images[0].role, "media");
});

test("media placeholders stay textual when no frame is available", () => {
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages: [
      photoMessage({ mediaUrl: null, mediaKind: "placeholder", text: "file" }),
    ],
    selectedIndex: 0,
  });
  assert.equal(page.images.length, 0);
  assert.deepEqual(auditPage(page).issues, []);
});

test("media thumbnails respect the page image budget", () => {
  const messages = Array.from({ length: 12 }, (_, index) =>
    photoMessage({ id: `m${index}`, mediaUrl: `u${index}` }),
  );
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages,
    selectedIndex: 11,
  });
  assert.ok(page.images.length <= MAX_PAGE_IMAGE_CONTAINERS);
  assert.deepEqual(auditPage(page).issues, []);
});

test("withMedia=false falls back to text label and drops images", () => {
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages: [photoMessage()],
    selectedIndex: 0,
    withMedia: false,
  });
  assert.equal(page.images.length, 0);
  const bubble = page.texts.find((text) =>
    text.name.startsWith("thread-bubble"),
  );
  assert.match(fromFullwidth(bubble.content), /Photo|Video|\[Image\]/);
  assert.deepEqual(auditPage(page).issues, []);
});

test("media bubbles stay inside the display and do not overlap", () => {
  const messages = [
    message({ id: "m1", text: "hello" }),
    photoMessage({ id: "m2" }),
    message({ id: "m3", text: "bye", isSender: true }),
  ];
  const page = buildThreadPage({
    chatTitle: "Alice",
    platformTag: "WA",
    messages,
    selectedIndex: 1,
  });
  const bubbles = page.texts.filter((text) =>
    text.name.startsWith("thread-bubble"),
  );
  let previousBottom = 0;
  for (const bubble of bubbles) {
    assert.ok(bubble.y >= previousBottom);
    previousBottom = bubble.y + bubble.height;
  }
  for (const image of page.images) {
    assert.ok(image.x >= 0 && image.x + image.width <= GLASSES_WIDTH);
    assert.ok(image.y + image.height <= 260);
  }
  assert.equal(page.images[0].width <= THREAD_MEDIA_WIDTH + 20, true);
});
test("emoji are replaced by geometric glyphs the glasses can draw", () => {
  assert.equal(stripUnsupportedChars("\u{1F44D} ok"), "\u25B2 ok");
  assert.equal(stripUnsupportedChars("\u{1F44D}\u{1F3FD} ok"), "\u25B2 ok");
  assert.equal(stripUnsupportedChars("\u2764\uFE0F you"), "\u25C6 you");
  assert.equal(stripUnsupportedChars("\u2705 done"), "\u25A0 done");
  assert.equal(stripUnsupportedChars("\u274C no"), "\u00D7 no");
  assert.equal(stripUnsupportedChars("\u26A0 careful"), "! careful");
  assert.equal(stripUnsupportedChars("\u2753 why"), "? why");
  assert.equal(stripUnsupportedChars("\u2B50 star"), "* star");
  assert.equal(stripUnsupportedChars("\u{1F4CD} here"), "\u25C9 here");
});

test("unknown pictographs are dropped instead of drawn as boxes", () => {
  const stripped = stripUnsupportedChars("party \u{1FAB6} time");
  assert.ok(!/\u{1FAB6}/u.test(stripped), "unknown pictograph removed");
  assert.equal(stripped, "party time");
});

test("no emoji or variation selector survives the conversion", () => {
  const input = "caf\u00E9 \u2615\uFE0F \u{1F9CB} \u{1F1EB}\u{1F1F7} \u{1F3F3}\uFE0F\u200D\u{1F308}";
  const output = stripUnsupportedChars(input);
  assert.ok(
    !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/u.test(output),
    `emoji survived: ${output}`,
  );
  assert.ok(output.includes("caf\u00E9"), "accented Latin stays intact");
});

test("typography is normalised for the monospaced display", () => {
  assert.equal(stripUnsupportedChars("\u201Chi\u201D"), '"hi"');
  assert.equal(stripUnsupportedChars("it\u2019s"), "it's");
  assert.equal(stripUnsupportedChars("1\u20132"), "1-2");
  assert.equal(stripUnsupportedChars("wait\u2026"), "wait...");
  assert.equal(stripUnsupportedChars("a\u00A0b"), "a b");
});

test("removed emoji leave no double spaces or floating punctuation", () => {
  assert.equal(stripUnsupportedChars("hi \u{1FAB6} there"), "hi there");
  assert.equal(stripUnsupportedChars("done \u{1FAB6}!"), "done!");
});

test("thread bubbles only contain drawable characters", () => {
  const messages = [
    message({ id: "m1", text: "\u{1F44D} see you at 8\u2757" }),
    message({ id: "m2", isSender: true, text: "\u{1F680} on my way" }),
  ];
  const page = buildThreadPage({
    chatTitle: "Alice \u{1F600}",
    platformTag: "WA",
    messages,
    selectedIndex: 0,
  });
  const all = page.texts.map((text) => fromFullwidth(text.content)).join("\n");
  assert.ok(
    !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(all),
    `emoji reached the page: ${all}`,
  );
});
