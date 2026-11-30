import assert from 'node:assert/strict';
import test from 'node:test';
import { bulkDrawIntent } from '../src/features/draws/bulk-draw.ts';
const preview = { version: 3, status: 'PREVIEW', publicationRevision: 2, publishedAt: null };
test('bulk creation skips prepared and confirmed draws, but uses the current stale version', () => {
  assert.equal(bulkDrawIntent('preview', preview, 4, 1), null);
  assert.equal(bulkDrawIntent('preview', { ...preview, status: 'CONFIRMED' }, 4, 1), null);
  const command = bulkDrawIntent('preview', { ...preview, status: 'STALE' }, 4, 1);
  assert.equal(command?.operation, 'preview');
  assert.equal((command?.payload as { expectedVersion: number }).expectedVersion, 3);
  assert.equal(bulkDrawIntent('preview', null, 0, 1), null);
  assert.equal(bulkDrawIntent('preview', null, 1, 2), null);
});
test('bulk confirmation never awards a singleton and only confirms prepared versions', () => {
  assert.equal(bulkDrawIntent('confirm', preview, 1, 1), null);
  assert.equal(bulkDrawIntent('confirm', { ...preview, status: 'STALE' }, 4, 1), null);
  assert.equal(bulkDrawIntent('confirm', null, 4, 1), null);
  const command = bulkDrawIntent('confirm', preview, 4, 1);
  assert.equal((command?.payload as { version: number }).version, 3);
});
test('bulk publication only makes confirmed hidden draws visible, never toggles publication', () => {
  assert.equal(bulkDrawIntent('publication', preview, 4, 1), null);
  const confirmed = { ...preview, status: 'CONFIRMED' };
  assert.equal(
    bulkDrawIntent('publication', { ...confirmed, publishedAt: '2026-11-30' }, 4, 1),
    null,
  );
  const command = bulkDrawIntent('publication', confirmed, 4, 1);
  assert.equal((command?.payload as { published: boolean }).published, true);
  assert.equal((command?.payload as { expectedRevision: number }).expectedRevision, 2);
});
