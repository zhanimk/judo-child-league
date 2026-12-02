import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateDraw, lateEntryCandidates, resolveMatches } from '../src/draw/index.ts';
const entrants = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i}`, clubId: `c${i % 3}` }));
test('late insertion preserves positions and adds exactly one real first-round contest at a BYE', () => {
  for (const n of [5, 6, 7, 9, 15, 20, 30]) {
    const draw = generateDraw('REPECHAGE', entrants(n), 12, 'KNOCKOUT_FROM_FIVE');
    const original = structuredClone(draw);
    const candidates = lateEntryCandidates(draw, { id: 'late', clubId: 'new' });
    assert.ok(candidates.length > 0);
    for (const next of candidates) {
      assert.equal(next.positions.filter(Boolean).length, n + 1);
      assert.ok(draw.positions.every((e, i) => !e || next.positions[i]?.id === e.id));
      const first = resolveMatches(next, {}).find(
        (m) => m.round === 1 && (m.whiteEntryId === 'late' || m.blueEntryId === 'late'),
      );
      assert.ok(first?.ready);
      assert.equal(next.positions.filter((e) => e?.id === 'late').length, 1);
      assert.ok(next.matches.length > draw.matches.length);
    }
    assert.deepEqual(draw, original);
  }
});
test('full brackets, round robin, mixed and duplicate entry IDs have no late slot', () => {
  for (const n of [8, 16, 32, 64, 128])
    assert.deepEqual(
      lateEntryCandidates(generateDraw('REPECHAGE', entrants(n), 12, 'KNOCKOUT_FROM_FIVE'), {
        id: 'late',
        clubId: 'new',
      }),
      [],
    );
  const rr = generateDraw('ROUND_ROBIN', entrants(4), 12, 'KNOCKOUT_FROM_FIVE');
  assert.deepEqual(lateEntryCandidates(rr, { id: 'late', clubId: 'new' }), []);
  const draw = generateDraw('REPECHAGE', entrants(7), 12, 'KNOCKOUT_FROM_FIVE');
  assert.deepEqual(lateEntryCandidates(draw, entrants(1)[0]), []);
});
