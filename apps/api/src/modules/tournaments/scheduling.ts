import { distributeQueuedBouts } from './queue-balancing.js';
import { balanceCategoryLoads } from '@judo/engine/draw';
import type { Prisma } from '@prisma/client';
import type { Principal } from '../auth/auth.types.js';
import { assertActivePrincipal } from '../auth/access-guards.js';
import { requireCompetitionCategories } from './active-categories.js';
/** Caller holds the tournament lock. Rebalance every unstarted physical bout, even in previously pinned categories. */
export async function scheduleCategories(
  tx: Prisma.TransactionClient,
  tournamentId: string,
  user: Principal,
) {
  const t = await tx.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    include: {
      tatamis: { orderBy: { number: 'asc' } },
      categories: {
        orderBy: { name: 'asc' },
        include: {
          _count: { select: { entries: { where: { archivedAt: null } } } },
          draw: { include: { contests: true } },
        },
      },
    },
  });
  for (const mat of [...t.tatamis].sort((a, b) => a.id.localeCompare(b.id)))
    await tx.$queryRaw`SELECT id FROM "Tatami" WHERE id=${mat.id} FOR UPDATE`;
  await assertActivePrincipal(tx, user, { tournamentId });
  const categories = requireCompetitionCategories(t.categories);
  const plan = balanceCategoryLoads(
    categories.map((c) => ({
      id: c.id,
      tatamiId: c.homeTatamiId,
      matches: c.draw!.contests.filter((m) => m.status !== 'CONFIRMED').length,
      durationSeconds: c.durationSeconds,
    })),
    t.tatamis.map((m) => m.id),
  );
  const pinned: { categoryId: string; tatamiId: string }[] = [];
  const queued: string[] = [];
  for (const c of categories) {
    const tatamiId = plan.assignments.find((a) => a.categoryId === c.id)!.tatamiId;
    if (!c.homeTatamiId) {
      await tx.category.update({ where: { id: c.id }, data: { homeTatamiId: tatamiId } });
      pinned.push({ categoryId: c.id, tatamiId });
    }
  }
  const homes = new Map(plan.assignments.map((a) => [a.categoryId, a.tatamiId]));
  const physical = await distributeQueuedBouts(
    tx,
    categories.map((c) => ({ ...c, homeTatamiId: c.homeTatamiId ?? homes.get(c.id)! })),
    t.tatamis.map((m) => m.id),
  );
  queued.push(...physical.moves.map((m) => m.contestId));
  if (pinned.length || queued.length)
    await tx.auditEvent.create({
      data: {
        actorId: user.id,
        tournamentId,
        entityId: tournamentId,
        action: 'CATEGORIES_SCHEDULED',
        payload: { pinned, queued, loads: physical.loads, moves: physical.moves },
      },
    });
  return { ...plan, loads: physical.loads, queued: queued.length };
}
