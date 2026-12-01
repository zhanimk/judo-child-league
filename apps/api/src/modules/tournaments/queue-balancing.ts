import type { Prisma } from '@prisma/client';
import { balanceScheduledBouts, drawProgress, type Draw } from '@judo/engine/draw';
import { confirmedDrawWinners, unstartedContest } from '../draws/draw-propagation.js';
import { hasOfflineOwnership } from '../matches/offline-ownership.js';
import { enqueueLive } from '../matches/live-outbox.js';

type QueueCategory = Prisma.CategoryGetPayload<{
  include: { draw: { include: { contests: true } } };
}>;

/** Caller holds the tournament and all tatami locks. Only assignments change;
 * pair identities, sporting states, results and rest timestamps are preserved. */
export async function distributeQueuedBouts(
  tx: Prisma.TransactionClient,
  categories: readonly QueueCategory[],
  tatamiIds: readonly string[],
) {
  const bouts: Parameters<typeof balanceScheduledBouts>[0][number][] = [];
  for (const category of categories) {
    if (!category.draw || !category.draw.contests.length) continue;
    const protectedCategory =
      category.draw.status !== 'CONFIRMED' ||
      category.draw.contests.some(hasOfflineOwnership) ||
      drawProgress(
        category.draw.snapshot as unknown as Draw,
        confirmedDrawWinners(category.draw.contests),
      ).roundBarrier !== null;
    for (const row of category.draw.contests) {
      if (row.status === 'CONFIRMED') continue;
      const tatamiId = row.tatamiId ?? category.homeTatamiId;
      if (!tatamiId && protectedCategory) continue;
      bouts.push({
        ...category,
        ...row,
        categoryId: category.id,
        tatamiId,
        fixed: protectedCategory || row.replayPriority || !unstartedContest(row),
      });
    }
  }
  const plan = balanceScheduledBouts(bouts, tatamiIds);
  const rows = new Map(
    categories.flatMap((category) => category.draw?.contests ?? []).map((row) => [row.id, row]),
  );
  const movableIds = new Set(bouts.filter((bout) => !bout.fixed).map((bout) => bout.id));
  const moves = plan.assignments
    .filter((a) => {
      const row = rows.get(a.contestId)!;
      return (
        movableIds.has(a.contestId) && (row.tatamiId !== a.tatamiId || row.queueOrder === null)
      );
    })
    .map((a) => {
      const before = rows.get(a.contestId)!;
      return {
        ...a,
        fromTatamiId: before.tatamiId,
        previousRevision: before.revision,
        previousQueueOrder: before.queueOrder,
      };
    });
  const orders = new Map<string, number>();
  for (const tatamiId of new Set(moves.map((m) => m.tatamiId))) {
    const last = await tx.contest.aggregate({ where: { tatamiId }, _max: { queueOrder: true } });
    orders.set(tatamiId, last._max.queueOrder ?? 0);
  }
  for (const move of moves) {
    const order = orders.get(move.tatamiId)! + 1;
    orders.set(move.tatamiId, order);
    await tx.contest.update({
      where: { id: move.contestId },
      data: { tatamiId: move.tatamiId, queueOrder: order, revision: { increment: 1 } },
    });
  }
  return { ...plan, moves };
}

/** Automatic consequence of the original idempotent result command. */
export async function balanceIdleQueues(
  tx: Prisma.TransactionClient,
  tournamentId: string,
  actorId: string,
  commandId: string,
) {
  const mats = await tx.tatami.findMany({ where: { tournamentId }, orderBy: { number: 'asc' } });
  if (mats.length < 2) return [];
  const categories = await tx.category.findMany({
    where: { tournamentId },
    include: { draw: { include: { contests: true } } },
  });
  const plan = await distributeQueuedBouts(
    tx,
    categories,
    mats.map((m) => m.id),
  );
  if (plan.moves.length) {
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
        payload: { commandId, moves: plan.moves, loads: plan.loads },
      },
    });
    await enqueueLive(tx, { tournamentId, kind: 'queue' });
  }
  return plan.moves;
}
