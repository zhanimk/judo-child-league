import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateDraw,
  resolveMatches,
  placements,
  resultReviewDependencies,
  reviewedPair,
  reconcileReviewedResults,
  drawProgress,
  type Draw,
} from '../src/draw/index.ts';

function completed(format: string) {
  const draw = generateDraw(
    format,
    Array.from({ length: 16 }, (_, i) => ({ id: `e${i}`, clubId: `c${i}` })),
    37,
  );
  const winners: Record<string, string> = {};
  for (let i = 0; i < 1000; i++) {
    const match = resolveMatches(draw, winners).find((m) => m.ready);
    if (!match) break;
    winners[match.id] = match.whiteEntryId!;
  }
  assert.equal(Object.keys(winners).length, draw.matches.length);
  return {
    draw,
    winners,
    rows: resolveMatches(draw, winners).map((m) => ({
      key: m.id,
      status: 'CONFIRMED',
      whiteEntryId: m.whiteEntryId!,
      blueEntryId: m.blueEntryId!,
      winnerEntryId: m.winnerEntryId!,
    })),
  };
}
for (const format of ['SINGLE_ELIMINATION', 'REPECHAGE', 'ROUND_ROBIN', 'MIXED']) {
  test(`${format}: correction preserves played facts and blocks stale downstream winners until explicit review`, () => {
    const { draw, winners, rows } = completed(format);
    const old = structuredClone(rows);
    const source = rows[0];
    const corrected = { ...winners, [source.key]: source.blueEntryId };
    const affected = resultReviewDependencies(draw, source.key);
    const reviewed: Draw = { ...draw, reviewMatchIds: affected };
    assert.doesNotThrow(() => resolveMatches(reviewed, corrected));
    assert.deepEqual(rows, old);
    assert.deepEqual(draw.reviewMatchIds, undefined);
    const sourcePair = reviewedPair(reviewed, rows, source.key)!;
    assert.equal(sourcePair.whiteEntryId, source.whiteEntryId);
    assert.equal(sourcePair.blueEntryId, source.blueEntryId);
    if (affected.length) {
      assert.equal(placements(reviewed, corrected), null);
      assert.equal(drawProgress(reviewed, corrected).phase, 'ADMIN_REVIEW');
    }
  });
}

test('replay waits for a new outcome; unchanged winner revalidates only exactly matching played pairs', () => {
  const { draw, rows, winners } = completed('REPECHAGE');
  const source = rows[0];
  const affected = resultReviewDependencies(draw, source.key);
  const reviewing: Draw = { ...draw, reviewMatchIds: affected };
  const pending = rows.map((r) =>
    r.key === source.key ? { ...r, status: 'READY', winnerEntryId: null } : r,
  );
  assert.equal(
    placements(
      reviewing,
      Object.fromEntries(Object.entries(winners).filter(([k]) => k !== source.key)),
    ),
    null,
  );
  assert.ok(reconcileReviewedResults(reviewing, pending).reviewMatchIds!.length > 0);
  const restored = reconcileReviewedResults(reviewing, rows);
  assert.deepEqual(restored.reviewMatchIds, []);
  assert.deepEqual(placements(restored, winners), placements(draw, winners));
});

test('changed winner does not automatically certify another pair; iterative explicit corrections restore the complete graph', () => {
  const { draw, rows } = completed('SINGLE_ELIMINATION');
  const source = rows[0];
  source.winnerEntryId = source.blueEntryId;
  let reviewing: Draw = { ...draw, reviewMatchIds: resultReviewDependencies(draw, source.key) };
  reviewing = reconcileReviewedResults(reviewing, rows);
  assert.ok(reviewing.reviewMatchIds!.length);
  for (let i = 0; i < rows.length; i++) {
    const key = reviewing.reviewMatchIds?.find((key) => reviewedPair(reviewing, rows, key)?.ready);
    if (!key) break;
    const row = rows.find((r) => r.key === key)!;
    const pair = reviewedPair(reviewing, rows, key)!;
    row.whiteEntryId = pair.whiteEntryId!;
    row.blueEntryId = pair.blueEntryId!;
    row.winnerEntryId = pair.whiteEntryId!;
    reviewing = reconcileReviewedResults(
      { ...reviewing, reviewMatchIds: reviewing.reviewMatchIds!.filter((id) => id !== key) },
      rows,
    );
  }
  assert.deepEqual(reviewing.reviewMatchIds, []);
  assert.ok(placements(reviewing, Object.fromEntries(rows.map((r) => [r.key, r.winnerEntryId]))));
});
