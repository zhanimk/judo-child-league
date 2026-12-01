import type { Prisma } from '@prisma/client';
import { drawProgress, fillIdleTatamis, type Draw } from '@judo/engine/draw';
import { confirmedDrawWinners, unstartedContest } from '../draws/draw-propagation.js';
import { hasOfflineOwnership } from '../matches/offline-ownership.js';
import { enqueueLive } from '../matches/live-outbox.js';

/** System consequence of a committed sporting/admin command. Caller holds the
 * tournament and all tatami locks. No active sporting state or receipt is rewritten. */
export async function balanceIdleQueues(
  tx: Prisma.TransactionClient,
  tournamentId: string,
  actorId: string,
  commandId: string,
) {
  const mats = await tx.tatami.findMany({
    where: { tournamentId },
    orderBy: { number: 'asc' },
  });
  if (mats.length < 2) return [];
  const categories = await tx.category.findMany({
    where: { tournamentId },
    include: { draw: { include: { contests: true } } },
  });
  const work: Parameters<typeof fillIdleTatamis>[0][number][] = [];
  for (const c of categories) {
    if (!c.draw) continue;
    const remaining = c.draw.contests.filter((row) => row.status !== 'CONFIRMED');
    const loads = new Map<string, number>();
    for (const row of remaining) {
      const mat = row.tatamiId ?? c.homeTatamiId;
      if (mat) loads.set(mat, (loads.get(mat) ?? 0) + c.durationSeconds);
    }
    const progress =
      c.draw.status === 'CONFIRMED'
        ? drawProgress(c.draw.snapshot as unknown as Draw, confirmedDrawWinners(c.draw.contests))
        : { complete: false, roundBarrier: 0 };
    // A pending manual ranking or missing tie-break circle still belongs to its
    // home mat. It must not be mistaken for an exhausted queue.
    if (!remaining.length && !progress.complete && c.homeTatamiId)
      loads.set(c.homeTatamiId, c.durationSeconds);
    const movable =
      c.draw.status === 'CONFIRMED' &&
      !!c.homeTatamiId &&
      remaining.length > 0 &&
      remaining.some((row) => row.status === 'READY' && row.whiteEntryId && row.blueEntryId) &&
      remaining.every(
        (row) => unstartedContest(row) && (!row.tatamiId || row.tatamiId === c.homeTatamiId),
      ) &&
      !c.draw.contests.some(hasOfflineOwnership) &&
      progress.roundBarrier === null;
    for (const [tatamiId, seconds] of loads)
      work.push({ id: movable ? c.id : `${c.id}:${tatamiId}`, tatamiId, seconds, movable });
  }
  const moves = fillIdleTatamis(
    work,
    mats.map((mat) => mat.id),
  );
  for (const move of moves) {
    const category = categories.find((c) => c.id === move.categoryId)!;
    const last = await tx.contest.aggregate({
      where: { tatamiId: move.tatamiId },
      _max: { queueOrder: true },
    });
    let order = last._max.queueOrder ?? 0;
    const remaining = category
      .draw!.contests.filter((row) => row.status !== 'CONFIRMED')
      .sort((a, b) => a.round - b.round || a.key.localeCompare(b.key, 'en', { numeric: true }));
    for (const row of remaining)
      await tx.contest.update({
        where: { id: row.id },
        data: {
          tatamiId: move.tatamiId,
          queueOrder: ++order,
          revision: { increment: 1 },
        },
      });
    await tx.category.update({
      where: { id: move.categoryId },
      data: { homeTatamiId: move.tatamiId },
    });
  }
  if (moves.length) {
    await tx.tournament.update({
      where: { id: tournamentId },
      data: { administrationRevision: { increment: 1 } },
    });
    await tx.auditEvent.create({
      data: {
        actorId,
        tournamentId,
        entityId: tournamentId,
        action: 'QUEUE_AUTO_BALANCED',
        payload: { commandId, moves },
      },
    });
    await enqueueLive(tx, { tournamentId, kind: 'queue' });
  }
  return moves;
}
