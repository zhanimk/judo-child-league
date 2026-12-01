import assert from 'node:assert/strict';
import test from 'node:test';
import {
  liveClockProjection,
  LIVE_CLOCK_PROJECTION_LIMIT_MS,
} from '../src/features/live/clock-projection.ts';
test('display clock continues through the two-second poll interval and delayed responses', () => {
  assert.equal(liveClockProjection(5000, 6000), 1000);
  assert.equal(liveClockProjection(5000, 6500), 1500);
  assert.equal(liveClockProjection(5000, 7000), 2000);
  assert.equal(liveClockProjection(5000, 8000), 3000);
  assert.equal(liveClockProjection(8000, 8100), 100, 'new snapshot anchors the next interval');
});
test('lost connections have a bounded projection and invalid clock samples never go negative', () => {
  assert.equal(liveClockProjection(1000, 100000), LIVE_CLOCK_PROJECTION_LIMIT_MS);
  assert.equal(liveClockProjection(1000, 900), 0);
  assert.equal(liveClockProjection(NaN, 900), 0);
  assert.equal(liveClockProjection(1000, Infinity), 0);
});

import { createMatch, applyCommand } from '@judo/engine/match';
import {
  clockSnapshotAnchor,
  clockIntentAtClick,
  clockDisplay,
} from '../src/features/live/clock-projection.ts';
const rules = {
  durationMs: 180000,
  shidoLimit: 3,
  wazaForIppon: 2,
  enabledScores: ['YUKO', 'WAZA_ARI', 'IPPON'] as const,
  holdThresholds: [{ ms: 20000, score: 'IPPON' as const }],
};
function sample() {
  const ready = createMatch({ ...rules, enabledScores: [...rules.enabledScores] });
  return {
    id: 'match',
    revision: 1,
    state: applyCommand(ready, { id: 'start', expectedVersion: ready.version, type: 'START' }),
    clockProjectionMs: 500,
  };
}

test('old server ticks include their age and later polls cannot rewind a running timer', () => {
  const old = sample();
  old.state.elapsedMs = 1000;
  const first = clockSnapshotAnchor(null, old, 0, 5000, 100);
  assert.equal(first.projection, 550);
  const previousDisplay = clockDisplay(old, liveClockProjection(first.anchor, 7000), null, 7000);
  const late = { ...sample(), state: { ...old.state, elapsedMs: 2000 }, clockProjectionMs: 400 };
  const next = clockSnapshotAnchor(old, late, first.anchor, 7000, 100);
  const refreshed = clockDisplay(late, next.projection, null, 7000);
  assert.equal(refreshed.elapsedMs, previousDisplay.elapsedMs);
  assert.equal(
    clockDisplay(late, liveClockProjection(next.anchor, 7100), null, 7100).elapsedMs,
    refreshed.elapsedMs + 100,
  );
});

test('confirmed pause, time correction and a different bout replace interpolation precisely', () => {
  const running = sample();
  for (const next of [
    {
      ...running,
      revision: 2,
      state: { ...running.state, status: 'PAUSED' as const, elapsedMs: 500 },
    },
    { ...running, revision: 2, state: { ...running.state, elapsedMs: 50 }, clockProjectionMs: 0 },
    { ...running, id: 'other', clockProjectionMs: 0 },
  ]) {
    const anchor = clockSnapshotAnchor(running, next, 0, 5000, 0);
    assert.equal(anchor.projection, 0);
    assert.equal(clockDisplay(next, anchor.projection, null, 5000).elapsedMs, next.state.elapsedMs);
  }
});

test('STOP freezes displayed digits at the click, before a delayed receipt, without changing the sporting state', () => {
  const running = sample();
  running.state.elapsedMs = 12000;
  const before = structuredClone(running);
  const intent = clockIntentAtClick(running, 'STOP', 700, 5000)!;
  for (const at of [5000, 5100, 7000]) {
    const display = clockDisplay(running, 700 + at - 5000, intent, at);
    assert.equal(display.elapsedMs, 12700);
    assert.equal(display.pending, true);
  }
  assert.deepEqual(running, before);
  const confirmed = {
    ...running,
    revision: 2,
    state: { ...running.state, status: 'PAUSED' as const, elapsedMs: 13100 },
  };
  assert.equal(clockDisplay(confirmed, 0, intent, 7000).elapsedMs, 13100);
  assert.equal(clockDisplay(confirmed, 0, intent, 7000).pending, false);
  assert.equal(
    clockDisplay(running, 2700, null, 7000).elapsedMs,
    14700,
    'failed/unknown command removes temporary feedback',
  );
});

test('START runs displayed digits immediately while awaiting acknowledgement; previews cannot award scores or finish a bout', () => {
  const running = sample();
  const paused = {
    ...running,
    state: { ...running.state, status: 'PAUSED' as const, elapsedMs: 179000 },
  };
  const before = structuredClone(paused);
  const intent = clockIntentAtClick(paused, 'START', 0, 5000)!;
  assert.equal(clockDisplay(paused, 0, intent, 5300).elapsedMs, 179300);
  assert.equal(clockDisplay(paused, 0, intent, 8000).elapsedMs, 180000);
  assert.deepEqual(paused, before);
  assert.equal(paused.state.outcome, null);
  assert.equal(paused.state.status, 'PAUSED');
  assert.equal(clockDisplay({ ...paused, id: 'other' }, 0, intent, 5300).pending, false);
  assert.equal(clockIntentAtClick(paused, 'STOP', 0, 5000), null);
  assert.equal(clockIntentAtClick(running, 'START', 0, 5000), null);
});

test('Golden Score interpolates upward and honours immediate start/stop without altering regular time', () => {
  const golden = {
    ...sample(),
    state: { ...sample().state, phase: 'GOLDEN' as const, elapsedMs: 180000, goldenMs: 5000 },
  };
  const stop = clockIntentAtClick(golden, 'STOP', 400, 5000)!;
  assert.equal(clockDisplay(golden, 2000, stop, 6500).goldenMs, 5400);
  assert.equal(clockDisplay(golden, 2000, stop, 6500).elapsedMs, 180000);
  const paused = { ...golden, revision: 2, state: { ...golden.state, status: 'PAUSED' as const } };
  const start = clockIntentAtClick(paused, 'START', 0, 7000)!;
  assert.equal(clockDisplay(paused, 0, start, 7300).goldenMs, 5300);
  const older = { ...golden, state: { ...golden.state, goldenMs: 1000 } };
  const anchor = clockSnapshotAnchor(golden, older, 0, 2000, 0);
  assert.equal(clockDisplay(older, anchor.projection, null, 2000).goldenMs, 7000);
});
