import type { MatchState } from '@judo/engine/match';
/** Display-only interpolation between snapshots. Never generates commands or scoring events.
 * Two-second polling plus request latency needs more than a one-second display budget.
 * Bound it for lost connections; the server/offline journal remains authoritative.
 */
export const LIVE_CLOCK_PROJECTION_LIMIT_MS = 10_000;
export function liveClockProjection(receivedAt: number, now: number) {
  if (!Number.isFinite(receivedAt) || !Number.isFinite(now)) return 0;
  return Math.min(LIVE_CLOCK_PROJECTION_LIMIT_MS, Math.max(0, now - receivedAt));
}

type ClockSample = { id: string; revision: number; state: MatchState; clockProjectionMs?: number };

/** Account for the stored clock's age, and never rewind a running clock just
 * because a later poll carries an older tick. New commands/corrections may reset it. */
export function clockSnapshotAnchor(
  previous: ClockSample | null | undefined,
  sample: ClockSample | null | undefined,
  previousAnchor: number,
  receivedAt: number,
  roundTripMs: number,
) {
  if (!sample || sample.state.status !== 'RUNNING') return { anchor: receivedAt, projection: 0 };
  const age = Number.isFinite(sample.clockProjectionMs)
    ? Math.max(0, sample.clockProjectionMs!)
    : 0;
  const transit = Number.isFinite(roundTripMs) ? Math.min(250, Math.max(0, roundTripMs) / 2) : 0;
  let projection = age + transit;
  if (
    previous?.id === sample.id &&
    previous.revision === sample.revision &&
    previous.state.status === 'RUNNING' &&
    previous.state.phase === sample.state.phase
  ) {
    const field = sample.state.phase === 'GOLDEN' ? 'goldenMs' : 'elapsedMs';
    projection = Math.max(
      projection,
      previous.state[field] + liveClockProjection(previousAnchor, receivedAt) - sample.state[field],
    );
  }
  projection = liveClockProjection(0, projection);
  return { anchor: receivedAt - projection, projection };
}

export type ClockIntent = {
  contestId: string;
  revision: number;
  phase: MatchState['phase'];
  type: 'START' | 'STOP';
  at: number;
  elapsedMs: number;
  goldenMs: number;
  holdMs: number | null;
};

/** Temporary timer feedback only. It is never a MatchState, event or receipt. */
export function clockIntentAtClick(
  sample: ClockSample,
  type: string,
  projection: number,
  at: number,
): ClockIntent | null {
  const state = sample.state;
  if (
    (type !== 'START' && type !== 'STOP') ||
    (type === 'START' && !['READY', 'PAUSED'].includes(state.status)) ||
    (type === 'STOP' && (state.status !== 'RUNNING' || state.hold))
  )
    return null;
  const age = state.status === 'RUNNING' ? liveClockProjection(0, projection) : 0;
  return {
    contestId: sample.id,
    revision: sample.revision,
    phase: state.phase,
    type,
    at,
    elapsedMs: Math.min(
      state.rules.durationMs,
      state.elapsedMs + (state.phase === 'REGULAR' ? age : 0),
    ),
    goldenMs: state.goldenMs + (state.phase === 'GOLDEN' ? age : 0),
    holdMs: state.hold ? state.hold.elapsedMs + age : null,
  };
}

export function clockDisplay(
  sample: ClockSample,
  projection: number,
  intent: ClockIntent | null,
  at: number,
) {
  const state = sample.state;
  const preview =
    intent?.contestId === sample.id &&
    intent.revision === sample.revision &&
    intent.phase === state.phase
      ? intent
      : null;
  const age = preview
    ? preview.type === 'START'
      ? liveClockProjection(preview.at, at)
      : 0
    : state.status === 'RUNNING'
      ? liveClockProjection(0, projection)
      : 0;
  return {
    pending: !!preview,
    elapsedMs: Math.min(
      state.rules.durationMs,
      (preview?.elapsedMs ?? state.elapsedMs) + (state.phase === 'REGULAR' ? age : 0),
    ),
    goldenMs: (preview?.goldenMs ?? state.goldenMs) + (state.phase === 'GOLDEN' ? age : 0),
    hold: state.hold
      ? { ...state.hold, elapsedMs: (preview?.holdMs ?? state.hold.elapsedMs) + age }
      : null,
  };
}
