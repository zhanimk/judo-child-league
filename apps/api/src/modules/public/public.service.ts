import { informationState } from '../tournaments/tournament-information.js';
import { MatchesService } from '../matches/matches.service.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service.js';
import { tatamiQueue } from '../tatamis/queue.js';
import { Prisma } from '@prisma/client';

function publicState(state: Prisma.JsonValue | null) {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) return state;
  return { ...structuredClone(state), receipts: {} };
}
@Injectable()
export class PublicService {
  constructor(
    private readonly db: DatabaseService,
    private readonly matches: MatchesService,
  ) {}
  async information(id: string) {
    const t = await this.db.tournament.findFirst({
      where: { id, publishedAt: { not: null } },
      select: { publicInformation: true },
    });
    if (!t) throw new NotFoundException('PUBLIC_TOURNAMENT_NOT_FOUND');
    return { information: informationState(t.publicInformation).published };
  }
  async list() {
    const rows = await this.db.tournament.findMany({
      where: { publishedAt: { not: null } },
      orderBy: { startDate: 'desc' },
      select: {
        id: true,
        name: true,
        city: true,
        venue: true,
        startDate: true,
        endDate: true,
        tatamiCount: true,
        publicInformation: true,
        _count: { select: { categories: true } },
      },
    });
    return rows.map(({ publicInformation, ...row }) => ({
      ...row,
      logoData: informationState(publicInformation).published?.logoData ?? '',
    }));
  }
  async get(id: string) {
    // Publication authorization, draw results, scoreboards and queues share one
    // MVCC snapshot. This read does not lock live rows or delay clock commands.
    return this.db.$transaction(
      async (tx) => {
        const t = await tx.tournament.findFirst({
          where: { id, publishedAt: { not: null } },
          select: {
            id: true,
            name: true,
            city: true,
            venue: true,
            startDate: true,
            endDate: true,
            publishedAt: true,
            publicInformation: true,
            tatamis: {
              orderBy: { number: 'asc' },
              select: { id: true, number: true, status: true },
            },
            categories: {
              orderBy: { name: 'asc' },
              select: {
                id: true,
                name: true,
                format: true,
                entries: {
                  where: { OR: [{ archivedAt: null }, { transferredToEntryId: { not: null } }] },
                  orderBy: { lastName: 'asc' },
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    club: true,
                    archivedAt: true,
                  },
                },
                draw: {
                  select: {
                    id: true,
                    status: true,
                    version: true,
                    publishedAt: true,
                    snapshot: true,
                    contests: {
                      orderBy: [{ round: 'asc' }, { key: 'asc' }],
                      select: {
                        id: true,
                        key: true,
                        status: true,
                        tatamiId: true,
                        whiteEntryId: true,
                        blueEntryId: true,
                        winnerEntryId: true,
                        resultReason: true,
                        confirmedAt: true,
                        state: true,
                      },
                    },
                  },
                },
              },
            },
          },
        });
        if (!t) throw new NotFoundException('PUBLIC_TOURNAMENT_NOT_FOUND');
        const { publicInformation, ...summary } = t;
        return {
          ...summary,
          logoData: informationState(publicInformation).published?.logoData ?? '',
          categories: t.categories.map((c) => ({
            ...c,
            draw:
              c.draw?.status === 'CONFIRMED' && c.draw.publishedAt
                ? {
                    ...c.draw,
                    contests: c.draw.contests.map((contest) => ({
                      ...contest,
                      ...((
                        c.draw!.snapshot as unknown as import('@judo/engine/draw').Draw
                      ).reviewMatchIds?.includes(contest.key)
                        ? { reviewRequired: true }
                        : {}),
                      state: publicState(contest.state),
                    })),
                  }
                : null,
          })),
          tatamis: await Promise.all(
            t.tatamis.map(async (m) => ({
              ...m,
              currentMatch: (await this.matches.view(m.id, tx)).currentMatch,
              queue: await tatamiQueue(tx, m.id),
            })),
          ),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
