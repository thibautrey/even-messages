/**
 * Message Lens - Glasses page layout (pure, dependency-free)
 *
 * Builds the native container pages used on the Even G2 display:
 *   Inbox  -> bordered cards (avatar + name + platform tag + relative time
 *             + preview + unread badge)
 *   Thread -> bordered message bubbles (sender + time + wrapped body)
 *
 * Everything here is plain data so it can be unit tested without a bridge.
 * The renderer in GlassesUI.tsx turns these specs into SDK containers.
 */

// ── Display constants (G2: 576 x 288, monochrome green) ──────────────
export const GLASSES_WIDTH = 576;
export const GLASSES_HEIGHT = 288;

/**
 * Vertical pitch of one rendered text line on the G2 with the default font.
 * Measured on hardware captures: glyph bands repeat every 27-28px.
 */
export const LINE_HEIGHT = 27;
/** Minimum height of any container accepted by the firmware. */
export const MIN_CONTAINER_SIZE = 20;
/** Maximum height accepted by the firmware for image containers. */
export const MAX_IMAGE_HEIGHT = 144;

/** Header band at the top of every page (single line). */
export const HEADER_Y = 0;
export const HEADER_H = 27;
/** Footer band at the bottom of every page (single line). */
export const FOOTER_Y = 260;
export const FOOTER_H = 28;

/**
 * Inbox cards: 4 rich rows of two lines.
 * 25 + 4*58 + 3*1 = 260, leaving one line for the footer.
 */
export const INBOX_CARD_COUNT = 4;
export const INBOX_CARD_Y = 25;
export const INBOX_CARD_H = 58;
export const INBOX_CARD_GAP = 1;
export const INBOX_CARD_X = 8;
export const INBOX_CARD_W = GLASSES_WIDTH - 16;
export const INBOX_AVATAR_SIZE = 44;
export const INBOX_AVATAR_X = 12;
export const INBOX_AVATAR_GAP = 8;
/** Character columns available inside a card (firmware fullwidth cells). */
export const INBOX_COLUMNS = 26;
export const INBOX_AVATAR_COLUMNS = 23;
/** Full-width page columns (header/footer span 576px). */
export const PAGE_COLUMNS = 27;

/** Thread bubbles. */
export const THREAD_AREA_Y = HEADER_H + 2;
export const THREAD_AREA_H = FOOTER_Y - THREAD_AREA_Y - 2;
export const THREAD_BUBBLE_MAX_LINES = 2;
export const THREAD_BUBBLE_PAD = 3;
export const THREAD_LEFT_X = 8;
/** Widest bubble allowed (leaves the opposite side visually open). */
export const THREAD_BUBBLE_MAX_W = 430;
export const THREAD_BUBBLE_MIN_W = 150;
/** Character columns inside a full-width bubble. */
export const THREAD_COLUMNS = 19;
/** Horizontal pitch of one fullwidth glyph on the G2 at the default font. */
export const CHAR_WIDTH = 21;

export const MAX_PAGE_CONTAINERS = 12;
export const MAX_PAGE_TEXT_CONTAINERS = 8;
export const MAX_PAGE_IMAGE_CONTAINERS = 4;

// ── Spec types ───────────────────────────────────────────────────────

export interface TextBoxSpec {
  kind: "text";
  id: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  content: string;
  /** 0 = no frame */
  borderWidth: number;
  borderColor: number;
  borderRadius: number;
  padding: number;
  /** 0..4 text brightness */
  brightness: number;
  capture: boolean;
}

export interface ImageBoxSpec {
  kind: "image";
  id: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Key used to look up the encoded PNG for this box. */
  imageKey: string;
}

export interface MenuItemSpec {
  id: number;
  label: string;
  /** Account filter bound to this entry (undefined for non-filter entries). */
  accountId?: string | null;
}

export interface PageSpec {
  texts: TextBoxSpec[];
  images: ImageBoxSpec[];
  menu: MenuItemSpec[];
  /** Selection-dependent content that can be upgraded without a rebuild. */
  upgradeableIds: number[];
}

export interface InboxModel {
  id: string;
  title: string;
  accountId: string;
  unreadCount: number;
  lastActivity: string;
  previewText?: string | null;
}

export interface ThreadModel {
  id: string;
  senderName?: string;
  senderID?: string;
  timestamp: string;
  text?: string;
  isSender: boolean;
  hasImage?: boolean;
}

// ── Container ids (stable across rebuilds) ───────────────────────────
export const PAGE_CONTAINER = {
  OVERLAY_ID: 1,
  OVERLAY_NAME: "overlay",
  HEADER_ID: 2,
  HEADER_NAME: "page-header",
  FOOTER_ID: 3,
  FOOTER_NAME: "page-footer",
} as const;

const CARD_ID_BASE = 10;
const AVATAR_ID_BASE = 40;

export const inboxCardContainerId = (index: number) =>
  CARD_ID_BASE + index;
export const inboxCardContainerName = (index: number) =>
  `inbox-card-${index}`;
export const inboxAvatarContainerId = (index: number) =>
  AVATAR_ID_BASE + index;
export const inboxAvatarContainerName = (index: number) =>
  `inbox-avatar-${index}`;

const BUBBLE_ID_BASE = 60;

export const threadBubbleContainerId = (index: number) =>
  BUBBLE_ID_BASE + index;
export const threadBubbleContainerName = (index: number) =>
  `thread-bubble-${index}`;

// ── Text helpers ─────────────────────────────────────────────────────

/**
 * Convert ASCII to fullwidth so the proportional G2 font renders every
 * character in a fixed-width cell. Required for manual column alignment.
 */
export function toFullwidth(str: string): string {
  return str.replace(/[\x20-\x7E]/g, (ch) =>
    ch === " " ? "\u3000" : String.fromCharCode(ch.charCodeAt(0) + 0xfee0),
  );
}

/** Convert fullwidth text back to ASCII (tests / debugging). */
export function fromFullwidth(str: string): string {
  return str.replace(/[\uFF01-\uFF5E\u3000]/g, (ch) =>
    ch === "\u3000" ? " " : String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

/** Strip emoji/pictographs the firmware cannot render. */
export function stripUnsupportedChars(text: string): string {
  return text
    .replace(/[\u{1F300}-\u{1F9FF}]/gu, "")
    .replace(/[\u{1FA00}-\u{1FAFF}]/gu, "")
    .replace(/[\u{2600}-\u{26FF}]/gu, "")
    .replace(/[\u{2700}-\u{27BF}]/gu, "")
    .replace(/[\u{1F000}-\u{1F02F}]/gu, "")
    .replace(/[\u{1F0A0}-\u{1F0FF}]/gu, "")
    .replace(/[\u{1F680}-\u{1F6FF}]/gu, "")
    .replace(/[\u{1F700}-\u{1F77F}]/gu, "");
}

function clip(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  if (max <= 1) return text.slice(0, max);
  return `${text.slice(0, max - 1)}~`;
}

/** Truncate "First Last" to "First L" when needed. */
export function truncateName(text: string, max: number): string {
  if (text.length <= max) return text;
  const words = text.split(" ").filter(Boolean);
  if (words.length <= 1) return clip(text, max);
  const shortened = `${words[0]} ${words[1][0]}`;
  return clip(shortened, max);
}

/** Word-wrap a body of text to `columns`, preserving paragraph breaks. */
export function wrapColumns(text: string, columns: number): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines: string[] = [];
  for (const paragraph of normalized.split("\n")) {
    if (!paragraph.trim()) {
      lines.push("");
      continue;
    }
    let remaining = paragraph.trim();
    while (remaining.length > columns) {
      let breakAt = remaining.lastIndexOf(" ", columns);
      if (breakAt <= 0) breakAt = columns;
      lines.push(remaining.slice(0, breakAt).trimEnd());
      remaining = remaining.slice(breakAt).trimStart();
    }
    if (remaining) lines.push(remaining);
  }
  return lines.length > 0 ? lines : [""];
}

/** Left/right aligned row inside a fixed column width. */
export function alignRow(
  left: string,
  right: string,
  columns: number,
): string {
  if (!right) return clip(left, columns);
  const rightText = clip(right, Math.max(1, Math.floor(columns / 2)));
  const leftMax = Math.max(1, columns - rightText.length - 1);
  const leftText = clip(left, leftMax);
  const gap = Math.max(1, columns - leftText.length - rightText.length);
  return leftText + " ".repeat(gap) + rightText;
}

/** Centered row inside a fixed column width. */
export function centerRow(left: string, right: string, columns: number): string {
  const clipped = clip(`${left}${right}`, columns);
  const total = clipped.length;
  if (total >= columns) return clipped;
  const gap = columns - total;
  const leftPad = Math.floor(gap / 2);
  return " ".repeat(leftPad) + clipped + " ".repeat(gap - leftPad);
}

// ── Time helpers ─────────────────────────────────────────────────────

/** "now", "2m", "15m", "1h", "2d" — mirrors the competitor's list style. */
export function formatRelativeTime(
  iso: string | undefined,
  now: number = Date.now(),
): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const deltaMs = Math.max(0, now - ts);
  const minutes = Math.floor(deltaMs / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  return `${weeks}w`;
}

/** Clock time used inside thread bubbles. */
export function formatClockTime(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date
    .toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    .slice(0, 5);
}

// ── Platform helpers ─────────────────────────────────────────────────

const PLATFORM_TAGS: Record<string, string> = {
  whatsapp: "WA",
  signal: "SI",
  telegram: "TG",
  slack: "SL",
  discord: "DC",
  matrix: "MX",
  imessage: "iM",
  sms: "SM",
  email: "@",
  irc: "IR",
  beeper: "BP",
};

/** Two-letter platform tag shown next to a sender name (WA, TG, DC...). */
export function getPlatformTag(accountId: string): string {
  const normalized = (accountId || "").toLowerCase().trim();
  const direct = PLATFORM_TAGS[normalized];
  if (direct) return direct;
  for (const [key, tag] of Object.entries(PLATFORM_TAGS)) {
    if (normalized.includes(key)) return tag;
  }
  const letters = normalized.replace(/[^a-z]/g, "");
  if (!letters) return "--";
  return letters.slice(0, 2).toUpperCase();
}

/** "Inbox - 3 new" header title. */
export function summarizeUnread(
  chats: InboxModel[],
): { unreadChats: number; unreadMessages: number } {
  let unreadChats = 0;
  let unreadMessages = 0;
  for (const chat of chats) {
    if (chat.unreadCount > 0) {
      unreadChats += 1;
      unreadMessages += chat.unreadCount;
    }
  }
  return { unreadChats, unreadMessages };
}

export function buildInboxHeader(
  chats: InboxModel[],
  filterLabel: string,
  now: number,
): string {
  const { unreadChats } = summarizeUnread(chats);
  const left = unreadChats > 0
    ? `${filterLabel} - ${unreadChats} new`
    : filterLabel;
  const right = formatClockTime(new Date(now).toISOString());
  return alignRow(left, right, PAGE_COLUMNS);
}

export function buildEmptyPreview(model: InboxModel): string {
  if (model.previewText && model.previewText.trim()) {
    return model.previewText.replace(/\s+/g, " ").trim();
  }
  return "No messages yet";
}

// ── Page builders ────────────────────────────────────────────────────

export interface InboxPageOptions {
  chats: InboxModel[];
  highlightedIndex: number;
  filterLabel: string;
  now?: number;
  withAvatars?: boolean;
  windowStart?: number;
  loading?: boolean;
  setupRequired?: boolean;
  loadFailed?: boolean;
  demoMode?: boolean;
  /** Account ids used to build the filter menu (unfiltered list). */
  menuAccounts?: string[];
}

export interface InboxPageResult {
  page: PageSpec;
  windowStart: number;
  visibleCount: number;
  hasMoreAbove: boolean;
  hasMoreBelow: boolean;
  /** accountId for each menu entry (null = all chats). Index 0 is "All". */
  menuAccountIds: (string | null)[];
}

/** Window of 4 chats that keeps the highlighted row visible. */
export function getInboxWindow(
  total: number,
  highlightedIndex: number,
  count: number = INBOX_CARD_COUNT,
): { start: number; visibleCount: number } {
  if (total <= count) return { start: 0, visibleCount: total };
  const start = Math.max(
    0,
    Math.min(total - count, highlightedIndex - Math.floor(count / 2)),
  );
  return { start, visibleCount: count };
}

function statusCard(
  id: number,
  name: string,
  title: string,
  detail: string,
  columns: number,
): TextBoxSpec {
  return {
    kind: "text",
    id,
    name,
    x: INBOX_CARD_X,
    y: INBOX_CARD_Y,
    width: INBOX_CARD_W,
    height: 120,
    content: toFullwidth(
      `${centerRow(title, "", columns)}\n\n${centerRow(detail, "", columns)}`,
    ),
    borderWidth: 1,
    borderColor: 8,
    borderRadius: 8,
    padding: 10,
    brightness: 3,
    capture: false,
  };
}

export function buildInboxPage(options: InboxPageOptions): InboxPageResult {
  const now = options.now ?? Date.now();
  const withAvatars = options.withAvatars !== false;
  const columns = withAvatars ? INBOX_AVATAR_COLUMNS : INBOX_COLUMNS;
  const texts: TextBoxSpec[] = [];
  const images: ImageBoxSpec[] = [];

  const headerText = buildInboxHeader(
    options.chats,
    options.filterLabel,
    now,
  );
  texts.push({
    kind: "text",
    id: PAGE_CONTAINER.HEADER_ID,
    name: PAGE_CONTAINER.HEADER_NAME,
    x: 0,
    y: HEADER_Y,
    width: GLASSES_WIDTH,
    height: HEADER_H,
    content: toFullwidth(headerText),
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    padding: 2,
    brightness: 4,
    capture: false,
  });

  const footerHints: string[] = [];
  if (options.demoMode) footerHints.push("DEMO");
  if (options.chats.length > 0) {
    footerHints.push(`${options.highlightedIndex + 1}/${options.chats.length}`);
  }
  footerHints.push("Click:open");
  footerHints.push("2x:exit");

  const statusState = options.loadFailed
    ? { title: "Cannot reach Beeper", detail: "Check settings on phone" }
    : options.setupRequired
      ? { title: "Not configured", detail: "Open Message Lens on phone" }
      : options.loading
        ? { title: "Loading inbox", detail: "Syncing chats..." }
        : options.chats.length === 0
          ? { title: "Inbox empty", detail: "No conversations yet" }
          : null;

  let windowStart = 0;
  let visibleCount = 0;
  let hasMoreAbove = false;
  let hasMoreBelow = false;

  if (statusState) {
    texts.push(
      statusCard(
        inboxCardContainerId(0),
        inboxCardContainerName(0),
        statusState.title,
        statusState.detail,
        columns,
      ),
    );
    if (options.chats.length > 0) {
      footerHints.unshift("\u25B2\u25BC scroll");
    }
  } else {
    const visibleWindow = getInboxWindow(
      options.chats.length,
      options.highlightedIndex,
      INBOX_CARD_COUNT,
    );
    windowStart = visibleWindow.start;
    visibleCount = visibleWindow.visibleCount;
    hasMoreAbove = visibleWindow.start > 0;
    hasMoreBelow =
      visibleWindow.start + visibleWindow.visibleCount < options.chats.length;

    for (let i = 0; i < visibleWindow.visibleCount; i += 1) {
      const globalIndex = visibleWindow.start + i;
      const chat = options.chats[globalIndex];
      const selected = globalIndex === options.highlightedIndex;
      const rowY = INBOX_CARD_Y + i * (INBOX_CARD_H + INBOX_CARD_GAP);
      const marker = selected ? "\u25B8" : " ";
      const tag = getPlatformTag(chat.accountId);
      const time = formatRelativeTime(chat.lastActivity, now);
      const badge = chat.unreadCount > 0 ? `${chat.unreadCount}` : "";
      const preview = buildEmptyPreview(chat);
      const nameBudget = Math.max(
        4,
        columns - tag.length - 2 - (badge ? 3 : 0),
      );
      const name = truncateName(chat.title || "Unknown", nameBudget);

      const line1 = alignRow(`${marker} ${name} ${tag}`, time, columns);
      const line2 = alignRow(`  ${preview}`, badge, columns);

      texts.push({
        kind: "text",
        id: inboxCardContainerId(i),
        name: inboxCardContainerName(i),
        x: withAvatars
          ? INBOX_AVATAR_X + INBOX_AVATAR_SIZE + INBOX_AVATAR_GAP
          : INBOX_CARD_X,
        y: rowY,
        width: withAvatars
          ? INBOX_CARD_W - INBOX_AVATAR_SIZE - INBOX_AVATAR_GAP
          : INBOX_CARD_W,
        height: INBOX_CARD_H,
        content: toFullwidth(`${line1}\n${line2}`),
        borderWidth: 1,
        borderColor: 9,
        borderRadius: 6,
        padding: 2,
        brightness: selected ? 4 : 2,
        capture: false,
      });

      if (withAvatars) {
        images.push({
          kind: "image",
          id: inboxAvatarContainerId(i),
          name: inboxAvatarContainerName(i),
          x: INBOX_AVATAR_X,
          y: rowY + Math.round((INBOX_CARD_H - INBOX_AVATAR_SIZE) / 2),
          width: INBOX_AVATAR_SIZE,
          height: INBOX_AVATAR_SIZE,
          imageKey: chat.accountId || "other",
        });
      }
    }

    if (hasMoreAbove) footerHints.unshift("\u25B2");
    else if (hasMoreBelow) footerHints.unshift("\u25BC");
  }

  texts.push({
    kind: "text",
    id: PAGE_CONTAINER.FOOTER_ID,
    name: PAGE_CONTAINER.FOOTER_NAME,
    x: 0,
    y: FOOTER_Y,
    width: GLASSES_WIDTH,
    height: FOOTER_H,
    content: toFullwidth(alignRow(footerHints.join(" "), "", PAGE_COLUMNS)),
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    padding: 2,
    brightness: 2,
    capture: false,
  });

  texts.push(overlaySpec());

  const upgradeableIds = visibleCount > 0
    ? Array.from({ length: visibleCount }, (_, i) => inboxCardContainerId(i))
    : [];

  const menu = buildInboxMenu(options);

  return {
    page: {
      texts,
      images,
      menu,
      upgradeableIds,
    },
    windowStart,
    visibleCount,
    hasMoreAbove,
    hasMoreBelow,
    menuAccountIds: menu.map((item) => item.accountId ?? null),
  };
}

function buildInboxMenu(options: InboxPageOptions): MenuItemSpec[] {
  const items: MenuItemSpec[] = [{ id: 1, label: "All chats", accountId: null }];
  const seen = new Set<string>();
  const accountIds = options.menuAccounts?.length
    ? options.menuAccounts
    : options.chats.map((chat) => chat.accountId);
  for (const id of accountIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = clip(`${getPlatformTag(id)} chats`, 32);
    items.push({ id: items.length + 1, label, accountId: id });
    if (items.length >= 10) break;
  }
  return items;
}

function overlaySpec(): TextBoxSpec {
  return {
    kind: "text",
    id: PAGE_CONTAINER.OVERLAY_ID,
    name: PAGE_CONTAINER.OVERLAY_NAME,
    x: 0,
    y: 0,
    width: GLASSES_WIDTH,
    height: GLASSES_HEIGHT,
    content: "",
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    padding: 0,
    brightness: 0,
    capture: true,
  };
}

export interface BubbleSpec {
  messageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  lines: number;
  content: string;
  isSender: boolean;
  selected: boolean;
}

/**
 * Packs bubbles around the selected message so it is always visible.
 * Bubbles grow upward for older messages and downward for newer ones.
 */
export function packThreadBubbles(
  messages: ThreadModel[],
  selectedIndex: number,
  areaHeight: number = THREAD_AREA_H,
  columns: number = THREAD_COLUMNS,
): { bubbles: BubbleSpec[]; hasMoreAbove: boolean; hasMoreBelow: boolean } {
  if (messages.length === 0) {
    return { bubbles: [], hasMoreAbove: false, hasMoreBelow: false };
  }

  const selected = Math.max(0, Math.min(messages.length - 1, selectedIndex));
  const heightOf = (index: number) => {
    const msg = messages[index];
    const body = wrapColumns(
      stripUnsupportedChars(msg.text || (msg.hasImage ? "[Image]" : "")),
      columns,
    ).slice(0, THREAD_BUBBLE_MAX_LINES);
    const lines = 1 + Math.max(1, body.length);
    return Math.min(
      areaHeight,
      Math.max(MIN_CONTAINER_SIZE, lines * LINE_HEIGHT + THREAD_BUBBLE_PAD * 2),
    );
  };

  let start = selected;
  let end = selected;
  let used = heightOf(selected);

  let grew = true;
  while (grew) {
    grew = false;
    if (start > 0) {
      const h = heightOf(start - 1);
      if (used + h <= areaHeight) {
        start -= 1;
        used += h;
        grew = true;
      }
    }
    if (end < messages.length - 1) {
      const h = heightOf(end + 1);
      if (used + h <= areaHeight) {
        end += 1;
        used += h;
        grew = true;
      }
    }
  }

  const bubbles: BubbleSpec[] = [];
  let cursor = THREAD_AREA_Y;
  for (let index = start; index <= end; index += 1) {
    const msg = messages[index];
    const isSender = msg.isSender;
    const senderLabel = isSender
      ? "You"
      : truncateName(msg.senderName || msg.senderID || "Unknown", 10);
    const title = `${senderLabel} - ${formatClockTime(msg.timestamp)}`;
    const body = wrapColumns(
      stripUnsupportedChars(msg.text || (msg.hasImage ? "[Image]" : "")),
      columns,
    ).slice(0, THREAD_BUBBLE_MAX_LINES);
    const selectedBubble = index === selected;
    const marker = selectedBubble ? "\u25B8 " : "  ";
    const heading = clip(`${marker}${title}`, columns);
    const contentLines = [heading, ...body.map((line) => `  ${line}`)];
    const height = Math.min(
      areaHeight,
      Math.max(
        MIN_CONTAINER_SIZE,
        contentLines.length * LINE_HEIGHT + THREAD_BUBBLE_PAD * 2 + 2,
      ),
    );
    const longest = Math.max(...contentLines.map((line) => line.length));
    const width = Math.min(
      THREAD_BUBBLE_MAX_W,
      Math.max(
        THREAD_BUBBLE_MIN_W,
        longest * CHAR_WIDTH + THREAD_BUBBLE_PAD * 2 + 6,
      ),
    );

    bubbles.push({
      messageIndex: index,
      x: isSender ? GLASSES_WIDTH - width - THREAD_LEFT_X : THREAD_LEFT_X,
      y: cursor,
      width,
      height,
      lines: contentLines.length,
      content: toFullwidth(contentLines.join("\n")),
      isSender,
      selected: selectedBubble,
    });
    cursor += height + 2;
  }

  return {
    bubbles,
    hasMoreAbove: start > 0,
    hasMoreBelow: end < messages.length - 1,
  };
}

export interface ThreadPageOptions {
  chatTitle: string;
  platformTag: string;
  messages: ThreadModel[];
  selectedIndex: number;
  loading?: boolean;
  setupRequired?: boolean;
  loadFailed?: boolean;
  pendingText?: string | null;
}

export function buildThreadPage(options: ThreadPageOptions): PageSpec {
  const texts: TextBoxSpec[] = [];
  const images: ImageBoxSpec[] = [];

  const headerLeft = `\u2039 ${truncateName(options.chatTitle || "Thread", 12)}`;
  const headerRight = options.platformTag
    ? `${options.platformTag}  ${options.messages.length > 0 ? `${Math.min(options.selectedIndex + 1, options.messages.length)}/${options.messages.length}` : ""}`.trim()
    : "";

  texts.push({
    kind: "text",
    id: PAGE_CONTAINER.HEADER_ID,
    name: PAGE_CONTAINER.HEADER_NAME,
    x: 0,
    y: HEADER_Y,
    width: GLASSES_WIDTH,
    height: HEADER_H,
    content: toFullwidth(alignRow(headerLeft, headerRight, PAGE_COLUMNS)),
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    padding: 2,
    brightness: 4,
    capture: false,
  });

  const statusState = options.loadFailed
    ? { title: "Cannot load messages", detail: "Check settings on phone" }
    : options.setupRequired
      ? { title: "Not configured", detail: "Open Message Lens on phone" }
      : options.loading
        ? { title: "Loading messages", detail: "Syncing thread..." }
        : options.messages.length === 0
          ? { title: "No messages yet", detail: "Click to reply" }
          : null;

  const footerHints: string[] = [];

  if (statusState) {
    texts.push(
      statusCard(
        threadBubbleContainerId(0),
        threadBubbleContainerName(0),
        statusState.title,
        statusState.detail,
        24,
      ),
    );
  } else {
    const packed = packThreadBubbles(
      options.messages,
      options.selectedIndex,
    );
    if (packed.hasMoreAbove) footerHints.push("\u25B2");
    if (packed.hasMoreBelow) footerHints.push("\u25BC");

    packed.bubbles.forEach((bubble, index) => {
      texts.push({
        kind: "text",
        id: threadBubbleContainerId(index),
        name: threadBubbleContainerName(index),
        x: bubble.x,
        y: bubble.y,
        width: bubble.width,
        height: bubble.height,
        content: bubble.content,
        borderWidth: 1,
        borderColor: 9,
        borderRadius: 8,
        padding: THREAD_BUBBLE_PAD,
        brightness: bubble.selected ? 4 : 2,
        capture: false,
      });
    });
  }

  footerHints.push("Click:reply");
  footerHints.push("2x:back");

  texts.push({
    kind: "text",
    id: PAGE_CONTAINER.FOOTER_ID,
    name: PAGE_CONTAINER.FOOTER_NAME,
    x: 0,
    y: FOOTER_Y,
    width: GLASSES_WIDTH,
    height: FOOTER_H,
    content: toFullwidth(alignRow(footerHints.join(" "), "", PAGE_COLUMNS)),
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    padding: 2,
    brightness: 2,
    capture: false,
  });

  texts.push(overlaySpec());

  return {
    texts,
    images,
    menu: [],
    upgradeableIds: [],
  };
}

// ── Validation helpers (mirror firmware limits) ──────────────────────

export interface PageAudit {
  ok: boolean;
  issues: string[];
  totalContainers: number;
  textContainers: number;
  imageContainers: number;
  captureContainers: number;
}

/** Sanity-check a spec against the documented G2 container limits. */
export function auditPage(page: PageSpec): PageAudit {
  const issues: string[] = [];
  const total = page.texts.length + page.images.length;
  const capture = page.texts.filter((t) => t.capture).length;

  if (total > MAX_PAGE_CONTAINERS) {
    issues.push(`too many containers: ${total}`);
  }
  if (page.texts.length > MAX_PAGE_TEXT_CONTAINERS) {
    issues.push(`too many text containers: ${page.texts.length}`);
  }
  if (page.images.length > MAX_PAGE_IMAGE_CONTAINERS) {
    issues.push(`too many image containers: ${page.images.length}`);
  }
  if (capture !== 1) {
    issues.push(`expected exactly 1 event capture container, got ${capture}`);
  }
  if (page.menu.length > 10) {
    issues.push(`too many menu items: ${page.menu.length}`);
  }

  for (const box of [...page.texts, ...page.images]) {
    if (box.width < MIN_CONTAINER_SIZE || box.height < MIN_CONTAINER_SIZE) {
      issues.push(`${box.name} below minimum size`);
    }
    if (box.kind === "text") {
      if (box.y + box.height > GLASSES_HEIGHT) {
        issues.push(`${box.name} overflows display bottom`);
      }
      if (box.x + box.width > GLASSES_WIDTH) {
        issues.push(`${box.name} overflows display right`);
      }
    } else if (box.height > MAX_IMAGE_HEIGHT) {
      issues.push(`${box.name} image taller than ${MAX_IMAGE_HEIGHT}px`);
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    totalContainers: total,
    textContainers: page.texts.length,
    imageContainers: page.images.length,
    captureContainers: capture,
  };
}

/** Structural signature: changes when a rebuild is required. */
export function pageStructureSignature(page: PageSpec): string {
  return JSON.stringify({
    t: page.texts.map((t) => [t.id, t.x, t.y, t.width, t.height, t.borderWidth, t.borderRadius, t.padding]),
    i: page.images.map((i) => [i.id, i.name, i.x, i.y, i.width, i.height, i.imageKey]),
    m: page.menu,
  });
}

/** Content signature: changes when a text upgrade is enough. */
export function pageContentSignature(page: PageSpec): string {
  return JSON.stringify(
    page.texts.map((t) => [t.id, t.content, t.brightness, t.borderColor]),
  );
}
