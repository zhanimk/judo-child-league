import { correctResult } from './result-correction.js';
import { balanceIdleQueues } from '../tournaments/queue-balancing.js';
import { enqueueLive } from '../matches/live-outbox.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Prisma, type Contest } from '@prisma/client';
import {
  dependentMatches,
  resultReviewDependencies,
  reviewedPair,
  type Draw,
} from '@judo/engine/draw';
import {
  applyCommand,
  correctStoppedClock,
  createMatch,
  type MatchState,
} from '@judo/engine/match';
import { DatabaseService } from '../../database/database.service.js';
import { AuthService } from '../auth/auth.service.js';
import type { Principal } from '../auth/auth.types.js';
import { assertActivePrincipal } from '../auth/access-guards.js';
import { MatchesService } from '../matches/matches.service.js';
import { LiveService } from '../matches/live.service.js';
import { readyQueue, tatamiQueue, unfinishedRound } from '../tatamis/queue.js';
import { ControlCommandDto } from './control.dto.js';
import { assertUnusedCommandIds } from '../matches/command-ids.js';
import {
  lockContestAthletes,
  requireAvailableAthletes,
  attemptRestUntil,
} from '../matches/athlete-guards.js';
import { matchRules, profile } from '../rules/profile.js';
import { propagateDraw, tournamentComplete } from '../draws/draw-propagation.js';
import { hasOfflineOwnership } from '../matches/offline-ownership.js';
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
function previewState(row: Contest) {
  const state = row.state as unknown as MatchState | null;
  return state ? { ...structuredClone(state), receipts: {} } : null;
}
function plan(draw: Draw, row: Contest, all: Contest[]) {
  const ids = dependentMatches(draw, row.key);
  const dependent = all
    .filter((c) => ids.includes(c.key))
    .sort((a, b) => a.key.localeCompare(b.key));
  const signature = [row, ...dependent].map((c) => [
    c.id,
    c.revision,
    c.status,
    c.tatamiId,
    c.queueOrder,
    c.winnerEntryId,
    c.whiteEntryId,
    c.blueEntryId,
    // Clock ticks can change the sporting state without incrementing the row
    // revision. Review must bind the displayed clock, scores and outcome too.
    previewState(c),
    c.offlineSessionId,
    c.offlineActorId,
    c.offlineControlGeneration,
  ]);
  const resultIds = new Set(resultReviewDependencies(draw, row.key));
  const resultDependent = all.filter((c) => resultIds.has(c.key));
  const current = row.state as unknown as MatchState | null;
  const clockState = previewState(row);
  return {
    resultImpactToken: createHash('sha256')
      .update(
        JSON.stringify({
          draw,
          rows: [row, ...resultDependent].map((c) => [
            c.id,
            c.revision,
            c.status,
            c.tatamiId,
            c.whiteEntryId,
            c.blueEntryId,
            c.winnerEntryId,
            c.offlineSessionId,
            c.offlineActorId,
            c.offlineControlGeneration,
          ]),
        }),
      )
      .digest('hex'),
    resultDependent: resultDependent.map((c) => ({ id: c.id, key: c.key, status: c.status })),
    resultPair: row.status === 'CONFIRMED' ? (reviewedPair(draw, all, row.key) ?? null) : null,
    revision: row.revision,
    impactToken: createHash('sha256').update(JSON.stringify(signature)).digest('hex'),
    dependent: dependent.map((c) => ({
      id: c.id,
      key: c.key,
      status: c.status,
      tatamiId: c.tatamiId,
    })),
    blocked: dependent.some((c) => c.status === 'ACTIVE' || c.status === 'CONFIRMED'),
    stoppedClock: current
      ? {
          phase: current.phase,
          elapsedMs: current.phase === 'REGULAR' ? current.elapsedMs : current.goldenMs,
          durationMs: current.rules.durationMs,
          status: current.status,
          hasHold: !!current.hold,
        }
      : null,
    clockState,
  };
}
@Injectable()
export class ControlService {
  constructor(
    private readonly db: DatabaseService,
    private readonly auth: AuthService,
    private readonly matches: MatchesService,
    private readonly live: LiveService,
  ) {}
  async announcer(id: string, user: Principal) {
    await this.auth.owner(user, id);
    return this.db.$transaction(
      async (tx) => {
        const tournament = await tx.tournament.findUniqueOrThrow({
          where: { id },
          include: {
            tatamis: { orderBy: { number: 'asc' } },
            categories: {
              include: { entries: true, draw: { select: { id: true, snapshot: true } } },
            },
          },
        });
        const entries = tournament.categories.flatMap((category) => category.entries);
        const draws = await tx.drawRecord.findMany({
          where: { category: { tournamentId: id } },
          include: { contests: true },
        });
        const number = (contestId: string) => {
          const draw = draws.find((draw) => draw.contests.some((row) => row.id === contestId));
          const key = draw?.contests.find((row) => row.id === contestId)?.key;
          const index = draw
            ? (draw.snapshot as unknown as Draw).matches.findIndex((match) => match.id === key)
            : -1;
          return index < 0 ? null : index + 1;
        };
        return {
          id,
          name: tournament.name,
          status: tournament.status,
          capturedAt: new Date().toISOString(),
          tatamis: await Promise.all(
            tournament.tatamis.map(async (mat) => {
              const live = await this.matches.view(mat.id, tx);
              const queue = (await tatamiQueue(tx, mat.id)).slice(0, 2);
              return {
                id: mat.id,
                number: mat.number,
                current: live.currentMatch
                  ? {
                      id: live.currentMatch.id,
                      number: number(live.currentMatch.id),
                      category: live.currentMatch.category,
                      white: live.currentMatch.white,
                      blue: live.currentMatch.blue,
                      offlineActive: live.currentMatch.offlineActive,
                    }
                  : null,
                next: await Promise.all(
                  queue.map(async (bout) => {
                    const ids = [bout.white?.id, bout.blue?.id].filter(
                      (value): value is string => !!value,
                    );
                    const athleteIds = entries
                      .filter((entry) => ids.includes(entry.id))
                      .map((entry) => entry.athleteId);
                    const aliases = await tx.entry.findMany({
                      where: { athleteId: { in: athleteIds } },
                      select: { id: true },
                    });
                    const aliasIds = aliases.map((entry) => entry.id);
                    const recent = await tx.contest.findMany({
                      where: {
                        status: 'CONFIRMED',
                        OR: [{ whiteEntryId: { in: aliasIds } }, { blueEntryId: { in: aliasIds } }],
                        AND: [
                          {
                            OR: [
                              { resultReason: null },
                              { resultReason: { notIn: ['WALKOVER', 'NO_CONTEST'] } },
                            ],
                          },
                          {
                            OR: [
                              {
                                endedAt: {
                                  gt: new Date(
                                    Date.now() - profile(tournament.rulesSnapshot).restMs,
                                  ),
                                },
                              },
                              {
                                endedAt: null,
                                confirmedAt: {
                                  gt: new Date(
                                    Date.now() - profile(tournament.rulesSnapshot).restMs,
                                  ),
                                },
                              },
                            ],
                          },
                        ],
                      },
                      select: { endedAt: true, confirmedAt: true },
                    });
                    const archivedRestUntil = await attemptRestUntil(
                      tx,
                      aliasIds,
                      profile(tournament.rulesSnapshot).restMs,
                    );
                    const restUntil = Math.max(
                      archivedRestUntil,
                      Math.max(
                        0,
                        ...recent.map((row) => (row.endedAt ?? row.confirmedAt)?.getTime() ?? 0),
                      ) + (recent.length ? profile(tournament.rulesSnapshot).restMs : 0),
                    );
                    const busy = await tx.contest.findFirst({
                      where: {
                        status: 'ACTIVE',
                        OR: [{ whiteEntryId: { in: aliasIds } }, { blueEntryId: { in: aliasIds } }],
                      },
                      select: { id: true },
                    });
                    const person = (entryId?: string) => {
                      const entry = entries.find((entry) => entry.id === entryId);
                      return entry
                        ? { firstName: entry.firstName, lastName: entry.lastName, club: entry.club }
                        : null;
                    };
                    return {
                      id: bout.id,
                      number: number(bout.id),
                      category: bout.category,
                      blockedByRound: bout.blockedByRound,
                      offlineActive: draws.some((draw) =>
                        draw.contests.some((row) => row.id === bout.id && hasOfflineOwnership(row)),
                      ),
                      athleteBusy: !!busy,
                      restUntil: restUntil || null,
                      white: person(bout.white?.id),
                      blue: person(bout.blue?.id),
                    };
                  }),
                ),
              };
            }),
          ),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  async dashboard(id: string, user: Principal) {
    await this.auth.owner(user, id);
    const t = await this.db.tournament.findUniqueOrThrow({
      where: { id },
      include: {
        tatamis: { orderBy: { number: 'asc' } },
        categories: { include: { entries: true } },
      },
    });
    const rows = await this.db.contest.findMany({
      where: { draw: { category: { tournamentId: id } } },
      include: {
        draw: { select: { categoryId: true, snapshot: true } },
        attempts: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: [{ queueOrder: 'asc' }, { round: 'asc' }, { key: 'asc' }],
    });
    const entries = t.categories.flatMap((c) => c.entries);
    const contests = rows.map((c) => ({
      id: c.id,
      key: c.key,
      category: t.categories.find((cat) => cat.id === c.draw.categoryId)!.name,
      durationSeconds: t.categories.find((cat) => cat.id === c.draw.categoryId)!.durationSeconds,
      plannedTatamiId:
        c.tatamiId ?? t.categories.find((cat) => cat.id === c.draw.categoryId)!.homeTatamiId,
      status: c.status,
      revision: c.revision,
      tatamiId: c.tatamiId,
      queueOrder: c.queueOrder,
      offlineActive: hasOfflineOwnership(c),
      reviewRequired: (c.draw.snapshot as unknown as Draw).reviewMatchIds?.includes(c.key) ?? false,
      replayPriority: c.replayPriority,
      attempts: c.attempts.map((a) => ({
        id: a.id,
        createdAt: a.createdAt,
        endedAt: a.endedAt,
        confirmedAt: a.confirmedAt,
        state:
          a.state && typeof a.state === 'object' && !Array.isArray(a.state)
            ? { ...a.state, receipts: {} }
            : null,
        winnerEntryId: a.winnerEntryId,
        winner: entries.find((e) => e.id === a.winnerEntryId) ?? null,
        resultReason: a.resultReason,
        whiteEntryId: a.whiteEntryId,
        blueEntryId: a.blueEntryId,
      })),
      white: entries.find((e) => e.id === c.whiteEntryId),
      blue: entries.find((e) => e.id === c.blueEntryId),
      winnerEntryId: c.winnerEntryId,
      winner: entries.find((e) => e.id === c.winnerEntryId) ?? null,
    }));
    return {
      id: t.id,
      name: t.name,
      status: t.status,
      total: rows.length,
      finished: rows.filter((c) => c.status === 'CONFIRMED').length,
      unassigned: rows.filter((c) => c.status === 'READY' && !c.tatamiId).length,
      tatamis: await Promise.all(
        t.tatamis.map(async (m) => ({
          ...m,
          live: await this.matches.view(m.id),
          queue: await tatamiQueue(this.db, m.id),
          remaining: contests.filter((c) => c.plannedTatamiId === m.id && c.status !== 'CONFIRMED')
            .length,
          finished: rows.filter((c) => c.tatamiId === m.id && c.status === 'CONFIRMED').length,
          scheduledSeconds: contests
            .filter((c) => c.plannedTatamiId === m.id && c.status !== 'CONFIRMED')
            .reduce((n, c) => n + c.durationSeconds, 0),
        })),
      ),
      contests,
    };
  }
  async impact(id: string, contestId: string, user: Principal) {
    await this.auth.owner(user, id);
    const row = await this.db.contest.findFirst({
      where: { id: contestId, draw: { category: { tournamentId: id } } },
      include: { draw: true },
    });
    if (!row) throw new NotFoundException('MATCH_NOT_FOUND');
    const all = await this.db.contest.findMany({ where: { drawId: row.drawId } });
    const result = plan(row.draw.snapshot as unknown as Draw, row, all);
    const pair = result.resultPair;
    const entries =
      pair?.whiteEntryId && pair.blueEntryId
        ? await this.db.entry.findMany({
            where: { id: { in: [pair.whiteEntryId, pair.blueEntryId] } },
            select: { id: true, firstName: true, lastName: true },
          })
        : [];
    return {
      ...result,
      resultPair: pair
        ? {
            ...pair,
            white: entries.find((e) => e.id === pair.whiteEntryId) ?? null,
            blue: entries.find((e) => e.id === pair.blueEntryId) ?? null,
          }
        : null,
    };
  }
  async command(id: string, contestId: string, dto: ControlCommandDto, user: Principal) {
    await this.auth.owner(user, id);
    if (dto.reason.trim().length > 0 && dto.reason.trim().length < 3)
      throw new BadRequestException('REASON_REQUIRED');
    if (dto.type !== 'EDIT_TIME' && (dto.phase !== undefined || dto.elapsedMs !== undefined))
      throw new BadRequestException('UNEXPECTED_CLOCK_PAYLOAD');
    if (dto.type === 'EDIT_TIME' && (dto.phase === undefined || dto.elapsedMs === undefined))
      throw new BadRequestException('CLOCK_FIELDS_REQUIRED');
    if (
      ['MANUAL_RESULT', 'CHANGE_WINNER'].includes(dto.type)
        ? !['WHITE', 'BLUE'].includes(dto.winner ?? '')
        : dto.winner !== undefined
    )
      throw new BadRequestException('INVALID_MANUAL_WINNER');
    const result = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Tournament" WHERE id=${id} FOR UPDATE`;
      // Same lock order as sporting commands; lock all mats for atomic cross-mat moves.
      await tx.$queryRaw`SELECT id FROM "Tatami" WHERE "tournamentId"=${id} ORDER BY id FOR UPDATE`;
      await assertActivePrincipal(tx, user, { tournamentId: id });
      await tx.$queryRaw`SELECT id FROM "Contest" WHERE id=${contestId} FOR UPDATE`;
      const row = await tx.contest.findFirst({
        where: { id: contestId, draw: { category: { tournamentId: id } } },
        include: { draw: true },
      });
      if (!row) throw new NotFoundException('MATCH_NOT_FOUND');
      const receipt = await tx.matchEvent.findUnique({ where: { id: dto.id } });
      if (receipt) {
        const saved = receipt.payload as {
          command?: ControlCommandDto;
          response?: Prisma.JsonValue;
        };
        if (
          receipt.contestId !== row.id ||
          receipt.actorId !== user.id ||
          !isDeepStrictEqual(saved.command ?? receipt.payload, json(dto))
        )
          throw new ConflictException('COMMAND_ID_REUSED');
        return saved.response ?? { ok: true };
      }
      if (row.revision !== dto.expectedRevision) throw new ConflictException('VERSION_CONFLICT');
      await assertUnusedCommandIds(tx, [dto.id], row.state as unknown as MatchState | null);
      const all = await tx.contest.findMany({ where: { drawId: row.drawId } });
      const impact = plan(row.draw.snapshot as unknown as Draw, row, all);
      const resultCorrection = ['CHANGE_WINNER', 'REPLAY'].includes(dto.type);
      if ((resultCorrection ? impact.resultImpactToken : impact.impactToken) !== dto.impactToken)
        throw new ConflictException('IMPACT_CHANGED');
      if (resultCorrection) {
        await tx.$queryRaw`SELECT id FROM "Contest" WHERE "drawId"=${row.drawId} ORDER BY id FOR UPDATE`;
        const response = await correctResult(tx, id, user.id, row, all, dto);
        await enqueueLive(tx, { tournamentId: id, kind: 'result' });
        return response;
      }
      const offlineOwned = hasOfflineOwnership(row);
      if (offlineOwned && dto.type !== 'RELEASE_OFFLINE')
        throw new ConflictException('OFFLINE_OWNED');
      const savedDraw = row.draw.snapshot as unknown as Draw;
      if (dto.type === 'REOPEN' && savedDraw.withdrawnEntryIds?.length)
        throw new ConflictException('WITHDRAWAL_REVIEW_REQUIRED');
      const savedMatch = savedDraw.matches.find((m) => m.id === row.key);
      // Pool corrections can invalidate generated tie-break rounds. Knockout medal
      // corrections do not alter group standings and use the normal dependency guard.
      if (
        dto.type === 'REOPEN' &&
        savedDraw.tieRounds?.length &&
        (savedDraw.algorithm === 'custom-round-robin-v1' || savedMatch?.pool)
      )
        throw new ConflictException('TIEBREAK_REVIEW_REQUIRED');
      const before = {
        row,
        dependent: all.filter((c) => impact.dependent.some((d) => d.id === c.id)),
      };
      let data: Prisma.ContestUpdateInput = { revision: { increment: 1 } };
      const current = row.state as unknown as MatchState | null;
      if (dto.type === 'MANUAL_RESULT') {
        const tournament = await tx.tournament.findUniqueOrThrow({ where: { id } });
        if (tournament.status !== 'RUNNING') throw new ConflictException('TOURNAMENT_NOT_STARTED');
        if (
          !row.tatamiId ||
          !row.whiteEntryId ||
          !row.blueEntryId ||
          row.draw.status !== 'CONFIRMED' ||
          !['READY', 'ACTIVE'].includes(row.status)
        )
          throw new ConflictException('MATCH_NOT_READY');
        if (
          savedDraw.withdrawnEntryIds?.some(
            (entryId) => entryId === row.whiteEntryId || entryId === row.blueEntryId,
          )
        )
          throw new ConflictException('ENTRY_WITHDRAWN');
        if (current?.status === 'RUNNING' || current?.hold)
          throw new ConflictException('PAUSE_REQUIRED');
        if (current?.outcome && current.outcome.winner !== dto.winner)
          throw new ConflictException('MANUAL_OUTCOME_CONFLICT');
        const athletes = await lockContestAthletes(tx, row);
        if (row.status === 'READY') {
          const earliest = await unfinishedRound(tx, row.tatamiId);
          if (earliest !== null && row.round > earliest)
            throw new ConflictException('PREVIOUS_ROUND_PENDING');
          if ((await readyQueue(tx, row.tatamiId))[0]?.id !== row.id)
            throw new ConflictException('QUEUE_ORDER');
          if (await tx.contest.count({ where: { tatamiId: row.tatamiId, status: 'ACTIVE' } }))
            throw new ConflictException('MATCH_NOT_READY');
        }
        await requireAvailableAthletes(tx, row, athletes, {
          restMs: row.status === 'READY' ? profile(tournament.rulesSnapshot).restMs : undefined,
        });
        const category = await tx.category.findUniqueOrThrow({
          where: { id: row.draw.categoryId },
        });
        const state =
          current ??
          createMatch(matchRules(tournament.rulesSnapshot, category.id, category.durationSeconds));
        const outcome = state.outcome ?? { winner: dto.winner!, reason: 'MANUAL_DECISION' };
        const confirmedAt = new Date();
        data = {
          ...data,
          state: json({
            ...state,
            version: state.version + 1,
            status: 'CONFIRMED',
            outcome,
            receipts: {},
          }),
          status: 'CONFIRMED',
          winnerEntryId: outcome.winner === 'WHITE' ? row.whiteEntryId : row.blueEntryId,
          resultReason: outcome.reason,
          confirmedAt,
          endedAt: row.endedAt ?? confirmedAt,
          clockAnchorMs: null,
          clockEpoch: null,
        };
      } else if (dto.type === 'EDIT_TIME') {
        if (row.status !== 'ACTIVE' || !current || !row.tatamiId)
          throw new ConflictException('MATCH_NOT_READY');
        const athletes = await lockContestAthletes(tx, row);
        await requireAvailableAthletes(tx, row, athletes);
        let state: MatchState;
        try {
          state = correctStoppedClock(current, { phase: dto.phase!, elapsedMs: dto.elapsedMs! });
        } catch (error) {
          if ((error as Error).message === 'INVALID_TIME')
            throw new BadRequestException('INVALID_TIME');
          throw new ConflictException((error as Error).message);
        }
        state.receipts = {};
        data = {
          ...data,
          state: json(state),
          clockAnchorMs: null,
          clockEpoch: null,
          endedAt: state.outcome ? row.endedAt : null,
        };
      } else if (dto.type === 'RELEASE_OFFLINE') {
        if (!row.offlineSessionId || !current) throw new ConflictException('OFFLINE_NOT_ACTIVE');
        await lockContestAthletes(tx, row, { requirePair: false });
        data = {
          ...data,
          offlineSessionId: null,
          offlineActorId: null,
          offlineControlGeneration: null,
          clockAnchorMs: null,
          clockEpoch: null,
          state: json(
            current.status === 'RUNNING'
              ? {
                  ...applyCommand(current, {
                    id: randomUUID(),
                    expectedVersion: current.version,
                    type: 'RECOVER',
                  }),
                  receipts: {},
                }
              : current,
          ),
        };
      } else if (dto.type === 'MOVE') {
        if (!['READY', 'ACTIVE'].includes(row.status))
          throw new ConflictException('MATCH_NOT_MOVABLE');
        if (current?.status === 'RUNNING') throw new ConflictException('PAUSE_REQUIRED');
        if (current?.hold) throw new ConflictException('RESOLVE_HOLD_FIRST');
        const mat = await tx.tatami.findFirst({
          where: { id: dto.tatamiId ?? '', tournamentId: id },
        });
        if (!mat) throw new BadRequestException('TATAMI_MISMATCH');
        if (
          row.status === 'ACTIVE' &&
          (await tx.contest.findFirst({
            where: { tatamiId: mat.id, status: 'ACTIVE', id: { not: row.id } },
          }))
        )
          throw new ConflictException('TATAMI_BUSY');
        const athletes = await lockContestAthletes(tx, row, {
          requirePair: row.status === 'ACTIVE',
        });
        if (row.status === 'ACTIVE')
          await requireAvailableAthletes(tx, row, athletes, { tatamiId: null });
        const category = await tx.category.findUniqueOrThrow({
          where: { id: row.draw.categoryId },
        });
        if (!category.homeTatamiId)
          await tx.category.update({
            where: { id: category.id },
            data: { homeTatamiId: row.tatamiId ?? mat.id },
          });
        const last = await tx.contest.aggregate({
          where: { tatamiId: mat.id },
          _max: { queueOrder: true },
        });
        data = {
          ...data,
          tatami: { connect: { id: mat.id } },
          queueOrder: (last._max.queueOrder ?? 0) + 1,
        };
      } else if (dto.type === 'REMOVE') {
        if (row.status !== 'READY') throw new ConflictException('RESET_FIRST');
        await lockContestAthletes(tx, row, { requirePair: false });
        data = { ...data, tatami: { disconnect: true }, queueOrder: null };
      } else if (dto.type === 'RESET') {
        if (!['ACTIVE', 'READY'].includes(row.status)) throw new ConflictException('REOPEN_FIRST');
        await lockContestAthletes(tx, row, { requirePair: false });
        const last = row.tatamiId
          ? await tx.contest.aggregate({
              where: { tatamiId: row.tatamiId },
              _max: { queueOrder: true },
            })
          : null;
        data = {
          ...data,
          status: 'READY',
          state: Prisma.DbNull,
          clockAnchorMs: null,
          clockEpoch: null,
          winnerEntryId: null,
          resultReason: null,
          confirmedAt: null,
          endedAt: null,
          queueOrder: row.tatamiId ? (last?._max.queueOrder ?? 0) + 1 : null,
        };
      } else {
        if (row.status !== 'CONFIRMED' || !current || !row.tatamiId)
          throw new ConflictException('RESULT_NOT_CONFIRMED');
        if (impact.blocked) throw new ConflictException('DEPENDENT_CONTESTS_STARTED');
        const athletes = await lockContestAthletes(tx, row);
        const tournament = await tx.tournament.findUniqueOrThrow({ where: { id } });
        await requireAvailableAthletes(tx, row, athletes, {
          restMs: profile(tournament.rulesSnapshot).restMs,
        });
        // Invalidate only unstarted dependencies. Full old states stay in the audit log.
        for (const c of impact.dependent)
          await tx.contest.update({
            where: { id: c.id },
            data: {
              status: 'WAITING',
              whiteEntryId: null,
              blueEntryId: null,
              tatamiId: null,
              queueOrder: null,
              revision: { increment: 1 },
            },
          });
        data = {
          ...data,
          status: 'ACTIVE',
          winnerEntryId: null,
          resultReason: null,
          confirmedAt: null,
          clockAnchorMs: null,
          clockEpoch: null,
          state: json({
            ...current,
            status: 'PROVISIONAL',
            version: current.version + 1,
            receipts: {},
          }),
        };
        await tx.tournament.update({ where: { id }, data: { status: 'RUNNING' } });
      }
      const updated = await tx.contest.update({ where: { id: row.id }, data });
      if (dto.type === 'MANUAL_RESULT') {
        const category = await tx.category.findUniqueOrThrow({
          where: { id: row.draw.categoryId },
        });
        const homeTatamiId = category.homeTatamiId ?? row.tatamiId!;
        if (!category.homeTatamiId)
          await tx.category.update({ where: { id: category.id }, data: { homeTatamiId } });
        await propagateDraw(tx, row.draw, homeTatamiId, user.id, id);
        await balanceIdleQueues(tx, id, user.id, dto.id);
        if (await tournamentComplete(tx, id)) {
          await tx.tournament.update({ where: { id }, data: { status: 'FINISHED' } });
          await tx.auditEvent.create({
            data: {
              actorId: user.id,
              tournamentId: id,
              entityId: id,
              action: 'TOURNAMENT_FINISHED',
              payload: json({ contestId: row.id }),
            },
          });
        }
      }
      const invalidateControl =
        dto.type === 'MANUAL_RESULT' ||
        dto.type === 'EDIT_TIME' ||
        dto.type === 'RESET' ||
        dto.type === 'REOPEN' ||
        dto.type === 'RELEASE_OFFLINE' ||
        (dto.type === 'MOVE' && row.status === 'ACTIVE');
      for (const matId of new Set(
        [row.tatamiId, updated.tatamiId].filter((s): s is string => !!s),
      )) {
        const active = await tx.contest.count({ where: { tatamiId: matId, status: 'ACTIVE' } });
        await tx.tatami.update({
          where: { id: matId },
          data: {
            status: active ? 'BUSY' : 'IDLE',
            ...(invalidateControl
              ? {
                  controlGeneration: { increment: 1 },
                  accessRevision: { increment: 1 },
                }
              : {}),
          },
        });
      }
      const response =
        dto.type === 'EDIT_TIME'
          ? {
              ok: true,
              contestId: updated.id,
              revision: updated.revision,
              state: updated.state,
              controlGeneration: (
                await tx.tatami.findUniqueOrThrow({ where: { id: updated.tatamiId! } })
              ).controlGeneration,
            }
          : { ok: true };
      try {
        await tx.matchEvent.create({
          data: {
            id: dto.id,
            contestId: row.id,
            actorId: user.id,
            type: 'ADMIN_' + dto.type,
            payload: json(dto.type === 'EDIT_TIME' ? { command: dto, response } : dto),
          },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
          throw new ConflictException('COMMAND_ID_REUSED');
        throw e;
      }
      await tx.auditEvent.create({
        data: {
          actorId: user.id,
          tournamentId: id,
          entityId: row.id,
          action: 'ADMIN_' + dto.type,
          payload: json({ command: dto, before, after: updated }),
        },
      });
      await enqueueLive(tx, { tournamentId: id, kind: 'result' });
      return response;
    });
    this.live.notify({ kind: 'result', tournamentId: id });
    return result;
  }
}
