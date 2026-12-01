/** Display-only interpolation between snapshots. Never generates commands or scoring events.
 * Two-second polling plus request latency needs more than a one-second display budget.
 * Bound it for lost connections; the server/offline journal remains authoritative.
 */
export const LIVE_CLOCK_PROJECTION_LIMIT_MS = 10_000;
export function liveClockProjection(receivedAt: number, now: number) {
  if (!Number.isFinite(receivedAt) || !Number.isFinite(now)) return 0;
  return Math.min(LIVE_CLOCK_PROJECTION_LIMIT_MS, Math.max(0, now - receivedAt));
}
