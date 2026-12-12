/**
 * Preset replies offered by the native reply list.
 *
 * Kept apart from the glasses component so the dev preview and the tests use
 * the exact same labels. Voice is parked: the on-device engine needs IndexedDB,
 * which the Even WebView does not expose, and no remote engine is configured.
 */
export const QUICK_REPLIES = [
  "Got it",
  "OK",
  "Thanks!",
  "See you",
  "On way",
  "Call me",
  "Busy",
  "Later",
];

export const QUICK_REPLY_CANCEL = "Cancel";
