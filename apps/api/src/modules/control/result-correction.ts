import { lockAthleteIds } from '../roster/athlete-identity.js';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma, type Contest, type DrawRecord } from '@prisma/client';
import { resultReviewDependencies, reviewedPair, type Draw } from '@judo/engine/draw';
import { createMatch, type MatchState } from '@judo/engine/match';
import { hasOfflineOwnership } from '../matches/offline-ownership.js';
import { propagateDraw, tournamentComplete } from '../draws/draw-propagation.js';
import { matchRules } from '../rules/profile.js';
import type { ControlCommandDto } from './control.dto.js';
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

/** Caller holds the tournament/all mats/affected contest locks and has checked
 * author, immutable command ID, revision and the stable result impact token. */
export async function correctResult(
  tx: Prisma.TransactionClient,
  tournamentId: string,
  actorId: string,
  row: Contest & { draw: DrawRecord },
  all: Contest[],
  dto: ControlCommandDto,
) {
  const tournament = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
  if (row.draw.status !== 'CONFIRMED') throw new ConflictException('DRAW_NOT_CONFIRMED');
  if (tournament.archivedAt) throw new ConflictException('TOURNAMENT_READ_ONLY');
  if (row.status !== 'CONFIRMED' || !row.whiteEntryId || !row.blueEntryId)
    throw new ConflictException('RESULT_NOT_CONFIRMED');
  const before = row.draw.snapshot as unknown as Draw;
  if (before.withdrawnEntryIds?.length) throw new ConflictException('WITHDRAWAL_REVIEW_REQUIRED');
  const affected = resultReviewDependencies(before, row.key);
  const dependents = all.filter((r) => affected.includes(r.key));
  if ([row, ...dependents].some(hasOfflineOwnership)) throw new ConflictException('OFFLINE_OWNED');
  const pair = reviewedPair(before, all, row.key);
  if (!pair?.ready || !pair.whiteEntryId || !pair.blueEntryId)
    throw new ConflictException('PREVIOUS_REVIEW_REQUIRED');
  const pairIds = [
    ...new Set([row.whiteEntryId, row.blueEntryId, pair.whiteEntryId, pair.blueEntryId]),
  ];
  const entries = await tx.entry.findMany({
    where: { id: { in: pairIds } },
    select: { id: true, athleteId: true },
  });
  if (entries.length !== pairIds.length || entries.some((e) => !e.athleteId))
    throw new ConflictException('MATCH_NOT_READY');
  await lockAthleteIds(
    tx,
    entries.map((e) => e.athleteId),
  );
  const samePair = pair.whiteEntryId === row.whiteEntryId && pair.blueEntryId === row.blueEntryId;
  if (
    dto.type === 'CHANGE_WINNER' &&
    samePair &&
    !before.reviewMatchIds?.includes(row.key) &&
    row.winnerEntryId === (dto.winner === 'WHITE' ? pair.whiteEntryId : pair.blueEntryId)
  )
    throw new ConflictException('RESULT_UNCHANGED');
  const mat =
    dto.type === 'REPLAY'
      ? await tx.tatami.findFirst({ where: { id: dto.tatamiId ?? '', tournamentId } })
      : null;
  if (dto.type === 'REPLAY' && !mat) throw new BadRequestException('TATAMI_MISMATCH');
  await tx.contestAttempt.create({
    data: {
      contestId: row.id,
      revision: row.revision,
      actorId,
      commandId: dto.id,
      whiteEntryId: row.whiteEntryId,
      blueEntryId: row.blueEntryId,
      winnerEntryId: row.winnerEntryId,
      resultReason: row.resultReason,
      endedAt: row.endedAt,
      confirmedAt: row.confirmedAt,
      state: row.state === null ? Prisma.DbNull : (row.state as Prisma.InputJsonValue),
    },
  });
  const reviewMatchIds = [
    ...new Set([
      ...(before.reviewMatchIds ?? []).filter((key) => key !== row.key),
      ...dependents.filter((r) => ['ACTIVE', 'CONFIRMED'].includes(r.status)).map((r) => r.key),
    ]),
  ];
  const replayWaitFor = { ...before.replayWaitFor };
  if (dto.type === 'REPLAY')
    replayWaitFor[row.key] = dependents.filter((r) => r.status === 'ACTIVE').map((r) => r.key);
  else delete replayWaitFor[row.key];
  const sourceMatch = before.matches.find((m) => m.id === row.key)!;
  const frozenPoolOrder = { ...before.frozenPoolOrder };
  if (sourceMatch.pool) delete frozenPoolOrder[sourceMatch.pool];
  const snapshot: Draw = { ...before, reviewMatchIds, replayWaitFor, frozenPoolOrder };
  for (const dependent of dependents.filter((r) => ['READY', 'WAITING'].includes(r.status))) {
    if (dependent.state !== null) throw new ConflictException('DEPENDENCY_STATE_REQUIRES_REVIEW');
    await tx.contest.update({
      where: { id: dependent.id },
      data: {
        status: 'WAITING',
        whiteEntryId: null,
        blueEntryId: null,
        winnerEntryId: null,
        resultReason: null,
        confirmedAt: null,
        endedAt: null,
        revision: { increment: 1 },
      },
    });
  }
  const category = await tx.category.findUniqueOrThrow({ where: { id: row.draw.categoryId } });
  const oldState = row.state as unknown as MatchState | null;
  const fresh = createMatch(
    matchRules(tournament.rulesSnapshot, category.id, category.durationSeconds),
  );
  let data: Prisma.ContestUpdateInput;
  if (dto.type === 'REPLAY') {
    const last = await tx.contest.aggregate({
      where: { tatamiId: mat!.id },
      _max: { queueOrder: true },
    });
    data = {
      status: 'READY',
      state: Prisma.DbNull,
      replayPriority: true,
      tatami: { connect: { id: mat!.id } },
      queueOrder: (last._max.queueOrder ?? 0) + 1,
      winnerEntryId: null,
      resultReason: null,
      confirmedAt: null,
      endedAt: null,
    };
  } else {
    const base = samePair && oldState ? oldState : fresh;
    data = {
      status: 'CONFIRMED',
      replayPriority: false,
      state: json({
        ...base,
        version: base.version + 1,
        status: 'CONFIRMED',
        hold: null,
        outcome: { winner: dto.winner!, reason: 'MANUAL_DECISION' },
        receipts: {},
      }),
      winnerEntryId: dto.winner === 'WHITE' ? pair.whiteEntryId : pair.blueEntryId,
      resultReason: 'MANUAL_DECISION',
      // A correction is not a new physical bout and must not invent new rest.
      confirmedAt: samePair ? row.confirmedAt : null,
      endedAt: samePair ? row.endedAt : null,
    };
  }
  const updated = await tx.contest.update({
    where: { id: row.id },
    data: {
      ...data,
      whiteEntryId: pair.whiteEntryId,
      blueEntryId: pair.blueEntryId,
      clockAnchorMs: null,
      clockEpoch: null,
      revision: { increment: 1 },
    },
  });
  const draw = await tx.drawRecord.update({
    where: { id: row.drawId },
    data: { snapshot: json(snapshot), version: { increment: 1 } },
  });
  await tx.tournament.update({
    where: { id: tournamentId },
    data: { status: 'RUNNING', administrationRevision: { increment: 1 } },
  });
  const propagated = await propagateDraw(
    tx,
    draw,
    category.homeTatamiId ?? updated.tatamiId,
    actorId,
    tournamentId,
  );
  if (await tournamentComplete(tx, tournamentId))
    await tx.tournament.update({ where: { id: tournamentId }, data: { status: 'FINISHED' } });
  const response = {
    ok: true,
    contestId: row.id,
    revision: updated.revision,
    type: dto.type,
    reviewRequired:
      (propagated.draw.snapshot && (propagated.draw.snapshot as unknown as Draw).reviewMatchIds) ||
      [],
    waitingForCurrent:
      dto.type === 'REPLAY' &&
      !!(await tx.contest.findFirst({ where: { tatamiId: mat!.id, status: 'ACTIVE' } })),
  };
  await tx.matchEvent.create({
    data: {
      id: dto.id,
      contestId: row.id,
      actorId,
      type: 'ADMIN_' + dto.type,
      payload: json({ command: dto, response }),
    },
  });
  await tx.auditEvent.create({
    data: {
      actorId,
      tournamentId,
      entityId: row.id,
      action: 'ADMIN_' + dto.type,
      payload: json({
        command: dto,
        before: { row, dependent: dependents, draw: before },
        after: updated,
        reviewRequired: response.reviewRequired,
      }),
    },
  });
  return response;
}
