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

/** Header band of the thread page (single line). */
export const HEADER_Y = 0;
export const HEADER_H = 27;
/** Footer band at the bottom of every page (single line). */
export const FOOTER_Y = 260;
export const FOOTER_H = 28;

/**
 * Inbox cards: 4 rich rows of two lines. The inbox has no title bar, so the
 * cards start at the top of the display:
 * 4 + 4*62 + 3*1 = 255, leaving the footer band free.
 */
export const INBOX_CARD_COUNT = 4;
export const INBOX_CARD_Y = 4;
export const INBOX_CARD_H = 62;
export const INBOX_CARD_GAP = 1;
export const INBOX_CARD_X = 8;
export const INBOX_CARD_W = GLASSES_WIDTH - 16;
export const INBOX_AVATAR_SIZE = 44;
export const INBOX_AVATAR_X = 12;
export const INBOX_AVATAR_GAP = 8;
/**
 * Character columns per line. The G2 font is proportional, so these are wrap
 * estimates only: ~9.7px per ASCII character across the 576px display.
 * (Fullwidth CJK cells are 21px wide and made every line look huge.)
 */
export const INBOX_COLUMNS = 52;
/** Columns our own messages are pushed right by, so a thread reads left/right. */
export const THREAD_INDENT = 10;
export const INBOX_AVATAR_COLUMNS = 46;
/** Full-width page columns (header/footer span 576px). */
export const PAGE_COLUMNS = 52;

/** Thread bubbles. */
export const THREAD_AREA_Y = HEADER_H + 2;
export const THREAD_AREA_H = FOOTER_Y - THREAD_AREA_Y - 2;
export const THREAD_BUBBLE_MAX_LINES = 3;
export const THREAD_BUBBLE_PAD = 2;
/** Vertical gap between two stacked bubbles. */
export const THREAD_BUBBLE_GAP = 1;
export const THREAD_LEFT_X = 8;
/** Widest bubble allowed (still leaves the opposite side visually open). */
export const THREAD_BUBBLE_MAX_W = 496;
export const THREAD_BUBBLE_MIN_W = 150;
/**
 * Character columns inside a bubble, derived from the widest bubble so text is
 * never clipped: (496 - 2*2 padding - 6 border slack) / 9.7px glyph pitch = 48.
 */
export const THREAD_COLUMNS = 44;
/** Approximate horizontal pitch of one ASCII glyph on the G2. */
export const CHAR_WIDTH = 9.7;

/** Media thumbnails drawn inside the thread (first frame of GIF/video). */
export const THREAD_MEDIA_HEIGHT = 78;
export const THREAD_MEDIA_WIDTH = 300;
const THREAD_MEDIA_ID_BASE = 80;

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
  /** Platform id drawn when the real avatar cannot be loaded. */
  fallbackKey?: string;
  /** What the picture is for; decides how it is converted for the display. */
  role?: "avatar" | "media";
}

export interface MenuItemSpec {
  id: number;
  label: string;
  /** Account filter bound to this entry (undefined for non-filter entries). */
  accountId?: string | null;
}

export interface InboxListItem { label: string; chatId?: string; page?: number }
export const INBOX_LIST_ID = 7;
export interface PageSpec {
  inboxList?: InboxListItem[];
  inboxRail?: boolean;
  /** One page skeleton for every screen: only text and bitmaps change. */
  fixedGrid?: boolean;
  avatarCursor?: boolean;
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
  /**
   * Real Beeper avatar for the chat (remote, media, data or local file URL).
   * When absent the platform disc is drawn instead.
   */
  avatarUrl?: string | null;
}

export interface ThreadModel {
  id: string;
  senderName?: string;
  senderID?: string;
  timestamp: string;
  text?: string;
  isSender: boolean;
  hasImage?: boolean;
  /** Image (or first video/GIF frame) to draw inside the bubble. */
  mediaUrl?: string | null;
  /** "photo" renders the frame, "placeholder" keeps a text label. */
  mediaKind?: "photo" | "video" | "placeholder";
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
const MEDIA_ID_BASE = THREAD_MEDIA_ID_BASE;

export const threadBubbleContainerId = (index: number) =>
  BUBBLE_ID_BASE + index;
export const threadBubbleContainerName = (index: number) =>
  `thread-bubble-${index}`;
export const threadMediaContainerId = (index: number) =>
  MEDIA_ID_BASE + index;
export const threadMediaContainerName = (index: number) =>
  `thread-media-${index}`;

// ── Text helpers ─────────────────────────────────────────────────────

/**
 * Convert ASCII to fullwidth so the proportional G2 font renders every
 * character in a fixed-width cell (21px per glyph).
 *
 * No longer used for rendered pages: at 21px per glyph only ~27 characters fit
 * on a 576px line, which is why the earlier build looked enormous on the
 * glasses. Kept for tests and for callers that need exact column alignment.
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

/**
 * Emoji stand-ins for the G2.
 *
 * The firmware renders a monospaced fullwidth ASCII font plus geometric
 * shapes (U+25A0-U+25FF, already used for the selection marker and the
 * scroll arrows). Emoji ranges do not render at all, so each family is
 * translated to the closest shape from that proven set — or dropped when
 * nothing meaningful exists.
 */
const GLASSES_EMOJI_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  // Hearts / affection.
  [/[\u{2764}\u{1F493}-\u{1F49F}\u{1F5A4}\u{1F9E1}\u{1F970}]/gu, "\u25C6"],
  // Smiling, laughing, winking.
  [/[\u{1F600}-\u{1F60A}\u{1F642}\u{1F917}\u{1F923}\u{1F929}\u{1F92A}\u{1F973}\u{263A}\u{2639}]/gu, "\u25E1"],
  // Sad, crying, worried.
  [/[\u{1F614}\u{1F61E}\u{1F622}\u{1F62D}\u{1F970}\u{1F972}\u{1F97A}\u{1F62B}]/gu, "\u25E0"],
  // Thumbs and approval.
  [/[\u{1F44D}\u{1F64C}\u{1F44F}\u{270A}]/gu, "\u25B2"],
  [/[\u{1F44E}\u{1F44A}]/gu, "\u25BC"],
  // Valid / invalid.
  [/[\u{2705}\u{2714}\u{2611}\u{1F197}]/gu, "\u25A0"],
  [/[\u{274C}\u{2716}\u{2718}\u{1F6AB}]/gu, "\u00D7"],
  // Attention and questions.
  [/[\u{26A0}\u{2757}\u{2755}\u{203C}\u{2049}]/gu, "!"],
  [/[\u{2753}\u{2754}]/gu, "?"],
  // Stars, sparkles, celebrations.
  [/[\u{2B50}\u{1F31F}\u{1F4AB}\u{2728}\u{1F389}\u{1F38A}\u{1F387}]/gu, "*"],
  // Fire / hot.
  [/[\u{1F525}\u{1F4A5}]/gu, "\u25B2"],
  // Clocks and time.
  [/[\u{231A}\u{23F0}-\u{23F3}\u{1F550}-\u{1F567}]/gu, "\u25CB"],
  // Pins and locations.
  [/[\u{1F4CD}\u{1F4CC}\u{1F3AF}]/gu, "\u25C9"],
  // Media and files.
  [/[\u{1F3B5}\u{1F3B6}\u{1F3A7}\u{1F50A}\u{1F508}]/gu, "~"],
  [/[\u{1F4F7}\u{1F4F8}\u{1F3A5}\u{1F39E}]/gu, "\u25A3"],
  [/[\u{1F4C4}\u{1F4C1}\u{1F4CE}\u{1F5C2}]/gu, "\u25A1"],
  // Money and charts.
  [/[\u{1F4B0}\u{1F4B5}\u{1F4B8}\u{1F4B3}]/gu, "$"],
  [/[\u{1F4C8}\u{1F4C9}\u{1F4CA}]/gu, "\u25E7"],
  // Arrows (plain and emoji variants), mapped to ASCII so they always draw.
  [/[\u2190\u21E0\u2B05\u{1F448}]/gu, "<"],
  [/[\u2192\u21E2\u27A1\u{1F449}]/gu, ">"],
  [/[\u2191\u21E1\u2B06\u{1F446}]/gu, "^"],
  [/[\u2193\u21E3\u2B07\u{1F447}]/gu, "v"],
  [/[\u2194\u2195\u2196\u2197\u2198\u2199]/gu, "+"],
  // Bullets and separators.
  [/[\u2022\u2023\u2043\u25AA\u25AB]/gu, "-"],
  // Common punctuation that renders badly.
  [/[\u2018\u2019\u201A\u2032]/gu, "'"],
  [/[\u201C\u201D\u201E\u2033]/gu, '"'],
  [/[\u2013\u2014\u2015\u2212]/gu, "-"],
  [/[\u2026]/gu, "..."],
  [/[\u00A0\u2007\u202F]/gu, " "],
  [/[\u200B-\u200D\uFEFF]/gu, ""], // zero-width and joiners
];

/** Emoji/ZWJ selectors and modifiers that must never reach the display. */
const GLASSES_UNSUPPORTED = /[\u{FE00}-\u{FE0F}\u{1F3FB}-\u{1F3FF}\u{20E3}\u{E0020}-\u{E007F}]/gu;

const GLASSES_EMOJI_RANGES: readonly RegExp[] = [
  /[\u{1F300}-\u{1F9FF}]/gu, // pictographs, emoticons, symbols
  /[\u{1FA00}-\u{1FAFF}]/gu, // extended-A symbols
  /[\u{2600}-\u{27BF}]/gu, // misc symbols and dingbats
  /[\u{2B00}-\u{2BFF}]/gu, // additional arrows and shapes
  /[\u{1F000}-\u{1F0FF}]/gu, // mahjong and playing cards
  /[\u{1F100}-\u{1F1FF}]/gu, // enclosed alphanumerics and regional flags
  /[\u{1F200}-\u{1F2FF}]/gu, // enclosed ideographic supplement
  /[\u{1F680}-\u{1F6FF}]/gu, // transport and map symbols
  /[\u{1F700}-\u{1F77F}]/gu, // alchemical symbols
  /[\u{1F780}-\u{1F7FF}]/gu, // geometric shapes extended
  /[\u{1F800}-\u{1F8FF}]/gu, // supplemental arrows-C
  /[\u{1F900}-\u{1F9FF}]/gu, // supplemental symbols
  /[\u{1FA70}-\u{1FAFF}]/gu, // symbols extended-A
];

/**
 * Replace emoji with geometric stand-ins the G2 can draw.
 *
 * Unknown pictographs are removed rather than rendered as tofu boxes. The
 * remaining text is also normalised (curly quotes, dashes, ellipses) so
 * messages copied from phones stay readable in the monospaced font.
 */
export function stripUnsupportedChars(text: string): string {
  let result = text;
  for (const [pattern, replacement] of GLASSES_EMOJI_REPLACEMENTS) {
    result = result.replace(pattern, replacement);
  }
  result = result.replace(GLASSES_UNSUPPORTED, "");
  for (const range of GLASSES_EMOJI_RANGES) {
    result = result.replace(range, "");
  }
  // Tidy the gaps left by removed pictographs without eating intended spacing.
  return result
    .replace(/ {2,}/g, " ")
    .replace(/ +([.,!?:;])/g, "$1")
    .trim();
}

function clip(text: string, max: number): string {
  if (max <= 0) return "";
  text = stripUnsupportedChars(text);
  if (text.length <= max) return text;
  if (max <= 1) return text.slice(0, max);
  return `${text.slice(0, max - 1)}~`;
}

/** Truncate "First Last" to "First L" when needed. */
export function truncateName(text: string, max: number): string {
  const clean = stripUnsupportedChars(text);
  if (clean.length <= max) return clean;
  text = clean;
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
  left = stripUnsupportedChars(left);
  right = stripUnsupportedChars(right);
  if (!right) return clip(left, columns);
  const rightText = clip(right, Math.max(1, Math.floor(columns / 2)));
  const leftMax = Math.max(1, columns - rightText.length - 1);
  const leftText = clip(left, leftMax);
  const gap = Math.max(1, columns - leftText.length - rightText.length);
  return leftText + " ".repeat(gap) + rightText;
}

/**
 * Inline row used on the proportional G2 font: no padding-based alignment,
 * because glyph widths vary. The right-hand value simply follows the left one.
 */
export function joinRow(
  left: string,
  right: string,
  columns: number,
): string {
  const cleanLeft = stripUnsupportedChars(left);
  const cleanRight = stripUnsupportedChars(right);
  if (!cleanRight) return clip(cleanLeft, columns);
  return clip(`${cleanLeft}  ${cleanRight}`.trim(), columns);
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

export function buildEmptyPreview(model: InboxModel): string {
  if (model.previewText && model.previewText.trim()) {
    return stripUnsupportedChars(model.previewText)
      .replace(/\s+/g, " ")
      .trim();
  }
  return "No messages yet";
}

// ── Page builders ────────────────────────────────────────────────────

export interface InboxPageOptions {
  chats: InboxModel[];
  highlightedIndex: number;
  /** Optional platform tag shown in the footer when the inbox is filtered. */
  filterTag?: string;
  now?: number;
  withAvatars?: boolean;
  /** Combine text rows into one display update per gesture. */
  compact?: boolean;
  nativePage?: number;
  richNative?: boolean;
  avatarCursor?: boolean;
  /** Full-screen blank text container that reports every swipe as textEvent. */
  textCapture?: boolean;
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
    content: `${clip(title, columns)}\n\n${clip(detail, columns)}`,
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

  const footerHints: string[] = [];
  if (options.demoMode) footerHints.push("DEMO");
  if (options.filterTag) footerHints.push(options.filterTag);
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

  if (options.richNative && options.nativePage !== undefined && !statusState) {
    // Native list items cannot contain images. Keep four rich cards fixed on
    // each page and let the firmware focus their matching arrow shortcuts.
    const last = Math.ceil(options.chats.length / INBOX_CARD_COUNT) - 1;
    const current = Math.max(0, Math.min(last, options.nativePage));
    const start = current * INBOX_CARD_COUNT;
    const batch = options.chats.slice(start, start + INBOX_CARD_COUNT);
    const cards = buildInboxPage({...options, nativePage: undefined, compact: false,
      chats: batch, highlightedIndex: -1});
    const railWidth = 58;
    const texts = cards.page.texts.filter(t => !t.capture).map((t, i) => {
      if (i === batch.length) return {...t, content: `Page ${current + 1}/${last + 1}   Click:open   2x:exit`};
      const chat = batch[i];
      const cols = withAvatars ? 39 : 44;
      const age = formatRelativeTime(chat.lastActivity, now);
      const badge = chat.unreadCount ? `${chat.unreadCount} new` : '';
      const name = stripUnsupportedChars(chat.title || 'Unknown');
      return {...t, x: t.x + railWidth, width: t.width - railWidth, brightness: 4,
        content: joinRow(name, getPlatformTag(chat.accountId), cols) + "\n" +
          joinRow(buildEmptyPreview(chat), [age,badge].filter(Boolean).join('  '), cols)};
    });
    const inboxList: InboxListItem[] = batch.map((chat,i)=>({label:"▶" + "\u200b".repeat(i+1),chatId:chat.id}));
    if (current < last) inboxList.push({label:'>',page:current+1});
    if (current > 0) inboxList.push({label:'<',page:current-1});
    const menu = buildInboxMenu(options);
    return { page:{...cards.page, texts, images:cards.page.images.map(img=>({...img,x:img.x+railWidth})),
      inboxRail:true, inboxList, menu}, windowStart:start, visibleCount:batch.length,
      hasMoreAbove:current>0, hasMoreBelow:current<last, menuAccountIds:menu.map(item=>item.accountId??null) };
  }
  if (options.nativePage !== undefined && !statusState) {
    // Leave room for paging actions in the firmware list (max 20 items).
    const perPage = 18;
    const last = Math.ceil(options.chats.length / perPage) - 1;
    const current = Math.max(0, Math.min(last, options.nativePage));
    const start = current * perPage;
    const rows = options.chats.slice(start, start + perPage);
    const inboxList: InboxListItem[] = rows.map((chat, i) => {
      const prefix = `${start + i + 1}. ${getPlatformTag(chat.accountId)} ${chat.unreadCount ? `(${chat.unreadCount}) ` : ""}`;
      let label = prefix;
      for (const ch of stripUnsupportedChars(chat.title || "Unknown").replace(/\s+/g, " ")) {
        if (new TextEncoder().encode(label + ch).length > 60) break;
        label += ch;
      }
      return { label, chatId: chat.id };
    });
    if (current < last) inboxList.push({ label: "More conversations >", page: current + 1 });
    if (current > 0) inboxList.push({ label: "< Previous conversations", page: current - 1 });
    const menu = buildInboxMenu(options);
    return { page: { texts: [], images: [], inboxList, menu, upgradeableIds: [] },
      windowStart: start, visibleCount: rows.length, hasMoreAbove: current > 0, hasMoreBelow: current < last,
      menuAccountIds: menu.map(item => item.accountId ?? null) };
  }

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

    for (let i = 0; i < INBOX_CARD_COUNT; i += 1) {
      const globalIndex = visibleWindow.start + i;
      // Padding rows keep the skeleton identical to every other screen: the
      // host only accepts a page whose container set it already holds.
      const chat = options.chats[globalIndex];
      const selected = Boolean(chat) && globalIndex === options.highlightedIndex;
      const rowY = INBOX_CARD_Y + i * (INBOX_CARD_H + INBOX_CARD_GAP);
      const marker = selected && !(options.avatarCursor && withAvatars) ? "\u25B6" : " ";
      const tag = chat ? getPlatformTag(chat.accountId) : "";
      const time = chat ? formatRelativeTime(chat.lastActivity, now) : "";
      const badge = chat && chat.unreadCount > 0 ? `${chat.unreadCount} new` : "";
      const preview = chat ? buildEmptyPreview(chat) : "";
      const nameBudget = Math.max(
        4,
        columns - tag.length - 2 - (badge ? 3 : 0),
      );
      const name = chat ? truncateName(chat.title || "Unknown", nameBudget) : "";

      const line1 = joinRow(`${marker} ${name}`, `${tag}`.trim(), columns);
      const line2 = joinRow(`${preview}`, `${time}${badge ? `  ${badge}` : ""}`, columns);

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
        // A space, never an empty string: the host keeps the previous text on
        // an empty upgrade, which leaked rows from the last conversation.
        content: chat ? `${line1}\n${line2}` : " ",
        borderWidth: 1,
        // Colour 0 keeps the container geometry (and the host contract) while
        // drawing no visible frame.
        borderColor: 0,
        borderRadius: 6,
        padding: 2,
        brightness: chat ? (selected ? 4 : 2) : 0,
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
          imageKey: chat ? (selected && options.avatarCursor ? "focus:arrow" : chat.avatarUrl || chat.accountId || "other") : "blank",
          fallbackKey: chat ? chat.accountId || "other" : "blank",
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
    content: clip(footerHints.join("   "), PAGE_COLUMNS),
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    padding: 0,
    brightness: 2,
    capture: false,
  });

  if (options.compact && !withAvatars && visibleCount) {
    // Keep capture separate: replacing its content resets the native scroll.
    // Four two-line rows plus the footer fit in the full-height text box.
    const body: TextBoxSpec = {
      ...texts[0], y: 0, height: GLASSES_HEIGHT, borderWidth: 0, padding: 0,
      brightness: 4, content: texts.map(text => text.content).join("\n"),
    };
    texts.splice(0, texts.length, body);
  }

  // The capture container goes first so the cards are drawn on top of it.
  const avatarCursor = !!options.avatarCursor && visibleCount > 0;
  if (options.textCapture && visibleCount > 0) {
    // A single blank line: the firmware still reports every swipe as a
    // textEvent, but has nothing to scroll, so no animation swallows gestures.
    texts.unshift({ ...overlaySpec(), content: " " });
  } else if (!avatarCursor) {
    texts.unshift(overlaySpec());
  }

  const upgradeableIds = visibleCount > 0
    ? Array.from({ length: visibleCount }, (_, i) => inboxCardContainerId(i))
    : [];

  const menu = buildInboxMenu(options);

  return {
    page: {
      texts,
      images,
      menu,
      fixedGrid: true,
      ...(avatarCursor ? {avatarCursor:true, inboxList:avatarInputRows(options.chats, options.highlightedIndex)} : {}),
      upgradeableIds: options.compact && !withAvatars && visibleCount ? [inboxCardContainerId(0)] : upgradeableIds,
    },
    windowStart,
    visibleCount,
    hasMoreAbove,
    hasMoreBelow,
    menuAccountIds: menu.map((item) => item.accountId ?? null),
  };
}

/**
 * Invisible scroll targets for the avatar-cursor inbox.
 *
 * The rows come from a fixed block of 18 chats, so a chat keeps the same index
 * while the four visible cards slide inside the block. Labels repeat a
 * zero-width joiner: the host matches rows by name, so they must be unique.
 */
function avatarInputRows(chats: InboxModel[], index: number): InboxListItem[] {
  const start = Math.floor(Math.max(0, Math.min(chats.length - 1, index)) / 18) * 18;
  return chats.slice(start, start + 18).map((chat, i) => ({
    chatId: chat.id,
    label: "\u200b".repeat(i + 1),
  }));
}

export function resolveAvatarInput(
  items: InboxListItem[],
  event: { currentSelectItemIndex?: number; currentSelectItemName?: string },
) {
  return items[event.currentSelectItemIndex ?? -1]?.chatId
    ?? items.find(i => i.label === event.currentSelectItemName)?.chatId;
}

/**
 * Thread screen on the inbox skeleton.
 *
 * The host refuses a rebuild whose container set differs from the page it
 * already holds (createStartUpPageContainer is one-shot per session), so a
 * chat can only be drawn if it reuses the exact card/avatar/footer grid.
 * Four cards become four message rows; the footer carries the chat title.
 */
/**
 * Wrap one message over the two lines a card can show.
 *
 * The first line keeps the marker and the sender so the thread still reads like
 * a conversation; the tail of the text continues on the second line instead of
 * being cut. The relative age moves to the end of the first line when it fits.
 */
export function wrapMessage(
  text: string,
  indent: string,
  columns: number,
  maxLines: number,
  suffix = "",
): string {
  const limit = Math.max(8, columns);
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= limit) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = word;
  }
  if (line) lines.push(line);

  const truncated = lines.length > maxLines;
  const kept = lines.slice(0, maxLines);
  // The age only shares the line when the whole message fits on one.
  if (suffix && kept.length === 1 && kept[0].length + suffix.length + 1 <= limit) {
    kept[0] = joinRow(kept[0], suffix, limit);
  }
  if (truncated && kept.length) {
    const last = kept[kept.length - 1];
    kept[kept.length - 1] = `${last.slice(0, Math.max(1, limit - 1))}~`;
  }
  return kept.map((entry) => `${indent}${entry}`).join("\n");
}

export function buildThreadOnGrid(options: {
  chatTitle: string;
  platformTag?: string;
  messages: ThreadModel[];
  selectedIndex?: number;
  withAvatars?: boolean;
  menuAccounts?: string[];
  now?: number;
}): PageSpec {
  const withAvatars = options.withAvatars !== false;
  const now = options.now ?? Date.now();
  const columns = withAvatars ? INBOX_AVATAR_COLUMNS : INBOX_COLUMNS;
  const messages = options.messages;
  const selected = Math.max(0, Math.min(messages.length - 1, options.selectedIndex ?? messages.length - 1));
  const start = Math.max(0, Math.min(selected, Math.max(0, messages.length - INBOX_CARD_COUNT)));
  const shown = messages.slice(start, start + INBOX_CARD_COUNT);

  const texts: TextBoxSpec[] = [{ ...overlaySpec(), content: " " }];
  for (let i = 0; i < INBOX_CARD_COUNT; i += 1) {
    const rowY = INBOX_CARD_Y + i * (INBOX_CARD_H + INBOX_CARD_GAP);
    const message = shown[i];
    const isSelected = Boolean(message) && start + i === selected;
    const marker = isSelected ? "\u25B6" : " ";
    // Containers cannot move (the host only accepts the page it already
    // holds), so our own messages are indented instead.
    const indent = message?.isSender ? " ".repeat(THREAD_INDENT) : "";
    const who = message ? (message.isSender ? "You" : truncateName(message.senderName || "Unknown", 18)) : "";
    const when = message ? formatRelativeTime(message.timestamp, now) : "";
    const body = message ? stripUnsupportedChars(message.text || (message.hasImage ? "[Photo]" : "")) : "";
    texts.push({
      kind: "text",
      id: inboxCardContainerId(i),
      name: inboxCardContainerName(i),
      x: withAvatars ? INBOX_AVATAR_X + INBOX_AVATAR_SIZE + INBOX_AVATAR_GAP : INBOX_CARD_X,
      y: rowY,
      width: withAvatars ? INBOX_CARD_W - INBOX_AVATAR_SIZE - INBOX_AVATAR_GAP : INBOX_CARD_W,
      height: INBOX_CARD_H,
      content: message
        ? wrapMessage(`${indent}${marker} ${who}: ${body}`, indent, columns - indent.length, 2, when)
        : " ",
      borderWidth: 1,
      borderColor: 0,
      borderRadius: 6,
      padding: 2,
      brightness: message ? (isSelected ? 4 : 2) : 0,
      capture: false,
    });
  }

  const position = messages.length ? `${selected + 1}/${messages.length}` : "empty";
  texts.push({
    kind: "text",
    id: PAGE_CONTAINER.FOOTER_ID,
    name: PAGE_CONTAINER.FOOTER_NAME,
    x: 0,
    y: FOOTER_Y,
    width: GLASSES_WIDTH,
    height: FOOTER_H,
    content: clip(`${options.platformTag || ""} ${options.chatTitle}`.trim() + `   ${position}   Click:reply`, PAGE_COLUMNS),
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    padding: 0,
    brightness: 2,
    capture: false,
  });

  const images: ImageBoxSpec[] = withAvatars
    ? Array.from({ length: INBOX_CARD_COUNT }, (_, i) => ({
        kind: "image" as const,
        id: inboxAvatarContainerId(i),
        name: inboxAvatarContainerName(i),
        x: INBOX_AVATAR_X,
        y: INBOX_CARD_Y + i * (INBOX_CARD_H + INBOX_CARD_GAP) + Math.round((INBOX_CARD_H - INBOX_AVATAR_SIZE) / 2),
        width: INBOX_AVATAR_SIZE,
        height: INBOX_AVATAR_SIZE,
        // Blank slot: erases the inbox avatar that used to sit there.
        imageKey: "blank",
        fallbackKey: "blank",
      }))
    : [];

  const menu = buildInboxMenu({ chats: [], highlightedIndex: 0, menuAccounts: options.menuAccounts });
  return { texts, images, menu, fixedGrid: true, upgradeableIds: [] };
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

/**
 * Full-screen text container that owns input.
 *
 * The firmware only reports swipes as SCROLL_TOP_EVENT / SCROLL_BOTTOM_EVENT
 * when the capturing text container has content taller than its own box; an
 * empty container never scrolls, which is why the inbox could not move past the
 * first conversation. The overlay therefore holds blank lines one line taller
 * than the display and is drawn at brightness 0, so nothing is visible.
 *
 * It is listed first: containers paint in order, so every card, bubble and
 * picture stays visible on top of it.
 */
const OVERLAY_SCROLL_LINES = 11; // 11 * 27px = 297px, just past the 288px box
const OVERLAY_SCROLL_CONTENT = Array(OVERLAY_SCROLL_LINES)
  .fill("\u3000")
  .join("\n");
function overlaySpec(): TextBoxSpec {
  return {
    kind: "text",
    id: PAGE_CONTAINER.OVERLAY_ID,
    name: PAGE_CONTAINER.OVERLAY_NAME,
    x: 0,
    y: 0,
    width: GLASSES_WIDTH,
    height: GLASSES_HEIGHT,
    content: OVERLAY_SCROLL_CONTENT,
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
  /** Picture area inside the bubble, when the message has one. */
  media?: { x: number; y: number; width: number; height: number };
}

/** True when the bubble above is from the same speaker (grouped run). */
function isSameSpeaker(previous: ThreadModel | undefined, current: ThreadModel): boolean {
  if (!previous) return false;
  if (previous.isSender !== current.isSender) return false;
  const currentName = current.senderName || current.senderID || "";
  const previousName = previous.senderName || previous.senderID || "";
  return currentName === previousName;
}

/**
 * Lay out one bubble's text.
 *
 * Chrome is kept minimal so more messages fit on screen:
 * - the speaker name is only drawn when the speaker changes (and never "You"
 *   for outgoing bubbles, which are already right-aligned);
 * - the clock is right-aligned on the name line, or on the last body line when
 *   no name is drawn, instead of taking a full line of its own.
 */
/** True when this message draws a picture inside its bubble. */
export function hasBubblePhoto(msg: ThreadModel): boolean {
  return Boolean(msg.mediaUrl) && msg.mediaKind !== "placeholder";
}

export function buildBubbleLines(
  messages: ThreadModel[],
  index: number,
  selectedRendered: boolean,
  columns: number = THREAD_COLUMNS,
  maxBodyLines: number = THREAD_BUBBLE_MAX_LINES,
  withMedia: boolean = true,
): string[] {
  const msg = messages[index];
  const marker = selectedRendered ? "\u25B6 " : "";
  const showName = !msg.isSender && !isSameSpeaker(messages[index - 1], msg);
  const name = truncateName(msg.senderName || msg.senderID || "Unknown", 12);
  const time = formatClockTime(msg.timestamp);

  // A picture replaces the body text: the frame is drawn under this header.
  if (hasBubblePhoto(msg) && withMedia) {
    return [joinRow(`${marker}${showName ? name : ""}`.trim(), time, columns)];
  }

  const body = wrapColumns(
    stripUnsupportedChars(msg.text || (msg.hasImage ? "[Image]" : "")),
    columns,
  ).slice(0, maxBodyLines);
  const bodyLines = body.length > 0 ? body : [""];

  const lines: string[] = [];
  if (showName) {
    lines.push(joinRow(`${marker}${name}`, time, columns));
    bodyLines.forEach((line) => lines.push(line));
    return lines;
  }

  bodyLines.forEach((line, position) => {
    lines.push(position === 0 ? `${marker}${line}` : line);
  });

  // Append the clock to the last body line when there is room; otherwise it
  // gets its own small line so text is never truncated.
  const lastIndex = lines.length - 1;
  if (lines[lastIndex].length + time.length + 1 <= columns) {
    lines[lastIndex] = joinRow(lines[lastIndex].trim(), time, columns);
  } else {
    lines.push(joinRow("", time, columns));
  }

  return lines;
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
  withMedia: boolean = true,
): { bubbles: BubbleSpec[]; hasMoreAbove: boolean; hasMoreBelow: boolean } {
  if (messages.length === 0) {
    return { bubbles: [], hasMoreAbove: false, hasMoreBelow: false };
  }

  const selected = Math.max(0, Math.min(messages.length - 1, selectedIndex));

  // One measurement used by both the packing decision and the rendering, so a
  // packed bubble can never end up taller than the space reserved for it.
  const measure = (index: number, isSelected: boolean) => {
    const content = buildBubbleLines(
      messages,
      index,
      isSelected,
      columns,
      THREAD_BUBBLE_MAX_LINES,
      withMedia,
    );
    const mediaHeight =
      withMedia && hasBubblePhoto(messages[index]) ? THREAD_MEDIA_HEIGHT : 0;
    const height = Math.min(
      areaHeight,
      Math.max(
        MIN_CONTAINER_SIZE,
        content.length * LINE_HEIGHT +
          mediaHeight +
          THREAD_BUBBLE_PAD * 2 +
          2,
      ),
    );
    return { lines: content.length, height, content, mediaHeight };
  };

  const heightOf = (index: number) => measure(index, false).height + THREAD_BUBBLE_GAP;

  let start = selected;
  let end = selected;
  let used = measure(selected, true).height;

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
  let mediaSlots = 0;
  for (let index = start; index <= end; index += 1) {
    const msg = messages[index];
    const isSender = msg.isSender;
    // Outgoing bubbles are already right-aligned; a "You" label only costs a
    // line of width, so own messages keep the clock alone.
    const selectedBubble = index === selected;
    const measured = measure(index, selectedBubble);
    const contentLines = measured.content;
    const height = measured.height;
    const longest = Math.max(...contentLines.map((line) => line.length));
    const textWidth = longest * CHAR_WIDTH + THREAD_BUBBLE_PAD * 2 + 6;
    const width = Math.min(
      THREAD_BUBBLE_MAX_W,
      Math.max(
        THREAD_BUBBLE_MIN_W,
        measured.mediaHeight > 0 ? THREAD_MEDIA_WIDTH : textWidth,
      ),
    );

    // Picture area: capped by the page's image budget so a long run of media
    // messages can never exceed the container limits.
    let media: BubbleSpec["media"];
    if (measured.mediaHeight > 0 && mediaSlots < MAX_PAGE_IMAGE_CONTAINERS) {
      mediaSlots += 1;
      media = {
        x: isSender
          ? GLASSES_WIDTH - width - THREAD_LEFT_X + THREAD_BUBBLE_PAD + 2
          : THREAD_LEFT_X + THREAD_BUBBLE_PAD + 2,
        y: cursor + contentLines.length * LINE_HEIGHT + THREAD_BUBBLE_PAD,
        width: Math.max(MIN_CONTAINER_SIZE, width - THREAD_BUBBLE_PAD * 2 - 4),
        height: THREAD_MEDIA_HEIGHT,
      };
    } else if (measured.mediaHeight > 0) {
      // Over budget: fall back to the text placeholder.
      contentLines.push(`[${msg.mediaKind === "video" ? "Video" : "Photo"}]`);
    }

    bubbles.push({
      messageIndex: index,
      x: isSender ? GLASSES_WIDTH - width - THREAD_LEFT_X : THREAD_LEFT_X,
      y: cursor,
      width,
      height,
      lines: contentLines.length,
      content: contentLines.join("\n"),
      isSender,
      selected: selectedBubble,
      media,
    });
    cursor += height + THREAD_BUBBLE_GAP;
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
  /**
   * False when the device refused image containers: bubbles then show a
   * "[Photo]"/"[Video]" line instead of an empty rectangle.
   */
  withMedia?: boolean;
}

export function buildThreadPage(options: ThreadPageOptions): PageSpec {
  const texts: TextBoxSpec[] = [];
  const images: ImageBoxSpec[] = [];

  const headerLeft = `\u2039 ${truncateName(options.chatTitle || "Thread", 12)}`;
  const headerRight = options.platformTag
    ? `${options.platformTag}  ${options.messages.length > 0 ? `${Math.min(options.selectedIndex + 1, options.messages.length)}/${options.messages.length}` : ""}`.trim()
    : "";

  texts.push(overlaySpec());
  texts.push({
    kind: "text",
    id: PAGE_CONTAINER.HEADER_ID,
    name: PAGE_CONTAINER.HEADER_NAME,
    x: 0,
    y: HEADER_Y,
    width: GLASSES_WIDTH,
    height: HEADER_H,
    content: joinRow(headerLeft, headerRight, PAGE_COLUMNS),
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    padding: 0,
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
      THREAD_AREA_H,
      THREAD_COLUMNS,
      options.withMedia !== false,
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

      const message = options.messages[bubble.messageIndex];
      if (bubble.media && message?.mediaUrl) {
        images.push({
          kind: "image",
          id: threadMediaContainerId(index),
          name: threadMediaContainerName(index),
          x: bubble.media.x,
          y: bubble.media.y,
          width: bubble.media.width,
          height: bubble.media.height,
          imageKey: message.mediaUrl,
          role: "media",
        });
      }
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
    content: clip(footerHints.join("   "), PAGE_COLUMNS),
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    padding: 0,
    brightness: 2,
    capture: false,
  });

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
  const total = page.texts.length + page.images.length + Number(!!page.inboxList);
  const capture = page.texts.filter((t) => t.capture).length + Number(!!page.inboxList);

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
    i: page.images.map((i) => [i.id, i.name, i.x, i.y, i.width, i.height, page.fixedGrid || page.avatarCursor ? null : i.imageKey]),
    m: page.menu,
    list: page.inboxList,
  });
}

/** Content signature: changes when a text upgrade is enough. */
export function pageContentSignature(page: PageSpec): string {
  return JSON.stringify(
    [page.texts.map((t) => [t.id, t.content, t.brightness, t.borderColor]),
     page.avatarCursor || page.fixedGrid ? page.images.map(i => i.imageKey) : null],
  );
}
