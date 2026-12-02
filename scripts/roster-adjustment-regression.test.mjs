import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { generateDraw, lateEntryCandidates, resolveMatches } from '@judo/engine/draw';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
const dist = process.env.JUDO_TEST_API_DIST ?? 'apps/api/dist';
const { safeLateCandidate } = await import(
  pathToFileURL(resolve(dist, 'modules/roster/adjustment-plan.js')).href
);
const { AdjustmentCommitDto } = await import(
  pathToFileURL(resolve(dist, 'modules/roster/adjustment.dto.js')).href
);
const before = generateDraw(
  'REPECHAGE',
  Array.from({ length: 7 }, (_, i) => ({ id: `e${i}`, clubId: `c${i}` })),
  1,
  'KNOCKOUT_FROM_FIVE',
);
const next = lateEntryCandidates(before, { id: 'late', clubId: 'late' })[0];
const rows = resolveMatches(before, {}).map((m) => ({
  id: m.id,
  key: m.id,
  round: m.round,
  status: m.ready ? 'READY' : 'WAITING',
  state: null,
  whiteEntryId: m.whiteEntryId ?? null,
  blueEntryId: m.blueEntryId ?? null,
  winnerEntryId: null,
  endedAt: null,
  confirmedAt: null,
  offlineSessionId: null,
  offlineActorId: null,
  offlineControlGeneration: null,
}));
test('late admission allows an untouched BYE branch and protects a played dependency', () => {
  assert.equal(safeLateCandidate(before, next, rows, new Set()), true);
  const changed = rows.find((row) => {
    const m = resolveMatches(next, {}).find((m) => m.id === row.key);
    return (
      row.whiteEntryId !== (m.whiteEntryId ?? null) || row.blueEntryId !== (m.blueEntryId ?? null)
    );
  });
  assert.ok(changed);
  for (const metadata of [
    { status: 'ACTIVE', state: { status: 'RUNNING' } },
    { offlineSessionId: 'lease' },
    { status: 'CONFIRMED', winnerEntryId: changed.whiteEntryId ?? changed.blueEntryId },
  ]) {
    const protectedRows = rows.map((r) => (r.id === changed.id ? { ...r, ...metadata } : r));
    assert.equal(safeLateCandidate(before, next, protectedRows, new Set()), false);
  }
  assert.equal(
    safeLateCandidate(before, next, rows, new Set([changed.id])),
    false,
    'replayed history is protected even after clearing state',
  );
});
test('an unrelated played first-round bout does not stop safe late admission', () => {
  const row = rows.find((r) => r.round === 1 && r.whiteEntryId && r.blueEntryId);
  assert.ok(row);
  const played = rows.map((r) =>
    r.id === row.id ? { ...r, status: 'CONFIRMED', winnerEntryId: r.whiteEntryId } : r,
  );
  assert.equal(safeLateCandidate(before, next, played, new Set([row.id])), true);
});
test('adjustment DTO requires an explicit category, version, preview token and command ID; empty comment allowed', async () => {
  const value = {
    action: 'TRANSFER',
    entryId: randomUUID(),
    proposedEntryId: randomUUID(),
    categoryId: randomUUID(),
    clubId: randomUUID(),
    firstName: 'Test',
    lastName: 'Fixture',
    birthYear: 2012,
    gender: 'MALE',
    reason: '',
    id: randomUUID(),
    expectedRevision: 0,
    impactToken: 'a'.repeat(64),
  };
  assert.equal((await validate(plainToInstance(AdjustmentCommitDto, value))).length, 0);
  for (const key of ['categoryId', 'id', 'impactToken', 'expectedRevision']) {
    const bad = { ...value };
    delete bad[key];
    assert.ok((await validate(plainToInstance(AdjustmentCommitDto, bad))).length > 0);
  }
  assert.ok(
    (await validate(plainToInstance(AdjustmentCommitDto, { ...value, action: 'IDENTITY' })))
      .length > 0,
  );
});
