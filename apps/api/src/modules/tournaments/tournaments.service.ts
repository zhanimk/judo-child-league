import { validateSettings } from '../coaches/coach-model.js';
import { categoryQueueLoads } from './queue-summary.js';
import { informationContent, informationState } from './tournament-information.js';
import { enqueueLive } from '../matches/live-outbox.js';
import { drawFormat, generateDraw, type Draw } from '@judo/engine/draw';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { hasOfflineOwnership } from '../matches/offline-ownership.js';
import { entryFingerprint } from '../draws/draws.service.js';
import { normalizedName } from '../roster/roster-validation.js';
import { unstartedContest } from '../draws/draw-propagation.js';
import { currentProfile, profile } from '../rules/profile.js';
import { scheduleCategories } from './scheduling.js';
import { LiveService } from '../matches/live.service.js';
import { AuthService } from '../auth/auth.service.js';
import type { Principal } from '../auth/auth.types.js';
import {
  assertActivePrincipal,
  assertSessionIdentity,
  lockAdminMutation,
} from '../auth/access-guards.js';
import { requireCompetitionCategories } from './active-categories.js';
import { ForbiddenException } from '@nestjs/common';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DatabaseService } from '../../database/database.service.js';
import {
  TournamentDetailsDto,
  CategoryNameDto,
  DeleteEmptyCategoryDto,
  RebuildCategoryDto,
  RebuildCategoryImpactDto,
  DeleteTournamentDto,
  TournamentInformationDto,
  AdministrationCommandDto,
  CreateTournamentDto,
  CreateCategoryDto,
  CreateEntryDto,
} from './dto.js';
import { RosterService } from '../roster/roster.service.js';
import { tournamentComplete } from '../draws/draw-propagation.js';
import { assertUnusedCommandIds } from '../matches/command-ids.js';
import { isDeepStrictEqual } from 'node:util';
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
@Injectable()
export class TournamentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly live: LiveService,
    private readonly auth: AuthService,
    private readonly roster: RosterService,
  ) {}
  async deleteTournament(id: string, dto: DeleteTournamentDto, user: Principal) {
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Tournament" WHERE id=${id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "Tatami" WHERE "tournamentId"=${id} ORDER BY id FOR UPDATE`;
        await assertSessionIdentity(tx, user);
        // The receipt outlives the deleted aggregate and its cascading command tables.
        const saved = await tx.auditEvent.findUnique({ where: { id: dto.id } });
        if (saved) {
          const payload = saved.payload as unknown as {
            command: DeleteTournamentDto;
            response: Prisma.JsonValue;
          };
          if (
            saved.action !== 'ADMINISTRATION_TOURNAMENT_DELETED' ||
            saved.tournamentId !== id ||
            saved.actorId !== user.id ||
            !isDeepStrictEqual(payload.command, json(dto))
          )
            throw new ConflictException('COMMAND_ID_REUSED');
          return payload.response;
        }
        await assertActivePrincipal(tx, user, { tournamentId: id });
        const current = await this.requireRevision(tx, id, dto);
        if (dto.confirmationName !== current.name)
          throw new ConflictException('TOURNAMENT_CONFIRMATION_MISMATCH');
        const backup = await tx.tournament.findUniqueOrThrow({
          where: { id },
          include: {
            categories: {
              include: {
                entries: true,
                draw: { include: { contests: { include: { events: true, attempts: true } } } },
              },
            },
            coachApplications: {
              include: {
                requests: true,
                submissions: true,
                payments: true,
                paymentRequests: { include: { receipts: true } },
                notifications: true,
              },
            },
            clubs: true,
            tatamis: { include: { invitations: true } },
            rosterCommands: true,
            accessCommands: true,
            drawCommands: true,
            protocolArtifacts: true,
            protocolCommands: true,
            tournamentCommands: true,
            liveOutbox: true,
          },
        });
        const coachCommands = tx.coachCommand
          ? await tx.coachCommand.findMany({
              where: { scope: { in: [id, ...(backup.coachApplications ?? []).map((a) => a.id)] } },
            })
          : [];
        const contests = backup.categories.flatMap((c) => c.draw?.contests ?? []);
        if (
          contests.some(
            (row) =>
              hasOfflineOwnership(row) || !['READY', 'WAITING', 'CONFIRMED'].includes(row.status),
          )
        )
          throw new ConflictException('TOURNAMENT_DELETE_ACTIVE');
        const athleteIds = [
          ...new Set(
            backup.categories.flatMap((category) =>
              category.entries.map((entry) => entry.athleteId),
            ),
          ),
        ].sort();
        for (const athleteId of athleteIds)
          await tx.$queryRaw`SELECT id FROM "Athlete" WHERE id=${athleteId} FOR UPDATE`;
        const aliases = await tx.entry.findMany({
          where: { athleteId: { in: athleteIds } },
          select: { id: true },
        });
        const aliasIds = aliases.map((entry) => entry.id);
        if (
          await tx.contest.findFirst({
            where: {
              status: 'ACTIVE',
              OR: [{ whiteEntryId: { in: aliasIds } }, { blueEntryId: { in: aliasIds } }],
            },
            select: { id: true },
          })
        )
          throw new ConflictException('TOURNAMENT_DELETE_ATHLETE_BUSY');
        const oldCommandIds = new Set(
          [
            ...backup.tournamentCommands,
            ...backup.rosterCommands,
            ...backup.accessCommands,
            ...backup.drawCommands,
            ...backup.protocolCommands,
            ...contests.flatMap((row) => row.events),
          ].map((command) => command.id),
        );
        for (const event of contests.flatMap((row) => row.events)) {
          const packet = event.payload as { events?: { id?: string }[] };
          if (Array.isArray(packet.events))
            for (const command of packet.events) if (command.id) oldCommandIds.add(command.id);
        }
        await tx.auditEvent.createMany({
          data: [...oldCommandIds].map((commandId) => ({
            id: commandId,
            actorId: user.id,
            tournamentId: id,
            entityId: id,
            action: 'DELETED_COMMAND_ID',
            payload: json({ deletionId: dto.id }),
          })),
          skipDuplicates: true,
        });
        const encoded = gzipSync(
          Buffer.from(
            JSON.stringify({ ...backup, coachCommands }, (_key, value) =>
              typeof value === 'bigint'
                ? value.toString()
                : value instanceof Uint8Array
                  ? { type: 'Buffer', data: Array.from(value) }
                  : value,
            ),
          ),
        ).toString('base64');
        const response = {
          id,
          deleted: true,
          administrationRevision: current.administrationRevision + 1,
          backupId: dto.id,
        };
        await tx.auditEvent.create({
          data: {
            id: dto.id,
            actorId: user.id,
            tournamentId: id,
            entityId: id,
            action: 'ADMINISTRATION_TOURNAMENT_DELETED',
            payload: json({
              command: dto,
              response,
              backupEncoding: 'gzip-json-v1',
              backup: encoded,
            }),
          },
        });
        const mats = backup.tatamis.map((mat) => mat.id),
          invitations = backup.tatamis.flatMap((mat) => mat.invitations.map((invite) => invite.id));
        await tx.session.deleteMany({
          where: { OR: [{ tatamiId: { in: mats } }, { invitationId: { in: invitations } }] },
        });
        await tx.contest.deleteMany({ where: { draw: { category: { tournamentId: id } } } });
        await tx.drawRecord.deleteMany({ where: { category: { tournamentId: id } } });
        await tx.entry.deleteMany({ where: { category: { tournamentId: id } } });
        await tx.category.deleteMany({ where: { tournamentId: id } });
        await tx.tatami.deleteMany({ where: { tournamentId: id } });
        await tx.tournament.delete({ where: { id } });
        return json(response);
      },
      { timeout: 30000 },
    );
  }
  private async receipt(
    tx: Prisma.TransactionClient,
    tournamentId: string | null,
    dto: { id: string },
    type: string,
    user: Principal,
  ) {
    const receipt = await tx.tournamentCommand.findUnique({ where: { id: dto.id } });
    if (!receipt) return null;
    if (
      receipt.actorId !== user.id ||
      receipt.type !== type ||
      (tournamentId !== null && receipt.tournamentId !== tournamentId) ||
      !isDeepStrictEqual(receipt.command, json(dto))
    )
      throw new ConflictException('COMMAND_ID_REUSED');
    return receipt;
  }
  private async requireRevision(
    tx: Prisma.TransactionClient,
    id: string,
    dto: AdministrationCommandDto,
  ) {
    const tournament = await tx.tournament.findUniqueOrThrow({ where: { id } });
    if (tournament.administrationRevision !== dto.expectedRevision)
      throw new ConflictException('ADMINISTRATION_STALE');
    await assertUnusedCommandIds(tx, [dto.id], null);
    return tournament;
  }
  private async record(
    tx: Prisma.TransactionClient,
    tournamentId: string,
    dto: { id: string },
    type: string,
    user: Principal,
    response: unknown,
    kind: 'roster' | 'queue' | 'protocol',
  ) {
    await tx.tournamentCommand.create({
      data: {
        id: dto.id,
        tournamentId,
        actorId: user.id,
        type,
        command: json(dto),
        response: json(response),
      },
    });
    await tx.auditEvent.create({
      data: {
        actorId: user.id,
        tournamentId,
        entityId: tournamentId,
        action: 'ADMINISTRATION_' + type,
        payload: json({ command: dto, response }),
      },
    });
    await enqueueLive(tx, { tournamentId, kind });
    return json(response);
  }
  async details(id: string, dto: TournamentDetailsDto, user: Principal) {
    await this.auth.owner(user, id);
    for (const value of [dto.startDate, dto.endDate])
      if (
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value
      )
        throw new BadRequestException('INVALID_DATE');
    if (dto.endDate < dto.startDate || !dto.name.trim() || !dto.city.trim() || !dto.venue.trim())
      throw new BadRequestException('INVALID_TOURNAMENT_DETAILS');
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, id);
      const receipt = await this.receipt(tx, id, dto, 'DETAILS', user);
      if (receipt) return receipt.response;
      const before = await this.requireRevision(tx, id, dto);
      const updated = await tx.tournament.update({
        where: { id },
        data: {
          name: dto.name.trim(),
          city: dto.city.trim(),
          venue: dto.venue.trim(),
          startDate: dto.startDate,
          endDate: dto.endDate,
          administrationRevision: { increment: 1 },
        },
      });
      return this.record(
        tx,
        id,
        dto,
        'DETAILS',
        user,
        {
          id,
          administrationRevision: updated.administrationRevision,
          before: {
            name: before.name,
            city: before.city,
            venue: before.venue,
            startDate: before.startDate,
            endDate: before.endDate,
          },
        },
        'protocol',
      );
    });
  }
  private async rebuildPlan(
    tx: Prisma.TransactionClient,
    id: string,
    dto: RebuildCategoryImpactDto,
    user: Principal,
  ) {
    await tx.$queryRaw`SELECT id FROM "Category" WHERE id=${dto.categoryId} FOR UPDATE`;
    const category = await tx.category.findFirst({
      where: { id: dto.categoryId, tournamentId: id },
      include: {
        entries: { where: { archivedAt: null }, orderBy: { id: 'asc' } },
        draw: { include: { contests: { include: { events: true }, orderBy: { id: 'asc' } } } },
      },
    });
    if (!category?.draw || category.draw.status !== 'CONFIRMED')
      throw new ConflictException('DRAW_NOT_CONFIRMED');
    await tx.$queryRaw`SELECT id FROM "Contest" WHERE "drawId"=${category.draw.id} ORDER BY id FOR UPDATE`;
    const tournament = await tx.tournament.findUniqueOrThrow({ where: { id } });
    if (tournament.archivedAt || tournament.status === 'FINISHED')
      throw new ConflictException('TOURNAMENT_READ_ONLY');
    if (!category.entries.some((entry) => entry.id === dto.entryId))
      throw new NotFoundException('ENTRY_NOT_FOUND');
    const remaining = category.entries.filter((entry) => entry.id !== dto.entryId);
    const rules = profile(tournament.rulesSnapshot);
    if (remaining.length < (rules.drawPolicy === 'KNOCKOUT_FROM_FIVE' ? 1 : 2))
      throw new ConflictException('REBUILD_ENTRY_COUNT');
    if (category.draw.contests.some((row) => !unstartedContest(row)))
      throw new ConflictException('REBUILD_STARTED');
    const impactToken = createHash('sha256')
      .update(JSON.stringify({ actorId: user.id, tournament, category, entryId: dto.entryId }))
      .digest('hex');
    const snapshot = {
      ...generateDraw(
        category.format,
        remaining.map((entry) => ({
          id: entry.id,
          clubId: entry.clubId ?? normalizedName(entry.club),
        })),
        Number.parseInt(impactToken.slice(0, 8), 16),
        rules.drawPolicy ?? 'LEGACY',
      ),
      tieBreak: rules.tieBreak,
      ...(rules.tieRanking ? { tieRanking: rules.tieRanking } : {}),
      ...(rules.tieMany ? { tieMany: rules.tieMany } : {}),
      ...(rules.roundRobinMedals ? { roundRobinMedals: rules.roundRobinMedals } : {}),
    };
    return { category, tournament, remaining, snapshot, impactToken };
  }
  async rebuildImpact(id: string, dto: RebuildCategoryImpactDto, user: Principal) {
    await this.auth.owner(user, id);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, id);
      const plan = await this.rebuildPlan(tx, id, dto, user);
      return {
        expectedRevision: plan.tournament.administrationRevision,
        expectedVersion: plan.category.draw!.version,
        impactToken: plan.impactToken,
        entryId: dto.entryId,
        entries: plan.remaining.map((entry) => ({
          id: entry.id,
          firstName: entry.firstName,
          lastName: entry.lastName,
          club: entry.club,
        })),
        snapshot: plan.snapshot,
        oldContestCount: plan.category.draw!.contests.length,
      };
    });
  }
  async rebuildCategory(id: string, dto: RebuildCategoryDto, user: Principal) {
    await this.auth.owner(user, id);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, id);
      const receipt = await this.receipt(tx, id, dto, 'REBUILD_CATEGORY', user);
      if (receipt) return receipt.response;
      await this.requireRevision(tx, id, dto);
      const plan = await this.rebuildPlan(tx, id, dto, user),
        draw = plan.category.draw!;
      if (dto.expectedVersion !== draw.version || dto.impactToken !== plan.impactToken)
        throw new ConflictException('REBUILD_STALE');
      await tx.entry.update({ where: { id: dto.entryId }, data: { archivedAt: new Date() } });
      await tx.matchEvent.deleteMany({ where: { contest: { drawId: draw.id } } });
      await tx.contest.deleteMany({ where: { drawId: draw.id } });
      const updatedDraw = await tx.drawRecord.update({
        where: { id: draw.id },
        data: {
          status: 'PREVIEW',
          snapshot: json(plan.snapshot),
          fingerprint: entryFingerprint(plan.remaining),
          version: { increment: 1 },
          publishedAt: null,
          publicationRevision: { increment: 1 },
          confirmedAt: null,
        },
      });
      await tx.protocolArtifact.updateMany({
        where: { tournamentId: id, categoryIds: { array_contains: [dto.categoryId] } },
        data: { publishedAt: null },
      });
      const updated = await tx.tournament.update({
        where: { id },
        data: {
          rosterRevision: { increment: 1 },
          administrationRevision: { increment: 1 },
          protocolRevision: { increment: 1 },
        },
      });
      return this.record(
        tx,
        id,
        dto,
        'REBUILD_CATEGORY',
        user,
        {
          id: dto.categoryId,
          administrationRevision: updated.administrationRevision,
          version: updatedDraw.version,
          before: plan.category,
          after: { snapshot: plan.snapshot, removedEntryId: dto.entryId },
        },
        'roster',
      );
    });
  }
  async deleteEmptyCategory(id: string, dto: DeleteEmptyCategoryDto, user: Principal) {
    await this.auth.owner(user, id);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, id);
      const receipt = await this.receipt(tx, id, dto, 'DELETE_EMPTY_CATEGORY', user);
      if (receipt) return receipt.response;
      const tournament = await this.requireRevision(tx, id, dto);
      if (tournament.archivedAt) throw new ConflictException('TOURNAMENT_ARCHIVED');
      const category = await tx.category.findFirst({
        where: { id: dto.categoryId, tournamentId: id },
        include: { _count: { select: { entries: true, drawCommands: true } }, draw: true },
      });
      if (!category) throw new NotFoundException('CATEGORY_NOT_FOUND');
      if (dto.confirmationName !== category.name)
        throw new ConflictException('CATEGORY_CONFIRMATION_MISMATCH');
      // Count historical entries too: zero active athletes must not erase sporting history.
      if (category._count.entries || category.draw || category._count.drawCommands)
        throw new ConflictException('CATEGORY_NOT_EMPTY');
      await tx.category.delete({ where: { id: category.id } });
      const updated = await tx.tournament.update({
        where: { id },
        data: { administrationRevision: { increment: 1 }, rosterRevision: { increment: 1 } },
      });
      return this.record(
        tx,
        id,
        dto,
        'DELETE_EMPTY_CATEGORY',
        user,
        {
          id: category.id,
          administrationRevision: updated.administrationRevision,
          before: category,
        },
        'roster',
      );
    });
  }
  async categoryName(id: string, dto: CategoryNameDto, user: Principal) {
    await this.auth.owner(user, id);
    if (!dto.name.trim()) throw new BadRequestException('NAME_REQUIRED');
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, id);
      const receipt = await this.receipt(tx, id, dto, 'CATEGORY_NAME', user);
      if (receipt) return receipt.response;
      await this.requireRevision(tx, id, dto);
      const before = await tx.category.findFirst({
        where: { id: dto.categoryId, tournamentId: id },
      });
      if (!before) throw new NotFoundException('CATEGORY_NOT_FOUND');
      if (
        await tx.category.findFirst({
          where: { tournamentId: id, name: dto.name.trim(), id: { not: dto.categoryId } },
        })
      )
        throw new ConflictException('CATEGORY_NAME_EXISTS');
      await tx.category.update({ where: { id: dto.categoryId }, data: { name: dto.name.trim() } });
      const updated = await tx.tournament.update({
        where: { id },
        data: { administrationRevision: { increment: 1 } },
      });
      return this.record(
        tx,
        id,
        dto,
        'CATEGORY_NAME',
        user,
        {
          id: dto.categoryId,
          administrationRevision: updated.administrationRevision,
          before: { name: before.name },
        },
        'protocol',
      );
    });
  }
  async archive(id: string, dto: AdministrationCommandDto, user: Principal, archived: boolean) {
    await this.auth.owner(user, id);
    const type = archived ? 'ARCHIVE' : 'RESTORE';
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, id);
      const previous = await this.receipt(tx, id, dto, type, user);
      if (previous) return previous.response;
      const current = await this.requireRevision(tx, id, dto);
      if (archived && current.status !== 'FINISHED')
        throw new ConflictException('TOURNAMENT_NOT_FINISHED');
      const updated = await tx.tournament.update({
        where: { id },
        data: {
          archivedAt: archived ? (current.archivedAt ?? new Date()) : null,
          administrationRevision: { increment: 1 },
        },
      });
      return this.record(
        tx,
        id,
        dto,
        type,
        user,
        {
          id,
          status: updated.status,
          archivedAt: updated.archivedAt,
          administrationRevision: updated.administrationRevision,
        },
        'protocol',
      );
    });
  }
  async information(id: string, user: Principal) {
    await this.auth.owner(user, id);
    const t = await this.db.tournament.findUniqueOrThrow({
      where: { id },
      select: { publicInformation: true, administrationRevision: true },
    });
    return {
      ...informationState(t.publicInformation),
      administrationRevision: t.administrationRevision,
    };
  }
  async saveInformation(id: string, dto: TournamentInformationDto, user: Principal) {
    await this.auth.owner(user, id);
    const content = informationContent(dto);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, id);
      const receipt = await this.receipt(tx, id, dto, 'INFORMATION', user);
      if (receipt) return receipt.response;
      const t = await this.requireRevision(tx, id, dto);
      const previous = informationState(t.publicInformation);
      if (dto.action === 'PUBLISH' && !t.publishedAt)
        throw new ConflictException('Сначала опубликуйте турнир');
      if (dto.action === 'PUBLISH' && (!content.description || !content.imageData))
        throw new ConflictException('Добавьте описание соревнования и изображение положения');
      const state = {
        draft: content,
        published:
          dto.action === 'PUBLISH' ? content : dto.action === 'HIDE' ? null : previous.published,
      };
      const updated = await tx.tournament.update({
        where: { id },
        data: {
          publicInformation: json(state),
          administrationRevision: { increment: 1 },
        },
      });
      return this.record(
        tx,
        id,
        dto,
        'INFORMATION',
        user,
        {
          administrationRevision: updated.administrationRevision,
          action: dto.action,
        },
        'protocol',
      );
    });
  }
  async start(id: string, dto: AdministrationCommandDto, user: Principal) {
    await this.auth.owner(user, id);
    const result = await this.db.$transaction(
      async (tx) => {
        await lockAdminMutation(tx, user, id);
        const receipt = await this.receipt(tx, id, dto, 'START', user);
        if (receipt) return receipt.response;
        await this.requireRevision(tx, id, dto);
        const t = await tx.tournament.findUniqueOrThrow({
          where: { id },
          include: {
            categories: {
              orderBy: { name: 'asc' },
              include: {
                _count: { select: { entries: { where: { archivedAt: null } } } },
                draw: { include: { contests: true } },
              },
            },
            tatamis: { orderBy: { number: 'asc' } },
          },
        });
        if (t.status === 'RUNNING' || t.status === 'FINISHED') {
          const updated = await tx.tournament.update({
            where: { id },
            data: { administrationRevision: { increment: 1 } },
          });
          return this.record(
            tx,
            id,
            dto,
            'START',
            user,
            { status: updated.status, administrationRevision: updated.administrationRevision },
            'queue',
          );
        }
        const categories = requireCompetitionCategories(t.categories);
        await scheduleCategories(tx, id, user);
        let updated = await tx.tournament.update({
          where: { id },
          data: {
            status: 'RUNNING',
            administrationRevision: { increment: 1 },
            rulesSnapshot: JSON.parse(
              JSON.stringify({
                ...profile(t.rulesSnapshot),
                approvedAt: new Date().toISOString(),
                categories: Object.fromEntries(
                  categories.map((c) => [
                    c.id,
                    {
                      durationSeconds: c.durationSeconds,
                      format: c.format,
                      resolvedFormat: drawFormat(c.draw!.snapshot as unknown as Draw),
                    },
                  ]),
                ),
              }),
            ),
          },
        });
        await tx.auditEvent.create({
          data: {
            actorId: user.id,
            tournamentId: id,
            entityId: id,
            action: 'TOURNAMENT_STARTED',
            payload: {},
          },
        });
        if (
          categories.some(
            (c) =>
              (c.draw!.snapshot as unknown as Draw).withdrawnEntryIds?.length ||
              (c.draw!.snapshot as unknown as Draw).singleEntryAward === 'CONFIRMED',
          ) &&
          (await tournamentComplete(tx, id))
        ) {
          updated = await tx.tournament.update({ where: { id }, data: { status: 'FINISHED' } });
          await tx.auditEvent.create({
            data: {
              actorId: user.id,
              tournamentId: id,
              entityId: id,
              action: 'TOURNAMENT_FINISHED',
              payload: json({ source: 'PRE_START_RESOLUTIONS', commandId: dto.id }),
            },
          });
        }
        return this.record(
          tx,
          id,
          dto,
          'START',
          user,
          { status: updated.status, administrationRevision: updated.administrationRevision },
          'queue',
        );
      },
      { timeout: 30000 },
    );
    this.live.notify({ kind: 'queue', tournamentId: id });
    return result;
  }
  async schedule(id: string, dto: AdministrationCommandDto, user: Principal) {
    await this.auth.owner(user, id);
    const result = await this.db.$transaction(
      async (tx) => {
        await lockAdminMutation(tx, user, id);
        const receipt = await this.receipt(tx, id, dto, 'SCHEDULE', user);
        if (receipt) return receipt.response;
        await this.requireRevision(tx, id, dto);
        const response = await scheduleCategories(tx, id, user);
        const updated = await tx.tournament.update({
          where: { id },
          data: { administrationRevision: { increment: 1 } },
        });
        return this.record(
          tx,
          id,
          dto,
          'SCHEDULE',
          user,
          { ...response, administrationRevision: updated.administrationRevision },
          'queue',
        );
      },
      { timeout: 30000 },
    );
    this.live.notify({ kind: 'queue', tournamentId: id });
    return result;
  }
  async publish(id: string, dto: AdministrationCommandDto, user: Principal) {
    await this.auth.owner(user, id);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, id);
      const receipt = await this.receipt(tx, id, dto, 'PUBLISH', user);
      if (receipt) return receipt.response;
      const t = await this.requireRevision(tx, id, dto);
      const result = await tx.tournament.update({
        where: { id },
        data: {
          publishedAt: t.publishedAt ?? new Date(),
          administrationRevision: { increment: 1 },
        },
      });
      if (!t.publishedAt)
        await tx.auditEvent.create({
          data: {
            actorId: user.id,
            tournamentId: id,
            entityId: id,
            action: 'TOURNAMENT_PUBLISHED',
            payload: {},
          },
        });
      return this.record(tx, id, dto, 'PUBLISH', user, result, 'protocol');
    });
  }
  async list(user: Principal) {
    if (!['ORGANIZER', 'SUPER_ADMIN'].includes(user.role))
      throw new ForbiddenException('FORBIDDEN');
    const rows = await this.db.tournament.findMany({
      where: user.role === 'SUPER_ADMIN' ? {} : { ownerId: user.id },
      orderBy: { createdAt: 'desc' },
      include: {
        categories: {
          include: { _count: { select: { entries: { where: { archivedAt: null } } } } },
        },
      },
    });
    return rows.map(({ publicInformation, ...row }) => ({
      ...row,
      logoData: informationState(publicInformation).draft.logoData ?? '',
    }));
  }
  async get(id: string, user: Principal) {
    await this.auth.owner(user, id);
    const t = await this.db.tournament.findUnique({
      where: { id },
      include: {
        tatamis: { orderBy: { number: 'asc' } },
        clubs: {
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            _count: { select: { entries: { where: { archivedAt: null } } } },
          },
        },
        categories: {
          orderBy: { name: 'asc' },
          include: {
            entries: {
              where: { OR: [{ archivedAt: null }, { transferredToEntryId: { not: null } }] },
              orderBy: { lastName: 'asc' },
            },
            draw: {
              select: {
                snapshot: true,
                status: true,
                publishedAt: true,
                _count: { select: { contests: true } },
                contests: { select: { tatamiId: true, status: true } },
              },
            },
          },
        },
      },
    });
    if (!t) throw new NotFoundException('Турнир не найден');
    const { publicInformation, ...summary } = t;
    return {
      ...summary,
      logoData: informationState(publicInformation).draft.logoData ?? '',
      categories: t.categories.map((category) => ({
        ...category,
        tatamiLoads: categoryQueueLoads(category),
        draw: category.draw ? (({ contests, ...summary }) => summary)(category.draw) : null,
        historicalEntries: category.entries.filter((entry) => !!entry.archivedAt),
        entries: category.entries
          .filter((entry) => !entry.archivedAt)
          .map((entry) => ({
            ...entry,
            gender: entry.gender ?? category.gender,
          })),
      })),
    };
  }
  async create(dto: CreateTournamentDto, user: Principal) {
    if (dto.registration) validateSettings(dto.registration);
    if (!['ORGANIZER', 'SUPER_ADMIN'].includes(user.role))
      throw new ForbiddenException('FORBIDDEN');
    for (const v of [dto.startDate, dto.endDate])
      if (!Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v)
        throw new BadRequestException('Некорректная дата');
    if (dto.endDate < dto.startDate) throw new BadRequestException('Дата окончания раньше начала');
    if (!dto.name.trim() || !dto.city.trim() || !dto.venue.trim())
      throw new BadRequestException('Заполните обязательные поля');
    return this.db
      .$transaction(async (tx) => {
        await assertSessionIdentity(tx, user);
        const receipt = await this.receipt(tx, null, dto, 'CREATE', user);
        if (receipt) return receipt.response;
        await assertUnusedCommandIds(tx, [dto.id], null);
        const { id: commandId, registration, ...fields } = dto;
        // The newly inserted row is exclusively owned by this transaction. No
        // other mutation/outbox writer can lock this Tournament before commit.
        const result = await tx.tournament.create({
          data: {
            ...fields,
            rulesSnapshot: json(currentProfile()),
            ...(dto.registration ? { registrationSettings: json(dto.registration) } : {}),
            ownerId: user.id,
            name: dto.name.trim(),
            city: dto.city.trim(),
            venue: dto.venue.trim(),
            tatamis: {
              create: Array.from({ length: dto.tatamiCount }, (_, i) => ({ number: i + 1 })),
            },
          },
        });
        return this.record(tx, result.id, dto, 'CREATE', user, result, 'roster');
      })
      .catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw new ConflictException('COMMAND_ID_REUSED');
        throw error;
      });
  }
  async category(id: string, dto: CreateCategoryDto, user: Principal) {
    await this.auth.owner(user, id);
    const upperBound = dto.maxWeightGrams !== null && dto.minWeightGrams == null;
    const lowerBound = dto.maxWeightGrams === null && dto.minWeightGrams != null;
    if (!upperBound && !lowerBound) throw new BadRequestException('INVALID_WEIGHT_BOUNDS');
    if (dto.birthYearFrom > dto.birthYearTo)
      throw new BadRequestException('Неверный диапазон годов');
    if (!dto.name.trim()) throw new BadRequestException('Укажите название');
    try {
      return await this.db.$transaction(async (tx) => {
        await lockAdminMutation(tx, user, id);
        const receipt = await this.receipt(tx, id, dto, 'CATEGORY', user);
        if (receipt) return receipt.response;
        const current = await this.requireRevision(tx, id, dto);
        if (current.status !== 'DRAFT')
          throw new ConflictException('Настройки турнира заблокированы');
        const policy = profile(current.rulesSnapshot).drawPolicy;
        if (policy && dto.format === 'SINGLE_ELIMINATION')
          throw new BadRequestException('FORMAT_UNSUPPORTED');
        const format = ['TWO_FORMATS', 'KNOCKOUT_FROM_FIVE'].includes(policy ?? '')
          ? 'REPECHAGE'
          : (dto.format ?? (policy ? 'REPECHAGE' : 'SINGLE_ELIMINATION'));
        if (policy && format === 'SINGLE_ELIMINATION')
          throw new BadRequestException('FORMAT_UNSUPPORTED');
        const { id: commandId, expectedRevision, ...fields } = dto;
        const category = await tx.category.create({
          data: { ...fields, format, name: dto.name.trim(), tournamentId: id },
        });
        const updated = await tx.tournament.update({
          where: { id },
          data: { administrationRevision: { increment: 1 } },
        });
        await tx.auditEvent.create({
          data: {
            actorId: user.id,
            tournamentId: id,
            entityId: category.id,
            action: 'CATEGORY_CREATED',
            payload: JSON.parse(JSON.stringify(dto)),
          },
        });
        return this.record(
          tx,
          id,
          dto,
          'CATEGORY',
          user,
          { ...category, administrationRevision: updated.administrationRevision },
          'roster',
        );
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('Категория с таким названием уже существует');
      throw e;
    }
  }
  async entry(id: string, categoryId: string, dto: CreateEntryDto, user: Principal) {
    return this.roster.admitSingle(id, categoryId, dto, user);
  }
}
