import { isDeepStrictEqual } from 'node:util';
import type { Contest } from '@prisma/client';
import { resolveMatches, type Draw } from '@judo/engine/draw';
import { unstartedContest, confirmedDrawWinners } from '../draws/draw-propagation.js';

/** A replay with a cleared state still has played history. */
export function untouched(row: Contest, historicalIds: ReadonlySet<string>) {
  return unstartedContest(row) && !historicalIds.has(row.id);
}
export function safeLateCandidate(
  before: Draw,
  next: Draw,
  rows: Contest[],
  historicalIds: ReadonlySet<string>,
) {
  let resolved: Map<string, ReturnType<typeof resolveMatches>[number]>;
  try {
    resolved = new Map(resolveMatches(next, confirmedDrawWinners(rows)).map((m) => [m.id, m]));
  } catch {
    return false;
  }
  return rows.every((row) => {
    if (untouched(row, historicalIds)) return true;
    const old = before.matches.find((m) => m.id === row.key);
    const match = next.matches.find((m) => m.id === row.key);
    const pair = resolved.get(row.key);
    return (
      isDeepStrictEqual(old, match) &&
      pair &&
      (pair.whiteEntryId ?? null) === row.whiteEntryId &&
      (pair.blueEntryId ?? null) === row.blueEntryId
    );
  });
}
