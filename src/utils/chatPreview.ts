import type { BeeperChatPreview } from "../services/beeperClient";

const MEDIA_LABELS: Record<string, string> = {
  IMAGE: "[Photo]",
  STICKER: "[Photo]",
  VIDEO: "[Video]",
  VOICE: "[Voice note]",
  AUDIO: "[Voice note]",
  FILE: "[File]",
  LOCATION: "[Location]",
};

/**
 * One-line inbox preview for a chat: last message text, a media placeholder or
 * a neutral fallback. Shared by the glasses inbox and the web inbox.
 */
export function describeChatPreview(
  preview: BeeperChatPreview | undefined,
): string {
  if (!preview) return "No messages yet";
  const text = (preview.text || "").replace(/\s+/g, " ").trim();
  if (text) {
    return preview.isSender ? `You: ${text}` : text;
  }
  const type = (preview.type || "").toUpperCase();
  if (type && MEDIA_LABELS[type]) return MEDIA_LABELS[type];
  if (preview.hasAttachment) return "[Attachment]";
  return "No messages yet";
}
