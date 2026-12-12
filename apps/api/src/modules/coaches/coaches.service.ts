import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseService } from '../../database/database.service.js';
import { AuthService } from '../auth/auth.service.js';
import type { Principal } from '../auth/auth.types.js';
import { assertSessionIdentity, lockAdminMutation } from '../auth/access-guards.js';
import { assertUnusedCommandIds, lockCommandIds } from '../matches/command-ids.js';
import { AdjustmentService } from '../roster/adjustment.service.js';
import { enqueueLive } from '../matches/live-outbox.js';
import { normalizedName } from '../roster/roster-validation.js';
import { profileAgreement, profileAgreementHash } from './profile-agreement.js';
import {
  applicationRows,
  decryptIdentity,
  encryptIdentity,
  json,
  digest,
  quotedTerms,
  readFileData,
  settings,
  validateSettings,
} from './coach-model.js';
import type {
  ReviewApplicationRowDto,
  PaymentRequestDto,
  SupplementReceiptDto,
  PaymentRequestActionDto,
  AmendApplicationDto,
  AcceptRowDto,
  ApplicationDraftDto,
  CoachCommandDto,
  CoachProfileDto,
  CoachAgreementDto,
  IdentityUploadDto,
  SettingsCommandDto,
  SubmitApplicationDto,
  PaymentApproveDto,
  PaymentReportDto,
  ReviewApplicationDto,
  CoachRequestDto,
  ResolveCoachRequestDto,
} from './coaches.dto.js';
@Injectable()
export class CoachesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly auth: AuthService,
    private readonly adjustments: AdjustmentService,
  ) {}
  private coach(user: Principal) {
    if (!['COACH', 'SUPER_ADMIN', 'ORGANIZER'].includes(user.role))
      throw new ForbiddenException('FORBIDDEN');
  }
  private async record<T, D extends { id: string }>(
    tx: Prisma.TransactionClient,
    user: Principal,
    scope: string,
    dto: D,
    type: string,
    action: () => Promise<T>,
  ): Promise<T> {
    await lockCommandIds(tx, [dto.id]);
    const old = await tx.coachCommand.findUnique({ where: { id: dto.id } });
    if (old) {
      if (
        old.actorId !== user.id ||
        old.scope !== scope ||
        old.type !== type ||
        !isDeepStrictEqual(old.command, json(dto))
      )
        throw new ConflictException('COMMAND_ID_REUSED');
      return old.response as T;
    }
    await assertUnusedCommandIds(tx, [dto.id], null);
    const result = await action();
    await tx.coachCommand.create({
      data: {
        id: dto.id,
        actorId: user.id,
        scope,
        type,
        command: json(dto),
        response: json(result),
      },
    });
    await tx.auditEvent.create({
      data: {
        actorId: user.id,
        tournamentId: scope,
        entityId: scope,
        action: 'COACH_' + type,
        payload: { commandId: dto.id, response: json(result) },
      },
    });
    return result;
  }
  private async application(
    tx: Prisma.TransactionClient,
    id: string,
    user: Principal,
    admin = false,
  ) {
    const app = await tx.coachApplication.findUnique({
      where: { id },
      include: { requests: { orderBy: { createdAt: 'desc' } } },
    });
    if (!app) throw new NotFoundException('APPLICATION_NOT_FOUND');
    if (admin || app.coachId !== user.id) await this.auth.owner(user, app.tournamentId);
    return app;
  }
  private revision(actual: number, expected: number) {
    if (actual !== expected) throw new ConflictException('VERSION_CONFLICT');
  }
  private async notify(
    tx: Prisma.TransactionClient,
    app: { id: string; coachId: string | null },
    kind: string,
    message = '',
    data: Record<string, unknown> = {},
  ) {
    if (!app.coachId) return;
    await tx.coachNotification.create({
      data: { applicationId: app.id, userId: app.coachId, kind, message, data: json(data) },
    });
  }
  async notifications(user: Principal) {
    this.coach(user);
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user, false);
      return tx.coachNotification.findMany({
        where: { userId: user.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          application: { select: { clubName: true, tournament: { select: { name: true } } } },
        },
      });
    });
  }
  async readNotification(id: string, dto: CoachCommandDto, user: Principal) {
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user);
      const n = await tx.coachNotification.findFirst({ where: { id, userId: user.id } });
      if (!n) throw new NotFoundException('NOTIFICATION_NOT_FOUND');
      return this.record(
        tx,
        user,
        n.applicationId,
        { ...dto, notificationId: id },
        'NOTIFICATION_READ',
        async () => {
          await tx.coachNotification.updateMany({
            where: { id, userId: user.id, readAt: null },
            data: { readAt: new Date() },
          });
          const saved = await tx.coachNotification.findUniqueOrThrow({ where: { id } });
          return { id, readAt: saved.readAt?.toISOString() ?? null };
        },
      );
    });
  }
  private async withCurrentEntries<
    T extends {
      tournamentId: string;
      rows: Prisma.JsonValue;
      paymentReceiptBytes?: Uint8Array | null;
    },
  >(tx: Prisma.TransactionClient, applications: T[]) {
    const links = applications
      .map((a) => ({
        category: { tournamentId: a.tournamentId },
        id: { in: applicationRows(a.rows).flatMap((r) => (r.entryId ? [r.entryId] : [])) },
      }))
      .filter((a) => a.id.in.length);
    const entries = links.length
      ? await tx.entry.findMany({
          where: { OR: links },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            birthYear: true,
            gender: true,
            club: true,
            categoryId: true,
            archivedAt: true,
            category: { select: { name: true, tournamentId: true } },
          },
        })
      : [];
    return applications.map((a) => {
      const { paymentReceiptBytes, ...safe } = a;
      return {
        ...safe,
        hasPaymentReceipt: !!paymentReceiptBytes,
        currentEntries: entries
          .filter(
            (e) =>
              e.category.tournamentId === a.tournamentId &&
              applicationRows(a.rows).some((r) => r.entryId === e.id),
          )
          .map(({ category, ...e }) => ({ ...e, categoryName: category.name })),
      };
    });
  }
  async profile(user: Principal) {
    this.coach(user);
    const p = await this.db.coachProfile.findUnique({
      where: { userId: user.id },
      select: {
        userId: true,
        clubName: true,
        revision: true,
        identityMime: true,
        identityUploadedAt: true,
        agreementConsent: true,
      },
    });
    const u = await this.db.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { name: true, phone: true, phoneVerifiedAt: true },
    });
    return {
      ...u,
      ...p,
      revision: p?.revision ?? 0,
      hasIdentity: !!p?.identityUploadedAt,
      agreement: { ...profileAgreement, termsHash: profileAgreementHash },
      hasAgreement:
        (p?.agreementConsent as { termsHash?: string } | null)?.termsHash === profileAgreementHash,
    };
  }
  async acceptAgreement(dto: CoachAgreementDto, user: Principal) {
    this.coach(user);
    if (!dto.accepted) throw new BadRequestException('RESPONSIBILITY_REQUIRED');
    if (dto.termsHash !== profileAgreementHash) throw new ConflictException('TERMS_CHANGED');
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user);
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${user.id} FOR UPDATE`;
      return this.record(tx, user, 'profile:' + user.id, dto, 'PROFILE_AGREEMENT', async () => {
        const p = await tx.coachProfile.findUnique({ where: { userId: user.id } });
        if (!p?.identityBytes) throw new ConflictException('IDENTITY_REQUIRED');
        this.revision(p.revision, dto.expectedRevision);
        const signer = await tx.user.findUniqueOrThrow({
          where: { id: user.id },
          select: { name: true, phone: true },
        });
        const consent = {
          ...profileAgreement,
          termsHash: profileAgreementHash,
          actorId: user.id,
          signerName: signer.name,
          phone: signer.phone,
          clubName: p.clubName,
          acceptedAt: new Date().toISOString(),
          method: 'BUTTON_CONFIRMATION',
        };
        const updated = await tx.coachProfile.update({
          where: { userId: user.id },
          data: {
            agreementConsent: consent,
            revision: { increment: 1 },
          },
        });
        return { revision: updated.revision, hasAgreement: true, agreementConsent: consent };
      });
    });
  }
  async saveProfile(dto: CoachProfileDto, user: Principal) {
    this.coach(user);
    if (!dto.name.trim() || !dto.clubName.trim()) throw new BadRequestException('NAME_REQUIRED');
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user);
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${user.id} FOR UPDATE`;
      return this.record(tx, user, 'profile:' + user.id, dto, 'PROFILE', async () => {
        const p = await tx.coachProfile.findUnique({ where: { userId: user.id } });
        this.revision(p?.revision ?? 0, dto.expectedRevision);
        await tx.user.update({ where: { id: user.id }, data: { name: dto.name.trim() } });
        const result = await tx.coachProfile.upsert({
          where: { userId: user.id },
          create: { userId: user.id, clubName: dto.clubName.trim(), revision: 1 },
          update: { clubName: dto.clubName.trim(), revision: { increment: 1 } },
        });
        return { revision: result.revision };
      });
    });
  }
  async uploadIdentity(dto: IdentityUploadDto, user: Principal) {
    this.coach(user);
    const file = readFileData(dto.data),
      encrypted = encryptIdentity(file.bytes, user.id);
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user);
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${user.id} FOR UPDATE`;
      const command = { ...dto, data: digest(dto.data) };
      return this.record(tx, user, 'profile:' + user.id, command, 'IDENTITY', async () => {
        const p = await tx.coachProfile.findUnique({ where: { userId: user.id } });
        if (!p) throw new ConflictException('PROFILE_REQUIRED');
        this.revision(p.revision, dto.expectedRevision);
        const updated = await tx.coachProfile.update({
          where: { userId: user.id },
          data: {
            identityBytes: encrypted,
            identityMime: file.mime,
            identityUploadedAt: new Date(),
            revision: { increment: 1 },
          },
        });
        return { revision: updated.revision, hasIdentity: true };
      });
    });
  }
  async identity(userId: string, user: Principal) {
    this.coach(user);
    if (userId !== user.id && user.role !== 'SUPER_ADMIN') {
      const linked = await this.db.coachApplication.findFirst({
        where: { coachId: userId, status: { not: 'DRAFT' }, tournament: { ownerId: user.id } },
      });
      if (!linked) throw new ForbiddenException('FORBIDDEN');
    }
    const p = await this.db.coachProfile.findUnique({ where: { userId } });
    if (!p?.identityBytes || !p.identityMime) throw new NotFoundException('DOCUMENT_NOT_FOUND');
    await this.db.auditEvent.create({
      data: {
        actorId: user.id,
        tournamentId: 'SYSTEM',
        entityId: userId,
        action: 'COACH_IDENTITY_VIEWED',
        payload: {},
      },
    });
    return { mime: p.identityMime, bytes: decryptIdentity(p.identityBytes, userId) };
  }
  async directory(user: Principal) {
    if (!['SUPER_ADMIN', 'ORGANIZER'].includes(user.role))
      throw new ForbiddenException('FORBIDDEN');
    const profiles = await this.db.coachProfile.findMany({
      where:
        user.role === 'SUPER_ADMIN'
          ? {}
          : {
              user: {
                coachApplications: {
                  some: { status: { not: 'DRAFT' }, tournament: { ownerId: user.id } },
                },
              },
            },
      select: {
        userId: true,
        clubName: true,
        identityUploadedAt: true,
        user: { select: { name: true, phone: true, phoneVerifiedAt: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const manual = await this.db.coachApplication.findMany({
      where: {
        source: 'ADMIN',
        ...(user.role === 'SUPER_ADMIN' ? {} : { tournament: { ownerId: user.id } }),
      },
      select: { id: true, tournamentId: true, coachName: true, clubName: true },
      orderBy: { createdAt: 'desc' },
    });
    return [
      ...profiles.map((p) => ({ ...p, hasIdentity: !!p.identityUploadedAt })),
      ...manual.map((a) => ({
        userId: null,
        manualApplicationId: a.id,
        tournamentId: a.tournamentId,
        clubName: a.clubName,
        hasIdentity: false,
        user: { name: a.coachName, phone: null, phoneVerifiedAt: null },
      })),
    ];
  }
  async directoryDetail(id: string, kind: 'profile' | 'manual', user: Principal) {
    if (!['SUPER_ADMIN', 'ORGANIZER'].includes(user.role))
      throw new ForbiddenException('FORBIDDEN');
    return this.db.$transaction(
      async (tx) => {
        await assertSessionIdentity(tx, user, false);
        const applications = await tx.coachApplication.findMany({
          where: {
            ...(kind === 'profile'
              ? { coachId: id, status: { not: 'DRAFT' } }
              : { id, source: 'ADMIN' }),
            ...(user.role === 'SUPER_ADMIN' ? {} : { tournament: { ownerId: user.id } }),
          },
          include: {
            tournament: {
              select: {
                id: true,
                name: true,
                status: true,
                startDate: true,
                endDate: true,
                archivedAt: true,
              },
            },
            requests: { orderBy: { createdAt: 'desc' } },
            payments: {
              select: { id: true, amountTenge: true, createdAt: true },
              orderBy: { createdAt: 'desc' },
            },
          },
          orderBy: { createdAt: 'desc' },
        });
        if (user.role !== 'SUPER_ADMIN' && !applications.length)
          throw new ForbiddenException('FORBIDDEN');
        let profile;
        if (kind === 'profile') {
          const p = await tx.coachProfile.findUnique({
            where: { userId: id },
            select: {
              userId: true,
              clubName: true,
              identityMime: true,
              identityUploadedAt: true,
              agreementConsent: true,
              user: { select: { name: true, phone: true, createdAt: true } },
            },
          });
          if (!p) throw new NotFoundException('COACH_NOT_FOUND');
          profile = {
            id: p.userId,
            name: p.user.name,
            phone: p.user.phone,
            clubName: p.clubName,
            registeredAt: p.user.createdAt,
            identityMime: p.identityMime,
            identityUploadedAt: p.identityUploadedAt,
            hasIdentity: !!p.identityUploadedAt,
            hasAccount: true,
            agreementConsent: p.agreementConsent,
          };
        } else {
          const app = applications[0];
          if (!app) throw new NotFoundException('APPLICATION_NOT_FOUND');
          profile = {
            id: app.id,
            name: app.coachName,
            phone: null,
            clubName: app.clubName,
            registeredAt: app.createdAt,
            identityMime: null,
            identityUploadedAt: null,
            hasIdentity: false,
            hasAccount: false,
          };
        }
        return {
          profile,
          applications: (await this.withCurrentEntries(tx, applications)).map((a) => ({
            ...a,
            conditions: a.conditions
              ? (({ qrData, ...conditions }) => conditions)(
                  a.conditions as Record<string, Prisma.JsonValue>,
                )
              : null,
          })),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  async catalog(user: Principal) {
    this.coach(user);
    const admin = ['SUPER_ADMIN', 'ORGANIZER'].includes(user.role);
    const tournaments = await this.db.tournament.findMany({
      where: admin
        ? user.role === 'SUPER_ADMIN'
          ? {}
          : { ownerId: user.id }
        : {
            OR: [
              { publishedAt: { not: null }, archivedAt: null },
              { coachApplications: { some: { coachId: user.id } } },
            ],
          },
      select: {
        id: true,
        name: true,
        status: true,
        archivedAt: true,
        publishedAt: true,
        startDate: true,
        endDate: true,
        city: true,
        venue: true,
        registrationSettings: true,
        categories: {
          select: { id: true, name: true, gender: true, birthYearFrom: true, birthYearTo: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return tournaments.map((t) => {
      const s = settings(t.registrationSettings);
      const registrationOpen =
        !!t.publishedAt &&
        !t.archivedAt &&
        t.status !== 'FINISHED' &&
        !!s?.open &&
        (!s.closesAt || Date.parse(s.closesAt) > Date.now());
      return {
        ...t,
        publiclyVisible: !!t.publishedAt,
        registrationOpen,
        registrationSettings: admin || t.publishedAt ? s : null,
      };
    });
  }
  async getSettings(id: string, user: Principal) {
    await this.auth.owner(user, id);
    const t = await this.db.tournament.findUniqueOrThrow({ where: { id } });
    return { settings: settings(t.registrationSettings), revision: t.administrationRevision };
  }
  async saveSettings(id: string, dto: SettingsCommandDto, user: Principal) {
    await this.auth.owner(user, id);
    validateSettings(dto.settings);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, id);
      return this.record(tx, user, id, dto, 'SETTINGS', async () => {
        const t = await tx.tournament.findUniqueOrThrow({ where: { id } });
        if (t.archivedAt) throw new ConflictException('TOURNAMENT_ARCHIVED');
        this.revision(t.administrationRevision, dto.expectedRevision);
        const updated = await tx.tournament.update({
          where: { id },
          data: {
            registrationSettings: json(dto.settings),
            administrationRevision: { increment: 1 },
          },
        });
        return { revision: updated.administrationRevision, settings: dto.settings };
      });
    });
  }
  async list(user: Principal, tournamentId?: string) {
    this.coach(user);
    if (tournamentId) await this.auth.owner(user, tournamentId);
    return this.db.$transaction(
      async (tx) => {
        await assertSessionIdentity(tx, user, false);
        const applications = await tx.coachApplication.findMany({
          where: tournamentId
            ? { tournamentId, OR: [{ source: 'ADMIN' }, { status: { not: 'DRAFT' } }] }
            : { coachId: user.id },
          include: {
            paymentRequests: {
              orderBy: { createdAt: 'desc' },
              include: {
                receipts: {
                  select: { id: true, mime: true, createdAt: true },
                  orderBy: { createdAt: 'desc' },
                },
              },
            },
            payments: {
              select: { id: true, amountTenge: true, createdAt: true },
              orderBy: { createdAt: 'asc' },
            },
            requests: { orderBy: { createdAt: 'desc' } },
            tournament: {
              select: {
                name: true,
                status: true,
                archivedAt: true,
                startDate: true,
                endDate: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        });
        return this.withCurrentEntries(tx, applications);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  private validateRows(rows: ApplicationDraftDto['rows']) {
    const duplicateKeys = new Set<string>();
    for (const row of rows) {
      const key = JSON.stringify([
        normalizedName(row.firstName),
        normalizedName(row.lastName),
        row.birthYear,
      ]);
      if (duplicateKeys.has(key)) throw new BadRequestException('DUPLICATE_ROWS');
      duplicateKeys.add(key);
      if (!row.firstName.trim() || !row.lastName.trim())
        throw new BadRequestException('NAME_REQUIRED');
    }
  }
  async draft(applicationId: string, dto: ApplicationDraftDto, user: Principal) {
    this.coach(user);
    if (!dto.coachName.trim() || !dto.clubName.trim())
      throw new BadRequestException('NAME_REQUIRED');
    const manual = dto.source === 'ADMIN';
    if (manual) await this.auth.owner(user, dto.tournamentId);
    return this.db.$transaction(async (tx) => {
      if (manual) await lockAdminMutation(tx, user, dto.tournamentId);
      else {
        await tx.$queryRaw`SELECT id FROM "Tournament" WHERE id=${dto.tournamentId} FOR UPDATE`;
        await assertSessionIdentity(tx, user);
      }
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${applicationId} FOR UPDATE`;
      return this.record(tx, user, applicationId, dto, 'DRAFT', async () => {
        const old = await tx.coachApplication.findUnique({ where: { id: applicationId } });
        if (old) {
          if (
            old.tournamentId !== dto.tournamentId ||
            (manual ? old.source !== 'ADMIN' : old.coachId !== user.id)
          )
            throw new ForbiddenException('FORBIDDEN');
          if (!['DRAFT', 'NEEDS_CHANGES'].includes(old.status))
            throw new ConflictException('APPLICATION_SUBMITTED_LOCKED');
          this.revision(old.revision, dto.expectedRevision);
        } else {
          this.revision(0, dto.expectedRevision);
          if (
            !manual &&
            (await tx.coachApplication.findFirst({
              where: { tournamentId: dto.tournamentId, coachId: user.id },
            }))
          )
            throw new ConflictException('APPLICATION_ALREADY_EXISTS');
        }
        const t = await tx.tournament.findUniqueOrThrow({ where: { id: dto.tournamentId } });
        if (t.archivedAt || t.status === 'FINISHED')
          throw new ConflictException('TOURNAMENT_READ_ONLY');
        const s = settings(t.registrationSettings);
        if (
          !manual &&
          (!t.publishedAt || !s?.open || (s.closesAt && Date.parse(s.closesAt) < Date.now()))
        )
          throw new ConflictException('REGISTRATION_CLOSED');
        if (!manual) {
          const account = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
          if (user.role === 'COACH' && !account.phoneVerifiedAt)
            throw new ForbiddenException('PHONE_NOT_VERIFIED');
        }
        const categories = await tx.category.findMany({
          where: { tournamentId: dto.tournamentId, id: { in: dto.rows.map((r) => r.categoryId) } },
        });
        if (dto.rows.some((r) => !categories.some((c) => c.id === r.categoryId)))
          throw new BadRequestException('CATEGORY_NOT_FOUND');
        this.validateRows(dto.rows);
        if (
          old &&
          (old.paymentStatus === 'PAID' || (old.paidAmount ?? 0) > 0) &&
          (old.conditions as { priceUnit: string })?.priceUnit === 'ATHLETE' &&
          applicationRows(old.rows).length !== dto.rows.length
        )
          throw new ConflictException('PAID_COMPOSITION_LOCKED');
        const data = {
          coachName: manual ? dto.coachName.trim() : user.name,
          clubName: dto.clubName.trim(),
          rows: json(dto.rows),
          rowReviews: {},
          status: 'DRAFT',
          revision: old ? { increment: 1 } : 1,
        };
        const app = old
          ? await tx.coachApplication.update({ where: { id: applicationId }, data })
          : await tx.coachApplication.create({
              data: {
                ...data,
                revision: 1,
                id: applicationId,
                tournamentId: dto.tournamentId,
                coachId: manual ? null : user.id,
                createdById: user.id,
                source: manual ? 'ADMIN' : 'COACH',
              },
            });
        return { id: app.id, revision: app.revision };
      });
    });
  }
  async terms(id: string, user: Principal) {
    const app = await this.application(this.db, id, user);
    const t = await this.db.tournament.findUniqueOrThrow({ where: { id: app.tournamentId } });
    const s = settings(t.registrationSettings);
    if (!s) throw new ConflictException('REGISTRATION_NOT_CONFIGURED');
    const conditions =
      (app.paymentStatus === 'PAID' || (app.paidAmount ?? 0) > 0) && app.conditions
        ? app.conditions
        : quotedTerms(s, applicationRows(app.rows).length);
    return { conditions, termsHash: digest(conditions), revision: app.revision };
  }
  async submit(id: string, dto: SubmitApplicationDto, user: Principal) {
    const file = dto.receiptData ? readFileData(dto.receiptData) : null;
    const command = {
      ...dto,
      ...(dto.receiptData ? { receiptData: digest(dto.receiptData) } : {}),
    };
    return this.db.$transaction(async (tx) => {
      const initial = await this.application(tx, id, user);
      await tx.$queryRaw`SELECT id FROM "Tournament" WHERE id=${initial.tournamentId} FOR UPDATE`;
      await assertSessionIdentity(tx, user);
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
      return this.record(tx, user, id, command, 'SUBMIT', async () => {
        const app = await this.application(tx, id, user);
        this.revision(app.revision, dto.expectedRevision);
        if (app.source === 'COACH' && app.coachId !== user.id)
          throw new ForbiddenException('COACH_SUBMISSION_OWNER_REQUIRED');
        if (app.status !== 'DRAFT') throw new ConflictException('APPLICATION_SUBMITTED_LOCKED');
        if (!dto.accepted) throw new BadRequestException('RESPONSIBILITY_REQUIRED');
        const t = await tx.tournament.findUniqueOrThrow({ where: { id: app.tournamentId } });
        if (t.archivedAt || t.status === 'FINISHED')
          throw new ConflictException('TOURNAMENT_READ_ONLY');
        const s = settings(t.registrationSettings);
        if (!s) throw new ConflictException('REGISTRATION_NOT_CONFIGURED');
        if (
          app.source === 'COACH' &&
          (!s.open || !t.publishedAt || (s.closesAt && Date.parse(s.closesAt) < Date.now()))
        )
          throw new ConflictException('REGISTRATION_CLOSED');
        const conditions =
          (app.paymentStatus === 'PAID' || (app.paidAmount ?? 0) > 0) && app.conditions
            ? app.conditions
            : quotedTerms(s, applicationRows(app.rows).length);
        if (dto.termsHash !== digest(conditions)) throw new ConflictException('TERMS_CHANGED');
        if (
          app.paymentStatus !== 'PAID' &&
          !(app.source === 'COACH' && (app.paidAmount ?? 0) > 0) &&
          !file
        )
          throw new ConflictException('PAYMENT_RECEIPT_REQUIRED');
        if (
          app.source === 'COACH' &&
          (app.paidAmount ?? 0) > 0 &&
          app.paymentStatus !== 'PAID' &&
          file
        )
          throw new ConflictException('SUPPLEMENT_REQUEST_REQUIRED');
        const receipt = file
          ? {
              paymentReceiptBytes: encryptIdentity(file.bytes, 'receipt:' + id),
              paymentReceiptMime: file.mime,
              paymentReceiptTermsHash: dto.termsHash,
            }
          : {};
        if (app.source === 'COACH') {
          await tx.$queryRaw`SELECT id FROM "User" WHERE id=${app.coachId} FOR UPDATE`;
          const p = await tx.coachProfile.findUnique({ where: { userId: app.coachId! } });
          if (!p?.identityBytes) throw new ConflictException('IDENTITY_REQUIRED');
          if (
            (p.agreementConsent as { termsHash?: string } | null)?.termsHash !==
            profileAgreementHash
          )
            throw new ConflictException('PROFILE_AGREEMENT_REQUIRED');
        } else {
          await this.auth.owner(user, app.tournamentId);
          if (!dto.responsibilityBasis?.trim())
            throw new BadRequestException('RESPONSIBILITY_BASIS_REQUIRED');
        }
        const result = await tx.coachApplication.update({
          where: { id },
          data: {
            status: 'SUBMITTED',
            ...receipt,
            ...(app.paymentStatus !== 'PAID'
              ? {
                  paymentStatus:
                    app.source === 'COACH' && (app.paidAmount ?? 0) > 0 ? 'UNPAID' : 'CHECKING',
                }
              : {}),
            conditions: json(conditions),
            responsibility: {
              accepted: true,
              actorId: user.id,
              signerName: user.name,
              method: app.source === 'COACH' ? 'COACH_CONFIRMATION' : 'ADMIN_RECORD',
              clubName: app.clubName,
              coachName: app.coachName,
              basis: dto.responsibilityBasis ?? '',
              termsHash: dto.termsHash,
              acceptedAt: new Date().toISOString(),
              ...(app.source === 'COACH'
                ? {
                    profileAgreement: (
                      await tx.coachProfile.findUniqueOrThrow({ where: { userId: app.coachId! } })
                    ).agreementConsent,
                  }
                : {}),
            },
            submittedAt: new Date(),
            revision: { increment: 1 },
          },
        });
        await tx.coachSubmission.create({
          data: {
            applicationId: id,
            revision: result.revision,
            rows: json(result.rows),
            conditions: result.conditions!,
            responsibility: result.responsibility!,
            paymentReceiptBytes: result.paymentReceiptBytes,
            paymentReceiptMime: result.paymentReceiptMime,
            ...(app.coachId
              ? await (async () => {
                  const p = await tx.coachProfile.findUnique({ where: { userId: app.coachId! } });
                  return { identityBytes: p?.identityBytes, identityMime: p?.identityMime };
                })()
              : {}),
          },
        });
        await this.notify(tx, app, 'SUBMITTED');
        return { id, revision: result.revision };
      });
    });
  }
  async reportPayment(id: string, dto: PaymentReportDto, user: Principal) {
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user);
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
      return this.record(tx, user, id, dto, 'PAYMENT_REPORT', async () => {
        const a = await this.application(tx, id, user);
        this.revision(a.revision, dto.expectedRevision);
        if (a.source === 'COACH' && (a.paidAmount ?? 0) > 0)
          throw new ConflictException('SUPPLEMENT_REQUEST_REQUIRED');
        if (a.status !== 'SUBMITTED' || a.paymentStatus === 'PAID')
          throw new ConflictException('PAYMENT_REPORT_LOCKED');
        const app = await tx.coachApplication.update({
          where: { id },
          data: { paymentStatus: 'CHECKING', paymentNote: dto.note, revision: { increment: 1 } },
        });
        return { id, revision: app.revision };
      });
    });
  }
  async paymentReceipt(id: string, user: Principal, submissionId?: string) {
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user, false);
      await this.application(tx, id, user);
      const file = submissionId
        ? await tx.coachSubmission.findFirst({ where: { id: submissionId, applicationId: id } })
        : await tx.coachApplication.findUnique({ where: { id } });
      if (!file?.paymentReceiptBytes || !file.paymentReceiptMime)
        throw new NotFoundException('DOCUMENT_NOT_FOUND');
      await tx.auditEvent.create({
        data: {
          actorId: user.id,
          tournamentId: (await this.application(tx, id, user)).tournamentId,
          entityId: submissionId ?? id,
          action: 'COACH_PAYMENT_RECEIPT_VIEWED',
          payload: { applicationId: id },
        },
      });
      return {
        mime: file.paymentReceiptMime,
        bytes: decryptIdentity(file.paymentReceiptBytes, 'receipt:' + id),
      };
    });
  }
  async approvePayment(id: string, dto: PaymentApproveDto, user: Principal) {
    const a = await this.application(this.db, id, user, true);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, a.tournamentId);
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
      return this.record(tx, user, id, dto, 'PAYMENT_APPROVE', async () => {
        const app = await this.application(tx, id, user, true);
        this.revision(app.revision, dto.expectedRevision);
        if (app.status !== 'SUBMITTED' || app.paymentStatus === 'PAID' || !app.conditions)
          throw new ConflictException('PAYMENT_LOCKED');
        const quote = app.conditions as { amountTenge: number; recipient: string };
        const openRequest = await tx.coachPaymentRequest.findFirst({
          where: { applicationId: id, status: { in: ['REQUESTED', 'CHECKING'] } },
        });
        const request = dto.paymentRequestId
          ? await tx.coachPaymentRequest.findFirst({
              where: { id: dto.paymentRequestId, applicationId: id },
            })
          : null;
        if (
          (app.source === 'COACH' && (app.paidAmount ?? 0) > 0) ||
          openRequest ||
          dto.paymentRequestId
        ) {
          if (
            !request ||
            request.status !== 'CHECKING' ||
            request.amountTenge !== dto.amountTenge ||
            request.targetAmount !== quote.amountTenge ||
            request.paidBefore !== (app.paidAmount ?? 0)
          )
            throw new ConflictException('SUPPLEMENT_REQUEST_REQUIRED');
          if (!(await tx.coachPaymentReceipt.count({ where: { requestId: request.id } })))
            throw new ConflictException('PAYMENT_RECEIPT_REQUIRED');
        }
        if (dto.amountTenge !== quote.amountTenge - (app.paidAmount ?? 0))
          throw new BadRequestException('PAYMENT_AMOUNT_MISMATCH');
        if (dto.transactionReference.trim().length < 3)
          throw new BadRequestException('PAYMENT_REFERENCE_REQUIRED');
        const reference = digest(['kaspi', normalizedName(dto.transactionReference)]);
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${reference}, 0))`;
        if (await tx.coachPayment.findUnique({ where: { reference } }))
          throw new ConflictException('PAYMENT_ALREADY_USED');
        await tx.coachPayment.create({
          data: { applicationId: id, reference, amountTenge: dto.amountTenge, actorId: user.id },
        });
        const result = await tx.coachApplication.update({
          where: { id },
          data: {
            paymentStatus: 'PAID',
            paymentReference: reference,
            paidAmount: (app.paidAmount ?? 0) + dto.amountTenge,
            paidById: user.id,
            paidAt: new Date(),
            paymentNote: dto.transactionReference,
            revision: { increment: 1 },
          },
        });
        if (request)
          await tx.coachPaymentRequest.update({
            where: { id: request.id },
            data: { status: 'CONFIRMED' },
          });
        await this.notify(tx, app, 'PAYMENT_CONFIRMED', '', { amountTenge: dto.amountTenge });
        return { id, revision: result.revision };
      });
    });
  }
  async review(id: string, dto: ReviewApplicationDto, user: Principal) {
    const a = await this.application(this.db, id, user, true);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, a.tournamentId);
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
      return this.record(tx, user, id, dto, 'REVIEW', async () => {
        const app = await this.application(tx, id, user, true);
        this.revision(app.revision, dto.expectedRevision);
        if (app.status !== 'SUBMITTED' || applicationRows(app.rows).some((r) => r.entryId))
          throw new ConflictException('APPLICATION_REVIEW_LOCKED');
        const result = await tx.coachApplication.update({
          where: { id },
          data: {
            status: dto.action === 'RETURN' ? 'NEEDS_CHANGES' : 'CANCELLED',
            reviewNote: dto.note,
            revision: { increment: 1 },
          },
        });
        await tx.coachPaymentRequest.updateMany({
          where: { applicationId: id, status: { in: ['REQUESTED', 'CHECKING'] } },
          data: { status: 'CANCELLED' },
        });
        await this.notify(
          tx,
          app,
          dto.action === 'RETURN' ? 'NEEDS_CHANGES' : 'CANCELLED',
          dto.note,
        );
        return { id, revision: result.revision };
      });
    });
  }
  private addDto(app: { id: string; rows: Prisma.JsonValue }, rowId: string, clubId: string) {
    const row = applicationRows(app.rows).find((r) => r.id === rowId);
    if (!row || row.entryId) throw new ConflictException('APPLICATION_ROW_LOCKED');
    return {
      action: 'ADD' as const,
      proposedEntryId: row.id,
      categoryId: row.categoryId,
      clubId,
      firstName: row.firstName,
      lastName: row.lastName,
      birthYear: row.birthYear,
      gender: row.gender,
      reason: 'Заявка ' + app.id,
    };
  }
  private assertRowReview(app: { rowReviews: Prisma.JsonValue }, rowId: string) {
    const review = (app.rowReviews as Record<string, { status: string }> | null)?.[rowId];
    if (review && review.status !== 'PENDING') throw new ConflictException('ROW_REVIEW_REQUIRED');
  }
  async reviewRow(id: string, rowId: string, dto: ReviewApplicationRowDto, user: Principal) {
    const initial = await this.application(this.db, id, user, true);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, initial.tournamentId);
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
      return this.record(tx, user, id, { ...dto, rowId }, 'ROW_REVIEW', async () => {
        const app = await this.application(tx, id, user, true);
        this.revision(app.revision, dto.expectedRevision);
        const row = applicationRows(app.rows).find((r) => r.id === rowId);
        if (app.status !== 'SUBMITTED' || !row || row.entryId)
          throw new ConflictException('APPLICATION_REVIEW_LOCKED');
        const reviews = {
          ...(app.rowReviews as Record<string, unknown>),
          [rowId]: {
            status: dto.status,
            note: dto.note ?? '',
            actorId: user.id,
            createdAt: new Date().toISOString(),
          },
        };
        const saved = await tx.coachApplication.update({
          where: { id },
          data: { rowReviews: json(reviews), revision: { increment: 1 } },
        });
        await this.notify(tx, app, 'ROW_REVIEW', dto.note ?? '', {
          rowId,
          status: dto.status,
          firstName: row.firstName,
          lastName: row.lastName,
        });
        return { id: rowId, revision: saved.revision };
      });
    });
  }
  async rowPreview(id: string, rowId: string, clubId: string, user: Principal) {
    const a = await this.application(this.db, id, user, true);
    if (a.status !== 'SUBMITTED' || a.paymentStatus !== 'PAID' || !a.responsibility)
      throw new ConflictException('PAID_SUBMITTED_APPLICATION_REQUIRED');
    this.assertRowReview(a, rowId);
    const preview = await this.adjustments.preview(
      a.tournamentId,
      this.addDto(a, rowId, clubId),
      user,
    );
    return { ...preview, applicationRevision: a.revision };
  }
  async acceptRow(id: string, rowId: string, dto: AcceptRowDto, user: Principal) {
    const a = await this.application(this.db, id, user, true);
    return this.db.$transaction(
      async (tx) => {
        await lockAdminMutation(tx, user, a.tournamentId);
        await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
        return this.record(tx, user, id, { ...dto, rowId }, 'ACCEPT_ROW', async () => {
          const app = await this.application(tx, id, user, true);
          this.revision(app.revision, dto.expectedRevision);
          if (app.status !== 'SUBMITTED' || app.paymentStatus !== 'PAID' || !app.responsibility)
            throw new ConflictException('PAID_SUBMITTED_APPLICATION_REQUIRED');
          this.assertRowReview(app, rowId);
          const add = this.addDto(app, rowId, dto.clubId);
          const hex = digest(['application-roster', dto.id]);
          const commandId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
          const result = await this.adjustments.commitInTransaction(
            tx,
            app.tournamentId,
            {
              ...add,
              id: commandId,
              expectedRevision: dto.rosterRevision,
              impactToken: dto.impactToken,
            },
            user,
          );
          const rows = applicationRows(app.rows).map((r) =>
            r.id === rowId ? { ...r, entryId: add.proposedEntryId } : r,
          );
          const updated = await tx.coachApplication.update({
            where: { id },
            data: {
              rows: json(rows),
              status: rows.every((r) => r.entryId) ? 'ACCEPTED' : 'SUBMITTED',
              revision: { increment: 1 },
            },
          });
          await this.notify(tx, app, 'ENTRY_ACCEPTED', '', {
            entryId: add.proposedEntryId,
            firstName: applicationRows(app.rows).find((r) => r.id === rowId)?.firstName,
            lastName: applicationRows(app.rows).find((r) => r.id === rowId)?.lastName,
            complete: updated.status === 'ACCEPTED',
          });
          await enqueueLive(tx, { tournamentId: app.tournamentId, kind: 'roster' });
          return {
            id,
            revision: updated.revision,
            entryId: (result as { entry: { id: string } }).entry.id,
          };
        });
      },
      { timeout: 30000 },
    );
  }
  async requestChange(id: string, dto: CoachRequestDto, user: Principal) {
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user);
      return this.record(tx, user, id, dto, 'REQUEST', async () => {
        const a = await this.application(tx, id, user);
        if (!['SUBMITTED', 'ACCEPTED'].includes(a.status))
          throw new ConflictException('APPLICATION_NOT_SUBMITTED');
        const r = await tx.coachRequest.create({
          data: {
            id: dto.id,
            applicationId: id,
            authorId: user.id,
            kind: dto.kind,
            description: dto.description,
          },
        });
        return { id: r.id };
      });
    });
  }
  async resolveRequest(
    id: string,
    requestId: string,
    dto: ResolveCoachRequestDto,
    user: Principal,
  ) {
    const a = await this.application(this.db, id, user, true);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, a.tournamentId);
      return this.record(tx, user, id, { ...dto, requestId }, 'REQUEST_RESOLVED', async () => {
        const r = await tx.coachRequest.findFirst({
          where: { id: requestId, applicationId: id, status: 'PENDING' },
        });
        if (!r) throw new ConflictException('REQUEST_ALREADY_RESOLVED');
        await tx.coachRequest.update({
          where: { id: requestId },
          data: {
            status: dto.status,
            resolution: dto.resolution,
            resolvedById: user.id,
            resolvedAt: new Date(),
          },
        });
        await this.notify(
          tx,
          a,
          dto.status === 'RESOLVED' ? 'REQUEST_RESOLVED' : 'REQUEST_REJECTED',
          dto.resolution,
          { requestId },
        );
        return { id: requestId };
      });
    });
  }
  async submissions(id: string, user: Principal) {
    await this.application(this.db, id, user);
    return this.db.coachSubmission.findMany({
      where: { applicationId: id },
      select: {
        id: true,
        revision: true,
        rows: true,
        conditions: true,
        responsibility: true,
        identityMime: true,
        paymentReceiptMime: true,
        createdAt: true,
      },
      orderBy: { revision: 'desc' },
    });
  }
  async submissionDocument(id: string, submissionId: string, user: Principal) {
    const app = await this.application(this.db, id, user);
    await this.db.$transaction((tx) => assertSessionIdentity(tx, user));
    const snapshot = await this.db.coachSubmission.findFirst({
      where: { id: submissionId, applicationId: id },
    });
    if (!snapshot?.identityBytes || !snapshot.identityMime || !app.coachId)
      throw new NotFoundException('DOCUMENT_NOT_FOUND');
    await this.db.auditEvent.create({
      data: {
        actorId: user.id,
        tournamentId: app.tournamentId,
        entityId: submissionId,
        action: 'COACH_SUBMISSION_IDENTITY_VIEWED',
        payload: { applicationId: id },
      },
    });
    return {
      mime: snapshot.identityMime,
      bytes: decryptIdentity(snapshot.identityBytes, app.coachId),
    };
  }
  async amend(id: string, dto: AmendApplicationDto, user: Principal) {
    if (!dto.coachName.trim() || !dto.clubName.trim())
      throw new BadRequestException('NAME_REQUIRED');
    const initial = await this.application(this.db, id, user, true);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, initial.tournamentId);
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
      return this.record(tx, user, id, dto, 'AMEND', async () => {
        if (!dto.responsibilityAccepted) throw new BadRequestException('RESPONSIBILITY_REQUIRED');
        const app = await this.application(tx, id, user, true);
        this.revision(app.revision, dto.expectedRevision);
        if (
          !['SUBMITTED', 'ACCEPTED', 'NEEDS_CHANGES'].includes(app.status) ||
          !app.conditions ||
          dto.tournamentId !== app.tournamentId
        )
          throw new ConflictException('APPLICATION_AMEND_LOCKED');
        const t = await tx.tournament.findUniqueOrThrow({ where: { id: app.tournamentId } });
        if (t.archivedAt || t.status === 'FINISHED')
          throw new ConflictException('TOURNAMENT_READ_ONLY');
        if (
          await tx.coachPaymentRequest.count({ where: { applicationId: id, status: 'CHECKING' } })
        )
          throw new ConflictException('PAYMENT_REVIEW_PENDING');
        const previous = applicationRows(app.rows);
        for (const old of previous.filter((r) => r.entryId)) {
          const next = dto.rows.find((r) => r.id === old.id);
          if (!next || !isDeepStrictEqual(json({ ...old, entryId: undefined }), json(next)))
            throw new ConflictException('EDIT_ACCEPTED_IN_ROSTER');
        }
        const categories = await tx.category.findMany({
          where: { tournamentId: app.tournamentId, id: { in: dto.rows.map((r) => r.categoryId) } },
        });
        if (dto.rows.some((r) => !categories.some((c) => c.id === r.categoryId)))
          throw new BadRequestException('CATEGORY_NOT_FOUND');
        this.validateRows(dto.rows);
        const rows = dto.rows.map((row) => ({
          ...row,
          ...(previous.find((r) => r.id === row.id)?.entryId
            ? { entryId: previous.find((r) => r.id === row.id)!.entryId }
            : {}),
        }));
        const conditions = quotedTerms(
          { ...(app.conditions as object), open: false } as Parameters<typeof quotedTerms>[0],
          rows.length,
        );
        const responsibility = {
          accepted: true,
          actorId: user.id,
          signerName: user.name,
          method: 'ADMIN_AMENDMENT',
          clubName: dto.clubName,
          coachName: dto.coachName,
          basis: dto.responsibilityBasis ?? '',
          acceptedAt: new Date().toISOString(),
          termsHash: digest(conditions),
        };
        const updated = await tx.coachApplication.update({
          where: { id },
          data: {
            coachName: dto.coachName.trim(),
            clubName: dto.clubName.trim(),
            rows: json(rows),
            rowReviews: json(
              Object.fromEntries(
                Object.entries((app.rowReviews ?? {}) as Record<string, unknown>).filter(
                  ([rowId]) => {
                    const old = previous.find((r) => r.id === rowId),
                      next = rows.find((r) => r.id === rowId);
                    return old && next && isDeepStrictEqual(json(old), json(next));
                  },
                ),
              ),
            ),
            conditions: json(conditions),
            responsibility,
            revision: { increment: 1 },
            status: rows.every((r) => r.entryId) ? 'ACCEPTED' : 'SUBMITTED',
            paymentStatus: (app.paidAmount ?? 0) >= conditions.amountTenge ? 'PAID' : 'UNPAID',
          },
        });
        const original = await tx.coachSubmission.findFirst({
          where: { applicationId: id },
          orderBy: { revision: 'desc' },
        });
        await tx.coachSubmission.create({
          data: {
            applicationId: id,
            revision: updated.revision,
            rows: json(rows),
            conditions: json(conditions),
            responsibility,
            identityBytes: original?.identityBytes,
            identityMime: original?.identityMime,
          },
        });
        await tx.coachPaymentRequest.updateMany({
          where: { applicationId: id, status: 'REQUESTED' },
          data: { status: 'CANCELLED' },
        });
        await this.notify(tx, app, 'ADMIN_AMENDED', dto.responsibilityBasis ?? '', {
          amountTenge: conditions.amountTenge,
          paidAmount: app.paidAmount ?? 0,
        });
        return { id, revision: updated.revision };
      });
    });
  }

  async requestPayment(id: string, dto: PaymentRequestDto, user: Principal) {
    const initial = await this.application(this.db, id, user, true);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, initial.tournamentId);
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
      return this.record(tx, user, id, dto, 'PAYMENT_REQUEST', async () => {
        const app = await this.application(tx, id, user, true);
        this.revision(app.revision, dto.expectedRevision);
        const t = await tx.tournament.findUniqueOrThrow({ where: { id: app.tournamentId } });
        if (t.archivedAt || t.status === 'FINISHED')
          throw new ConflictException('TOURNAMENT_READ_ONLY');
        const target = (app.conditions as { amountTenge?: number } | null)?.amountTenge ?? 0;
        const amount = target - (app.paidAmount ?? 0);
        if (app.source !== 'COACH' || app.status !== 'SUBMITTED' || amount <= 0)
          throw new ConflictException('SUPPLEMENT_NOT_REQUIRED');
        if (
          await tx.coachPaymentRequest.count({
            where: { applicationId: id, status: { in: ['REQUESTED', 'CHECKING'] } },
          })
        )
          throw new ConflictException('PAYMENT_REQUEST_EXISTS');
        const invoice = await tx.coachPaymentRequest.create({
          data: {
            id: dto.id,
            applicationId: id,
            amountTenge: amount,
            targetAmount: target,
            paidBefore: app.paidAmount ?? 0,
            conditions: app.conditions!,
            note: dto.note ?? '',
            createdById: user.id,
          },
        });
        const updated = await tx.coachApplication.update({
          where: { id },
          data: { revision: { increment: 1 } },
        });
        await this.notify(tx, app, 'PAYMENT_REQUESTED', dto.note ?? '', {
          requestId: invoice.id,
          amountTenge: amount,
        });
        return { id: invoice.id, revision: updated.revision, amountTenge: amount };
      });
    });
  }
  async uploadSupplement(
    id: string,
    requestId: string,
    dto: SupplementReceiptDto,
    user: Principal,
  ) {
    const file = readFileData(dto.receiptData);
    const command = { ...dto, requestId, receiptData: digest(dto.receiptData) };
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user);
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
      return this.record(tx, user, id, command, 'SUPPLEMENT_RECEIPT', async () => {
        const app = await this.application(tx, id, user);
        if (app.source !== 'COACH' || app.coachId !== user.id)
          throw new ForbiddenException('COACH_SUBMISSION_OWNER_REQUIRED');
        this.revision(app.revision, dto.expectedRevision);
        const t = await tx.tournament.findUniqueOrThrow({ where: { id: app.tournamentId } });
        if (t.archivedAt || t.status === 'FINISHED')
          throw new ConflictException('TOURNAMENT_READ_ONLY');
        const invoice = await tx.coachPaymentRequest.findFirst({
          where: { id: requestId, applicationId: id, status: 'REQUESTED' },
        });
        if (
          !invoice ||
          app.status !== 'SUBMITTED' ||
          invoice.targetAmount !== (app.conditions as { amountTenge: number })?.amountTenge ||
          invoice.paidBefore !== (app.paidAmount ?? 0)
        )
          throw new ConflictException('SUPPLEMENT_REQUEST_REQUIRED');
        await tx.coachPaymentReceipt.create({
          data: {
            id: dto.id,
            requestId,
            bytes: encryptIdentity(file.bytes, 'supplement:' + requestId),
            mime: file.mime,
            uploadedById: user.id,
          },
        });
        await tx.coachPaymentRequest.update({
          where: { id: requestId },
          data: { status: 'CHECKING' },
        });
        const updated = await tx.coachApplication.update({
          where: { id },
          data: { paymentStatus: 'CHECKING', revision: { increment: 1 } },
        });
        await this.notify(tx, app, 'RECEIPT_RECEIVED', '', { requestId });
        return { id: dto.id, revision: updated.revision };
      });
    });
  }
  async paymentRequestAction(
    id: string,
    requestId: string,
    dto: PaymentRequestActionDto,
    user: Principal,
  ) {
    const initial = await this.application(this.db, id, user, true);
    return this.db.$transaction(async (tx) => {
      await lockAdminMutation(tx, user, initial.tournamentId);
      await tx.$queryRaw`SELECT id FROM "CoachApplication" WHERE id=${id} FOR UPDATE`;
      return this.record(
        tx,
        user,
        id,
        { ...dto, requestId },
        'PAYMENT_REQUEST_ACTION',
        async () => {
          const app = await this.application(tx, id, user, true);
          this.revision(app.revision, dto.expectedRevision);
          const invoice = await tx.coachPaymentRequest.findFirst({
            where: { id: requestId, applicationId: id, status: { in: ['REQUESTED', 'CHECKING'] } },
          });
          if (!invoice || (dto.action === 'RETURN' && invoice.status !== 'CHECKING'))
            throw new ConflictException('PAYMENT_REQUEST_LOCKED');
          await tx.coachPaymentRequest.update({
            where: { id: requestId },
            data: {
              status: dto.action === 'CANCEL' ? 'CANCELLED' : 'REQUESTED',
              note: dto.note ?? '',
            },
          });
          const updated = await tx.coachApplication.update({
            where: { id },
            data: { paymentStatus: 'UNPAID', revision: { increment: 1 } },
          });
          await this.notify(
            tx,
            app,
            dto.action === 'RETURN' ? 'PAYMENT_RECEIPT_RETURNED' : 'PAYMENT_REQUEST_CANCELLED',
            dto.note ?? '',
            { requestId },
          );
          return { id: requestId, revision: updated.revision };
        },
      );
    });
  }
  async supplementReceipt(id: string, requestId: string, receiptId: string, user: Principal) {
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user, false);
      const app = await this.application(tx, id, user);
      const receipt = await tx.coachPaymentReceipt.findFirst({
        where: { id: receiptId, requestId, request: { applicationId: id } },
      });
      if (!receipt) throw new NotFoundException('DOCUMENT_NOT_FOUND');
      await tx.auditEvent.create({
        data: {
          actorId: user.id,
          tournamentId: app.tournamentId,
          entityId: receiptId,
          action: 'COACH_SUPPLEMENT_RECEIPT_VIEWED',
          payload: { applicationId: id, requestId },
        },
      });
      return {
        mime: receipt.mime,
        bytes: decryptIdentity(receipt.bytes, 'supplement:' + requestId),
      };
    });
  }
}
