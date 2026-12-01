import assert from 'node:assert/strict';
import test from 'node:test';
import { applyCommand, createMatch, type Rules } from '@judo/engine/match';
import { mergeCommandResponse, isMatchState } from '../src/features/live/command-response.ts';
import type { View } from '../src/features/live/live-board';

const rules: Rules = {
  durationMs: 60000,
  shidoLimit: 3,
  wazaForIppon: 2,
  enabledScores: ['YUKO', 'WAZA_ARI', 'IPPON'],
  holdThresholds: [{ ms: 20000, score: 'IPPON' }],
};
test('administrative walkover and withdrawal snapshots remain readable for recovery without accepting provisional invented outcomes', () => {
  for (const reason of ['WALKOVER', 'WITHDRAWAL']) {
    const state = {
      ...createMatch(rules),
      status: 'CONFIRMED',
      outcome: { winner: 'WHITE', reason },
    };
    assert.equal(isMatchState(state), true);
    assert.equal(isMatchState({ ...state, status: 'PROVISIONAL' }), false);
    assert.equal(isMatchState({ ...state, hold: { side: 'WHITE', elapsedMs: 10 } }), false);
  }
  assert.equal(
    isMatchState({
      ...createMatch(rules),
      status: 'CONFIRMED',
      outcome: { winner: 'WHITE', reason: 'NO_CONTEST' },
    }),
    false,
  );
});
function fixture(): View {
  return {
    tournamentId: 't',
    tournamentName: 'Tournament',
    tournamentStatus: 'RUNNING',
    number: 1,
    currentMatch: {
      id: 'match',
      key: '1',
      category: 'Category',
      revision: 10,
      state: createMatch(rules),
      white: { id: 'white', firstName: 'White', lastName: 'Athlete', club: 'Club' },
      blue: { id: 'blue', firstName: 'Blue', lastName: 'Athlete', club: 'Club' },
    },
    lastResult: null,
  };
}

test('a replayed old confirmation cannot hide a match reopened at a higher revision', () => {
  const view = fixture();
  const result = { revision: 9, status: 'CONFIRMED', state: createMatch(rules) };
  assert.equal(mergeCommandResponse(view, 'match', result), view);
  assert.equal(mergeCommandResponse(view, 'another-match', { ...result, revision: 11 }), view);
});

test('a current command receipt updates scores and a current confirmation clears the match', () => {
  const view = fixture();
  const state = { ...view.currentMatch!.state, elapsedMs: 25000 };
  const updated = mergeCommandResponse(view, 'match', { revision: 11, status: 'ACTIVE', state })!;
  assert.equal(updated.currentMatch!.revision, 11);
  assert.equal(updated.currentMatch!.state.elapsedMs, 25000);
  assert.equal(view.currentMatch!.revision, 10);
  const confirmed = mergeCommandResponse(updated, 'match', {
    revision: 12,
    status: 'CONFIRMED',
    state,
  })!;
  assert.equal(confirmed.currentMatch, null);
});

test('a replayed receipt cannot rewind clock ticks that advanced state at the same contest revision', () => {
  const view = fixture();
  const start = applyCommand(view.currentMatch!.state, {
    id: 'start',
    expectedVersion: 0,
    type: 'START',
  });
  const advanced = applyCommand(start, {
    id: 'tick',
    expectedVersion: start.version,
    type: 'ADVANCE',
    ms: 25000,
  });
  view.currentMatch!.state = advanced;
  const receipt = { revision: view.currentMatch!.revision, status: 'ACTIVE', state: start };
  assert.equal(mergeCommandResponse(view, 'match', receipt), view);
  assert.equal(view.currentMatch!.state.elapsedMs, 25000);
  const newer = applyCommand(advanced, {
    id: 'stop',
    expectedVersion: advanced.version,
    type: 'STOP',
  });
  assert.equal(
    mergeCommandResponse(view, 'match', { ...receipt, state: newer })?.currentMatch?.state.status,
    'PAUSED',
  );
});

function queuedPair() {
  const match = fixture().currentMatch!;
  return {
    id: match.id,
    key: match.key,
    category: match.category,
    revision: 10,
    white: match.white,
    blue: match.blue,
  };
}

test('the first validated START response opens its queued pair immediately without a follow-up snapshot', () => {
  const view = fixture();
  view.currentMatch = null;
  const state = applyCommand(createMatch(rules), {
    type: 'START',
    id: 'start',
    expectedVersion: 0,
  });
  const result = { revision: 11, status: 'ACTIVE', state };
  const next = mergeCommandResponse(view, 'match', result, queuedPair())!;
  assert.equal(next.currentMatch?.state.status, 'RUNNING');
  assert.equal(next.currentMatch?.white.id, 'white');
  assert.equal(next.currentMatch?.blue.id, 'blue');
  assert.equal(next.currentMatch?.revision, 11);
  assert.equal(view.currentMatch, null);
});

test('queued START receipts cannot resurrect completed bouts, replace another bout or invent missing identities', () => {
  const empty = fixture();
  empty.currentMatch = null;
  const state = applyCommand(createMatch(rules), {
    type: 'START',
    id: 'start',
    expectedVersion: 0,
  });
  const result = { revision: 11, status: 'ACTIVE', state };
  assert.equal(
    mergeCommandResponse({ ...empty, tournamentStatus: 'FINISHED' }, 'match', result, queuedPair())
      ?.currentMatch,
    null,
  );
  const completed = { ...empty, lastResult: { id: 'match', key: '1', resultReason: 'IPPON' } };
  assert.equal(mergeCommandResponse(completed, 'match', result, queuedPair()), completed);
  assert.equal(
    mergeCommandResponse(empty, 'match', { ...result, revision: 10 }, queuedPair()),
    empty,
  );
  assert.equal(mergeCommandResponse(empty, 'different', result, queuedPair()), empty);
  assert.equal(
    mergeCommandResponse(empty, 'match', result, { ...queuedPair(), white: null }),
    empty,
  );
  const other = fixture();
  other.currentMatch!.id = 'other';
  assert.equal(mergeCommandResponse(other, 'match', result, queuedPair()), other);
});

test('START and STOP receipts update a running board without waiting for the polling cycle', () => {
  const view = fixture();
  const running = applyCommand(createMatch(rules), {
    type: 'START',
    id: 'start',
    expectedVersion: 0,
  });
  const started = mergeCommandResponse(view, 'match', {
    revision: 11,
    status: 'ACTIVE',
    state: running,
  })!;
  assert.equal(started.currentMatch?.state.status, 'RUNNING');
  const paused = applyCommand(running, {
    type: 'STOP',
    id: 'stop',
    expectedVersion: running.version,
  });
  const stopped = mergeCommandResponse(started, 'match', {
    revision: 12,
    status: 'ACTIVE',
    state: paused,
  })!;
  assert.equal(stopped.currentMatch?.state.status, 'PAUSED');
  assert.equal(
    mergeCommandResponse(stopped, 'match', { revision: 11, status: 'ACTIVE', state: running }),
    stopped,
  );
});

test('running receipts replace old tick-age metadata instead of carrying it into a newly paused timer', () => {
  const view = fixture();
  view.currentMatch!.clockProjectionMs = 900;
  const state = { ...view.currentMatch!.state, status: 'PAUSED' as const };
  const next = mergeCommandResponse(view, 'match', {
    revision: 11,
    status: 'ACTIVE',
    state,
    clockProjectionMs: 0,
  })!;
  assert.equal(next.currentMatch?.clockProjectionMs, 0);
  const legacy = mergeCommandResponse(next, 'match', { revision: 12, status: 'ACTIVE', state })!;
  assert.equal(legacy.currentMatch?.clockProjectionMs, undefined);
});
