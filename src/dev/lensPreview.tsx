/**
 * Dev-only visual harness for the glasses pages.
 *
 * Renders a PageSpec into a 576x288 canvas so the inbox/thread layouts can be
 * checked in the browser without physical glasses.
 * Open with `/?lens-preview=inbox` (or `thread`, `reply`).
 */

import { useEffect, useRef, useState } from "react";
import {
  buildInboxPage,
  buildThreadPage,
  fromFullwidth,
  GLASSES_HEIGHT,
  GLASSES_WIDTH,
  LINE_HEIGHT,
  type InboxModel,
  type PageSpec,
  type ThreadModel,
} from "../glasses/inboxLayout";

const FONT_SIZE = 16;
const FONT = `${FONT_SIZE}px "Courier New", monospace`;

const DEMO_INBOX: InboxModel[] = [
  {
    id: "1",
    title: "Alice",
    accountId: "whatsapp",
    unreadCount: 3,
    lastActivity: new Date(Date.now() - 2 * 60_000).toISOString(),
    previewText: "Hey! Are you coming tonight?",
  },
  {
    id: "2",
    title: "Bob",
    accountId: "telegram",
    unreadCount: 1,
    lastActivity: new Date(Date.now() - 15 * 60_000).toISOString(),
    previewText: "The meeting is at 3pm",
  },
  {
    id: "3",
    title: "Team Chat",
    accountId: "discord",
    unreadCount: 12,
    lastActivity: new Date(Date.now() - 60 * 60_000).toISOString(),
    previewText: "Let's ship it tomorrow",
  },
  {
    id: "4",
    title: "Mom",
    accountId: "whatsapp",
    unreadCount: 0,
    lastActivity: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
    previewText: "Call me when you can",
  },
  {
    id: "5",
    title: "Jules Rivera",
    accountId: "signal",
    unreadCount: 0,
    lastActivity: new Date(Date.now() - 24 * 60 * 60_000).toISOString(),
    previewText: "Saturday hike: the plan",
  },
];

const DEMO_THREAD: ThreadModel[] = [
  {
    id: "t1",
    senderName: "Alice",
    timestamp: new Date(Date.now() - 3 * 60_000).toISOString(),
    text: "Are you coming to the party tonight?",
    isSender: false,
  },
  {
    id: "t2",
    senderName: "You",
    timestamp: new Date(Date.now() - 2 * 60_000).toISOString(),
    text: "Yeah, I'll be there around 8",
    isSender: true,
  },
  {
    id: "t3",
    senderName: "Alice",
    timestamp: new Date(Date.now() - 90_000).toISOString(),
    text: "",
    isSender: false,
    hasImage: true,
    mediaUrl: "demo-photo",
    mediaKind: "photo",
  },
  {
    id: "t4",
    senderName: "Alice",
    timestamp: new Date(Date.now() - 60_000).toISOString(),
    text: "Great! See you then",
    isSender: false,
  },
];

function drawBoxes(ctx: CanvasRenderingContext2D, page: PageSpec) {
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, GLASSES_WIDTH, GLASSES_HEIGHT);

  for (const text of page.texts) {
    if (text.borderWidth > 0) {
      ctx.strokeStyle = `rgba(160,255,160,${0.2 + text.borderColor / 20})`;
      ctx.lineWidth = text.borderWidth;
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
          : "#4f9e4f";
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
      // Harness stand-in for the dithered green thumbnail.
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
    ctx.strokeStyle = "#6fdc6f";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(
      image.x + image.width / 2,
      image.y + image.height / 2,
      image.width / 2 - 1,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
    ctx.font = `bold ${Math.round(image.width * 0.34)}px "Courier New", monospace`;
    ctx.fillStyle = "#dfe9df";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("WA", image.x + image.width / 2, image.y + image.height / 2);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
  }
}

export function LensPreview({ mode }: { mode: "inbox" | "thread" | "reply" }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [selected, setSelected] = useState(() => {
    // ?sel=N opens the harness on a specific row (handy for media checks).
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
            highlightedIndex: selected,
            withAvatars: true,
            now: Date.now(),
          }).page
        : buildThreadPage({
            chatTitle: "Alice",
            platformTag: "WA",
            messages: DEMO_THREAD,
            selectedIndex: Math.min(selected, DEMO_THREAD.length - 1),
          });

    drawBoxes(ctx, page);

    if (mode === "reply") {
      ctx.strokeStyle = "#8ce08c";
      ctx.lineWidth = 1;
      ctx.strokeRect(24.5, 70.5, 528, 190);
    }
  }, [mode, selected]);

  const total = mode === "inbox" ? DEMO_INBOX.length : DEMO_THREAD.length;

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
        576 x 288 glasses preview - {mode} - selected {selected + 1}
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
        {["inbox", "thread", "reply"].map((option) => (
          <a
            key={option}
            href={`/?lens-preview=${option}`}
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
