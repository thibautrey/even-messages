/**
 * Helpers for Beeper-hosted assets.
 *
 * `<img src="/v1/assets/serve?...">` cannot send the Authorization header and
 * Beeper answers 401, so images are downloaded with a bearer token and handed
 * to the UI as blob URLs.
 */

const DEFAULT_BEEPER_BASE_URL = "http://localhost:23373";

export function normalizeBeeperBaseUrl(baseUrl?: string): string {
  return (baseUrl || DEFAULT_BEEPER_BASE_URL)
    .replace(/\/v1\/?$/, "")
    .replace(/\/$/, "");
}

/**
 * Turn any Beeper asset reference into a URL the API can serve.
 *
 * The API accepts mxc://, localmxc:// and file:// URLs; bare local paths get a
 * file:// prefix. Plain http(s)/data URLs are used as-is.
 */
export function buildBeeperAssetUrl(baseUrl: string, assetUrl: string): string {
  if (!assetUrl) return "";

  // API-relative path (e.g. /v1/assets/serve?url=...) vs absolute file path.
  if (assetUrl.startsWith("/v1/") || assetUrl.startsWith("/v0/")) {
    return `${normalizeBeeperBaseUrl(baseUrl)}${assetUrl}`;
  }

  if (/^https?:\/\//i.test(assetUrl) || assetUrl.startsWith("data:")) {
    return assetUrl;
  }

  const normalized =
    assetUrl.startsWith("mxc://") ||
    assetUrl.startsWith("localmxc://") ||
    assetUrl.startsWith("file://")
      ? assetUrl
      : `file://${assetUrl}`;

  return `${normalizeBeeperBaseUrl(baseUrl)}/v1/assets/serve?url=${encodeURIComponent(normalized)}`;
}

const objectUrlCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

/**
 * True when the token may be attached: same origin as the Beeper API.
 * External http(s) images are fetched without credentials.
 */
export function isBeeperOwnedUrl(url: string, baseUrl?: string): boolean {
  try {
    const target = new URL(url, normalizeBeeperBaseUrl(baseUrl));
    const api = new URL(normalizeBeeperBaseUrl(baseUrl));
    return target.origin === api.origin;
  } catch {
    return false;
  }
}

/** Download an image with the bearer token and cache its blob URL. */
export async function loadBeeperImageObjectUrl(
  url: string,
  token: string | null,
  baseUrl?: string,
): Promise<string> {
  if (!url) throw new Error("Empty image URL");
  if (url.startsWith("data:") || url.startsWith("blob:")) return url;

  const cached = objectUrlCache.get(url);
  if (cached) return cached;

  const pending = inFlight.get(url);
  if (pending) return pending;

  const owned = isBeeperOwnedUrl(url, baseUrl);
  const sendToken = Boolean(token) && owned;

  const request = (async () => {
    if (owned && !token) throw new Error("Beeper token unavailable");
    const response = await fetch(url, {
      headers: sendToken ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch image (${response.status})`);
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error("Empty image response");
    const objectUrl = URL.createObjectURL(blob);
    objectUrlCache.set(url, objectUrl);
    return objectUrl;
  })();

  inFlight.set(url, request);
  try {
    return await request;
  } finally {
    inFlight.delete(url);
  }
}

/** Release every cached blob URL (call on logout). */
export function clearBeeperImageCache(): void {
  for (const objectUrl of objectUrlCache.values()) {
    URL.revokeObjectURL(objectUrl);
  }
  objectUrlCache.clear();
  inFlight.clear();
}
