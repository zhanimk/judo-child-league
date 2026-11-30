import type { DrawIntent } from './pending-draw';
export type BulkDrawOperation = 'preview' | 'confirm' | 'publication';
export type BulkDrawState = {
  version: number;
  status: string;
  publishedAt: string | null;
  publicationRevision: number;
};
/** Choose from a fresh server snapshot; never redraw a prepared or confirmed bracket. */
export function bulkDrawIntent(
  operation: BulkDrawOperation,
  draw: BulkDrawState | null,
  activeCount: number,
  minimum: number,
): DrawIntent | null {
  if (activeCount < minimum) return null;
  if (operation === 'preview') {
    if (draw && draw.status !== 'STALE') return null;
    return { operation, payload: { id: crypto.randomUUID(), expectedVersion: draw?.version ?? 0 } };
  }
  if (operation === 'confirm') {
    // A single-entry award requires its own explicit administrative confirmation.
    if (activeCount === 1 || draw?.status !== 'PREVIEW') return null;
    return { operation, payload: { id: crypto.randomUUID(), version: draw.version } };
  }
  if (draw?.status !== 'CONFIRMED' || draw.publishedAt) return null;
  return {
    operation,
    payload: {
      id: crypto.randomUUID(),
      expectedRevision: draw.publicationRevision,
      published: true,
    },
  };
}
