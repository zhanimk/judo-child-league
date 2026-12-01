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
