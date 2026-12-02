import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { generateDraw, lateEntryCandidates, resolveMatches, type Draw } from '@judo/engine/draw';
import { DatabaseService } from '../../database/database.service.js';
import { AuthService } from '../auth/auth.service.js';
import type { Principal } from '../auth/auth.types.js';
import { lockAdminMutation } from '../auth/access-guards.js';
import { assertUnusedCommandIds, lockCommandIds } from '../matches/command-ids.js';
import { enqueueLive } from '../matches/live-outbox.js';
import { LiveService } from '../matches/live.service.js';
import { hasOfflineOwnership } from '../matches/offline-ownership.js';
import { entryFingerprint } from '../draws/draws.service.js';
import { confirmedDrawWinners, propagateDraw } from '../draws/draw-propagation.js';
import { withdrawalPlan } from '../draws/withdrawal-plan.js';
import { profile } from '../rules/profile.js';
import { athleteScope, lockAthleteIds } from './athlete-identity.js';
import { cleanName, normalizedName } from './roster-validation.js';
import { safeLateCandidate, untouched } from './adjustment-plan.js';
import type { AdjustmentPreviewDto, AdjustmentCommitDto } from './adjustment.dto.js';
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const include = {
  entries: { orderBy: { id: 'asc' as const } },
  draw: { include: { contests: { orderBy: { id: 'asc' as const } } } },
};
type Category = Prisma.CategoryGetPayload<{ include: typeof include }>;
type DrawChange = { category: Category; snapshot: Draw; mode: 'REBUILD' | 'INSERT' | 'WITHDRAW' };
const intent = (dto: AdjustmentPreviewDto) => ({
  action: dto.action,
  entryId: dto.entryId ?? null,
  proposedEntryId: dto.proposedEntryId,
  categoryId: dto.categoryId,
  clubId: dto.clubId,
  athleteId: dto.athleteId ?? null,
  firstName: cleanName(dto.firstName),
  lastName: cleanName(dto.lastName),
  birthYear: dto.birthYear,
  gender: dto.gender,
  reason: dto.reason,
});
@Injectable()
export class AdjustmentService {
  constructor(
    private readonly db: DatabaseService,
    private readonly auth: AuthService,
    private readonly live: LiveService,
  ) {}
  private async plan(
    tx: Prisma.TransactionClient,
    id: string,
    dto: AdjustmentPreviewDto,
    user: Principal,
  ) {
    const tournament = await tx.tournament.findUniqueOrThrow({ where: { id } });
    if (tournament.archivedAt) throw new ConflictException('TOURNAMENT_ARCHIVED');
    if (!cleanName(dto.firstName) || !cleanName(dto.lastName) || dto.birthYear > 2100)
      throw new BadRequestException('INVALID_ENTRY');
    if (tournament.status === 'FINISHED' && ['ADD', 'TRANSFER'].includes(dto.action))
      throw new ConflictException('TOURNAMENT_FINISHED');
    const club = await tx.club.findFirst({ where: { id: dto.clubId, tournamentId: id } });
    if (!club) throw new NotFoundException('CLUB_NOT_FOUND');
    const entry = dto.entryId
      ? await tx.entry.findFirst({ where: { id: dto.entryId, category: { tournamentId: id } } })
      : null;
    if (dto.action !== 'ADD' && (!entry || entry.archivedAt))
      throw new NotFoundException('ENTRY_NOT_FOUND');
    if (dto.action === 'ADD' && dto.entryId) throw new BadRequestException('INVALID_ENTRY');
    if (entry && dto.action !== 'TRANSFER' && entry.categoryId !== dto.categoryId)
      throw new BadRequestException('TRANSFER_REQUIRED');
    if (dto.action === 'TRANSFER' && entry?.categoryId === dto.categoryId)
      throw new BadRequestException('CATEGORY_UNCHANGED');
    if (entry && dto.athleteId && dto.athleteId !== entry.athleteId)
      throw new BadRequestException('IDENTITY_CHANGE_REQUIRES_BIND');
    const categoryIds = [...new Set([dto.categoryId, ...(entry ? [entry.categoryId] : [])])].sort();
    await tx.$queryRaw`SELECT id FROM "Category" WHERE id IN (${Prisma.join(categoryIds)}) ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "DrawRecord" WHERE "categoryId" IN (${Prisma.join(categoryIds)}) ORDER BY id FOR UPDATE`;
    const categories = await tx.category.findMany({
      where: { id: { in: categoryIds }, tournamentId: id },
      include,
      orderBy: { id: 'asc' },
    });
    const target = categories.find((c) => c.id === dto.categoryId);
    const source = entry ? categories.find((c) => c.id === entry.categoryId)! : null;
    if (!target || categories.length !== categoryIds.length)
      throw new NotFoundException('CATEGORY_NOT_FOUND');
    const rows = categories.flatMap((c) => c.draw?.contests ?? []);
    if (rows.length)
      await tx.$queryRaw`SELECT id FROM "Contest" WHERE id IN (${Prisma.join(rows.map((r) => r.id).sort())}) ORDER BY id FOR UPDATE`;
    const attempts = rows.length
      ? await tx.contestAttempt.findMany({
          where: { contestId: { in: rows.map((r) => r.id) } },
          orderBy: { id: 'asc' },
        })
      : [];
    const events = rows.length
      ? await tx.matchEvent.findMany({
          where: { contestId: { in: rows.map((r) => r.id) } },
          orderBy: { id: 'asc' },
        })
      : [];
    const historicalIds = new Set([...attempts, ...events].map((r) => r.contestId));
    const errors: string[] = [],
      warnings: string[] = [];
    const athleteId = entry?.athleteId ?? dto.athleteId;
    if (
      athleteId &&
      !(await tx.athlete.findFirst({
        where: { id: athleteId, ...athleteScope(id, tournament.ownerId) },
      }))
    )
      errors.push('ATHLETE_NOT_FOUND');
    if (
      athleteId &&
      (await tx.entry.findFirst({
        where: {
          athleteId,
          archivedAt: null,
          id: { not: entry?.id },
          category: { tournamentId: id },
        },
      }))
    )
      errors.push('ATHLETE_ALREADY_REGISTERED');
    if (dto.birthYear < target.birthYearFrom || dto.birthYear > target.birthYearTo)
      warnings.push('BIRTH_YEAR_OUT_OF_RANGE');
    if (dto.gender !== target.gender) warnings.push('GENDER_MISMATCH');
    const duplicates = await tx.entry.findMany({
      where: {
        archivedAt: null,
        category: { tournamentId: id },
        birthYear: dto.birthYear,
        id: { not: entry?.id },
      },
      select: { id: true, firstName: true, lastName: true, club: true },
    });
    if (
      duplicates.some(
        (e) =>
          normalizedName(e.firstName) === normalizedName(dto.firstName) &&
          normalizedName(e.lastName) === normalizedName(dto.lastName),
      )
    )
      warnings.push('POSSIBLE_DUPLICATE');
    const affected = dto.action === 'EDIT' ? [] : rows;
    if (affected.some(hasOfflineOwnership)) errors.push('OFFLINE_RECONCILIATION_REQUIRED');
    const rules = profile(tournament.rulesSnapshot);
    const changes: DrawChange[] = [];
    let preserveHistory = false;
    const makeDraw = (c: Category, entries: Category['entries']): Draw => {
      if (!entries.length)
        return {
          algorithm: 'custom-club-balanced-v1',
          seed: 0,
          size: 0,
          positions: [],
          matches: [],
          firstRoundClubPairs: 0,
          optimalityProven: false,
        };
      const seed = Number.parseInt(
        createHash('sha256')
          .update(
            JSON.stringify([id, intent(dto), c.id, c.draw?.version, tournament.rosterRevision]),
          )
          .digest('hex')
          .slice(0, 8),
        16,
      );
      return {
        ...generateDraw(
          c.format,
          entries.map((e) => ({ id: e.id, clubId: e.clubId ?? normalizedName(e.club) })),
          seed,
          rules.drawPolicy ?? 'LEGACY',
        ),
        tieBreak: rules.tieBreak,
        ...(rules.tieRanking ? { tieRanking: rules.tieRanking } : {}),
        ...(rules.tieMany ? { tieMany: rules.tieMany } : {}),
        ...(rules.roundRobinMedals ? { roundRobinMedals: rules.roundRobinMedals } : {}),
      };
    };
    const started = (c: Category) =>
      !!c.draw &&
      ((c.draw.snapshot as unknown as Draw).singleEntryAward === 'CONFIRMED' ||
        c.draw.contests.some((r) => !untouched(r, historicalIds)));
    if (dto.action === 'TRANSFER' && entry && source?.draw) {
      if (started(source)) {
        preserveHistory = true;
        try {
          const withdrawal = withdrawalPlan(source.draw, source.draw.contests, entry.id, user.id);
          if (withdrawal.blocked) errors.push('WITHDRAWAL_MATCH_REQUIRES_REVIEW');
          else changes.push({ category: source, snapshot: withdrawal.snapshot, mode: 'WITHDRAW' });
        } catch {
          errors.push('WITHDRAWAL_MATCH_REQUIRES_REVIEW');
        }
      } else
        changes.push({
          category: source,
          snapshot: makeDraw(
            source,
            source.entries.filter((e) => !e.archivedAt && e.id !== entry.id),
          ),
          mode: 'REBUILD',
        });
    }
    if (['ADD', 'TRANSFER'].includes(dto.action)) {
      const active = target.entries.filter((e) => !e.archivedAt);
      if (active.length >= 128) errors.push('CATEGORY_CAPACITY');
      const insertedId = preserveHistory || dto.action === 'ADD' ? dto.proposedEntryId : entry!.id;
      if (insertedId !== entry?.id && (await tx.entry.findUnique({ where: { id: insertedId } })))
        errors.push('ENTRY_ID_IN_USE');
      const proposed = {
        ...entry,
        id: insertedId,
        athleteId: athleteId ?? dto.proposedEntryId,
        transferredToEntryId: null,
        categoryId: target.id,
        clubId: club.id,
        club: club.name,
        firstName: cleanName(dto.firstName),
        lastName: cleanName(dto.lastName),
        birthYear: dto.birthYear,
        gender: dto.gender,
        archivedAt: null,
        createdAt: new Date(0),
      };
      if (target.draw && started(target)) {
        const before = target.draw.snapshot as unknown as Draw;
        const candidate = lateEntryCandidates(before, { id: insertedId, clubId: club.id }).find(
          (next) => safeLateCandidate(before, next, target.draw!.contests, historicalIds),
        );
        if (!candidate) errors.push('NO_SAFE_FIRST_ROUND_SLOT');
        else changes.push({ category: target, snapshot: candidate, mode: 'INSERT' });
      } else
        changes.push({
          category: target,
          snapshot: makeDraw(target, [...active, proposed]),
          mode: 'REBUILD',
        });
    }
    if (dto.action === 'EDIT' && source?.draw?.status === 'PREVIEW')
      changes.push({
        category: source,
        snapshot: source.draw.snapshot as unknown as Draw,
        mode: 'REBUILD',
      });
    const impactToken = createHash('sha256')
      .update(
        JSON.stringify({
          actorId: user.id,
          tournament,
          categories,
          entry,
          club,
          attempts,
          events,
          intent: intent(dto),
          duplicates,
        }),
      )
      .digest('hex');
    return {
      tournament,
      entry,
      club,
      categories,
      changes,
      athleteId,
      preserveHistory,
      errors: [...new Set(errors)],
      warnings,
      impactToken,
    };
  }
  async preview(id: string, dto: AdjustmentPreviewDto, user: Principal) {
    await this.auth.owner(user, id);
    return this.db.$transaction(
      async (tx) => {
        await lockAdminMutation(tx, user, id);
        const p = await this.plan(tx, id, dto, user);
        return {
          expectedRevision: p.tournament.rosterRevision,
          impactToken: p.impactToken,
          canSave: p.errors.length === 0,
          errors: p.errors,
          warnings: p.warnings,
          preserveHistory: p.preserveHistory,
          changes: p.changes.map((c) => ({
            categoryId: c.category.id,
            categoryName: c.category.name,
            mode: c.mode,
            oldContestCount: c.category.draw?.contests.length ?? 0,
            newContestCount: c.snapshot.matches.length,
            snapshot: c.snapshot,
            contests:
              c.mode === 'REBUILD'
                ? []
                : (c.category.draw?.contests ?? []).map(
                    ({ id, key, status, tatamiId, winnerEntryId }) => ({
                      id,
                      key,
                      status,
                      tatamiId,
                      winnerEntryId,
                    }),
                  ),
          })),
          before: p.entry,
        };
      },
      { timeout: 30000 },
    );
  }
  async commit(id: string, dto: AdjustmentCommitDto, user: Principal) {
    await this.auth.owner(user, id);
    const response = await this.db.$transaction(
      async (tx) => {
        await lockAdminMutation(tx, user, id);
        await lockCommandIds(tx, [dto.id]);
        const receipt = await tx.rosterCommand.findUnique({ where: { id: dto.id } });
        if (receipt) {
          if (
            receipt.tournamentId !== id ||
            receipt.actorId !== user.id ||
            receipt.type !== 'ADMIN_ADJUSTMENT' ||
            !isDeepStrictEqual(receipt.command, json(dto))
          )
            throw new ConflictException('COMMAND_ID_REUSED');
          return receipt.response;
        }
        await assertUnusedCommandIds(tx, [dto.id], null);
        const p = await this.plan(tx, id, dto, user);
        if (
          p.tournament.rosterRevision !== dto.expectedRevision ||
          p.impactToken !== dto.impactToken
        )
          throw new ConflictException('IMPACT_CHANGED');
        if (p.errors.length) throw new ConflictException(p.errors[0]);
        const identities = [
          p.entry?.athleteId,
          p.athleteId,
          ...p.categories.flatMap((c) => c.entries.map((e) => e.athleteId)),
        ].filter((v): v is string => !!v);
        await lockAthleteIds(tx, identities);
        if (
          p.athleteId &&
          (await tx.entry.findFirst({
            where: {
              athleteId: p.athleteId,
              archivedAt: null,
              id: { not: p.entry?.id },
              category: { tournamentId: id },
            },
          }))
        )
          throw new ConflictException('ATHLETE_ALREADY_REGISTERED');
        const data = {
          firstName: cleanName(dto.firstName),
          lastName: cleanName(dto.lastName),
          birthYear: dto.birthYear,
          gender: dto.gender,
          clubId: p.club.id,
          club: p.club.name,
        };
        let entry;
        if (dto.action === 'ADD' || (dto.action === 'TRANSFER' && p.preserveHistory)) {
          const athleteId = p.athleteId ?? dto.proposedEntryId;
          if (!p.athleteId)
            await tx.athlete.create({ data: { id: athleteId, ownerId: p.tournament.ownerId } });
          if (p.preserveHistory)
            await tx.entry.update({
              where: { id: p.entry!.id },
              data: { archivedAt: new Date(), transferredToEntryId: dto.proposedEntryId },
            });
          entry = await tx.entry.create({
            data: {
              ...data,
              id: dto.proposedEntryId,
              athleteId,
              categoryId: dto.categoryId,
            },
          });
        } else {
          entry = await tx.entry.update({
            where: { id: p.entry!.id },
            data: {
              ...data,
              ...(dto.action === 'TRANSFER' ? { categoryId: dto.categoryId } : {}),
            },
          });
        }
        for (const change of p.changes) {
          const c = change.category;
          if (change.mode === 'WITHDRAW') {
            await propagateDraw(tx, c.draw!, c.homeTatamiId, user.id, id, change.snapshot);
            continue;
          }
          if (dto.action === 'EDIT') {
            await tx.drawRecord.update({
              where: { id: c.draw!.id },
              data: { status: 'STALE', version: { increment: 1 } },
            });
            continue;
          }
          let draw = c.draw;
          const active = await tx.entry.findMany({
            where: { categoryId: c.id, archivedAt: null },
            orderBy: { id: 'asc' },
          });
          const confirmed = draw?.status === 'CONFIRMED';
          if (!draw) {
            draw = {
              ...(await tx.drawRecord.create({
                data: {
                  categoryId: c.id,
                  status: 'PREVIEW',
                  snapshot: json(change.snapshot),
                  fingerprint: entryFingerprint(active),
                },
              })),
              contests: [],
            };
          } else
            await tx.drawRecord.update({
              where: { id: draw.id },
              data: {
                snapshot: json(change.snapshot),
                fingerprint: entryFingerprint(active),
                version: { increment: 1 },
                status: !active.length ? 'STALE' : confirmed ? 'CONFIRMED' : 'PREVIEW',
                publishedAt: null,
                publicationRevision: { increment: 1 },
              },
            });
          if (!confirmed) continue;
          const resolved = resolveMatches(
            change.snapshot,
            change.mode === 'INSERT' ? confirmedDrawWinners(c.draw!.contests) : {},
          );
          const keys = new Set(resolved.map((m) => m.id));
          const obsolete = draw.contests.filter((r) => !keys.has(r.key));
          if (obsolete.length) {
            if (obsolete.some((r) => r.state || r.status === 'CONFIRMED'))
              throw new ConflictException('REBUILD_STARTED');
            await tx.contest.deleteMany({ where: { id: { in: obsolete.map((r) => r.id) } } });
          }
          for (const m of resolved) {
            const old = draw.contests.find((r) => r.key === m.id);
            const pairChanged =
              !old ||
              old.whiteEntryId !== (m.whiteEntryId ?? null) ||
              old.blueEntryId !== (m.blueEntryId ?? null) ||
              old.round !== m.round;
            if (!pairChanged) continue;
            const tatamiId = old?.tatamiId ?? c.homeTatamiId;
            const last = tatamiId
              ? await tx.contest.aggregate({ where: { tatamiId }, _max: { queueOrder: true } })
              : null;
            const fields = {
              round: m.round,
              whiteEntryId: m.whiteEntryId ?? null,
              blueEntryId: m.blueEntryId ?? null,
              status: m.ready ? 'READY' : 'WAITING',
              tatamiId,
              queueOrder: old?.queueOrder ?? (tatamiId ? (last?._max.queueOrder ?? 0) + 1 : null),
            };
            if (old)
              await tx.contest.update({
                where: { id: old.id },
                data: { ...fields, revision: { increment: 1 } },
              });
            else await tx.contest.create({ data: { ...fields, drawId: draw.id, key: m.id } });
          }
        }
        // Roster edits preserve played facts; old PDF bytes remain immutable snapshots.
        const updated = await tx.tournament.update({
          where: { id },
          data: {
            rosterRevision: { increment: 1 },
            administrationRevision: { increment: 1 },
            protocolRevision: { increment: 1 },
          },
        });
        const result = json({
          entry,
          revision: updated.rosterRevision,
          originalEntryId: p.preserveHistory ? p.entry!.id : null,
        });
        await tx.rosterCommand.create({
          data: {
            id: dto.id,
            tournamentId: id,
            actorId: user.id,
            type: 'ADMIN_ADJUSTMENT',
            command: json(dto),
            response: result,
          },
        });
        await tx.auditEvent.create({
          data: {
            actorId: user.id,
            tournamentId: id,
            entityId: entry.id,
            action: 'ADMIN_ROSTER_ADJUSTED',
            payload: json({
              command: dto,
              before: p.entry,
              beforeCategories: p.categories,
              after: result,
              warnings: p.warnings,
              changes: p.changes.map((c) => ({
                categoryId: c.category.id,
                mode: c.mode,
                snapshot: c.snapshot,
              })),
            }),
          },
        });
        await enqueueLive(tx, { tournamentId: id, kind: 'roster' });
        await enqueueLive(tx, { tournamentId: id, kind: 'queue' });
        return result;
      },
      { timeout: 30000 },
    );
    this.live.notify({ tournamentId: id, kind: 'roster' });
    return response;
  }
}
