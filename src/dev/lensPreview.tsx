/**
 * Dev-only visual harness for the glasses pages.
 *
 * Renders a PageSpec into a 576x288 canvas so the inbox/thread/reply layouts can
 * be checked (and screenshotted) in the browser without physical glasses.
 * Open with `/?lens-preview=inbox` (or `thread`, `reply`), `?sel=N` to move the
 * selection.
 */

import { useEffect, useRef, useState } from "react";
import {
  buildInboxPage,
  buildThreadOnGrid,
  fromFullwidth,
  GLASSES_HEIGHT,
  GLASSES_WIDTH,
  LINE_HEIGHT,
  type InboxModel,
  type PageSpec,
  type ThreadModel,
} from "../glasses/inboxLayout";
import { QUICK_REPLIES, QUICK_REPLY_CANCEL } from "../glasses/quickReplies";

const FONT_SIZE = 16;
const FONT = `${FONT_SIZE}px "Courier New", monospace`;

/** CC0 portraits used as demo avatars (see public/dev-avatars/CREDITS.md). */
const DEMO_AVATARS: Record<string, string> = {
  "1": "/dev-avatars/alice.jpg",
  "2": "/dev-avatars/bob.jpg",
  "3": "/dev-avatars/carol.jpg",
  "4": "/dev-avatars/dave.jpg",
};

const avatarCache = new Map<string, HTMLImageElement>();

const DEMO_INBOX: InboxModel[] = [
  {
    id: "1",
    title: "Alice",
    accountId: "whatsapp",
    unreadCount: 3,
    lastActivity: new Date(Date.now() - 2 * 60_000).toISOString(),
    previewText: "Hey! Are you coming tonight?",
    avatarUrl: DEMO_AVATARS["1"],
  },
  {
    id: "2",
    title: "Bob",
    accountId: "telegram",
    unreadCount: 1,
    lastActivity: new Date(Date.now() - 15 * 60_000).toISOString(),
    previewText: "The meeting is at 3pm",
    avatarUrl: DEMO_AVATARS["2"],
  },
  {
    id: "3",
    title: "Team Chat",
    accountId: "discord",
    unreadCount: 12,
    lastActivity: new Date(Date.now() - 60 * 60_000).toISOString(),
    previewText: "Let's ship it tomorrow",
    avatarUrl: DEMO_AVATARS["3"],
  },
  {
    id: "4",
    title: "Mom",
    accountId: "whatsapp",
    unreadCount: 0,
    lastActivity: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
    previewText: "Call me when you can",
    avatarUrl: DEMO_AVATARS["4"],
  },
];

const DEMO_THREAD: ThreadModel[] = [
  {
    id: "t1",
    senderName: "Alice",
    timestamp: new Date(Date.now() - 8 * 60_000).toISOString(),
    text: "Are you coming to the party tonight?",
    isSender: false,
  },
  {
    id: "t2",
    senderName: "You",
    timestamp: new Date(Date.now() - 6 * 60_000).toISOString(),
    text: "Yeah, I'll be there around 8",
    isSender: true,
  },
  {
    id: "t3",
    senderName: "Alice",
    timestamp: new Date(Date.now() - 3 * 60_000).toISOString(),
    text: "Great! Can you bring the dessert? Marie is coming too and she is allergic to nuts",
    isSender: false,
  },
];

const PLATFORM_TAG: Record<string, string> = {
  whatsapp: "WA",
  telegram: "TG",
  discord: "DC",
  signal: "SI",
  slack: "SL",
};

function tagFor(key?: string | null): string {
  if (!key) return "--";
  const lower = key.toLowerCase();
  for (const [needle, tag] of Object.entries(PLATFORM_TAG)) {
    if (lower.includes(needle)) return tag;
  }
  return key.slice(0, 2).toUpperCase();
}


/**
 * Photos reach the glasses as 16 green levels, not colour. The harness maps
 * every avatar through the same ramp so previews match the device.
 */
function greenPaletteImage(img: HTMLImageElement, size: number): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = size;
  off.height = size;
  const ctx = off.getContext("2d");
  if (!ctx) return off;
  const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  const data = ctx.getImageData(0, 0, size, size);
  const pixels = data.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const luminance =
      (0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]) / 255;
    const level = Math.round(luminance * 15) / 15;
    pixels[i] = Math.round(24 + level * 150);
    pixels[i + 1] = Math.round(38 + level * 212);
    pixels[i + 2] = Math.round(24 + level * 150);
  }
  ctx.putImageData(data, 0, 0);
  return off;
}

function drawBoxes(
  ctx: CanvasRenderingContext2D,
  page: PageSpec,
  onAssetReady: () => void,
) {
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, GLASSES_WIDTH, GLASSES_HEIGHT);

  for (const text of page.texts) {
    // Colour 0 means "no visible frame" on the device; the harness must agree.
    if (text.borderWidth > 0 && text.borderColor > 0) {
      ctx.strokeStyle = `rgba(160,255,160,${0.2 + text.borderColor / 20})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(
        text.x + 0.5,
        text.y + 0.5,
        text.width - 1,
        text.height - 1,
      );
    }
    const lines = fromFullwidth(text.content).split("\n");
    ctx.font = FONT;
    ctx.fillStyle =
      text.brightness >= 4
        ? "#b6ffb6"
        : text.brightness >= 3
          ? "#8ce08c"
          : text.brightness >= 1
            ? "#4f9e4f"
            : "#1c2f1c";
    ctx.save();
    ctx.beginPath();
    ctx.rect(text.x, text.y, text.width, text.height);
    ctx.clip();
    lines.forEach((line, index) => {
      ctx.fillText(
        line,
        text.x + text.padding,
        text.y + text.padding + index * LINE_HEIGHT + FONT_SIZE,
      );
    });
    ctx.restore();
  }

  for (const image of page.images) {
    if (image.role === "media") {
      ctx.fillStyle = "#123";
      ctx.fillRect(image.x, image.y, image.width, image.height);
      ctx.strokeStyle = "#2f5f2f";
      ctx.lineWidth = 1;
      ctx.strokeRect(image.x + 0.5, image.y + 0.5, image.width - 1, image.height - 1);
      ctx.fillStyle = "#5f9e5f";
      ctx.font = '14px "Courier New", monospace';
      ctx.fillText("[photo]", image.x + 8, image.y + 22);
      continue;
    }
    const size = Math.min(image.width, image.height);
    const cx = image.x + image.width / 2;
    const cy = image.y + image.height / 2;
    const radius = size / 2 - 1;

    const source = typeof image.imageKey === "string" && image.imageKey.startsWith("/") ? image.imageKey : null;
    if (source) {
      let img = avatarCache.get(source);
      if (!img) {
        img = new Image();
        img.onload = () => onAssetReady();
        img.src = source;
        avatarCache.set(source, img);
      }
      if (img.complete && img.naturalWidth > 0) {
        const monochrome = greenPaletteImage(img, Math.round(size));
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(monochrome, image.x, image.y, size, size);
        ctx.restore();
      }
    } else {
      // Fallback: the platform tag, as the device shows before the bitmap lands.
      ctx.font = `bold ${Math.round(image.width * 0.32)}px "Courier New", monospace`;
      ctx.fillStyle = "#dfe9df";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tagFor(image.fallbackKey), cx, cy);
      ctx.textAlign = "start";
      ctx.textBaseline = "alphabetic";
    }
    ctx.strokeStyle = "#6fdc6f";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Native reply list as the device draws it: title above a bordered list. */
function drawReplyOverlay(
  ctx: CanvasRenderingContext2D,
  selected: number,
  total: number,
) {
  ctx.fillStyle = "rgba(0,0,0,0.86)";
  ctx.fillRect(0, 0, GLASSES_WIDTH, GLASSES_HEIGHT);

  ctx.font = '16px "Courier New", monospace';
  ctx.fillStyle = "#b6ffb6";
  ctx.fillText("Reply to Alice", 32, 44);

  const box = { x: 24, y: 58, width: 528, height: 200 };
  ctx.strokeStyle = "#b6ffb6";
  ctx.lineWidth = 1;
  ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.width - 1, box.height - 1);

  const rowHeight = Math.min(24, Math.floor((box.height - 12) / total));
  QUICK_REPLIES.concat(QUICK_REPLY_CANCEL).forEach((label, index) => {
    const y = box.y + 8 + index * rowHeight;
    const isSelected = index === selected;
    if (isSelected) {
      ctx.strokeStyle = "#b6ffb6";
      ctx.strokeRect(box.x + 8.5, y - 2.5, box.width - 17, rowHeight - 2);
    }
    ctx.fillStyle = isSelected ? "#eaffea" : "#8ce08c";
    ctx.fillText(label, box.x + 18, y + rowHeight - 8);
  });
}

export function LensPreview({ mode }: { mode: "inbox" | "thread" | "reply" }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [assetTick, bumpAssets] = useState(0);
  const [selected, setSelected] = useState(() => {
    const param = Number(
      new URLSearchParams(window.location.search).get("sel") ?? 0,
    );
    return Number.isFinite(param) && param > 0 ? Math.floor(param) : 0;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const page =
      mode === "inbox"
        ? buildInboxPage({
            chats: DEMO_INBOX,
            highlightedIndex: selected % DEMO_INBOX.length,
            withAvatars: true,
            textCapture: true,
            now: Date.now(),
          }).page
        : buildThreadOnGrid({
            chatTitle: "Alice",
            platformTag: "WA",
            messages: DEMO_THREAD,
            selectedIndex: Math.min(selected, DEMO_THREAD.length - 1),
            withAvatars: true,
            now: Date.now(),
          });

    drawBoxes(ctx, page, () => bumpAssets((n) => n + 1));

    if (mode === "reply") {
      drawReplyOverlay(
        ctx,
        selected % (QUICK_REPLIES.length + 1),
        QUICK_REPLIES.length + 1,
      );
    }
  }, [mode, selected, assetTick]);

  const total =
    mode === "inbox" ? DEMO_INBOX.length : mode === "thread" ? DEMO_THREAD.length : QUICK_REPLIES.length + 1;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        alignItems: "center",
        padding: 24,
        background: "#111",
        minHeight: "100vh",
        fontFamily: "system-ui, sans-serif",
        color: "#d6e6d6",
      }}
    >
      <div style={{ fontSize: 13, opacity: 0.75 }}>
        576 x 288 glasses preview - {mode} - selection {selected + 1}
      </div>
      <canvas
        ref={canvasRef}
        width={GLASSES_WIDTH}
        height={GLASSES_HEIGHT}
        style={{
          border: "1px solid #2c2c2c",
          borderRadius: 12,
          background: "#000",
        }}
      />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {(["inbox", "thread", "reply"] as const).map((option) => (
          <a
            key={option}
            href={`/?lens-preview=${option}&sel=${selected}`}
            style={{
              padding: "4px 10px",
              borderRadius: 999,
              border: "1px solid #333",
              color: option === mode ? "#0b0b0b" : "#cfe6cf",
              background: option === mode ? "#6fdc6f" : "transparent",
              textDecoration: "none",
              fontSize: 12,
            }}
          >
            {option}
          </a>
        ))}
        <button
          onClick={() =>
            setSelected((value) => (value + 1 >= total ? 0 : value + 1))
          }
          style={{
            padding: "4px 10px",
            borderRadius: 999,
            border: "1px solid #333",
            background: "transparent",
            color: "#cfe6cf",
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          Next selection
        </button>
      </div>
    </div>
  );
}
