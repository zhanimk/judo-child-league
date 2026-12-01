import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateBouts, durationLabel } from '../src/features/control/duration-estimate.ts';
test('estimate includes later rounds at their home tatami, respects moves and excludes completed byes', () => {
  const result = estimateBouts([
    { status: 'WAITING', durationSeconds: 180, tatamiId: null, plannedTatamiId: 'A' },
    { status: 'READY', durationSeconds: 120, tatamiId: 'B', plannedTatamiId: 'A' },
    { status: 'ACTIVE', durationSeconds: 180, tatamiId: 'A' },
    { status: 'CONFIRMED', durationSeconds: 180, tatamiId: 'A' },
    { status: 'READY', durationSeconds: 120, tatamiId: null },
  ]);
  assert.deepEqual(result, {
    count: 4,
    totalSeconds: 840,
    parallelSeconds: 480,
    unassignedSeconds: 180,
  });
});
test('empty/completed lists have no allowance and labels round to whole minutes', () => {
  assert.equal(estimateBouts([]).totalSeconds, 0);
  assert.equal(durationLabel(3601, false), '1 ч 1 мин');
  assert.equal(durationLabel(7200, true), '2 сағ');
  assert.equal(durationLabel(0, true), '0 мин');
});
