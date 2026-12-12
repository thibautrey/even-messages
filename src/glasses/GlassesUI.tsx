/**
 * Message Lens - Glasses UI Component
 *
 * Optimized for Even G2 display: 576x288 pixels
 * Uses full width for maximum readability.
 */

import {
  BeeperAccount,
  BeeperChat,
  BeeperClient,
  BeeperMessage,
  formatMessageText,
} from "../services/beeperClient";
import { GlassAction, GlassNavState } from "even-toolkit/types";
import {
  activateKeepAlive,
  deactivateKeepAlive,
} from "even-toolkit/keep-alive";
import { mapGlassEvent } from "even-toolkit/action-map";
import { bindKeyboard } from "even-toolkit/keyboard";
import { useCallback, useEffect, useState, useRef } from "react";

import {
  CreateStartUpPageContainer,
  formatEvenHubPageContainerValidationError,
  StartUpPageCreateResult,
  validateEvenHubPageContainer,
  waitForEvenAppBridge,
  type EvenAppBridge,
  type EvenHubEvent,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ListContainerProperty,
  ListItemContainerProperty,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
} from "@evenrealities/even_hub_sdk";
import {
  getGreenPhotoPng,
  getImageAvatarPng,
  getPlatformAvatarPng,
} from "./platformImages";
import {
  auditPage, INBOX_LIST_ID, resolveAvatarInput,
  buildInboxPage,
  buildThreadPage,
  buildThreadOnGrid,
  getPlatformTag,
  stripUnsupportedChars,
  type InboxModel,
  type PageSpec,
  type ThreadModel,
} from "./inboxLayout";
import { PageSender, type PageImageRequest } from "./pageRenderer";
import { shouldIgnoreSelect } from "./inputGuards";
import { QUICK_REPLIES, QUICK_REPLY_CANCEL } from "./quickReplies";
import { withTimeout } from "../utils/withTimeout";
import { describeChatPreview } from "../utils/chatPreview";
import {
  buildBeeperAssetUrl,
  clearBeeperImageCache,
  loadBeeperImageObjectUrl,
  normalizeBeeperBaseUrl,
} from "../utils/beeperAssets";
import { glassesLog } from "../utils/debugLog";
import {
  isAbortError,
  maxPcmBytesForSeconds,
  mergeAudioChunks,
  selectSpeechTranscriber,
  SpeechError,
  type SpeechSettings,
  type SpeechTranscriber,
} from "../services/speech";

// ═══════════════════════════════════════════════════════════════
// DISPLAY CONSTANTS
// ═══════════════════════════════════════════════════════════════

// Even G2: 576px wide, ~288px tall
// Font: 22px Courier New monospace (~12px per char)
// Visible width: ~48 chars, but leaving padding, use 40 chars
const DISPLAY_WIDTH = 60; // Max characters per line
const DISPLAY_LINES = 8; // Max lines on Even G2 display (288px / ~40px per line)
const GLASSES_DISPLAY_WIDTH = 576;
const GLASSES_DISPLAY_HEIGHT = 288;
const MESSAGE_MEDIA_IMAGE_WIDTH = 200;
const MESSAGE_MEDIA_IMAGE_HEIGHT = 100;
const MESSAGE_MEDIA_IMAGE_X = Math.floor(
  (GLASSES_DISPLAY_WIDTH - MESSAGE_MEDIA_IMAGE_WIDTH) / 2,
);
const MESSAGE_MEDIA_IMAGE_Y = 0;
/** Chats pulled per inbox refresh (API allows 1-200, default 25). */
const CHAT_LIST_LIMIT = 50;

// Storage key for persisting state (using Even SDK storage)
const STORAGE_KEY = "even-messages-state";

// Saved state interface
interface SavedState {
  selectedAccount: string | null;
  selectedChat: string | null;
  chatScrollPosition?: number;
}

// Bridge instance for storage
let bridgeInstance: EvenAppBridge | null = null;

const STARTUP_RESULT_NAMES: Record<number, string> = {
  [StartUpPageCreateResult.success]: "success",
  [StartUpPageCreateResult.invalid]: "invalid",
  [StartUpPageCreateResult.oversize]: "oversize",
  [StartUpPageCreateResult.outOfMemory]: "outOfMemory",
};

function describeStartupResult(result: unknown): string {
  const numeric = Number(result);
  return STARTUP_RESULT_NAMES[numeric] ?? `unknown(${String(result)})`;
}

/**
 * The host requires createStartUpPageContainer before any rebuild; without it
 * the app stays on the Even launcher and nothing reaches the glasses.
 */
async function getBridge(): Promise<EvenAppBridge | null> {
  if (bridgeInstance) return bridgeInstance;
  try {
    bridgeInstance = await waitForEvenAppBridge();
    return bridgeInstance;
  } catch (e) {
    glassesLog("warn", "Failed to get the Even bridge", e);
    return null;
  }
}

async function describeGlassesConnection(
  bridge: EvenAppBridge,
): Promise<string> {
  try {
    const device = await bridge.getDeviceInfo();
    if (!device) {
      return "device info unavailable";
    }
    const status = device.status as unknown as {
      connectType?: string;
      isWearing?: boolean;
      batteryLevel?: number;
    };
    return [
      `connectType=${status?.connectType ?? "unknown"}`,
      `wearing=${String(status?.isWearing ?? "unknown")}`,
      `battery=${status?.batteryLevel ?? "unknown"}`,
    ].join(" ");
  } catch (e) {
    return `device info failed: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/**
 * Link readiness, as far as the host lets us know it.
 *
 * The host answers `invalid` to every page container while the link is still
 * being established, so an attempt made during `connecting` is wasted and uses
 * up one layout of the rotation. Some hosts never answer `getDeviceInfo()`
 * (it stays `null` for the whole session), and refusing to try in that case
 * would block the app forever — `unknown` therefore still attempts, just
 * without consuming the layout rotation.
 */
type LinkState = "connected" | "connecting" | "unknown";

async function getGlassesLinkState(bridge: EvenAppBridge): Promise<LinkState> {
  try {
    const device = await bridge.getDeviceInfo();
    const status = device?.status as unknown as {
      connectType?: string;
      isConnected?: () => boolean;
    };
    if (!status) {
      return "unknown";
    }
    if (typeof status.isConnected === "function") {
      return status.isConnected() ? "connected" : "connecting";
    }
    if (status.connectType === "connected") return "connected";
    if (!status.connectType) return "unknown";
    return "connecting";
  } catch {
    return "unknown";
  }
}

interface StartupCandidate {
  label: string
  build: () => CreateStartUpPageContainer
}

function overlayContainer(id: number, name: string): TextContainerProperty {
  return new TextContainerProperty({
    containerID: id,
    containerName: name,
    xPosition: 0,
    yPosition: 0,
    width: GLASSES_DISPLAY_WIDTH,
    height: GLASSES_DISPLAY_HEIGHT,
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    paddingLength: 0,
    content: "",
    isEventCapture: 1,
  });
}

function startupTextContainer(
  id: number,
  name: string,
  brightness?: number,
): TextContainerProperty {
  const container = new TextContainerProperty({
    containerID: id,
    containerName: name,
    xPosition: 0,
    yPosition: 0,
    width: GLASSES_DISPLAY_WIDTH,
    height: GLASSES_DISPLAY_HEIGHT,
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    paddingLength: 6,
    content: "Message Lens started\nPlease continue on phone",
    isEventCapture: 0,
  });
  if (brightness !== undefined) {
    container.textColor = brightness;
  }
  return container;
}

/**
 * Layouts the firmware has accepted at some point, most likely first. The host
 * answers `invalid` without a reason, so trying the known shapes is the only
 * way to find the one this device accepts.
 */
const STARTUP_CANDIDATES: StartupCandidate[] = [
  {
    label: "two-layers(1,2)",
    build: () =>
      new CreateStartUpPageContainer({
        containerTotalNum: 2,
        textObject: [
          overlayContainer(1, "overlay"),
          startupTextContainer(2, "main-text"),
        ],
        imageObject: [],
        listObject: [],
      }),
  },
  {
    label: "single-layer(1)",
    build: () =>
      new CreateStartUpPageContainer({
        containerTotalNum: 1,
        textObject: [
          new TextContainerProperty({
            containerID: 1,
            containerName: "overlay",
            xPosition: 0,
            yPosition: 0,
            width: GLASSES_DISPLAY_WIDTH,
            height: GLASSES_DISPLAY_HEIGHT,
            borderWidth: 0,
            borderColor: 0,
            borderRadius: 0,
            paddingLength: 6,
            content: "Message Lens started\nPlease continue on phone",
            isEventCapture: 1,
          }),
        ],
        imageObject: [],
        listObject: [],
      }),
  },
  {
    label: "two-layers-high-ids(10,11)",
    build: () =>
      new CreateStartUpPageContainer({
        containerTotalNum: 2,
        textObject: [
          overlayContainer(10, "overlay"),
          startupTextContainer(11, "main-text"),
        ],
        imageObject: [],
        listObject: [],
      }),
  },
  {
    label: "minimal-text(1)",
    build: () =>
      new CreateStartUpPageContainer({
        containerTotalNum: 1,
        textObject: [
          new TextContainerProperty({
            containerID: 1,
            containerName: "main-text",
            xPosition: 0,
            yPosition: 0,
            width: 240,
            height: 40,
            borderWidth: 0,
            borderColor: 0,
            borderRadius: 0,
            paddingLength: 0,
            content: "Lens",
            isEventCapture: 0,
          }),
        ],
        imageObject: [],
        listObject: [],
      }),
  },
  {
    label: "two-layers-brightness(1,2)",
    build: () =>
      new CreateStartUpPageContainer({
        containerTotalNum: 2,
        textObject: [
          overlayContainer(1, "overlay"),
          startupTextContainer(2, "main-text", 4),
        ],
        imageObject: [],
        listObject: [],
      }),
  },
]

type StartupAttempt = StartUpPageCreateResult | "invalid-input" | "threw";

function attemptName(attempt: StartupAttempt): string {
  return typeof attempt === "number" ? describeStartupResult(attempt) : attempt;
}

async function submitStartupCandidate(
  bridge: EvenAppBridge,
  candidate: StartupCandidate,
): Promise<StartupAttempt> {
  try {
    const container = candidate.build();
    const validation = validateEvenHubPageContainer(container);
    if (!validation.valid) {
      glassesLog(
        "error",
        `Start-up page ${candidate.label} rejected by the SDK validator`,
        formatEvenHubPageContainerValidationError(validation),
      );
      return "invalid-input";
    }
    const result = await bridge.createStartUpPageContainer(container);
    if (!result) {
      glassesLog("error", `Start-up page ${candidate.label} answered without a result`, JSON.stringify(result));
      return "threw";
    }
    const normalized = StartUpPageCreateResult.normalize(result);
    if (normalized !== StartUpPageCreateResult.success) {
      // widgetId and container ids are the only parts the SDK injects or
      // forwards verbatim; showing them makes host rejections comparable.
      glassesLog(
        "debug",
        `Rejected payload ${candidate.label}`,
        JSON.stringify(CreateStartUpPageContainer.toJson(container)),
      );
    }
    return normalized;
  } catch (e) {
    glassesLog("error", `Start-up page ${candidate.label} threw`, e);
    return "threw";
  }
}

let acceptedStartupLabel: string | null = null;
let startupCandidateIndex = 0;
/** Set after a full rotation fails: stop retrying until asked to relaunch. */
let startupGaveUp = false;

/**
 * Outcome of one start-up step.
 *
 * - `ready`: the host accepted the page.
 * - `deferred`: nothing was sent because the link reports `connecting`.
 * - `unknown-link`: a page was sent without knowing the link state; a rejection
 *   then must not count as a layout rejection, since it is probably just early.
 * - `rejected`: the host refused a layout while the link was known to be live.
 */
type StartupStep = "ready" | "deferred" | "unknown-link" | "rejected";

/** Last deferral state written to the debug console, to avoid log floods. */
let lastDeferralState: string | null = null;

/**
 * A slow connection polls for tens of seconds; repeating the same line every
 * 1.5s buries the useful lines, so only a change is logged at debug level and
 * the first occurrence is kept visible.
 */
function logStartupDeferral(state: string): void {
  if (state === lastDeferralState) return;
  lastDeferralState = state;
  glassesLog("debug", `Start-up page deferred: ${state}`);
}

/** Re-check interval while the link reports `connecting`. */
const STARTUP_CONNECT_POLL_MS = 1500;
/**
 * Slow re-check used once an unreported host has refused every layout: keep
 * trying, but do not spend ~14s of host time on each rotation.
 */
const STARTUP_UNKNOWN_POLL_MS = 8000;
/** Delay the next flush must wait, chosen by the last start-up step. */
let nextStartupPollDelayMs = STARTUP_CONNECT_POLL_MS;
/**
 * After this many rejections with an unreported link, stop assuming "too early"
 * and let the rotation advance: an unreported host that refuses every attempt
 * must still end in a give-up instead of polling the host forever.
 */
const MAX_UNKNOWN_LINK_ATTEMPTS = 5;
let unknownLinkAttempts = 0;
/**
 * Set once the host has ever reported a live link. Until then a rejected page
 * proves nothing (the host may simply not be ready), so the rotation must not
 * end in a give-up: that would leave the glasses on the launcher until a manual
 * relaunch.
 */
let sawConnectedLink = false;
/**
 * The device reports "connected" on a timer, so a give-up may only be reviewed
 * a few times before it needs an explicit relaunch; otherwise a device that
 * rejects every layout would rotate forever.
 */
const MAX_STARTUP_RESUMES = 3;
let startupResumeCount = 0;


async function createStartupPage(bridge: EvenAppBridge): Promise<StartupStep> {
  const link = await getGlassesLinkState(bridge);
  if (link === "connecting") {
    // Not a rejection: the host refuses pages until the link is live, so do not
    // consume a candidate or a retry step here.
    logStartupDeferral(await describeGlassesConnection(bridge));
    nextStartupPollDelayMs = STARTUP_CONNECT_POLL_MS;
    return "deferred";
  }

  if (link === "connected") {
    sawConnectedLink = true;
  }

  const startedAt = performance.now();
  const candidate =
    STARTUP_CANDIDATES[startupCandidateIndex] ?? STARTUP_CANDIDATES[0];
  const attempt = await submitStartupCandidate(bridge, candidate);
  const name = attemptName(attempt);

  if (attempt === StartUpPageCreateResult.success) {
    acceptedStartupLabel = candidate.label;
    startupCandidateIndex = 0;
    unknownLinkAttempts = 0;
    glassesLog(
      "info",
      `Start-up page accepted: ${candidate.label} (${Math.round(
        performance.now() - startedAt,
      )}ms)`,
    );
    return "ready";
  }

  glassesLog(
    "warn",
    `Glasses connection at rejection: ${await describeGlassesConnection(
      bridge,
    )}`,
  );
  glassesLog(
    "error",
    `Start-up page ${candidate.label}: ${name} (${Math.round(
      performance.now() - startedAt,
    )}ms)`,
  );
  if (link === "unknown") {
    // The host never reported the device, so an early rejection is expected and
    // proves nothing about the layout: retry the same one a few times before
    // letting the rotation advance anyway.
    unknownLinkAttempts += 1;
    if (unknownLinkAttempts <= MAX_UNKNOWN_LINK_ATTEMPTS) {
      nextStartupPollDelayMs = STARTUP_CONNECT_POLL_MS;
      return "unknown-link";
    }
  }
  // Every layout is tried in turn; the one this device accepts is remembered.
  startupCandidateIndex =
    (startupCandidateIndex + 1) % STARTUP_CANDIDATES.length;
  if (startupCandidateIndex === 0) {
    if (!sawConnectedLink) {
      // The host never confirmed a link, so nothing about these rejections is
      // final: keep retrying at a slow pace instead of giving up.
      glassesLog(
        "warn",
        `Every start-up layout was rejected while the link state is unknown; retrying every ${Math.round(
          STARTUP_UNKNOWN_POLL_MS / 1000,
        )}s (Relaunch glasses forces a fresh attempt)`,
      );
      unknownLinkAttempts = 0;
      nextStartupPollDelayMs = STARTUP_UNKNOWN_POLL_MS;
      return "unknown-link";
    }
    // Closing the page is not a safe reset here: shutDownPageContainer exits
    // the plugin on this host, so a stale page must simply be rebuilt over.
    glassesLog(
      "error",
      `Every start-up layout was rejected; last accepted this session: ${
        acceptedStartupLabel ?? "none"
      }. Use Relaunch glasses in the debug console to try again.`,
    );
    startupGaveUp = true;
  }
  return "rejected";
}

/** Runs every known start-up layout once, from the debug console. */
export async function probeStartupLayouts(bridge: EvenAppBridge): Promise<void> {
  glassesLog(
    "info",
    `Probing ${STARTUP_CANDIDATES.length} layouts; device: ${await describeGlassesConnection(
      bridge,
    )}`,
  );
  for (const candidate of STARTUP_CANDIDATES) {
    const startedAt = performance.now();
    const attempt = await submitStartupCandidate(bridge, candidate);
    const name = attemptName(attempt);
    glassesLog(
      name === "success" ? "info" : "warn",
      `Probe ${candidate.label}: ${name} (${Math.round(
        performance.now() - startedAt,
      )}ms)`,
    );
  }
}


const VOICE_NOT_CONFIGURED_STATUS = "Speech not configured in Settings";
const MESSAGE_LOADING_HINT_DELAY_MS = 3000;
const VOICE_MIC_UNAVAILABLE_STATUS = "Mic unavailable";
const VOICE_TRANSCRIPTION_FAILED_STATUS = "Transcription failed";
const VOICE_SENDING_STATUS = "Sending...";
const VOICE_SEND_FAILED_STATUS = "Send failed - click to retry";
const VOICE_PREPARING_STATUS = "Preparing speech engine...";
const VOICE_DOWNLOADING_STATUS = "Downloading model...";
const VOICE_LOADING_STATUS = "Loading model...";
const VOICE_LISTENING_STATUS = "Listening...";
const VOICE_TRANSCRIBING_LOCAL_STATUS = "Transcribing locally...";
const VOICE_TRANSCRIBING_REMOTE_STATUS = "Transcribing...";
const VOICE_READY_STATUS = "Ready to send";
const VOICE_NO_SPEECH_STATUS = "No speech detected";
const VOICE_ENGINE_UNAVAILABLE_STATUS = "Speech engine unavailable";
const VOICE_STORAGE_UNAVAILABLE_STATUS =
  "Local model needs storage: use the remote engine";
const VOICE_NOT_ENOUGH_MEMORY_STATUS = "Not enough memory";
const VOICE_MODEL_DOWNLOAD_NEEDED_STATUS = "Model download needed";
const VOICE_NO_AUDIO_STATUS = "No audio captured";
const VOICE_RECORDING_LIMIT_STATUS = "Recording limit reached";

function isVoicePreparingStatus(status: string | null): boolean {
  return (
    status === VOICE_PREPARING_STATUS ||
    status === VOICE_DOWNLOADING_STATUS ||
    status === VOICE_LOADING_STATUS ||
    Boolean(status && status.startsWith("Downloading model...")) ||
    Boolean(status && status.startsWith("Loading model..."))
  );
}

function isVoiceTranscribingStatus(status: string | null): boolean {
  return (
    status === VOICE_TRANSCRIBING_LOCAL_STATUS ||
    status === VOICE_TRANSCRIBING_REMOTE_STATUS
  );
}

const MESSAGE_DETAIL_REBUILD_MAX_CHARS = 950;
const MESSAGE_DETAIL_UPGRADE_MAX_CHARS = 2000;
const NATIVE_OVERLAY_EVENT_DEBOUNCE_MS = 250;

const NATIVE_REPLY_CONTAINER = {
  QUICK_TITLE_ID: 201,
  QUICK_LIST_ID: 202,
  VOICE_CARD_ID: 211,
  VOICE_SEND_ID: 212,
  QUICK_TITLE_NAME: "reply-title",
  QUICK_LIST_NAME: "reply-list",
  VOICE_CARD_NAME: "voice-card",
  VOICE_SEND_NAME: "voice-send",
} as const;

const MESSAGE_DETAIL_CONTAINER = {
  TEXT_ID: 221,
  TEXT_NAME: "message-detail-text",
  IMAGE_ID: 223,
  IMAGE_NAME: "message-media",
  ACTION_LIST_ID: 222,
  ACTION_LIST_NAME: "message-detail-actions",
} as const;

type MessageDetailImageTile = {
  messageId: string;
  url: string;
  bytes: Uint8Array;
};

type MessageDetailImageStatus = "none" | "loading" | "loaded" | "failed";

type MessageAttachmentRecord = NonNullable<
  BeeperMessage["attachments"]
>[number] &
  Record<string, unknown>;

const messageMediaImageCache = new Map<string, Uint8Array>();
const failedMessageMediaImageUrls = new Set<string>();
/** Token for the active Beeper connection, used to download images. */
let currentBeeperToken: string | null = null;
let currentBeeperBaseUrl: string | undefined;

// ═══════════════════════════════════════════════════════════════
// PERSISTENCE (Using Even SDK Storage)
// ═══════════════════════════════════════════════════════════════

async function loadSavedState(): Promise<SavedState> {
  try {
    const bridge = await getBridge();
    if (bridge) {
      const saved = await bridge.getLocalStorage(STORAGE_KEY);
      if (saved) {
        return JSON.parse(saved);
      }
    }
    // Fallback to browser localStorage for development
    const fallback = localStorage.getItem(STORAGE_KEY);
    if (fallback) {
      return JSON.parse(fallback);
    }
  } catch (e) {
    console.warn("[GlassesUI] Failed to load saved state:", e);
  }
  return { selectedAccount: null, selectedChat: null };
}

async function saveState(state: SavedState): Promise<void> {
  try {
    const bridge = await getBridge();
    if (bridge) {
      await bridge.setLocalStorage(STORAGE_KEY, JSON.stringify(state));
      return;
    }
  } catch (e) {
    console.warn("[GlassesUI] SDK storage failed, using fallback:", e);
  }
  // Fallback to browser localStorage for development
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn("[GlassesUI] Failed to save state:", e);
  }
}

// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════

type Screen =
  | "startup"
  | "chats"
  | "messages"
  | "quickReply"
  | "voiceReply"
  | "messageDetail";

interface AppState {
  accounts: BeeperAccount[];
  chats: BeeperChat[];
  messages: BeeperMessage[];
  currentScreen: Screen;
  selectedAccount: string | null;
  selectedChat: string | null;
  selectedMessageIndex: number;
  highlightedIndex: number;
  isLoading: boolean;
  messageLoadingTimedOut: boolean;
  messageLoadFailed: boolean;
  setupRequired: boolean;
  messageScrollOffset: number; // For scrolling through messages
  messageDetailScrollOffset: number;
  messageDetailImageTile: MessageDetailImageTile | null;
  messageDetailImageStatus: MessageDetailImageStatus;
  demoMode: boolean; // Easter egg: force demo mode with fake data
  voiceStatus: string | null;
  voiceTranscript: string;
  voiceAudioBytes: number;
}

// Demo mode trigger: 5 clicks within 1 second
const DEMO_MODE_CLICKS = 5;
const DEMO_MODE_WINDOW_MS = 1000;

// ═══════════════════════════════════════════════════════════════
// UTILITY FUNCTIONS
// ═══════════════════════════════════════════════════════════════

// Glasses display is ~40 chars wide at default font

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 2) + "..";
}

// Truncate name: show first word + first letter of second word (if any)
function truncateName(text: string, max: number): string {
  if (text.length <= max) return text;

  const words = text.split(" ");
  if (words.length === 1) {
    return words[0].slice(0, max);
  }

  // First word + first letter of second word
  const first = words[0];
  const second = words[1] ? words[1][0] : "";
  const result = `${first} ${second}`.trim();

  return result.slice(0, max);
}

/** Bubble body for a thread message (media placeholders included). */
function buildThreadBody(message: BeeperMessage): string {
  const text = stripUnsupportedChars(formatMessageText(message)).trim();
  if (text && text !== "[media]") return text;
  const type = String(message.type || "").toUpperCase();
  switch (type) {
    case "IMAGE":
    case "STICKER":
      return "[Photo]";
    case "VIDEO":
      return "[Video]";
    case "VOICE":
    case "AUDIO":
      return "[Voice note]";
    case "FILE":
      return "[File]";
    case "LOCATION":
      return "[Location]";
    default:
      return text || "[Media]";
  }
}

// Word-wrap text to fit within maxWidth, breaking words as needed
function formatTime(timestamp: string): string {
  return new Date(timestamp)
    .toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })
    .slice(0, 5);
}

function wrapText(text: string, maxWidth: number): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const paragraphs = normalized.split("\n");
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    if (!paragraph) {
      lines.push("");
      continue;
    }

    let remaining = paragraph;
    while (remaining.length > maxWidth) {
      let breakAt = remaining.lastIndexOf(" ", maxWidth);
      if (breakAt <= 0) {
        breakAt = maxWidth;
      }
      lines.push(remaining.slice(0, breakAt).trimEnd());
      remaining = remaining.slice(breakAt).trimStart();
    }
    lines.push(remaining);
  }

  return lines.length > 0 ? lines : [""];
}

function getMessageDetailWrappedBody(msg: BeeperMessage): string[] {
  const body = stripUnsupportedChars(formatMessageText(msg));
  return wrapText(body, DISPLAY_WIDTH - 2);
}

function getAttachmentString(
  attachment: MessageAttachmentRecord,
  key: string,
): string | null {
  const value = attachment[key];
  return typeof value === "string" && value.trim() ? value : null;
}

function isImageAttachment(
  msg: BeeperMessage,
  attachment: MessageAttachmentRecord,
): boolean {
  const messageType = String(msg.type || "").toUpperCase();
  const attachmentType = getAttachmentString(attachment, "type")?.toUpperCase();
  const mimeType = getAttachmentString(attachment, "mimeType")?.toLowerCase();
  const filename = getAttachmentString(attachment, "filename")?.toLowerCase();

  return (
    messageType === "IMAGE" ||
    messageType === "STICKER" ||
    attachmentType === "IMAGE" ||
    attachmentType === "STICKER" ||
    !!mimeType?.startsWith("image/") ||
    !!filename?.match(/\.(apng|avif|gif|jpe?g|png|webp)$/)
  );
}

function getAttachmentImageUrl(
  attachment: MessageAttachmentRecord,
  baseUrl: string,
): string | null {
  const rawUrl =
    getAttachmentString(attachment, "srcURL") ||
    getAttachmentString(attachment, "srcUrl") ||
    getAttachmentString(attachment, "url") ||
    getAttachmentString(attachment, "thumbnailUrl") ||
    getAttachmentString(attachment, "thumbnailURL") ||
    getAttachmentString(attachment, "thumbnail_srcURL");

  return rawUrl ? buildBeeperAssetUrl(baseUrl, rawUrl) : null;
}

/** Media descriptor: what to draw and which label to use as a fallback. */
export interface MessageMedia {
  url: string;
  kind: "photo" | "video";
}

function isVideoAttachment(
  msg: BeeperMessage,
  attachment: MessageAttachmentRecord,
): boolean {
  const messageType = String(msg.type || "").toUpperCase();
  const attachmentType = getAttachmentString(attachment, "type")?.toUpperCase();
  const mimeType = getAttachmentString(attachment, "mimeType")?.toLowerCase();
  const filename = getAttachmentString(attachment, "filename")?.toLowerCase();

  return (
    messageType === "VIDEO" ||
    attachmentType === "VIDEO" ||
    !!mimeType?.startsWith("video/") ||
    !!filename?.match(/\.(mp4|mov|m4v|webm|mkv)$/)
  );
}

/**
 * Best picture for a message.
 *
 * Photos use their own source; GIFs and videos expose a still frame
 * (`posterImg` for videos, the animated source for GIFs, decoded to its first
 * frame by the canvas), so the thread can always show something.
 */
export function getMessageMedia(
  msg: BeeperMessage,
  baseUrl?: string,
): MessageMedia | null {
  const attachments = msg.attachments as MessageAttachmentRecord[] | undefined;
  if (!attachments?.length) {
    return null;
  }

  const normalizedBaseUrl = normalizeBeeperBaseUrl(baseUrl);

  for (const attachment of attachments) {
    if (isVideoAttachment(msg, attachment)) {
      const poster =
        getAttachmentString(attachment, "posterImg") ||
        getAttachmentString(attachment, "posterImgURL") ||
        getAttachmentString(attachment, "thumbnailUrl");
      const still =
        poster ||
        getAttachmentString(attachment, "srcURL") ||
        getAttachmentString(attachment, "url");
      if (still) {
        return {
          url: buildBeeperAssetUrl(normalizedBaseUrl, still),
          kind: "video",
        };
      }
      continue;
    }

    if (!isImageAttachment(msg, attachment)) {
      continue;
    }

    const imageUrl =
      getAttachmentImageUrl(attachment, normalizedBaseUrl) ||
      getAttachmentString(attachment, "srcURL") ||
      getAttachmentString(attachment, "url");
    if (imageUrl) {
      return {
        url: imageUrl.startsWith("http") || imageUrl.startsWith("data:")
          ? imageUrl
          : buildBeeperAssetUrl(normalizedBaseUrl, imageUrl),
        kind: "photo",
      };
    }
  }

  return null;
}

function getMessageImageUrl(
  msg: BeeperMessage,
  baseUrl?: string,
): string | null {
  return getMessageMedia(msg, baseUrl)?.url ?? null;
}

async function loadMessageMediaImageBytes(url: string): Promise<Uint8Array> {
  if (failedMessageMediaImageUrls.has(url)) {
    throw new Error(`Skipping previously failed image: ${url}`);
  }

  const cached = messageMediaImageCache.get(url);
  if (cached) {
    return cached;
  }

  try {
    const source = await loadBeeperImageObjectUrl(
      url,
      currentBeeperToken,
      currentBeeperBaseUrl,
    );
    // Same green-level conversion as the thread thumbnails, so the full-screen
    // view matches the conversation instead of showing a grey rectangle.
    const bytes = new Uint8Array(
      await getGreenPhotoPng(
        source,
        MESSAGE_MEDIA_IMAGE_WIDTH,
        MESSAGE_MEDIA_IMAGE_HEIGHT,
      ),
    );
    messageMediaImageCache.set(url, bytes);
    return bytes;
  } catch (e) {
    failedMessageMediaImageUrls.add(url);
    throw e;
  }
}

function getMaxIndex(state: AppState): number {
  switch (state.currentScreen) {
    case "startup":
      return 0;
    case "chats":
      return Math.max(0, state.chats.length - 1);
    case "messages":
      return Math.max(0, state.messages.length - 1);
    case "quickReply":
      return Math.max(0, QUICK_REPLIES.length - 1);
    case "voiceReply":
    case "messageDetail":
      return 0;
  }
}

// ═══════════════════════════════════════════════════════════════
// DISPLAY BUILDERS
// ═══════════════════════════════════════════════════════════════

function getSelectedSender(state: AppState): string {
  const msg = state.messages[state.selectedMessageIndex];
  return truncateName(msg?.senderName || "Unknown", 20);
}

function buildQuickReplyItems(): string[] {
  return [...QUICK_REPLIES, QUICK_REPLY_CANCEL].map((item) =>
    truncate(stripUnsupportedChars(item), 64),
  );
}

function buildVoiceCardContent(state: AppState): string {
  const sender = getSelectedSender(state);
  const transcript = stripUnsupportedChars(state.voiceTranscript.trim());
  const status = stripUnsupportedChars(state.voiceStatus || "Speak now");
  const body = transcript || status;

  return truncate(`Voice reply\n${sender}\n\n${body}`, 950);
}

function buildMessageDetailContent(msg: BeeperMessage): string {
  const sender = stripUnsupportedChars(msg.senderName || msg.senderID || "Unknown");
  const time = stripUnsupportedChars(formatTime(msg.timestamp));
  const fullText = stripUnsupportedChars(formatMessageText(msg));

  return `${sender}  ${time}\n\n${fullText}\n\nClick: Reply\nDouble click: Back`;
}

function areMessagesEqual(a: BeeperMessage[], b: BeeperMessage[]): boolean {
  if (a.length !== b.length) {
    return false;
  }

  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      left.id !== right.id ||
      left.sortKey !== right.sortKey ||
      left.timestamp !== right.timestamp ||
      left.text !== right.text ||
      left.senderName !== right.senderName ||
      left.isSender !== right.isSender ||
      left.type !== right.type
    ) {
      return false;
    }
  }

  return true;
}

function areChatsEqual(a: BeeperChat[], b: BeeperChat[]): boolean {
  if (a.length !== b.length) {
    return false;
  }

  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      left.id !== right.id ||
      left.accountID !== right.accountID ||
      left.title !== right.title ||
      left.lastActivity !== right.lastActivity ||
      left.unreadCount !== right.unreadCount ||
      left.lastReadMessageSortKey !== right.lastReadMessageSortKey ||
      left.isArchived !== right.isArchived ||
      left.isMuted !== right.isMuted ||
      left.isPinned !== right.isPinned
    ) {
      return false;
    }
  }

  return true;
}

// ═══════════════════════════════════════════════════════════════
// DEMO DATA
// ═══════════════════════════════════════════════════════════════

function getDemoChats(): BeeperChat[] {
  return [
    {
      id: "1",
      accountID: "whatsapp",
      title: "Sample Chat",
      type: "single",
      participants: { items: [], hasMore: false, total: 2 },
      lastActivity: new Date().toISOString(),
      unreadCount: 2,
      isArchived: false,
      isMuted: false,
      isPinned: false,
    },
    {
      id: "2",
      accountID: "whatsapp",
      title: "Alice Smith",
      type: "single",
      participants: { items: [], hasMore: false, total: 2 },
      lastActivity: new Date().toISOString(),
      unreadCount: 0,
      isArchived: false,
      isMuted: false,
      isPinned: false,
    },
    {
      id: "3",
      accountID: "whatsapp",
      title: "Family Group",
      type: "group",
      participants: { items: [], hasMore: false, total: 8 },
      lastActivity: new Date().toISOString(),
      unreadCount: 5,
      isArchived: false,
      isMuted: false,
      isPinned: true,
    },
    {
      id: "4",
      accountID: "signal",
      title: "Work Team",
      type: "group",
      participants: { items: [], hasMore: false, total: 12 },
      lastActivity: new Date().toISOString(),
      unreadCount: 1,
      isArchived: false,
      isMuted: false,
      isPinned: false,
    },
    {
      id: "5",
      accountID: "telegram",
      title: "Bob Wilson",
      type: "single",
      participants: { items: [], hasMore: false, total: 2 },
      lastActivity: new Date().toISOString(),
      unreadCount: 0,
      isArchived: false,
      isMuted: false,
      isPinned: false,
    },
    {
      id: "6",
      accountID: "whatsapp",
      title: "Mom",
      type: "single",
      participants: { items: [], hasMore: false, total: 2 },
      lastActivity: new Date().toISOString(),
      unreadCount: 1,
      isArchived: false,
      isMuted: false,
      isPinned: false,
    },
    {
      id: "7",
      accountID: "signal",
      title: "Best Friend",
      type: "single",
      participants: { items: [], hasMore: false, total: 2 },
      lastActivity: new Date().toISOString(),
      unreadCount: 3,
      isArchived: false,
      isMuted: false,
      isPinned: false,
    },
  ];
}

function getDemoMessages(): BeeperMessage[] {
  return [
    {
      id: "1",
      chatID: "1",
      accountID: "demo",
      senderID: "sample",
      senderName: "Sample Chat",
      timestamp: new Date(Date.now() - 3600000).toISOString(),
      sortKey: "1",
      type: "TEXT",
      text: "Hey, are you coming tonight?",
      isSender: false,
      isUnread: false,
    },
    {
      id: "2",
      chatID: "1",
      accountID: "demo",
      senderID: "me",
      senderName: "You",
      timestamp: new Date(Date.now() - 3000000).toISOString(),
      sortKey: "2",
      type: "TEXT",
      text: "Yes! Around 8pm",
      isSender: true,
      isUnread: false,
    },
    {
      id: "3",
      chatID: "1",
      accountID: "demo",
      senderID: "sample",
      senderName: "Sample Chat",
      timestamp: new Date(Date.now() - 1800000).toISOString(),
      sortKey: "3",
      type: "TEXT",
      text: "Great! See you then",
      isSender: false,
      isUnread: false,
    },
    {
      id: "4",
      chatID: "1",
      accountID: "demo",
      senderID: "me",
      senderName: "You",
      timestamp: new Date(Date.now() - 600000).toISOString(),
      sortKey: "4",
      type: "TEXT",
      text: "Thanks for invite!",
      isSender: true,
      isUnread: false,
    },
  ];
}

// ═══════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════

export function GlassesUI({
  beeperConfig,
  speechSettings,
}: {
  beeperConfig: { baseUrl: string; token: string } | null;
  speechSettings?: SpeechSettings;
}) {
  const [state, setState] = useState<AppState>({
    accounts: [],
    chats: [],
    messages: [],
    currentScreen: "startup",
    selectedAccount: null,
    selectedChat: null,
    selectedMessageIndex: 0,
    highlightedIndex: 0,
    isLoading: true,
    messageLoadingTimedOut: false,
    messageLoadFailed: false,
    setupRequired: false,
    messageScrollOffset: 0,
    messageDetailScrollOffset: 0,
    messageDetailImageTile: null,
    messageDetailImageStatus: "none",
    demoMode: false,
    voiceStatus: null,
    voiceTranscript: "",
    voiceAudioBytes: 0,
  });

  // Ref to store saved state for use in effects
  const savedStateRef = useRef<SavedState>({
    selectedAccount: null,
    selectedChat: null,
  });
  const voiceAudioChunksRef = useRef<Uint8Array[]>([]);
  const isVoiceRecordingRef = useRef<boolean>(false);
  const isVoiceTranscribingRef = useRef<boolean>(false);
  const isVoiceSendingRef = useRef<boolean>(false);
  const isVoiceCancelledRef = useRef<boolean>(false);
  const voiceRunIdRef = useRef<number>(0);
  const voiceAbortRef = useRef<AbortController | null>(null);
  const voiceTranscriberRef = useRef<SpeechTranscriber | null>(null);
  const finishVoiceRecordingRef = useRef<
    ((limitStatus?: string) => Promise<void>) | null
  >(null);
  const voiceRecordingLimitRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const speechSettingsRef = useRef<SpeechSettings | undefined>(speechSettings);
  const evenHubUnsubscribeRef = useRef<(() => void) | null>(null);
  const nativeOverlayEventUnsubscribeRef = useRef<(() => void) | null>(null);
  const nativeOverlayScreenRef = useRef<Screen | null>(null);

  const messagesPollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const chatsPollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const isMessagesPollInFlightRef = useRef<boolean>(false);
  const isChatsPollInFlightRef = useRef<boolean>(false);
  const stateRef = useRef<AppState>(state);
  const navRef = useRef<GlassNavState>({
    highlightedIndex: 0,
    screen: state.currentScreen,
  });
  const previousScreenRef = useRef<Screen>(state.currentScreen);
  /** When the visible screen last changed, to drop clicks replayed by the host. */
  const screenChangedAtRef = useRef<number>(0);
  /** Last logged thread render, to trace why the glasses show it empty. */
  const threadTraceRef = useRef<string>("");
  const glassesBridgeRef = useRef<EvenAppBridge | null>(null);
  const pageSenderRef = useRef<PageSender | null>(null);
  const flushGlassesDisplayRef = useRef<() => Promise<void>>(async () => {});
  const nativeMenuUnsubscribeRef = useRef<(() => void) | null>(null);
  const loadChatsRef = useRef<(accountId: string | null) => Promise<void>>(
    async () => {},
  );
  const startupPageReadyRef = useRef<boolean>(false);
  const startupAttemptRef = useRef<number>(0);
  const startupInFlightRef = useRef<boolean>(false);
  const startupRetryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const deviceStatusUnsubscribeRef = useRef<(() => void) | null>(null);
  const isRenderingGlassesRef = useRef<boolean>(false);
  const pendingGlassesRenderRef = useRef<boolean>(false);
  const nativeInboxPage = useRef(0);
  const avatarInputRef = useRef<PageSpec["inboxList"]>(undefined);
  const displayedInboxList = useRef<PageSpec["inboxList"]>(undefined);
  const lastInboxMoveAt = useRef<number | null>(null);
  /** Retry a rejected page even when nothing else changes in the app state. */
  const renderRetryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inboxWindowRef = useRef<{
    start: number;
    count: number;
    menuAccountIds: (string | null)[];
  }>({ start: 0, count: 0, menuAccountIds: [null] });
  const renderFailureCountRef = useRef<number>(0);
  const [navVersion, setNavVersion] = useState(0);

  // Ref to prevent duplicate message refreshes right after sending
  const suppressReloadRef = useRef<boolean>(false);
  const suppressReloadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const beeper = beeperConfig ? new BeeperClient(beeperConfig) : null;

  // Images need the bearer token and cannot travel in an <img> request.
  useEffect(() => {
    currentBeeperToken = beeperConfig?.token ?? null;
    currentBeeperBaseUrl = beeperConfig?.baseUrl;
    if (!beeperConfig?.token) {
      clearBeeperImageCache();
    }
  }, [beeperConfig?.token]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    speechSettingsRef.current = speechSettings;
  }, [speechSettings]);

  const stopVoiceReply = useCallback(async (cancelled = false) => {
    isVoiceCancelledRef.current = cancelled;
    isVoiceRecordingRef.current = false;

    if (evenHubUnsubscribeRef.current) {
      evenHubUnsubscribeRef.current();
      evenHubUnsubscribeRef.current = null;
    }

    const bridge = await getBridge();
    if (bridge) {
      try {
        await bridge.audioControl(false);
      } catch (e) {
        console.warn("[GlassesUI] Failed to close microphone:", e);
      }
    }
  }, []);

  const stopNativeOverlayEvents = useCallback(() => {
    if (nativeOverlayEventUnsubscribeRef.current) {
      nativeOverlayEventUnsubscribeRef.current();
      nativeOverlayEventUnsubscribeRef.current = null;
    }
    nativeOverlayScreenRef.current = null;
  }, []);

  const hideNativeOverlay = useCallback(async () => {
    const hadOverlay =
      nativeOverlayScreenRef.current !== null ||
      nativeOverlayEventUnsubscribeRef.current !== null;

    stopNativeOverlayEvents();

    if (!hadOverlay) {
      return;
    }

    const bridge = await getBridge();
    if (!bridge) return;

    try {
      await bridge.rebuildPageContainer(
        new RebuildPageContainer({
          containerTotalNum: 0,
          listObject: [],
          textObject: [],
          imageObject: [],
        }),
      );
    } catch (e) {
      console.warn("[GlassesUI] Failed to clear native overlay:", e);
    }
    // The page is now empty: forget cached structure so the next render
    // rebuilds instead of only upgrading (invisible) text containers.
    pageSenderRef.current?.reset();
  }, [stopNativeOverlayEvents]);

  const clearVoiceRecordingLimit = useCallback(() => {
    if (voiceRecordingLimitRef.current) {
      clearTimeout(voiceRecordingLimitRef.current);
      voiceRecordingLimitRef.current = null;
    }
  }, []);

  const cancelVoiceOperation = useCallback(() => {
    voiceRunIdRef.current += 1;
    voiceAbortRef.current?.abort();
    voiceAbortRef.current = null;
    isVoiceRecordingRef.current = false;
    isVoiceTranscribingRef.current = false;
    clearVoiceRecordingLimit();
  }, [clearVoiceRecordingLimit]);

  const dismissVoiceReply = useCallback(async () => {
    cancelVoiceOperation();
    await stopVoiceReply(true);
    await hideNativeOverlay();
    setState((s) => ({
      ...s,
      currentScreen: "messages",
      highlightedIndex: 0,
      voiceStatus: null,
      voiceTranscript: "",
      voiceAudioBytes: 0,
    }));
  }, [cancelVoiceOperation, hideNativeOverlay, stopVoiceReply]);

  const submitVoiceReply = useCallback(async () => {
    const transcript = state.voiceTranscript.trim();
    if (!transcript || isVoiceSendingRef.current) {
      return;
    }

    isVoiceSendingRef.current = true;
    setState((s) => ({ ...s, voiceStatus: VOICE_SENDING_STATUS }));

    // Start the API request without waiting for native bridge cleanup. Bridge
    // calls can stall inside the Even WebView and previously made Send inert.
    clearVoiceRecordingLimit();
    void stopVoiceReply(false);
    const sent = await sendMessage(transcript);

    if (sent) {
      await hideNativeOverlay();
      setState((s) => ({
        ...s,
        currentScreen: "messages",
        highlightedIndex: 0,
        voiceStatus: null,
        voiceTranscript: "",
        voiceAudioBytes: 0,
      }));
    } else {
      setState((s) => ({
        ...s,
        currentScreen: "voiceReply",
        voiceStatus: VOICE_SEND_FAILED_STATUS,
      }));
    }

    isVoiceSendingRef.current = false;
  }, [clearVoiceRecordingLimit, hideNativeOverlay, state.voiceTranscript, stopVoiceReply]);

  const startVoiceReply = useCallback(async () => {
    const settings = speechSettingsRef.current;
    if (!settings) {
      setState((s) => ({
        ...s,
        currentScreen: "voiceReply",
        voiceStatus: VOICE_NOT_CONFIGURED_STATUS,
        voiceTranscript: "",
        voiceAudioBytes: 0,
      }));
      return;
    }

    clearVoiceRecordingLimit();
    voiceAbortRef.current?.abort();
    voiceRunIdRef.current += 1;
    const runId = voiceRunIdRef.current;
    const abortController = new AbortController();
    voiceAbortRef.current = abortController;

    // Close any capture left over from a previous attempt before restarting.
    await stopVoiceReply(false);
    if (voiceRunIdRef.current !== runId) {
      return;
    }

    isVoiceCancelledRef.current = false;
    isVoiceRecordingRef.current = false;
    isVoiceTranscribingRef.current = false;
    voiceAudioChunksRef.current = [];

    setState((s) => ({
      ...s,
      currentScreen: "voiceReply",
      voiceStatus:
        settings.engine === "local"
          ? VOICE_PREPARING_STATUS
          : VOICE_LISTENING_STATUS,
      voiceTranscript: "",
      voiceAudioBytes: 0,
    }));

    let transcriber: SpeechTranscriber;
    try {
      transcriber = selectSpeechTranscriber(settings);
      voiceTranscriberRef.current = transcriber;
    } catch (error) {
      setState((s) => ({
        ...s,
        currentScreen: "voiceReply",
        voiceStatus: VOICE_NOT_CONFIGURED_STATUS,
        voiceTranscript: "",
        voiceAudioBytes: 0,
      }));
      return;
    }

    if (settings.engine === "local") {
      try {
        await transcriber.initialize((progress) => {
          if (voiceRunIdRef.current !== runId) {
            return;
          }
          const percent = Math.round(progress.progress * 100);
          const nextStatus =
            progress.phase === "downloading"
              ? `Downloading model... ${percent}%`
              : progress.phase === "loading"
                ? `Loading model... ${percent}%`
                : VOICE_PREPARING_STATUS;
          setState((s) =>
            s.voiceStatus === nextStatus
              ? s
              : { ...s, voiceStatus: nextStatus },
          );
        }, { signal: abortController.signal });
      } catch (error) {
        if (voiceRunIdRef.current !== runId) {
          return;
        }
        const speechError =
          error instanceof SpeechError ? error : null;
        const status =
          speechError?.code === "not-enough-memory"
            ? VOICE_NOT_ENOUGH_MEMORY_STATUS
            : speechError?.code === "network" ||
                speechError?.code === "integrity"
              ? VOICE_MODEL_DOWNLOAD_NEEDED_STATUS
              : speechError?.code === "aborted"
                ? VOICE_PREPARING_STATUS
                : speechError?.code === "storage-unavailable"
                  ? VOICE_STORAGE_UNAVAILABLE_STATUS
                  : VOICE_ENGINE_UNAVAILABLE_STATUS;
        console.warn("[GlassesUI] Speech engine unavailable:", speechError?.code);
        setState((s) => ({
          ...s,
          currentScreen: "voiceReply",
          voiceStatus: isAbortError(error) ? s.voiceStatus : status,
          voiceTranscript: "",
          voiceAudioBytes: 0,
        }));
        return;
      }
    }

    if (voiceRunIdRef.current !== runId) {
      return;
    }

    const bridge = await getBridge();
    if (!bridge) {
      setState((s) => ({
        ...s,
        currentScreen: "voiceReply",
        voiceStatus: VOICE_MIC_UNAVAILABLE_STATUS,
        voiceTranscript: "",
        voiceAudioBytes: 0,
      }));
      return;
    }

    isVoiceRecordingRef.current = true;
    const maxBytes = maxPcmBytesForSeconds(settings.maxRecordingSeconds);

    setState((s) => ({
      ...s,
      currentScreen: "voiceReply",
      voiceStatus: VOICE_LISTENING_STATUS,
      voiceTranscript: "",
      voiceAudioBytes: 0,
    }));

    try {
      evenHubUnsubscribeRef.current = bridge.onEvenHubEvent(
        (event: EvenHubEvent) => {
          if (!event.audioEvent || !isVoiceRecordingRef.current) {
            return;
          }
          if (voiceRunIdRef.current !== runId) {
            return;
          }

          const pcm = event.audioEvent.audioPcm;
          const pcmLength = pcm?.length || 0;
          if (pcmLength === 0) {
            return;
          }

          const currentBytes = voiceAudioChunksRef.current.reduce(
            (sum, chunk) => sum + chunk.length,
            0,
          );
          if (currentBytes >= maxBytes) {
            return;
          }
          const remaining = maxBytes - currentBytes;
          const view = new Uint8Array(pcm);
          voiceAudioChunksRef.current.push(
            view.length > remaining ? view.subarray(0, remaining) : view,
          );
          setState((s) => ({
            ...s,
            voiceAudioBytes: s.voiceAudioBytes + Math.min(pcmLength, remaining),
          }));
        },
      );

      voiceRecordingLimitRef.current = setTimeout(() => {
        voiceRecordingLimitRef.current = null;
        if (voiceRunIdRef.current !== runId || !isVoiceRecordingRef.current) {
          return;
        }
        void finishVoiceRecordingRef.current?.(VOICE_RECORDING_LIMIT_STATUS);
      }, settings.maxRecordingSeconds * 1000);

      const audioOpened = await bridge.audioControl(true);
      if (!audioOpened) {
        throw new Error("EvenHub microphone request was rejected");
      }
    } catch (e) {
      console.warn("[GlassesUI] Failed to open microphone:", e);
      clearVoiceRecordingLimit();
      await stopVoiceReply(true);
      if (voiceRunIdRef.current !== runId) {
        return;
      }
      setState((s) => ({
        ...s,
        currentScreen: "voiceReply",
        voiceStatus: VOICE_MIC_UNAVAILABLE_STATUS,
        voiceTranscript: "",
        voiceAudioBytes: 0,
      }));
    }
  }, [clearVoiceRecordingLimit, stopVoiceReply]);

  const finishVoiceRecording = useCallback(async (
    limitStatus?: string,
  ) => {
    if (isVoiceTranscribingRef.current) {
      return;
    }

    const settings = speechSettingsRef.current;
    if (!settings) {
      setState((s) => ({
        ...s,
        currentScreen: "voiceReply",
        voiceStatus: VOICE_NOT_CONFIGURED_STATUS,
        voiceTranscript: "",
        voiceAudioBytes: 0,
      }));
      return;
    }

    clearVoiceRecordingLimit();
    isVoiceTranscribingRef.current = true;
    const runId = voiceRunIdRef.current;
    const audioChunks = voiceAudioChunksRef.current;
    voiceAudioChunksRef.current = [];
    await stopVoiceReply(false);

    if (audioChunks.length === 0) {
      isVoiceTranscribingRef.current = false;
      setState((s) => ({
        ...s,
        voiceStatus: limitStatus ?? VOICE_NO_AUDIO_STATUS,
        voiceTranscript: "",
      }));
      return;
    }

    let transcriber = voiceTranscriberRef.current;
    if (!transcriber) {
      try {
        transcriber = selectSpeechTranscriber(settings);
        voiceTranscriberRef.current = transcriber;
        await transcriber.initialize(undefined, {
          signal: voiceAbortRef.current?.signal,
        });
      } catch (error) {
        isVoiceTranscribingRef.current = false;
        const status =
          error instanceof SpeechError && error.code === "not-enough-memory"
            ? VOICE_NOT_ENOUGH_MEMORY_STATUS
            : error instanceof SpeechError && error.code === "network"
              ? VOICE_MODEL_DOWNLOAD_NEEDED_STATUS
              : VOICE_ENGINE_UNAVAILABLE_STATUS;
        setState((s) => ({
          ...s,
          voiceStatus: status,
          voiceTranscript: "",
        }));
        return;
      }
    }

    setState((s) => ({
      ...s,
      voiceStatus:
        settings.engine === "local"
          ? VOICE_TRANSCRIBING_LOCAL_STATUS
          : VOICE_TRANSCRIBING_REMOTE_STATUS,
      voiceTranscript: "",
    }));

    try {
      const transcript = await transcriber.transcribe(
        mergeAudioChunks(audioChunks),
        {
          language: settings.language,
          signal: voiceAbortRef.current?.signal,
        },
      );
      if (voiceRunIdRef.current !== runId || isVoiceCancelledRef.current) {
        return;
      }

      setState((s) => ({
        ...s,
        voiceStatus: transcript ? VOICE_READY_STATUS : VOICE_NO_SPEECH_STATUS,
        voiceTranscript: transcript,
      }));
    } catch (e) {
      const aborted = isAbortError(e) || voiceRunIdRef.current !== runId;
      if (aborted) {
        return;
      }
      console.warn("[GlassesUI] Failed to transcribe voice reply:", e);
      const status =
        e instanceof SpeechError && e.code === "not-enough-memory"
          ? VOICE_NOT_ENOUGH_MEMORY_STATUS
          : e instanceof SpeechError && e.code === "empty-audio"
            ? VOICE_NO_SPEECH_STATUS
            : e instanceof SpeechError && e.code === "network"
              ? VOICE_MODEL_DOWNLOAD_NEEDED_STATUS
              : VOICE_TRANSCRIPTION_FAILED_STATUS;
      setState((s) => ({
        ...s,
        voiceStatus: status,
        voiceTranscript: "",
      }));
    } finally {
      if (voiceRunIdRef.current === runId) {
        isVoiceTranscribingRef.current = false;
      }
    }
  }, [clearVoiceRecordingLimit, stopVoiceReply]);

  // Auto-finish uses the latest callback without re-creating the recording
  // timer closure on every render.
  useEffect(() => {
    finishVoiceRecordingRef.current = finishVoiceRecording;
  }, [finishVoiceRecording]);

  const handleVoiceReplySelect = useCallback(() => {
    const currentState = stateRef.current;
    if (currentState.voiceTranscript.trim()) {
      void submitVoiceReply();
      return;
    }

    if (isVoiceRecordingRef.current) {
      void finishVoiceRecording();
      return;
    }

    if (
      currentState.voiceStatus &&
      !isVoicePreparingStatus(currentState.voiceStatus) &&
      !isVoiceTranscribingStatus(currentState.voiceStatus) &&
      currentState.voiceStatus !== VOICE_NOT_CONFIGURED_STATUS
    ) {
      void startVoiceReply();
    }
  }, [finishVoiceRecording, startVoiceReply, submitVoiceReply]);

  const showQuickReplyOverlay = useCallback(async () => {
    const bridge = await getBridge();
    if (!bridge) return;

    const sender = getSelectedSender(stateRef.current);
    const quickReplyTitle = `Reply to ${sender}`;
    const replyItems = buildQuickReplyItems();
    // The host can report the freshly focused row right after the overlay is
    // built; that is not a press.
    const openedAt = performance.now();
    // A press sometimes arrives with no index and no name, so the last row the
    // firmware highlighted is the only way to know what was chosen.
    let replyCursor = 0;
    const quickReplyTitleContainer = new TextContainerProperty({
      containerID: NATIVE_REPLY_CONTAINER.QUICK_TITLE_ID,
      containerName: NATIVE_REPLY_CONTAINER.QUICK_TITLE_NAME,
      xPosition: 32,
      yPosition: 22,
      width: 512,
      height: 34,
      content: truncate(quickReplyTitle, 80),
      borderWidth: 0,
      paddingLength: 0,
      isEventCapture: 0,
    });
    const quickReplyListItems = new ListItemContainerProperty({
      itemCount: replyItems.length,
      itemWidth: 0,
      isItemSelectBorderEn: 1,
      itemName: replyItems,
    });
    const quickReplyListContainer = new ListContainerProperty({
      containerID: NATIVE_REPLY_CONTAINER.QUICK_LIST_ID,
      containerName: NATIVE_REPLY_CONTAINER.QUICK_LIST_NAME,
      xPosition: 24,
      yPosition: 58,
      width: 528,
      height: 200,
      borderWidth: 1,
      borderColor: 15,
      borderRadius: 8,
      paddingLength: 8,
      isEventCapture: 1,
      itemContainer: quickReplyListItems,
    });

    const rebuildContainer = new RebuildPageContainer({
      containerTotalNum: 2,
      textObject: [quickReplyTitleContainer],
      listObject: [quickReplyListContainer],
      imageObject: [],
    });

    await bridge.rebuildPageContainer(rebuildContainer);

    stopNativeOverlayEvents();
    nativeOverlayScreenRef.current = "quickReply";
    nativeOverlayEventUnsubscribeRef.current = bridge.onEvenHubEvent(
      (event: EvenHubEvent) => {
        if (nativeOverlayScreenRef.current !== "quickReply") {
          return;
        }

        const action = mapGlassEvent(event);
        if (action?.type === "GO_BACK") {
          void hideNativeOverlay();
          setState((s) => ({
            ...s,
            currentScreen: "messages",
            highlightedIndex: 0,
          }));
          return;
        }

        if (!event.listEvent) {
          return;
        }

        if (performance.now() - openedAt < 500) {
          return;
        }
        if (event.listEvent.currentSelectItemIndex != null) {
          replyCursor = event.listEvent.currentSelectItemIndex;
        }
        const selectedName =
          event.listEvent.currentSelectItemName ??
          replyItems[event.listEvent.currentSelectItemIndex ?? replyCursor];
        if (!selectedName) {
          return;
        }
        if (selectedName === QUICK_REPLY_CANCEL) {
          void hideNativeOverlay();
          setState((s) => ({
            ...s,
            currentScreen: "messages",
            highlightedIndex: 0,
          }));
          return;
        }

        if (selectedName === "Voice") {
          // Close the reply list first: two native overlays must not fight for
          // the page and the event subscription.
          void hideNativeOverlay();
          setState((s) => ({
            ...s,
            currentScreen: "voiceReply",
            voiceStatus: "Starting mic...",
            voiceTranscript: "",
            voiceAudioBytes: 0,
          }));
          void startVoiceReply();
          return;
        }

        void hideNativeOverlay();
        sendMessage(selectedName);
        setState((s) => ({
          ...s,
          currentScreen: "messages",
          highlightedIndex: 0,
        }));
      },
    );
  }, [hideNativeOverlay, startVoiceReply, stopNativeOverlayEvents]);

  const showVoiceReplyOverlay = useCallback(async () => {
    const bridge = await getBridge();
    if (!bridge) return;

    const voiceContent = buildVoiceCardContent(state);
    const showSend = state.voiceTranscript.trim().length > 0;
    const containerTotalNum = showSend ? 2 : 1;
    const voiceCardContainer = new TextContainerProperty({
      containerID: NATIVE_REPLY_CONTAINER.VOICE_CARD_ID,
      containerName: NATIVE_REPLY_CONTAINER.VOICE_CARD_NAME,
      xPosition: 64,
      yPosition: 28,
      width: 448,
      height: 180,
      content: voiceContent,
      borderWidth: 2,
      borderColor: 15,
      borderRadius: 10,
      paddingLength: 14,
      isEventCapture: showSend ? 0 : 1,
    });
    const sendButtonItems = new ListItemContainerProperty({
      itemCount: 1,
      itemWidth: 0,
      isItemSelectBorderEn: 1,
      itemName: ["Send"],
    });
    const sendButtonContainer = new ListContainerProperty({
      containerID: NATIVE_REPLY_CONTAINER.VOICE_SEND_ID,
      containerName: NATIVE_REPLY_CONTAINER.VOICE_SEND_NAME,
      xPosition: 176,
      yPosition: 218,
      width: 224,
      height: 42,
      borderWidth: 1,
      borderColor: 15,
      borderRadius: 10,
      paddingLength: 6,
      isEventCapture: 1,
      itemContainer: sendButtonItems,
    });

    const rebuildContainer = new RebuildPageContainer({
      containerTotalNum,
      textObject: [voiceCardContainer],
      listObject: showSend ? [sendButtonContainer] : [],
      imageObject: [],
    });

    await bridge.rebuildPageContainer(rebuildContainer);

    stopNativeOverlayEvents();
    nativeOverlayScreenRef.current = "voiceReply";
    nativeOverlayEventUnsubscribeRef.current = bridge.onEvenHubEvent(
      (event: EvenHubEvent) => {
        if (nativeOverlayScreenRef.current !== "voiceReply") {
          return;
        }

        const action = mapGlassEvent(event);
        if (action?.type === "GO_BACK") {
          void dismissVoiceReply();
          return;
        }

        if (action?.type === "SELECT_HIGHLIGHTED") {
          handleVoiceReplySelect();
          return;
        }

        if (
          event.listEvent &&
          event.listEvent.currentSelectItemName === "Send"
        ) {
          void submitVoiceReply();
        }
      },
    );
  }, [dismissVoiceReply, handleVoiceReplySelect, state, stopNativeOverlayEvents, submitVoiceReply]);

  const showMessageDetailOverlay = useCallback(async (msg: BeeperMessage) => {
    const bridge = await getBridge();
    if (!bridge) return;

    const fullContent = truncate(
      buildMessageDetailContent(msg),
      MESSAGE_DETAIL_UPGRADE_MAX_CHARS,
    );
    const rebuildContent = truncate(
      fullContent,
      MESSAGE_DETAIL_REBUILD_MAX_CHARS,
    );
    const imageUrl = getMessageImageUrl(msg, beeperConfig?.baseUrl);
    let imageBytes: Uint8Array | null = null;

    if (imageUrl) {
      try {
        imageBytes = await loadMessageMediaImageBytes(imageUrl);
      } catch (e) {
        console.warn("[GlassesUI] Failed to load message image:", e);
      }
    }

    const textContainer = new TextContainerProperty({
      containerID: MESSAGE_DETAIL_CONTAINER.TEXT_ID,
      containerName: MESSAGE_DETAIL_CONTAINER.TEXT_NAME,
      xPosition: 0,
      yPosition: 0,
      width: GLASSES_DISPLAY_WIDTH,
      height: GLASSES_DISPLAY_HEIGHT,
      content: rebuildContent,
      borderWidth: 0,
      borderColor: 0,
      borderRadius: 0,
      paddingLength: 6,
      isEventCapture: 1,
    });

    const rebuildContainer = new RebuildPageContainer({
      containerTotalNum: imageBytes ? 2 : 1,
      textObject: [textContainer],
      listObject: [],
      imageObject: imageBytes
        ? [
            new ImageContainerProperty({
              containerID: MESSAGE_DETAIL_CONTAINER.IMAGE_ID,
              containerName: MESSAGE_DETAIL_CONTAINER.IMAGE_NAME,
              xPosition: MESSAGE_MEDIA_IMAGE_X,
              yPosition: MESSAGE_MEDIA_IMAGE_Y,
              width: MESSAGE_MEDIA_IMAGE_WIDTH,
              height: MESSAGE_MEDIA_IMAGE_HEIGHT,
            }),
          ]
        : [],
    });

    const rebuildOk = await bridge.rebuildPageContainer(rebuildContainer);
    if (!rebuildOk) {
      console.warn("[GlassesUI] Failed to build message detail overlay");
      return;
    }

    if (imageBytes) {
      try {
        await bridge.updateImageRawData(
          new ImageRawDataUpdate({
            containerID: MESSAGE_DETAIL_CONTAINER.IMAGE_ID,
            containerName: MESSAGE_DETAIL_CONTAINER.IMAGE_NAME,
            imageData: imageBytes,
          }),
        );
      } catch (e) {
        console.warn("[GlassesUI] Failed to send message image:", e);
      }
    }

    if (fullContent !== rebuildContent) {
      const upgradeOk = await bridge.textContainerUpgrade(
        new TextContainerUpgrade({
          containerID: MESSAGE_DETAIL_CONTAINER.TEXT_ID,
          containerName: MESSAGE_DETAIL_CONTAINER.TEXT_NAME,
          contentOffset: 0,
          contentLength: fullContent.length,
          content: fullContent,
        }),
      );
      if (!upgradeOk) {
        console.warn("[GlassesUI] Failed to upgrade message detail text");
      }
    }

    stopNativeOverlayEvents();
    nativeOverlayScreenRef.current = "messageDetail";
    const overlayOpenedAt = Date.now();
    nativeOverlayEventUnsubscribeRef.current = bridge.onEvenHubEvent(
      async (event: EvenHubEvent) => {
        if (nativeOverlayScreenRef.current !== "messageDetail") {
          return;
        }

        if (Date.now() - overlayOpenedAt < NATIVE_OVERLAY_EVENT_DEBOUNCE_MS) {
          return;
        }

        const action = mapGlassEvent(event);
        if (action?.type === "GO_BACK") {
          await hideNativeOverlay();
          setState((s) => ({ ...s, currentScreen: "messages" }));
          return;
        }

        if (action?.type === "SELECT_HIGHLIGHTED") {
          await hideNativeOverlay();
          setState((s) => ({
            ...s,
            currentScreen: "quickReply",
            highlightedIndex: 0,
            selectedMessageIndex: s.messageScrollOffset,
          }));
          navRef.current = {
            ...navRef.current,
            highlightedIndex: 0,
            screen: "quickReply",
          };
        }
      },
    );
  }, [beeperConfig?.baseUrl, hideNativeOverlay, stopNativeOverlayEvents]);

  // Demo mode: click timestamps tracked in onGlassAction
  const clickTimestamps = useRef<number[]>([]);

  useEffect(() => {
    if (state.currentScreen !== "messages" || !state.isLoading) {
      if (state.messageLoadingTimedOut) {
        setState((s) =>
          s.messageLoadingTimedOut ? { ...s, messageLoadingTimedOut: false } : s,
        );
      }
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setState((s) => {
        if (
          s.currentScreen !== "messages" ||
          !s.isLoading ||
          s.messageLoadingTimedOut
        ) {
          return s;
        }

        return {
          ...s,
          messageLoadingTimedOut: true,
        };
      });
    }, MESSAGE_LOADING_HINT_DELAY_MS);

    return () => window.clearTimeout(timeoutId);
  }, [state.currentScreen, state.isLoading, state.selectedChat]);

  // Load saved state and initial data
  useEffect(() => {
    async function init() {
      const startTime = Date.now();
      const MIN_STARTUP_MS = 1000;

      // First, load the saved state from storage
      const savedState = await loadSavedState();
      savedStateRef.current = savedState;

      // Keep startup screen visible while loading
      setState((s) => ({
        ...s,
        selectedAccount: savedState.selectedAccount,
        selectedChat: savedState.selectedChat,
        messageScrollOffset: savedState.chatScrollPosition || 0,
      }));

      // Then load data (startup screen stays visible)
      await loadData(savedState);

      // Enforce minimum startup visibility so the user sees the splash
      const elapsed = Date.now() - startTime;
      if (elapsed < MIN_STARTUP_MS) {
        await new Promise((r) => setTimeout(r, MIN_STARTUP_MS - elapsed));
      }

      // Transition to the real screen now that data is ready
      setState((s) => ({
        ...s,
        currentScreen: s.selectedChat ? "messages" : "chats",
      }));
    }

    async function loadData(savedState: SavedState) {
      try {
        if (!beeper) {
          throw new Error("Beeper is not configured");
        }

        const accounts = await beeper.listAccounts();

        // If we have a saved state with an account, load chats for that account first
        // Otherwise, show the chat list once configuration is valid.
        const setupRequired = accounts.length === 0;

        if (savedState.selectedChat && !setupRequired) {
          // We have a saved chat and real accounts - try to restore it
          await restoreSavedChat(
            accounts,
            savedState.selectedAccount,
            savedState.selectedChat,
          );
        } else {
          // No saved chat, or Beeper needs configuration.
          setState((s) => ({
            ...s,
            accounts,
            chats: [],
            isLoading: false,
            setupRequired,
          }));

          if (savedState.selectedChat && setupRequired) {
            await saveState({
              selectedAccount: savedState.selectedAccount,
              selectedChat: null,
            });
            setState((s) => ({
              ...s,
              selectedAccount: savedState.selectedAccount,
              selectedChat: null,
            }));
          }
        }
      } catch (e) {
        console.warn("[GlassesUI] Beeper setup required:", e);

        setState((s) => ({
          ...s,
          accounts: [],
          chats: [],
          selectedChat: null,
          isLoading: false,
          setupRequired: true,
        }));

        if (savedState.selectedChat) {
          await saveState({
            selectedAccount: savedState.selectedAccount,
            selectedChat: null,
          });
        }
      }
    }

    async function restoreSavedChat(
      accounts: BeeperAccount[],
      savedAccountId: string | null,
      savedChatId: string,
    ) {
      if (!beeper) return;

      try {
        // Load chats for the saved account (or all chats if no specific account)
        const result = await beeper.listChats({
          limit: CHAT_LIST_LIMIT,
          ...(savedAccountId ? { accountIDs: [savedAccountId] } : {}),
        });
        const loadedChats = result.chats;

        // Check if the saved chat exists in loaded chats
        const chatExists = loadedChats.some((c) => c.id === savedChatId);

        if (chatExists) {
          // Restore the chat view
          setState((s) => ({
            ...s,
            accounts,
            chats: loadedChats,
            selectedAccount: savedAccountId,
            selectedChat: savedChatId,
            highlightedIndex: 0,
            isLoading: true,
            setupRequired: false,
          }));
          void loadMessages(savedChatId);
        } else {
          // Chat no longer exists, clear saved state and show chats for the account
          await saveState({
            selectedAccount: savedAccountId,
            selectedChat: null,
          });
          setState((s) => ({
            ...s,
            accounts,
            chats: loadedChats,
            selectedAccount: savedAccountId,
            selectedChat: null,
            isLoading: false,
            setupRequired: false,
          }));
        }
      } catch (err) {
        console.error("[GlassesUI] Failed to restore saved chat:", err);
        // Fall back to the conversations list
        await saveState({
          selectedAccount: savedAccountId,
          selectedChat: null,
        });
        setState((s) => ({
          ...s,
          accounts,
          chats: [],
          selectedAccount: savedAccountId,
          selectedChat: null,
          isLoading: false,
          setupRequired: true,
        }));
      }
    }

    init();

    // Keep alive
    activateKeepAlive("even-messages");
    return () => deactivateKeepAlive();
  }, []);

  // Poll Beeper instead of relying on the desktop WebSocket.
  useEffect(() => {
    if (!beeper || state.demoMode || !state.selectedChat) return;

    const selectedChatId = state.selectedChat;

    const pollMessages = async () => {
      if (isMessagesPollInFlightRef.current) return;
      isMessagesPollInFlightRef.current = true;

      try {
        if (nativeOverlayScreenRef.current) {
          return;
        }
        if (stateRef.current.currentScreen !== "messages") {
          return;
        }
        if (suppressReloadRef.current) {
          return;
        }
        await loadMessages(selectedChatId, {
          preserveScroll: true,
          silent: true,
        });
      } catch (e) {
        console.warn("[GlassesUI] Message polling failed:", e);
      } finally {
        isMessagesPollInFlightRef.current = false;
      }
    };

    pollMessages();
    messagesPollIntervalRef.current = setInterval(pollMessages, 1000);

    return () => {
      if (messagesPollIntervalRef.current) {
        clearInterval(messagesPollIntervalRef.current);
        messagesPollIntervalRef.current = null;
      }
      isMessagesPollInFlightRef.current = false;
    };
  }, [beeper, state.demoMode, state.selectedChat]);

  useEffect(() => {
    if (!beeper || state.demoMode) return;

    const pollChats = async () => {
      if (isChatsPollInFlightRef.current) return;
      isChatsPollInFlightRef.current = true;

      try {
        if (nativeOverlayScreenRef.current) {
          return;
        }
        await loadChats(state.selectedAccount, {
          silent: true,
          preserveExisting: true,
        });
      } catch (e) {
        console.warn("[GlassesUI] Chat polling failed:", e);
      } finally {
        isChatsPollInFlightRef.current = false;
      }
    };

    pollChats();
    chatsPollIntervalRef.current = setInterval(pollChats, 2000);

    return () => {
      if (chatsPollIntervalRef.current) {
        clearInterval(chatsPollIntervalRef.current);
        chatsPollIntervalRef.current = null;
      }
      isChatsPollInFlightRef.current = false;
    };
  }, [beeper, state.demoMode, state.selectedAccount]);

  useEffect(() => {
    return () => {
      cancelVoiceOperation();
      void stopVoiceReply(true);
    };
  }, [cancelVoiceOperation, stopVoiceReply]);

  useEffect(() => {
    if (state.currentScreen !== "messageDetail") {
      if (state.messageDetailImageTile || state.messageDetailImageStatus !== "none") {
        setState((s) =>
          s.messageDetailImageTile || s.messageDetailImageStatus !== "none"
            ? { ...s, messageDetailImageTile: null, messageDetailImageStatus: "none" }
            : s,
        );
      }
      return;
    }

    const msg = state.messages[state.selectedMessageIndex];
    if (!msg) return;

    const imageUrl = getMessageImageUrl(msg, beeperConfig?.baseUrl);
    if (!imageUrl) {
      if (state.messageDetailImageTile || state.messageDetailImageStatus !== "none") {
        setState((s) =>
          s.messageDetailImageTile || s.messageDetailImageStatus !== "none"
            ? { ...s, messageDetailImageTile: null, messageDetailImageStatus: "none" }
            : s,
        );
      }
      return;
    }

    if (
      state.messageDetailImageTile?.messageId === msg.id &&
      state.messageDetailImageTile.url === imageUrl
    ) {
      return;
    }

    let cancelled = false;
    setState((s) =>
      s.messageDetailImageTile || s.messageDetailImageStatus !== "loading"
        ? { ...s, messageDetailImageTile: null, messageDetailImageStatus: "loading" }
        : s,
    );

    loadMessageMediaImageBytes(imageUrl)
      .then((bytes) => {
        if (cancelled) return;

        setState((s) => {
          const selected = s.messages[s.selectedMessageIndex];
          if (s.currentScreen !== "messageDetail" || selected?.id !== msg.id) {
            return s;
          }

          return bytes.length > 0
            ? {
                ...s,
                messageDetailImageTile: {
                  messageId: msg.id,
                  url: imageUrl,
                  bytes,
                },
                messageDetailImageStatus: "loaded",
              }
            : { ...s, messageDetailImageStatus: "failed" };
        });
      })
      .catch((e) => {
        if (!cancelled) {
          console.warn("[GlassesUI] Failed to load message image:", e);
          setState((s) => {
            const selected = s.messages[s.selectedMessageIndex];
            if (s.currentScreen !== "messageDetail" || selected?.id !== msg.id) {
              return s;
            }

            return {
              ...s,
              messageDetailImageTile: null,
              messageDetailImageStatus: "failed",
            };
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    beeperConfig?.baseUrl,
    state.currentScreen,
    state.messageDetailImageTile,
    state.messages,
    state.selectedMessageIndex,
  ]);

  useEffect(() => {
    if (state.currentScreen === "quickReply") {
      void showQuickReplyOverlay();
      return;
    }

    if (state.currentScreen === "voiceReply") {
      void showVoiceReplyOverlay();
      return;
    }

    if (state.currentScreen === "messageDetail") {
      const selectedMsg = state.messages[state.selectedMessageIndex];
      if (selectedMsg) {
        void showMessageDetailOverlay(selectedMsg);
      }
      return;
    }

    if (!nativeOverlayScreenRef.current) {
      return;
    }

    void hideNativeOverlay();
  }, [
    hideNativeOverlay,
    showMessageDetailOverlay,
    showQuickReplyOverlay,
    showVoiceReplyOverlay,
    state.currentScreen,
    state.selectedMessageIndex,
    state.voiceStatus,
    state.voiceTranscript,
  ]);

  useEffect(() => {
    return () => {
      stopNativeOverlayEvents();
    };
  }, [stopNativeOverlayEvents]);

  // Persist state changes to storage
  useEffect(() => {
    const persistState = async () => {
      await saveState({
        selectedAccount: state.selectedAccount,
        selectedChat: state.selectedChat,
        chatScrollPosition: state.messageScrollOffset,
      });
    };
    persistState();
  }, [state.selectedAccount, state.selectedChat, state.messageScrollOffset]);

  // Handle selection
  // Note: highlightedIndex comes from nav state (useGlasses), not app state
  const handleSelect = useCallback(
    (s: AppState, highlightedIndex: number): Partial<AppState> => {
      const updates: Partial<AppState> = {};

      switch (s.currentScreen) {
        case "startup":
          // Ignore input while loading
          break;
        case "chats": {
          if (highlightedIndex < s.chats.length) {
            const chat = s.chats[highlightedIndex];
            updates.currentScreen = "messages";
            updates.selectedChat = chat.id;
            updates.selectedMessageIndex = 0;
            // messageScrollOffset will be set to max (bottom) in loadMessages

            void loadMessages(chat.id);
          }
          break;
        }

        case "messages": {
          const selectedMsg = s.messages[s.messageScrollOffset];
          if (!selectedMsg) {
            break;
          }
          updates.selectedMessageIndex = s.messageScrollOffset;
          // Images keep the dedicated full-screen card; text messages go
          // straight to the reply picker (tap a bubble = reply to it).
          const hasImage = Boolean(
            getMessageImageUrl(selectedMsg, beeperConfig?.baseUrl),
          );
          if (hasImage) {
            updates.currentScreen = "messageDetail";
            updates.messageDetailScrollOffset = 0;
            updates.messageDetailImageTile = null;
            updates.messageDetailImageStatus = "none";
          } else {
            updates.currentScreen = "quickReply";
            updates.highlightedIndex = 0;
          }
          break;
        }

        case "messageDetail": {
          updates.currentScreen = "quickReply";
          updates.highlightedIndex = 0;
          updates.messageDetailScrollOffset = 0;
          updates.messageDetailImageTile = null;
          updates.messageDetailImageStatus = "none";
          break;
        }

        case "quickReply": {
          const selectedReply = QUICK_REPLIES[highlightedIndex];
          if (!selectedReply) {
            break;
          }

          if (selectedReply === "Voice") {
            updates.currentScreen = "voiceReply";
            updates.highlightedIndex = 0;
            updates.voiceStatus = "Starting mic...";
            updates.voiceTranscript = "";
            updates.voiceAudioBytes = 0;
            void startVoiceReply();
            break;
          }

          sendMessage(selectedReply);
          updates.currentScreen = "messages";
          updates.highlightedIndex = 0;
          break;
        }

        case "voiceReply": {
          handleVoiceReplySelect();
          updates.highlightedIndex = 0;
          break;
        }
      }

      return updates;
    },
    [
      beeper,
      beeperConfig?.baseUrl,
      handleVoiceReplySelect,
      startVoiceReply,
      submitVoiceReply,
    ],
  );

  // Handle back
  const handleBack = useCallback(
    (s: AppState): Partial<AppState> => {
      const updates: Partial<AppState> = { highlightedIndex: 0 };

      switch (s.currentScreen) {
        case "startup":
          // Can't go back while loading
          break;
        case "chats":
          // Root screen: handled by the native exit dialogue in onGlassAction.
          break;
        case "messages":
          updates.currentScreen = "chats";
          updates.selectedChat = null;
          updates.messageScrollOffset = 0; // Reset scroll for next visit
          break;
        case "messageDetail":
          updates.currentScreen = "messages";
          updates.messageDetailScrollOffset = 0;
          updates.messageDetailImageTile = null;
          updates.messageDetailImageStatus = "none";
          break;
        case "quickReply":
          updates.currentScreen = "messages";
          updates.voiceStatus = null;
          updates.voiceTranscript = "";
          updates.voiceAudioBytes = 0;
          break;
        case "voiceReply":
          void dismissVoiceReply();
          updates.voiceStatus = null;
          updates.voiceTranscript = "";
          updates.voiceAudioBytes = 0;
          break;
      }

      return updates;
    },
    [dismissVoiceReply],
  );

  // Load chats
  async function loadChats(
    accountId: string | null,
    options?: { silent?: boolean; preserveExisting?: boolean },
  ) {
    if (!options?.silent) {
      setState((s) => ({
        ...s,
        chats: options?.preserveExisting ? s.chats : [],
        isLoading: true,
        setupRequired: false,
      }));
    }

    if (state.demoMode) {
      const demoChats = getDemoChats();
      setState((s) => {
        const sameChats = areChatsEqual(s.chats, demoChats);
        if (sameChats && s.isLoading === false) {
          return s;
        }

        return {
          ...s,
          chats: demoChats,
          isLoading: false,
          setupRequired: false,
        };
      });
      return;
    }

    try {
      if (!beeper) {
        throw new Error("Beeper is not configured");
      }

      const result = await beeper.listChats({
        limit: CHAT_LIST_LIMIT,
        ...(accountId ? { accountIDs: [accountId] } : {}),
      });
      const finalChats = result.chats;
      setState((s) => {
        const sameChats = areChatsEqual(s.chats, finalChats);
        const sameLoading = options?.silent ? true : s.isLoading === false;
        const sameSetup = !s.setupRequired;

        if (sameChats && sameLoading && sameSetup) {
          return s;
        }

        return {
          ...s,
          chats: finalChats,
          isLoading: options?.silent ? s.isLoading : false,
          setupRequired: false,
        };
      });
    } catch {
      setState((s) => {
        const sameChats = s.chats.length === 0;
        const sameLoading = options?.silent ? true : s.isLoading === false;
        const sameSetup = s.setupRequired;

        if (sameChats && sameLoading && sameSetup) {
          return s;
        }

        return {
          ...s,
          chats: [],
          isLoading: options?.silent ? s.isLoading : false,
          setupRequired: true,
        };
      });
    }
  }

  loadChatsRef.current = (accountId: string | null) =>
    loadChats(accountId);

  // Load messages
  async function loadMessages(
    chatId: string,
    options?: { preserveScroll?: boolean; silent?: boolean },
  ) {
    if (!options?.silent) {
      setState((s) => ({
        ...s,
        messages: [],
        isLoading: true,
        messageLoadingTimedOut: false,
        messageLoadFailed: false,
        setupRequired: false,
      }));
    }

    if (!options?.silent) {
      // Own the loading flag here: a select handler that set it in the same
      // commit could land after the response and pin the screen on "syncing".
      setState((s) => (s.isLoading && !s.messageLoadFailed ? s : { ...s, isLoading: true, messageLoadFailed: false }));
    }

    if (state.demoMode) {
      const demoMessages = getDemoMessages();
      const initialScroll = Math.max(0, demoMessages.length - 1);

      setState((s) => {
        const nextScroll = options?.preserveScroll
          ? Math.min(s.messageScrollOffset, initialScroll)
          : initialScroll;
        const sameMessages = areMessagesEqual(s.messages, demoMessages);
        const sameLoading = s.isLoading === false;
        const sameHighlight = options?.silent ? true : s.highlightedIndex === 0;
        const sameScroll = s.messageScrollOffset === nextScroll;

        if (sameMessages && sameLoading && sameHighlight && sameScroll) {
          return s;
        }

        return {
          ...s,
          messages: demoMessages,
          isLoading: false,
          messageLoadingTimedOut: false,
          messageLoadFailed: false,
          setupRequired: false,
          highlightedIndex: options?.silent ? s.highlightedIndex : 0,
          messageScrollOffset: nextScroll,
        };
      });
      return;
    }

    try {
      if (!beeper) {
        throw new Error("Beeper is not configured");
      }

      const loadStartedAt = performance.now();
      const result = await withTimeout(beeper.listMessages(chatId), 12_000, `listMessages(${chatId})`);
      glassesLog(
        "debug",
        `Messages loaded for ${chatId}: ${result.messages?.length ?? 0} in ${Math.round(performance.now() - loadStartedAt)} ms`,
      );
      const messages = result.messages.reverse();
      const finalMessages = messages;
      const initialScroll = Math.max(0, finalMessages.length - 1);

      setState((s) => {
        const nextScroll = options?.preserveScroll
          ? Math.min(s.messageScrollOffset, initialScroll)
          : initialScroll;
        const sameMessages = areMessagesEqual(s.messages, finalMessages);
        const sameLoading = options?.silent ? true : s.isLoading === false;
        const sameHighlight = options?.silent ? true : s.highlightedIndex === 0;
        const sameScroll = s.messageScrollOffset === nextScroll;

        if (sameMessages && sameLoading && sameHighlight && sameScroll) {
          return s;
        }

        return {
          ...s,
          messages: finalMessages,
          isLoading: options?.silent ? s.isLoading : false,
          messageLoadingTimedOut: options?.silent
            ? s.messageLoadingTimedOut
            : false,
          messageLoadFailed: false,
          setupRequired: false,
          highlightedIndex: options?.silent ? s.highlightedIndex : 0,
          messageScrollOffset: nextScroll,
        };
      });
    } catch (error) {
      glassesLog(
        "error",
        `Messages load failed for ${chatId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      setState((s) => {
        const sameMessages = s.messages.length === 0;
        const sameLoading = options?.silent ? true : s.isLoading === false;
        const sameHighlight = options?.silent ? true : s.highlightedIndex === 0;
        const sameFailure = s.messageLoadFailed;

        if (sameMessages && sameLoading && sameHighlight && sameFailure) {
          return s;
        }

        return {
          ...s,
          messages: [],
          isLoading: options?.silent ? s.isLoading : false,
          messageLoadingTimedOut: options?.silent
            ? s.messageLoadingTimedOut
            : false,
          messageLoadFailed: true,
          setupRequired: true,
          highlightedIndex: options?.silent ? s.highlightedIndex : 0,
          messageScrollOffset: 0,
        };
      });
    }
  }

  // Send message
  async function sendMessage(text: string): Promise<boolean> {
    const snapshot = stateRef.current;
    const selectedChat = snapshot.selectedChat;
    // Tapping a bubble opens the reply screen, so keep that bubble as the
    // quoted message when the reply flow is active.
    const isReplyFlow =
      snapshot.currentScreen === "quickReply" ||
      snapshot.currentScreen === "voiceReply";
    const replyToMessageID = isReplyFlow
      ? snapshot.messages[snapshot.selectedMessageIndex]?.id
      : undefined;
    if (beeper && selectedChat) {
      try {
        await beeper.sendMessage(selectedChat, { text, replyToMessageID });
        console.log("[GlassesUI] Message sent, reloading conversation");

        // Set suppress flag to prevent WebSocket from triggering another loadMessages
        suppressReloadRef.current = true;
        if (suppressReloadTimeoutRef.current) {
          clearTimeout(suppressReloadTimeoutRef.current);
        }
        suppressReloadTimeoutRef.current = setTimeout(() => {
          suppressReloadRef.current = false;
          suppressReloadTimeoutRef.current = null;
        }, 2000); // Suppress for 2 seconds

        void loadMessages(selectedChat);
        return true;
      } catch (e) {
        console.error("[GlassesUI] Send failed:", e);
        // Reload messages on failure to clear any pending state
        void loadMessages(selectedChat);
        return false;
      }
    } else {
      console.log("[GlassesUI] No Beeper chat selected; skipping send");
      return false;
    }
  }

  // Handle glass actions
  // Note: We use a ref to access latest handlers to avoid stale closure issues
  const handleSelectRef = useRef(handleSelect);
  const handleBackRef = useRef(handleBack);

  // Update refs when handlers change
  useEffect(() => {
    handleSelectRef.current = handleSelect;
  }, [handleSelect]);

  useEffect(() => {
    handleBackRef.current = handleBack;
  }, [handleBack]);

  const onGlassAction = useCallback(
    (
      action: GlassAction,
      nav: GlassNavState,
      snapshot: AppState,
    ): GlassNavState => {
      // Native overlays manage their own input lifecycle. If we also let the
      // toolkit bridge process the same gesture, actions like double-click/back
      // get handled twice and the display can end up in an invalid state.
      if (nativeOverlayScreenRef.current) {
        return nav;
      }

      switch (action.type) {
        case "HIGHLIGHT_MOVE": {
          if (snapshot.currentScreen === "messageDetail") {
            const msg = snapshot.messages[snapshot.selectedMessageIndex];
            if (!msg) return nav;

            const wrappedBody = getMessageDetailWrappedBody(msg);
            const visibleLines = Math.max(0, DISPLAY_LINES - 4);
            const maxScroll = Math.max(0, wrappedBody.length - visibleLines);
            const currentScroll = Math.min(
              snapshot.messageDetailScrollOffset,
              maxScroll,
            );

            if (action.direction === "down" && currentScroll >= maxScroll) {
              return nav;
            }
            if (action.direction === "up" && currentScroll <= 0) {
              return nav;
            }

            const nextScroll =
              currentScroll + (action.direction === "down" ? 1 : -1);
            setState((s) => ({
              ...s,
              messageDetailScrollOffset: nextScroll,
            }));
            return nav;
          }

          // Messages screen uses messageScrollOffset for cursor position
          if (snapshot.currentScreen === "messages") {
            const messages = snapshot.messages;
            if (messages.length === 0) return nav;

            const currentScroll = snapshot.messageScrollOffset;
            const maxScroll = Math.max(0, messages.length - 1);

            if (action.direction === "down" && currentScroll >= maxScroll) {
              return nav;
            }
            if (action.direction === "up" && currentScroll <= 0) {
              return nav;
            }

            const newScroll =
              currentScroll + (action.direction === "down" ? 1 : -1);
            setState((s) => ({ ...s, messageScrollOffset: newScroll }));
            return nav;
          }

          const maxIdx = getMaxIndex(snapshot);
          const newIdx = Math.max(
            0,
            Math.min(
              maxIdx,
              nav.highlightedIndex + (action.direction === "down" ? 1 : -1),
            ),
          );
          return { ...nav, highlightedIndex: newIdx };
        }

        case "SELECT_HIGHLIGHTED": {
          // Track clicks for demo mode easter egg
          const now = Date.now();
          clickTimestamps.current.push(now);
          clickTimestamps.current = clickTimestamps.current.filter(
            (t) => now - t < DEMO_MODE_WINDOW_MS,
          );

          // Check for 5 rapid clicks to toggle demo mode
          if (clickTimestamps.current.length >= DEMO_MODE_CLICKS) {
            clickTimestamps.current = [];
            setState((s) => {
              const newDemoMode = !s.demoMode;
              console.log(
                `[GlassesUI] Demo mode ${newDemoMode ? "ENABLED" : "DISABLED"}`,
              );
              // Reset to the conversations list when toggling demo mode
              return {
                ...s,
                demoMode: newDemoMode,
                currentScreen: "chats",
                selectedAccount: null,
                selectedChat: null,
                accounts: newDemoMode ? [] : s.accounts,
                chats: newDemoMode ? [] : s.chats,
                messages: newDemoMode ? [] : s.messages,
              };
            });
            return nav;
          }

          // Use ref to get latest handler and pass nav.highlightedIndex (source of truth)
          setState((s) => {
            const updates = handleSelectRef.current(s, nav.highlightedIndex);
            return { ...s, ...updates };
          });
          return nav;
        }

        case "GO_BACK": {
          // Even Hub submission requirement: root-page double-tap must show
          // the native exit dialogue. See page-lifecycle.md.
          if (snapshot.currentScreen === "chats") {
            void getBridge().then((b) => b?.shutDownPageContainer(1));
            return nav;
          }
          setState((s) => {
            const updates = handleBackRef.current(s);
            return { ...s, ...updates };
          });
          return nav;
        }
      }
    },
    [], // Empty deps - we use refs to access latest handlers
  );

  const toInboxModels = useCallback(
    (chats: BeeperChat[], baseUrl?: string): InboxModel[] =>
      chats.map((chat) => {
        // Prefer the chat avatar; for direct chats fall back to the other
        // participant's profile picture before the platform disc.
        const participantAvatar = chat.participants?.items?.find(
          (participant) => !participant.isSelf && participant.imgURL,
        )?.imgURL;
        const rawAvatar = chat.imgURL || participantAvatar || null;
        return {
          id: chat.id,
          title: chat.title,
          accountId: chat.accountID,
          unreadCount: chat.unreadCount,
          lastActivity: chat.lastActivity,
          previewText: describeChatPreview(chat.preview),
          avatarUrl: rawAvatar
            ? buildBeeperAssetUrl(baseUrl || "", rawAvatar)
            : null,
        };
      }),
    [],
  );

  const toThreadModels = useCallback(
    (messages: BeeperMessage[], baseUrl?: string): ThreadModel[] =>
      messages.map((message) => {
        const media = getMessageMedia(message, baseUrl);
        return {
          id: message.id,
          senderName: message.senderName,
          senderID: message.senderID,
          timestamp: message.timestamp,
          text: buildThreadBody(message),
          isSender: message.isSender,
          hasImage: Boolean(media),
          mediaUrl: media?.url ?? null,
          mediaKind: media?.kind ?? "placeholder",
        };
      }),
    [],
  );

  const loadAvatarBytes = useCallback(
    async (request: PageImageRequest) => {
      // Native-sized monochrome triangle. No network or image decoding on focus.
      if (request.key === "blank") return Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAACwAAAAsCAYAAAAehFoBAAAAHklEQVR42u3BMQEAAADCoPVPbQZ/oAAAAAAAAADgMx5sAAG5RpesAAAAAElFTkSuQmCC"), c => c.charCodeAt(0));
      if (request.key === "focus:arrow") return Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAACwAAAAsCAAAAAA77wXdAAAASklEQVR42u3UuQ3AMAwEQfXf9LiGhXCOdPGAAb9zXv6PhCUcuKIJXNGKJnBFE7iiFU3giibwy8qjbowmONq61aWMrnv0kd67H+UDbxUt4exeWz4AAAAASUVORK5CYII="), c => c.charCodeAt(0));
      let key = request.key;
      const isUrl = /^(https?:|data:|blob:)/i.test(key);

      if (isUrl) {
        try {
          const source = await loadBeeperImageObjectUrl(
            key,
            currentBeeperToken,
            currentBeeperBaseUrl,
          );
          // Photo thumbnails are converted to the green palette so the frame
          // reads on the monochrome display; avatars stay circular discs.
          const bytes =
            request.role === "media"
              ? await getGreenPhotoPng(source, request.width, request.height)
              : await getImageAvatarPng(source);
          return new Uint8Array(bytes);
        } catch (e) {
          console.warn("[GlassesUI] Image unavailable:", e);
          if (request.role === "media") return null;
          if (!request.fallbackKey) return null;
          key = request.fallbackKey;
        }
      }

      try {
        const bytes = await getPlatformAvatarPng(key);
        return new Uint8Array(bytes);
      } catch (e) {
        console.warn("[GlassesUI] Avatar generation failed:", e);
        return null;
      }
    },
    [],
  );

  /**
   * Contextual menu on the Inbox is the account filter (it replaces the old
   * Accounts screen). menuItemClickEvent is not part of mapGlassEvent.
   */
  const subscribeNativeMenu = useCallback((bridge: EvenAppBridge) => {
    if (nativeMenuUnsubscribeRef.current) {
      nativeMenuUnsubscribeRef.current();
    }
    nativeMenuUnsubscribeRef.current = bridge.onEvenHubEvent((event) => {
      const itemID = event.menuItemClickEvent?.itemID;
      if (!itemID) return;

      const accountIds = inboxWindowRef.current.menuAccountIds;
      if (itemID < 1 || itemID > accountIds.length) return;
      const accountId = accountIds[itemID - 1] ?? null;
      if (accountId === stateRef.current.selectedAccount) return;
      nativeInboxPage.current = 0;

      setState((s) => ({
        ...s,
        selectedAccount: accountId,
        highlightedIndex: 0,
        isLoading: true,
      }));
      void loadChatsRef.current(accountId);
    });
  }, []);

  const ensurePageSender = useCallback(
    (bridge: EvenAppBridge) => {
      if (!pageSenderRef.current) {
        pageSenderRef.current = new PageSender({
          bridge,
          loadImage: loadAvatarBytes,
          onPageRebuilt: page => {
            avatarInputRef.current = page.avatarCursor ? page.inboxList : undefined;
            displayedInboxList.current = page.avatarCursor ? undefined : page.inboxList;
          },
          log: (message, detail) => {
            if (detail === undefined) {
              console.warn(`[GlassesUI] ${message}`);
            } else {
              console.warn(`[GlassesUI] ${message}`, detail);
            }
          },
        });
      }
      return pageSenderRef.current;
    },
    [loadAvatarBytes],
  );

  const buildCurrentPage = useCallback(
    (snapshot: AppState, nav: GlassNavState): PageSpec | null => {
      const inboxChats = toInboxModels(snapshot.chats, beeperConfig?.baseUrl);

      switch (snapshot.currentScreen) {
        case "startup":
          return buildInboxPage({
            chats: [],
            highlightedIndex: 0,
            loading: true,
          }).page;

        case "chats": {
          const result = buildInboxPage({
            chats: inboxChats,
            highlightedIndex: nav.highlightedIndex,
            filterTag: snapshot.demoMode
              ? "DEMO"
              : snapshot.selectedAccount
                ? getPlatformTag(snapshot.selectedAccount)
                : undefined,
            loading: snapshot.isLoading,
            setupRequired: snapshot.setupRequired,
            loadFailed: snapshot.messageLoadFailed && snapshot.chats.length === 0,
            demoMode: snapshot.demoMode,
            menuAccounts: snapshot.accounts.map((account) => account.accountID),
            withAvatars: pageSenderRef.current?.imagesEnabled ?? true,
            textCapture: true,
          });
          inboxWindowRef.current = {
            start: result.windowStart,
            count: result.visibleCount,
            menuAccountIds: result.menuAccountIds,
          };
          return result.page;
        }

        case "messages": {
          const chat = snapshot.chats.find((c) => c.id === snapshot.selectedChat);
          {
            const trace = `${snapshot.selectedChat}:${snapshot.messages.length}:${snapshot.isLoading}:${snapshot.messageLoadFailed}`;
            if (threadTraceRef.current !== trace) {
              threadTraceRef.current = trace;
              glassesLog("debug", `Thread render chat=${snapshot.selectedChat ?? "none"} messages=${snapshot.messages.length} loading=${snapshot.isLoading} failed=${snapshot.messageLoadFailed}`);
            }
          }
          const threadMessages = toThreadModels(
            snapshot.messages,
            beeperConfig?.baseUrl,
          );
          return buildThreadOnGrid({
            chatTitle: chat?.title || "Thread",
            platformTag: chat ? getPlatformTag(chat.accountID) : "",
            messages: threadMessages,
            selectedIndex: snapshot.messageScrollOffset,
            withAvatars: pageSenderRef.current?.imagesEnabled ?? true,
            menuAccounts: snapshot.accounts.map((account) => account.accountID),
          });
        }

        case "messageDetail":
        case "quickReply":
        case "voiceReply": {
          const chat = snapshot.chats.find((c) => c.id === snapshot.selectedChat);
          const threadMessages = toThreadModels(
            snapshot.messages,
            beeperConfig?.baseUrl,
          );
          return buildThreadPage({
            chatTitle: chat?.title || "Thread",
            platformTag: chat ? getPlatformTag(chat.accountID) : "",
            messages: threadMessages,
            selectedIndex: snapshot.selectedMessageIndex,
            loading: snapshot.isLoading,
            withMedia: pageSenderRef.current
              ? pageSenderRef.current.imagesEnabled
              : true,
          });
        }

        default:
          return null;
      }
    },
    [beeperConfig?.baseUrl, toInboxModels, toThreadModels],
  );

  const flushGlassesDisplay = useCallback(async () => {
    const bridge = glassesBridgeRef.current;
    if (!bridge) {
      // Normal in a plain browser: the Even bridge only exists in the app.
      console.debug("[GlassesUI] No Even bridge yet; waiting for the host");
      return;
    }
    // Native reply/voice overlays own the page while they are open.
    if (nativeOverlayScreenRef.current) {
      return;
    }
    if (isRenderingGlassesRef.current) {
      pendingGlassesRenderRef.current = true;
      return;
    }

    // A pending retry owns the next attempt: unrelated re-renders must not
    // hammer the host with more createStartUpPageContainer calls.
    if (!startupPageReadyRef.current && startupRetryTimeoutRef.current) {
      return;
    }

    isRenderingGlassesRef.current = true;
    pendingGlassesRenderRef.current = false;

    try {
      if (!startupPageReadyRef.current && startupGaveUp) {
        // The host refused every start-up shape, yet a page from a previous
        // session is usually still on the glasses: a rebuild is the only way to
        // refresh it, so try one instead of freezing the display forever.
        glassesLog("info", "Start-up unavailable; attempting a rebuild instead");
      }
      if (!startupPageReadyRef.current && !startupGaveUp && !startupInFlightRef.current) {
        let step: StartupStep = "deferred";
        startupInFlightRef.current = true;
        step = await createStartupPage(bridge).finally(() => {
          startupInFlightRef.current = false;
        });
        startupPageReadyRef.current = step === "ready";
        if (step === "deferred" || step === "unknown-link") {
          // Nothing about the rejection is trustworthy yet (the link is
          // connecting, or the host never reported the device). Poll quickly and
          // keep both the layout rotation and the backoff schedule untouched.
          if (!startupRetryTimeoutRef.current) {
            startupRetryTimeoutRef.current = setTimeout(() => {
              startupRetryTimeoutRef.current = null;
              void flushGlassesDisplayRef.current();
            }, nextStartupPollDelayMs);
          }
          return;
        }
        if (!startupPageReadyRef.current && !startupGaveUp) {
          // Retry with backoff: the host rejects the page while the glasses
          // are still connecting, and recovers once they report connected.
          if (!startupRetryTimeoutRef.current) {
            startupAttemptRef.current += 1;
            const delayMs = Math.min(
              8000,
              500 * 2 ** (startupAttemptRef.current - 1),
            );
            glassesLog(
              "info",
              `Will retry the glasses start-up page in ${delayMs}ms (attempt ${startupAttemptRef.current})`,
            );
            startupRetryTimeoutRef.current = setTimeout(() => {
              startupRetryTimeoutRef.current = null;
              void flushGlassesDisplayRef.current();
            }, delayMs);
          }
          return;
        }
        startupAttemptRef.current = 0;
      }

      const sender = ensurePageSender(bridge);
      const page = buildCurrentPage(stateRef.current, navRef.current);
      if (!page) {
        return;
      }
      const audit = auditPage(page);
      if (!audit.ok) {
        glassesLog("error", "Page layout rejected", audit.issues);
      }

      const moveAt = stateRef.current.currentScreen === "chats" ? lastInboxMoveAt.current : null;
      lastInboxMoveAt.current = null;
      const sendAt = performance.now();
      const result = await sender.send(page);
      if (result !== "failed") displayedInboxList.current = page.avatarCursor ? undefined : page.inboxList;
      if (moveAt !== null) glassesLog("debug", `Inbox timing: wait ${Math.round(sendAt - moveAt)} ms, bridge ${Math.round(performance.now() - sendAt)} ms (${result})`);
      if (result === "failed") {
        renderFailureCountRef.current += 1;
        glassesLog(
          "error",
          `Glasses page send failed (attempt ${renderFailureCountRef.current})`,
        );
        // A repeated failure is usually a device that rejects images: drop the
        // avatar column and render the cards full width instead.
        if (renderFailureCountRef.current >= 2 && sender.imagesEnabled) {
          sender.disableImages();
          pendingGlassesRenderRef.current = true;
        }
        // A rejected page used to be retried only on the next state change, so
        // a quiet thread could stay empty forever. Retry on its own schedule.
        if (!renderRetryTimeoutRef.current) {
          const delayMs = Math.min(4000, 250 * 2 ** Math.min(4, renderFailureCountRef.current - 1));
          renderRetryTimeoutRef.current = setTimeout(() => {
            renderRetryTimeoutRef.current = null;
            void flushGlassesDisplayRef.current();
          }, delayMs);
        }
      } else {
        if (renderFailureCountRef.current > 0) {
          glassesLog("info", `Glasses page recovered (${result})`);
        }
        renderFailureCountRef.current = 0;
        if (renderRetryTimeoutRef.current) {
          clearTimeout(renderRetryTimeoutRef.current);
          renderRetryTimeoutRef.current = null;
        }
        if (startupRetryTimeoutRef.current) {
          clearTimeout(startupRetryTimeoutRef.current);
          startupRetryTimeoutRef.current = null;
        }
      }
    } catch (e) {
      glassesLog("error", "Failed to render glasses display", e);
    } finally {
      isRenderingGlassesRef.current = false;
      if (pendingGlassesRenderRef.current) {
        pendingGlassesRenderRef.current = false;
        void flushGlassesDisplayRef.current();
      }
    }
  }, [buildCurrentPage, ensurePageSender]);

  flushGlassesDisplayRef.current = flushGlassesDisplay;

  // The debug console can force a fresh startup attempt when the glasses
  // stayed on the launcher after a failed handshake.
  useEffect(() => {
    const retry = async () => {
      const bridge = glassesBridgeRef.current;
      startupPageReadyRef.current = false;
      startupCandidateIndex = 0;
      startupGaveUp = false;
      startupResumeCount = 0;
      pageSenderRef.current?.reset();
      renderFailureCountRef.current = 0;
      if (startupRetryTimeoutRef.current) {
        clearTimeout(startupRetryTimeoutRef.current);
        startupRetryTimeoutRef.current = null;
      }
      glassesLog("info", "Relaunching glasses: closing then recreating");
      if (bridge) {
        // A stale container from the previous run blocks every create; close
        // it once here, explicitly, instead of before each attempt.
        try {
          const closed = await bridge.shutDownPageContainer(0);
          glassesLog(
            "info",
            `Page closed before relaunch: ${closed === false ? "refused" : "ok"}`,
          );
        } catch (e) {
          glassesLog("warn", "Page close failed before relaunch", e);
        }
      }
      void flushGlassesDisplayRef.current();
    };
    const probeLayouts = async () => {
      const bridge = glassesBridgeRef.current;
      if (!bridge) {
        glassesLog("warn", "Even bridge is not available yet");
        return;
      }
      await probeStartupLayouts(bridge);
    };

    const reportDevice = async () => {
      const bridge = glassesBridgeRef.current;
      if (!bridge) {
        glassesLog("warn", "Even bridge is not available yet");
        return;
      }
      glassesLog(
        "info",
        `Device status: ${await describeGlassesConnection(bridge)}`,
      );
    };

    window.addEventListener("message-lens:retry-glasses", retry);
    window.addEventListener("message-lens:device-status", reportDevice);
    window.addEventListener("message-lens:probe-startup", probeLayouts);
    return () => {
      window.removeEventListener("message-lens:retry-glasses", retry);
      window.removeEventListener("message-lens:device-status", reportDevice);
      window.removeEventListener("message-lens:probe-startup", probeLayouts);
    };
  }, []);

  useEffect(() => {
    navRef.current.screen = state.currentScreen;
  }, [state.currentScreen]);

  useEffect(() => {
    if (previousScreenRef.current !== state.currentScreen) {
      navRef.current = {
        highlightedIndex: 0,
        screen: state.currentScreen,
      };
      previousScreenRef.current = state.currentScreen;
      screenChangedAtRef.current = performance.now();
      glassesLog("debug", `Screen -> ${state.currentScreen}`);
      setNavVersion((v) => v + 1);
      return;
    }

    navRef.current = {
      ...navRef.current,
      screen: state.currentScreen,
    };
  }, [state.currentScreen]);

  useEffect(() => {
    void flushGlassesDisplay();
  }, [state, navVersion]);

  // Bridge + gestures lifecycle: the native container renderer is the only
  // path (tap/scroll reach us through bridge events and keyboard simulation).
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    let unbindKeyboard: (() => void) | null = null;

    const dispatch = (event: EvenHubEvent) => {
      if (nativeOverlayScreenRef.current) {
        return;
      }
      if (stateRef.current.currentScreen === "chats") {
        // Raw shape of every gesture: tells apart "no event" from "wrong index".
        const payload = event.listEvent ?? event.textEvent ?? event.sysEvent;
        const kind = event.listEvent ? "list" : event.textEvent ? "text" : event.sysEvent ? "sys" : event.menuItemClickEvent ? "menu" : "other";
        glassesLog("debug", `Event ${kind} type=${payload?.eventType ?? "-"} container=${(payload as {containerID?: number})?.containerID ?? "-"} index=${(payload as {currentSelectItemIndex?: number})?.currentSelectItemIndex ?? "-"}`);
      }
      const rowEvent = event.listEvent;
      if (stateRef.current.currentScreen === "chats" && avatarInputRef.current && rowEvent) {
        const rows = avatarInputRef.current;
        const id = resolveAvatarInput(rows, rowEvent);
        const idx = id == null ? -1 : stateRef.current.chats.findIndex(c => c.id === id);
        const type = rowEvent.eventType;
        glassesLog("debug", `Inbox row ${type ?? "?"} id=${id ?? "none"} idx=${idx}`);
        if (idx >= 0 && (type === 1 || type === 2)) {
          const edge = type === 1 ? rows[0]?.chatId : rows[rows.length - 1]?.chatId;
          if (id === edge) return; // repeated position report
          if (idx !== navRef.current.highlightedIndex) {
            navRef.current = { ...navRef.current, highlightedIndex: idx };
            lastInboxMoveAt.current = performance.now();
            setNavVersion(v => v + 1);
          }
          return;
        }
        if (idx >= 0) navRef.current = { ...navRef.current, highlightedIndex: idx };
      }
      if (stateRef.current.currentScreen === "chats" && displayedInboxList.current) {
        const row = event.listEvent;
        const type = (row ?? event.sysEvent ?? event.textEvent)?.eventType;
        // Scrolling and focus are local to the firmware. Never redraw on a swipe.
        if (type === 1 || type === 2) return;
        if (type !== 3) {
          if (!row || (type != null && type !== 0) ||
              (row.containerID != null && row.containerID !== INBOX_LIST_ID)) return;
          const items = displayedInboxList.current;
          // Some hosts strip zero-width suffixes from the displayed arrows.
          const item = (row.currentSelectItemIndex != null ? items[row.currentSelectItemIndex] : undefined)
            ?? items.find(i => i.label === row.currentSelectItemName)
            ?? (!row.currentSelectItemName ? items[0] : undefined);
          if (!item) return;
          if (item.page !== undefined) {
            nativeInboxPage.current = item.page;
            setNavVersion(v => v + 1);
            return;
          }
          const idx = stateRef.current.chats.findIndex(c => c.id === item.chatId);
          if (idx < 0) return;
          navRef.current.highlightedIndex = idx;
        }
      }
      const action = mapGlassEvent(event);
      if (stateRef.current.currentScreen === "chats") {
        const input = event.listEvent ?? event.textEvent ?? event.sysEvent;
        if (input) glassesLog("debug", `Inbox input ${input.eventType ?? "tap"}: ${action?.type === "HIGHLIGHT_MOVE" ? action.direction : action?.type ?? "ignored"}`);
      }
      if (!action) {
        return;
      }
      if (action.type === "SELECT_HIGHLIGHTED" && shouldIgnoreSelect(performance.now(), screenChangedAtRef.current)) {
        glassesLog("debug", `Select ignored: ${Math.round(performance.now() - screenChangedAtRef.current)} ms after the screen change`);
        return;
      }
      const snapshot = stateRef.current;
      const nextNav = onGlassAction(action, navRef.current, snapshot);
      if (snapshot.currentScreen === "chats" && nextNav.highlightedIndex !== navRef.current.highlightedIndex) lastInboxMoveAt.current = performance.now();
      navRef.current = {
        ...nextNav,
        screen: stateRef.current.currentScreen,
      };
      setNavVersion((v) => v + 1);
    };

    async function initGlasses() {
      try {
        const bridge = await waitForEvenAppBridge();
        if (disposed) return;

        glassesBridgeRef.current = bridge;
        glassesLog("info", "Even bridge ready");
        ensurePageSender(bridge);
        subscribeNativeMenu(bridge);
        try {
          deviceStatusUnsubscribeRef.current = bridge.onDeviceStatusChanged(
            (status) => {
              if (!status?.isConnected?.()) {
                return;
              }
              if (startupPageReadyRef.current) {
                return;
              }
              // A fresh link is a new chance: the host rejects pages only while
              // the glasses are connecting, so a give-up from a previous link
              // must not survive a reconnect (it would need a manual relaunch).
              if (startupGaveUp) {
                if (startupResumeCount >= MAX_STARTUP_RESUMES) {
                  return;
                }
                startupResumeCount += 1;
                startupGaveUp = false;
                startupCandidateIndex = 0;
                glassesLog(
                  "info",
                  `Glasses reconnected; resuming the start-up sequence (${startupResumeCount}/${MAX_STARTUP_RESUMES})`,
                );
              }
              glassesLog("info", "Glasses connected; creating start-up page");
              startupAttemptRef.current = 0;
              if (startupRetryTimeoutRef.current) {
                clearTimeout(startupRetryTimeoutRef.current);
                startupRetryTimeoutRef.current = null;
              }
              void flushGlassesDisplayRef.current();
            },
          );
        } catch (e) {
          glassesLog("warn", "Could not subscribe to device status", e);
        }
        unsubscribe = bridge.onEvenHubEvent(dispatch);
        setNavVersion((v) => v + 1);
      } catch (e) {
        glassesLog("error", "Failed to initialize glasses bridge", e);
      }
    }

    void initGlasses();

    unbindKeyboard = bindKeyboard((action) => {
      const snapshot = stateRef.current;
      const nextNav = onGlassAction(action, navRef.current, snapshot);
      if (snapshot.currentScreen === "chats" && nextNav.highlightedIndex !== navRef.current.highlightedIndex) lastInboxMoveAt.current = performance.now();
      navRef.current = {
        ...nextNav,
        screen: stateRef.current.currentScreen,
      };
      setNavVersion((v) => v + 1);
    });

    return () => {
      disposed = true;
      unsubscribe?.();
      unbindKeyboard?.();
      glassesBridgeRef.current = null;
      pageSenderRef.current = null;
      renderFailureCountRef.current = 0;
      startupPageReadyRef.current = false;
      deviceStatusUnsubscribeRef.current?.();
      deviceStatusUnsubscribeRef.current = null;
      if (startupRetryTimeoutRef.current) {
        clearTimeout(startupRetryTimeoutRef.current);
        startupRetryTimeoutRef.current = null;
      }
    };
    // The handlers read live state through refs; registering once is intended.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onGlassAction]);

  // This is a headless component - renders nothing in DOM
  return null;
}

export default GlassesUI;
