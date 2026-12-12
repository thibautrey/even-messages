/**
 * Guards for gestures that the host can replay on the page it just rebuilt.
 *
 * Opening a threaded chat swaps the whole page; some hosts resend the click
 * that triggered the swap to the new page, which lands on the first message and
 * opens the reply picker straight away. A short ignore window after a screen
 * change keeps that ghost click out while a deliberate second tap still works.
 */
export const SELECT_AFTER_SCREEN_CHANGE_MS = 500

export function shouldIgnoreSelect(
  now: number,
  screenChangedAt: number,
  threshold = SELECT_AFTER_SCREEN_CHANGE_MS,
): boolean {
  if (!screenChangedAt) return false
  const elapsed = now - screenChangedAt
  return elapsed >= 0 && elapsed < threshold
}
