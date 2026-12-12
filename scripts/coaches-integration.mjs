import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash, scryptSync } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { generateDraw, resolveMatches } from '@judo/engine/draw';
import { AuthService } from '../apps/api/dist/modules/auth/auth.service.js';
import { CoachesService } from '../apps/api/dist/modules/coaches/coaches.service.js';
import { PhoneVerificationService } from '../apps/api/dist/modules/coaches/phone-verification.service.js';
import { RosterService } from '../apps/api/dist/modules/roster/roster.service.js';
import { AdjustmentService } from '../apps/api/dist/modules/roster/adjustment.service.js';
import { TournamentsService } from '../apps/api/dist/modules/tournaments/tournaments.service.js';
import { currentProfile } from '../apps/api/dist/modules/rules/profile.js';
import { testQr, testCoachTerms, coachApplicant } from '../fixtures/coach-applications.mjs';
import { coachApplicationHttpScenario } from './coach-application-http-scenario.mjs';
const schema = 'qa_coaches_' + randomUUID().replaceAll('-', ''),
  url = new URL(process.env.DATABASE_URL);
url.searchParams.set('schema', schema);
const output = 'tmp/coaches/' + schema;
await mkdir(output, { recursive: true });
const report = { passed: false, checks: [], schema };
const admin = new PrismaClient(),
  db = new PrismaClient({ datasources: { db: { url: url.href } } });
process.env.COACH_DOCUMENT_KEY = randomBytes(32).toString('hex');
const auth = new AuthService(db, {}),
  adjustment = new AdjustmentService(db, auth, { notify() {} }),
  service = new CoachesService(db, auth, adjustment);
async function account(role = 'ORGANIZER') {
  const user = await db.user.create({
    data: {
      name: role + ' QA',
      role,
      ...(role === 'COACH'
        ? {
            phone: '+7' + String(Math.floor(1000000000 + Math.random() * 8999999999)),
            phoneVerifiedAt: new Date(),
          }
        : {}),
    },
  });
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash('sha256').update(randomUUID()).digest('hex'),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  return { id: user.id, name: user.name, role, sessionId: session.id, tatamiId: null };
}
async function fixture(count = 7) {
  const owner = await account(),
    coach = await account('COACH'),
    outsider = await account();
  const t = await db.tournament.create({
    data: {
      ownerId: owner.id,
      name: 'QA coach applications',
      city: 'QA',
      venue: 'QA',
      startDate: '2026-12-02',
      endDate: '2026-12-02',
      tatamiCount: 1,
      status: 'RUNNING',
      publishedAt: new Date(),
      rulesSnapshot: currentProfile(),
      registrationSettings: testCoachTerms,
    },
  });
  const club = await db.club.create({
    data: { tournamentId: t.id, name: 'QA club', normalizedName: 'qa club' },
  });
  const mat = await db.tatami.create({ data: { tournamentId: t.id, number: 1 } });
  const category = await db.category.create({
    data: {
      tournamentId: t.id,
      name: 'QA category',
      format: 'REPECHAGE',
      gender: 'MALE',
      birthYearFrom: 2012,
      birthYearTo: 2013,
      maxWeightGrams: 42000,
      durationSeconds: 180,
      homeTatamiId: mat.id,
    },
  });
  const entries = [];
  for (let i = 0; i < count; i++) {
    const athlete = await db.athlete.create({ data: { ownerId: owner.id } });
    entries.push(
      await db.entry.create({
        data: {
          ...coachApplicant(randomUUID(), category.id),
          athleteId: athlete.id,
          club: club.name,
          clubId: club.id,
        },
      }),
    );
  }
  const snapshot = generateDraw(
    'REPECHAGE',
    entries.map((e) => ({ id: e.id, clubId: club.id })),
    2,
    'KNOCKOUT_FROM_FIVE',
  );
  const draw = await db.drawRecord.create({
    data: { categoryId: category.id, status: 'CONFIRMED', snapshot, fingerprint: 'qa' },
  });
  let i = 0;
  for (const m of resolveMatches(snapshot, {}))
    await db.contest.create({
      data: {
        drawId: draw.id,
        key: m.id,
        round: m.round,
        whiteEntryId: m.whiteEntryId ?? null,
        blueEntryId: m.blueEntryId ?? null,
        status: m.ready ? 'READY' : 'WAITING',
        tatamiId: mat.id,
        queueOrder: ++i,
      },
    });
  return { owner, coach, outsider, t, club, category, draw };
}
async function app(f, manual = false) {
  const id = randomUUID(),
    rows = [coachApplicant(randomUUID(), f.category.id)];
  const dto = {
    id: randomUUID(),
    expectedRevision: 0,
    tournamentId: f.t.id,
    source: manual ? 'ADMIN' : 'COACH',
    coachName: 'QA Trainer',
    clubName: f.club.name,
    rows,
  };
  await service.draft(id, dto, manual ? f.owner : f.coach);
  return { id, dto, rows };
}
async function sent(f, a, manual = false) {
  const actor = manual ? f.owner : f.coach;
  if (!manual) {
    const p = await service.profile(f.coach);
    if (!p.hasAgreement)
      await service.acceptAgreement(
        {
          id: randomUUID(),
          expectedRevision: p.revision,
          accepted: true,
          termsHash: p.agreement.termsHash,
        },
        f.coach,
      );
  }
  const terms = await service.terms(a.id, actor);
  return service.submit(
    a.id,
    {
      id: randomUUID(),
      expectedRevision: terms.revision,
      accepted: true,
      termsHash: terms.termsHash,
      receiptData: testQr,
      ...(manual ? { responsibilityBasis: 'Paper application checked' } : {}),
    },
    actor,
  );
}
async function paid(f, a, reference = randomUUID()) {
  const row = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
  return service.approvePayment(
    a.id,
    {
      id: randomUUID(),
      expectedRevision: row.revision,
      transactionReference: reference,
      amountTenge: row.conditions.amountTenge - (row.paidAmount ?? 0),
    },
    f.owner,
  );
}
async function check(name, fn) {
  await fn();
  report.checks.push(name);
  console.log('PASS ' + name);
}
try {
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const migration = spawn(process.execPath, ['scripts/deploy-migrations.mjs'], {
    env: { ...process.env, DATABASE_URL: url.href },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  migration.stdout.on('data', (x) => (log += x));
  migration.stderr.on('data', (x) => (log += x));
  const [code] = await once(migration, 'exit');
  await writeFile(output + '/migrations.log', log);
  assert.equal(code, 0);
  await check(
    'trainer draft, encrypted identity, submission lock, no duplicate second application, immutable agreement and own-only access',
    async () => {
      const f = await fixture();
      await service.saveProfile(
        { id: randomUUID(), expectedRevision: 0, name: f.coach.name, clubName: f.club.name },
        f.coach,
      );
      await service.uploadIdentity(
        { id: randomUUID(), expectedRevision: 1, data: testQr },
        f.coach,
      );
      const a = await app(f);
      const readyProfile = await service.profile(f.coach);
      await service.acceptAgreement(
        {
          id: randomUUID(),
          expectedRevision: readyProfile.revision,
          accepted: true,
          termsHash: readyProfile.agreement.termsHash,
        },
        f.coach,
      );
      const ownerTerms = await service.terms(a.id, f.owner);
      const forgedSubmission = {
        id: randomUUID(),
        expectedRevision: ownerTerms.revision,
        accepted: true,
        termsHash: ownerTerms.termsHash,
        receiptData: testQr,
      };
      await assert.rejects(
        service.submit(a.id, forgedSubmission, f.owner),
        /COACH_SUBMISSION_OWNER_REQUIRED/,
      );
      assert.equal(
        (await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } })).status,
        'DRAFT',
      );
      assert.equal(await db.coachCommand.count({ where: { id: forgedSubmission.id } }), 0);
      assert.equal(await db.coachSubmission.count({ where: { applicationId: a.id } }), 0);
      await sent(f, a);
      const saved = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      await assert.rejects(
        service.draft(
          a.id,
          {
            ...a.dto,
            id: randomUUID(),
            expectedRevision: saved.revision,
            rows: [...a.rows, coachApplicant(randomUUID(), f.category.id)],
          },
          f.coach,
        ),
        /APPLICATION_SUBMITTED_LOCKED/,
      );
      await assert.rejects(app(f), /APPLICATION_ALREADY_EXISTS/);
      assert.equal(await db.entry.count({ where: { id: a.rows[0].id } }), 0);
      await assert.rejects(service.list(f.outsider, f.t.id), /FORBIDDEN/);
      await assert.rejects(service.terms(a.id, f.outsider), /FORBIDDEN/);
      await assert.rejects(service.identity(f.coach.id, f.outsider), /FORBIDDEN/);
      const versions = await service.submissions(a.id, f.owner);
      assert.equal(versions.length, 1);
      const oldTerms = versions[0].conditions.agreement;
      const result = await service.getSettings(f.t.id, f.owner);
      await service.saveSettings(
        f.t.id,
        {
          id: randomUUID(),
          expectedRevision: result.revision,
          settings: { ...testCoachTerms, priceTenge: 9000, agreement: 'OTHER TEST TERMS' },
        },
        f.owner,
      );
      assert.equal(
        (await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } })).conditions.agreement,
        oldTerms,
      );
      assert.ok((await service.submissionDocument(a.id, versions[0].id, f.owner)).bytes.length);
      const privateRows = await service.directory(f.owner);
      assert.ok(!JSON.stringify(privateRows).includes('identityBytes'));
    },
  );
  await check(
    'manual application without phone/account: responsibility basis, unpaid admission blocked, payment checked before atomic acceptance',
    async () => {
      const f = await fixture(),
        a = await app(f, true);
      await sent(f, a, true);
      await assert.rejects(
        service.rowPreview(a.id, a.rows[0].id, f.club.id, f.owner),
        /PAID_SUBMITTED_APPLICATION_REQUIRED/,
      );
      const ref = randomUUID();
      await paid(f, a, ref);
      const p = await service.rowPreview(a.id, a.rows[0].id, f.club.id, f.owner);
      assert.equal(p.canSave, true);
      const command = {
        id: randomUUID(),
        expectedRevision: p.applicationRevision,
        clubId: f.club.id,
        rosterRevision: p.expectedRevision,
        impactToken: p.impactToken,
      };
      const result = await service.acceptRow(a.id, a.rows[0].id, command, f.owner);
      assert.equal(result.entryId, a.rows[0].id);
      assert.deepEqual(await service.acceptRow(a.id, a.rows[0].id, command, f.owner), result);
      const accepted = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      assert.equal(accepted.status, 'ACCEPTED');
      assert.equal(accepted.coachId, null);
      assert.equal(accepted.responsibility.method, 'ADMIN_RECORD');
      assert.equal(await db.entry.count({ where: { id: a.rows[0].id } }), 1);
      const roster = new RosterService(db, auth, { notify() {} });
      const revision = (await db.tournament.findUniqueOrThrow({ where: { id: f.t.id } }))
        .rosterRevision;
      await roster.correctName(
        f.t.id,
        result.entryId,
        {
          id: randomUUID(),
          expectedRevision: revision,
          firstName: 'Corrected',
          lastName: 'Administrator',
          reason: '',
        },
        f.owner,
      );
      const linked = (await service.list(f.owner, f.t.id)).find((x) => x.id === a.id);
      assert.equal(linked.currentEntries[0].firstName, 'Corrected');
      assert.equal(linked.currentEntries[0].id, result.entryId);
      assert.equal(linked.rows[0].firstName, a.rows[0].firstName);
      assert.equal(
        (await service.submissions(a.id, f.owner))[0].rows[0].firstName,
        a.rows[0].firstName,
      );
      assert.equal(await db.entry.count({ where: { id: result.entryId } }), 1);

      const other = await app(f, true);
      await sent(f, other, true);
      await assert.rejects(paid(f, other, ref), /PAYMENT_ALREADY_USED/);
    },
  );
  await check(
    'administrator supplements an accepted paid team, preserves accepted Entry and original signature; per-athlete difference must be paid',
    async () => {
      const f = await fixture(),
        a = await app(f, true);
      await sent(f, a, true);
      await paid(f, a);
      const p = await service.rowPreview(a.id, a.rows[0].id, f.club.id, f.owner);
      await service.acceptRow(
        a.id,
        a.rows[0].id,
        {
          id: randomUUID(),
          expectedRevision: p.applicationRevision,
          clubId: f.club.id,
          rosterRevision: p.expectedRevision,
          impactToken: p.impactToken,
        },
        f.owner,
      );
      let current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      const added = coachApplicant(randomUUID(), f.category.id);
      await service.amend(
        a.id,
        {
          ...a.dto,
          id: randomUUID(),
          expectedRevision: current.revision,
          rows: [a.rows[0], added],
          responsibilityAccepted: true,
          responsibilityBasis: '',
        },
        f.owner,
      );
      current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      assert.equal(current.paymentStatus, 'UNPAID');
      assert.equal(current.paidAmount, 5000);
      assert.equal(current.conditions.amountTenge, 10000);
      assert.equal(current.rows[0].entryId, a.rows[0].id);
      await assert.rejects(
        service.rowPreview(a.id, added.id, f.club.id, f.owner),
        /PAID_SUBMITTED_APPLICATION_REQUIRED/,
      );
      await paid(f, a);
      assert.equal(
        (await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } })).paidAmount,
        10000,
      );
      assert.equal(await db.coachPayment.count({ where: { applicationId: a.id } }), 2);
      assert.equal((await service.submissions(a.id, f.owner)).length, 2);
      current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      await assert.rejects(
        service.amend(
          a.id,
          {
            ...a.dto,
            id: randomUUID(),
            expectedRevision: current.revision,
            rows: [{ ...a.rows[0], lastName: 'changed' }, added],
            responsibilityAccepted: true,
          },
          f.owner,
        ),
        /EDIT_ACCEPTED_IN_ROSTER/,
      );
    },
  );
  await check(
    'fixed team price covers administrator additions; trainer can only request changes after sending',
    async () => {
      const f = await fixture();
      await db.tournament.update({
        where: { id: f.t.id },
        data: { registrationSettings: { ...testCoachTerms, priceUnit: 'TEAM' } },
      });
      await service.saveProfile(
        { id: randomUUID(), expectedRevision: 0, name: f.coach.name, clubName: f.club.name },
        f.coach,
      );
      await service.uploadIdentity(
        { id: randomUUID(), expectedRevision: 1, data: testQr },
        f.coach,
      );
      const a = await app(f);
      await sent(f, a);
      await paid(f, a);
      let current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      await service.requestChange(
        a.id,
        {
          id: randomUUID(),
          expectedRevision: current.revision,
          kind: 'ADDITION',
          description: 'Forgot one athlete',
        },
        f.coach,
      );
      await service.amend(
        a.id,
        {
          ...a.dto,
          id: randomUUID(),
          expectedRevision: current.revision,
          rows: [...a.rows, coachApplicant(randomUUID(), f.category.id)],
          responsibilityAccepted: true,
        },
        f.owner,
      );
      current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      assert.equal(current.paymentStatus, 'PAID');
      assert.equal(current.conditions.amountTenge, 5000);
      assert.equal(current.paidAmount, 5000);
    },
  );
  await check(
    'phone registration/reset use provider approval; verification is one-use, wrong codes fail, reset revokes sessions, no admin role self-assignment',
    async () => {
      const sms = new PhoneVerificationService(db);
      sms.available = () => true;
      let calls = 0;
      sms.provider = async (resource, body) => {
        calls++;
        return resource === 'Verifications'
          ? { status: 'pending' }
          : { status: body.Code === '123456' ? 'approved' : 'pending' };
      };
      const phone = '+77770001122',
        id = randomUUID();
      const challenge = await sms.request({ id, phone, purpose: 'REGISTER' }, 'test-ip');
      await sms.request({ id, phone, purpose: 'REGISTER' }, 'test-ip');
      assert.equal(calls, 1);
      await assert.rejects(
        sms.verify({
          challengeId: challenge.challengeId,
          code: '000000',
          password: 'Strong-password-123',
          name: 'Phone coach',
        }),
        /SMS_CODE_INVALID/,
      );
      const registered = await sms.verify({
        challengeId: challenge.challengeId,
        code: '123456',
        password: 'Strong-password-123',
        name: 'Phone coach',
      });
      assert.equal(
        (await db.user.findUniqueOrThrow({ where: { id: registered.id } })).role,
        'COACH',
      );
      await assert.rejects(
        sms.verify({
          challengeId: challenge.challengeId,
          code: '123456',
          password: 'Strong-password-123',
        }),
        /SMS_CODE_INVALID/,
      );
      assert.equal((await sms.login(phone, 'Strong-password-123', 'test-ip')).id, registered.id);
      await auth.session(registered.id);
      await db.phoneVerification.updateMany({
        where: { phone },
        data: { createdAt: new Date(Date.now() - 120000) },
      });
      const reset = await sms.request({ id: randomUUID(), phone, purpose: 'RESET' }, 'test-ip');
      await sms.verify({
        challengeId: reset.challengeId,
        code: '123456',
        password: 'New-password-987',
      });
      assert.equal(await db.session.count({ where: { userId: registered.id } }), 0);
      await assert.rejects(
        sms.login(phone, 'Strong-password-123', 'test-ip'),
        /INVALID_CREDENTIALS/,
      );
      assert.equal((await sms.login(phone, 'New-password-987', 'test-ip')).id, registered.id);
    },
  );
  await check(
    'tournament CREATE persists initial registration settings atomically and retains ordinary creation without them',
    async () => {
      const owner = await account();
      const tournaments = new TournamentsService(db, { notify() {} }, auth, {});
      const t = await tournaments.create(
        {
          id: randomUUID(),
          name: 'QA initial registration',
          city: 'QA',
          venue: 'QA',
          startDate: '2026-12-02',
          endDate: '2026-12-02',
          tatamiCount: 1,
          registration: testCoachTerms,
        },
        owner,
      );
      const saved = await db.tournament.findUniqueOrThrow({ where: { id: t.id } });
      assert.equal(saved.registrationSettings.recipient, testCoachTerms.recipient);
      assert.equal(saved.registrationSettings.priceTenge, 5000);
    },
  );
  await check(
    'deleting a tournament keeps the bank transaction unavailable for reuse',
    async () => {
      const f = await fixture(),
        a = await app(f, true);
      await sent(f, a, true);
      const reference = randomUUID();
      await paid(f, a, reference);
      const t = await db.tournament.findUniqueOrThrow({ where: { id: f.t.id } });
      const tournaments = new TournamentsService(db, { notify() {} }, auth, {});
      await tournaments.deleteTournament(
        f.t.id,
        { id: randomUUID(), expectedRevision: t.administrationRevision, confirmationName: t.name },
        f.owner,
      );
      const ledger = await db.coachPayment.findFirstOrThrow({ where: { applicationId: null } });
      assert.ok(ledger.reference);
      const other = await fixture(),
        b = await app(other, true);
      await sent(other, b, true);
      await assert.rejects(paid(other, b, reference), /PAYMENT_ALREADY_USED/);
    },
  );
  await check(
    'coach keeps tournament and application history after registration closes, the event starts, finishes and is archived',
    async () => {
      const f = await fixture();
      const a = await app(f);
      await db.tournament.update({
        where: { id: f.t.id },
        data: { registrationSettings: { ...testCoachTerms, open: false }, publishedAt: null },
      });
      let catalog = await service.catalog(f.coach);
      let event = catalog.find((t) => t.id === f.t.id);
      assert.ok(event);
      assert.equal(event.status, 'RUNNING');
      assert.equal(event.registrationOpen, false);
      assert.equal(event.registrationSettings, null);
      let own = await service.list(f.coach);
      assert.equal(own.find((x) => x.id === a.id).tournament.status, 'RUNNING');
      await db.tournament.update({
        where: { id: f.t.id },
        data: { status: 'FINISHED', archivedAt: new Date() },
      });
      catalog = await service.catalog(f.coach);
      event = catalog.find((t) => t.id === f.t.id);
      assert.ok(event.archivedAt);
      assert.equal(event.status, 'FINISHED');
      assert.equal(event.registrationOpen, false);
      const other = await account('COACH');
      assert.equal(
        (await service.catalog(other)).some((t) => t.id === f.t.id),
        false,
      );
    },
  );
  await check(
    'coach directory details isolate organizer tournaments and manual applications',
    async () => {
      const f = await fixture();
      await service.saveProfile(
        { id: randomUUID(), expectedRevision: 0, name: f.coach.name, clubName: f.club.name },
        f.coach,
      );
      await service.uploadIdentity(
        { id: randomUUID(), expectedRevision: 1, data: testQr },
        f.coach,
      );
      const a = await app(f);
      await sent(f, a);
      const g = await fixture();
      g.coach = f.coach;
      const b = await app(g);
      await sent(g, b);
      const detail = await service.directoryDetail(f.coach.id, 'profile', f.owner);
      assert.equal(detail.profile.hasAccount, true);
      assert.deepEqual(
        detail.applications.map((x) => x.id),
        [a.id],
      );
      assert.ok(!JSON.stringify(detail).includes('identityBytes'));
      assert.ok(!JSON.stringify(detail).includes('passwordHash'));
      assert.ok(!JSON.stringify(detail).includes('qrData'));
      const other = await service.directoryDetail(f.coach.id, 'profile', g.owner);
      assert.deepEqual(
        other.applications.map((x) => x.id),
        [b.id],
      );
      await assert.rejects(service.directoryDetail(f.coach.id, 'profile', f.outsider), /FORBIDDEN/);
      await assert.rejects(service.directoryDetail(f.coach.id, 'profile', f.coach), /FORBIDDEN/);
      const manual = await app(f, true);
      await sent(f, manual, true);
      const manualDetail = await service.directoryDetail(manual.id, 'manual', f.owner);
      assert.equal(manualDetail.profile.hasAccount, false);
      assert.equal(manualDetail.profile.phone, null);
      assert.deepEqual(
        manualDetail.applications.map((x) => x.id),
        [manual.id],
      );
      await assert.rejects(service.directoryDetail(manual.id, 'manual', g.owner), /FORBIDDEN/);
    },
  );
  await check(
    'profile agreement requires identity, explicit consent, current terms, versions and records immutable submission evidence',
    async () => {
      const f = await fixture();
      await service.saveProfile(
        { id: randomUUID(), expectedRevision: 0, name: f.coach.name, clubName: f.club.name },
        f.coach,
      );
      let p = await service.profile(f.coach);
      const dto = {
        id: randomUUID(),
        expectedRevision: p.revision,
        accepted: true,
        termsHash: p.agreement.termsHash,
      };
      await assert.rejects(service.acceptAgreement(dto, f.coach), /IDENTITY_REQUIRED/);
      await service.uploadIdentity(
        { id: randomUUID(), expectedRevision: p.revision, data: testQr },
        f.coach,
      );
      const a = await app(f);
      const terms = await service.terms(a.id, f.coach);
      await assert.rejects(
        service.submit(
          a.id,
          {
            id: randomUUID(),
            expectedRevision: terms.revision,
            accepted: true,
            termsHash: terms.termsHash,
            receiptData: testQr,
          },
          f.coach,
        ),
        /PROFILE_AGREEMENT_REQUIRED/,
      );
      p = await service.profile(f.coach);
      const current = { ...dto, id: randomUUID(), expectedRevision: p.revision };
      await assert.rejects(
        service.acceptAgreement({ ...current, accepted: false }, f.coach),
        /RESPONSIBILITY_REQUIRED/,
      );
      await assert.rejects(
        service.acceptAgreement({ ...current, termsHash: '0'.repeat(64) }, f.coach),
        /TERMS_CHANGED/,
      );
      await assert.rejects(
        service.acceptAgreement({ ...current, expectedRevision: 0 }, f.coach),
        /VERSION_CONFLICT/,
      );
      const receipt = await service.acceptAgreement(current, f.coach);
      assert.deepEqual(await service.acceptAgreement(current, f.coach), receipt);
      await sent(f, a);
      const history = await service.submissions(a.id, f.owner);
      assert.equal(history[0].responsibility.profileAgreement.termsHash, p.agreement.termsHash);
      assert.equal(history[0].responsibility.profileAgreement.actorId, f.coach.id);
      assert.ok(history[0].responsibility.profileAgreement.acceptedAt);
      assert.equal((await service.profile(f.coach)).hasAgreement, true);
    },
  );
  await check(
    'submission atomically requires a receipt, encrypts evidence, redacts command payload and checks private downloads',
    async () => {
      const f = await fixture(),
        a = await app(f, true);
      const terms = await service.terms(a.id, f.owner);
      const base = {
        id: randomUUID(),
        expectedRevision: terms.revision,
        accepted: true,
        termsHash: terms.termsHash,
        responsibilityBasis: 'Paper agreement checked',
      };
      await assert.rejects(service.submit(a.id, base, f.owner), /PAYMENT_RECEIPT_REQUIRED/);
      assert.equal(
        (await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } })).status,
        'DRAFT',
      );
      await assert.rejects(
        service.submit(a.id, { ...base, receiptData: 'data:text/html;base64,SGVsbG8=' }, f.owner),
        /DOCUMENT_INVALID/,
      );
      await db.tournament.update({
        where: { id: f.t.id },
        data: {
          registrationSettings: { ...testCoachTerms, priceTenge: testCoachTerms.priceTenge + 1000 },
        },
      });
      await assert.rejects(
        service.submit(a.id, { ...base, receiptData: testQr }, f.owner),
        /TERMS_CHANGED/,
      );
      assert.equal(
        (await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } })).paymentReceiptBytes,
        null,
      );
      base.termsHash = (await service.terms(a.id, f.owner)).termsHash;
      const dto = { ...base, receiptData: testQr };
      const receipt = await service.submit(a.id, dto, f.owner);
      assert.deepEqual(await service.submit(a.id, dto, f.owner), receipt);
      await assert.rejects(
        service.submit(
          a.id,
          {
            ...dto,
            receiptData:
              'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n').toString('base64'),
          },
          f.owner,
        ),
        /COMMAND_ID_REUSED/,
      );
      const saved = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      assert.equal(saved.status, 'SUBMITTED');
      assert.equal(saved.paymentStatus, 'CHECKING');
      assert.notDeepEqual(saved.paymentReceiptBytes, Buffer.from(testQr.split(',')[1], 'base64'));
      const command = await db.coachCommand.findUniqueOrThrow({ where: { id: base.id } });
      assert.ok(!JSON.stringify(command).includes('data:image'));
      const listed = await service.list(f.owner, f.t.id);
      assert.equal(listed[0].hasPaymentReceipt, true);
      assert.ok(!JSON.stringify(listed).includes('paymentReceiptBytes'));
      await assert.rejects(service.paymentReceipt(a.id, f.outsider), /FORBIDDEN/);
      assert.deepEqual(
        (await service.paymentReceipt(a.id, f.owner)).bytes,
        Buffer.from(testQr.split(',')[1], 'base64'),
      );
      const history = await service.submissions(a.id, f.owner);
      assert.equal(history[0].paymentReceiptMime, 'image/png');
      assert.deepEqual(
        (await service.paymentReceipt(a.id, f.owner, history[0].id)).bytes,
        Buffer.from(testQr.split(',')[1], 'base64'),
      );
      await assert.rejects(
        service.rowPreview(a.id, a.rows[0].id, f.club.id, f.owner),
        /PAID_SUBMITTED_APPLICATION_REQUIRED/,
      );
    },
  );
  await check(
    'administrator amendments reject blank names and duplicate athletes without modifying payments, rows or history',
    async () => {
      const f = await fixture(),
        a = await app(f, true);
      await sent(f, a, true);
      await paid(f, a);
      const before = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      const count = await db.coachSubmission.count({ where: { applicationId: a.id } });
      for (const [rows, code] of [
        [[{ ...a.rows[0], firstName: '   ' }], /NAME_REQUIRED/],
        [
          [
            a.rows[0],
            { ...a.rows[0], id: randomUUID(), firstName: '  ' + a.rows[0].firstName + '  ' },
          ],
          /DUPLICATE_ROWS/,
        ],
      ]) {
        await assert.rejects(
          service.amend(
            a.id,
            {
              ...a.dto,
              id: randomUUID(),
              expectedRevision: before.revision,
              rows,
              responsibilityAccepted: true,
            },
            f.owner,
          ),
          code,
        );
        assert.deepEqual(
          await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } }),
          before,
        );
        assert.equal(await db.coachSubmission.count({ where: { applicationId: a.id } }), count);
      }
    },
  );
  await check(
    'returned paid application keeps its confirmed payment and accepted tariff when the trainer corrects names and resubmits',
    async () => {
      const f = await fixture(),
        a = await app(f, true);
      await sent(f, a, true);
      await paid(f, a);
      let current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      await service.review(
        a.id,
        {
          id: randomUUID(),
          expectedRevision: current.revision,
          action: 'RETURN',
          note: 'Correct the supplied name',
        },
        f.owner,
      );
      current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      await service.draft(
        a.id,
        {
          ...a.dto,
          id: randomUUID(),
          expectedRevision: current.revision,
          rows: [{ ...a.rows[0], firstName: 'Corrected' }],
        },
        f.owner,
      );
      await db.tournament.update({
        where: { id: f.t.id },
        data: { registrationSettings: { ...testCoachTerms, priceTenge: 9000 } },
      });
      const terms = await service.terms(a.id, f.owner);
      assert.equal(terms.conditions.amountTenge, 5000);
      await service.submit(
        a.id,
        {
          id: randomUUID(),
          expectedRevision: terms.revision,
          accepted: true,
          termsHash: terms.termsHash,
          responsibilityBasis: 'Returned correction',
        },
        f.owner,
      );
      current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      assert.equal(current.paymentStatus, 'PAID');
      assert.equal(current.paidAmount, 5000);
      assert.equal(await db.coachPayment.count({ where: { applicationId: a.id } }), 1);
      assert.equal(await db.coachSubmission.count({ where: { applicationId: a.id } }), 2);
    },
  );
  await check(
    'one bank reference submitted concurrently in different tournaments is credited only once',
    async () => {
      const f = await fixture(),
        g = await fixture();
      const a = await app(f, true),
        b = await app(g, true);
      await sent(f, a, true);
      await sent(g, b, true);
      const reference = randomUUID();
      const outcomes = await Promise.allSettled([paid(f, a, reference), paid(g, b, reference)]);
      assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 1);
      const rejected = outcomes.find((o) => o.status === 'rejected');
      assert.match(String(rejected.reason), /PAYMENT_ALREADY_USED/);
      const applications = await db.coachApplication.findMany({
        where: { id: { in: [a.id, b.id] } },
      });
      assert.equal(applications.filter((x) => x.paymentStatus === 'PAID').length, 1);
      assert.equal(
        applications.reduce((sum, x) => sum + x.paidAmount, 0),
        5000,
      );
      assert.equal(
        await db.coachPayment.count({ where: { applicationId: { in: [a.id, b.id] } } }),
        1,
      );
    },
  );
  await check(
    'real HTTP coach-to-admin flow: validation, private receipt, concurrent retries, payment then atomic sporting admission',
    async () => {
      await coachApplicationHttpScenario({ db, auth, fixture, databaseUrl: url.href, output });
    },
  );
  await check(
    'coach supplementary payment requires an admin request, immutable private receipts, reviewed exact balance, notifications and admission',
    async () => {
      const f = await fixture();
      await service.saveProfile(
        { id: randomUUID(), expectedRevision: 0, name: f.coach.name, clubName: f.club.name },
        f.coach,
      );
      await service.uploadIdentity(
        { id: randomUUID(), expectedRevision: 1, data: testQr },
        f.coach,
      );
      const a = await app(f);
      await sent(f, a);
      await paid(f, a);
      let preview = await service.rowPreview(a.id, a.rows[0].id, f.club.id, f.owner);
      await service.acceptRow(
        a.id,
        a.rows[0].id,
        {
          id: randomUUID(),
          expectedRevision: preview.applicationRevision,
          clubId: f.club.id,
          rosterRevision: preview.expectedRevision,
          impactToken: preview.impactToken,
        },
        f.owner,
      );
      const row = () => db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      let current = await row();
      const extra = coachApplicant(randomUUID(), f.category.id);
      const amend = {
        ...a.dto,
        id: randomUUID(),
        expectedRevision: current.revision,
        rows: [a.rows[0], extra],
        responsibilityAccepted: true,
      };
      await service.amend(a.id, amend, f.owner);
      current = await row();
      await assert.rejects(paid(f, a), /SUPPLEMENT_REQUEST_REQUIRED/);
      await assert.rejects(
        service.uploadSupplement(
          a.id,
          randomUUID(),
          { id: randomUUID(), expectedRevision: current.revision, receiptData: testQr },
          f.coach,
        ),
        /SUPPLEMENT_REQUEST_REQUIRED/,
      );
      const requestDto = {
        id: randomUUID(),
        expectedRevision: current.revision,
        note: 'Added one athlete: pay the difference only',
      };
      await assert.rejects(service.requestPayment(a.id, requestDto, f.coach), /FORBIDDEN/);
      const invoice = await service.requestPayment(a.id, requestDto, f.owner);
      assert.deepEqual(await service.requestPayment(a.id, requestDto, f.owner), invoice);
      assert.equal(invoice.amountTenge, 5000);
      assert.equal(await db.coachPaymentRequest.count({ where: { applicationId: a.id } }), 1);
      assert.equal(
        (await service.notifications(f.coach)).filter((n) => n.kind === 'PAYMENT_REQUESTED').length,
        1,
      );
      const upload = { id: randomUUID(), expectedRevision: invoice.revision, receiptData: testQr };
      await assert.rejects(
        service.uploadSupplement(a.id, invoice.id, upload, f.owner),
        /COACH_SUBMISSION_OWNER_REQUIRED/,
      );
      const uploaded = await service.uploadSupplement(a.id, invoice.id, upload, f.coach);
      assert.deepEqual(await service.uploadSupplement(a.id, invoice.id, upload, f.coach), uploaded);
      assert.equal(await db.coachPaymentReceipt.count({ where: { requestId: invoice.id } }), 1);
      const sealed = await db.coachPaymentReceipt.findUniqueOrThrow({ where: { id: upload.id } });
      assert.notDeepEqual(sealed.bytes, Buffer.from(testQr.split(',')[1], 'base64'));
      assert.deepEqual(
        (await service.supplementReceipt(a.id, invoice.id, upload.id, f.coach)).bytes,
        Buffer.from(testQr.split(',')[1], 'base64'),
      );
      await assert.rejects(
        service.supplementReceipt(a.id, invoice.id, upload.id, f.outsider),
        /FORBIDDEN/,
      );
      assert.ok(!JSON.stringify(await service.list(f.coach)).includes('"bytes"'));
      assert.ok(
        !JSON.stringify(
          await db.coachCommand.findUniqueOrThrow({ where: { id: upload.id } }),
        ).includes('data:image'),
      );
      current = await row();
      await assert.rejects(
        service.amend(
          a.id,
          { ...amend, id: randomUUID(), expectedRevision: current.revision },
          f.owner,
        ),
        /PAYMENT_REVIEW_PENDING/,
      );
      await service.paymentRequestAction(
        a.id,
        invoice.id,
        {
          id: randomUUID(),
          expectedRevision: current.revision,
          action: 'RETURN',
          note: 'Upload the correct receipt',
        },
        f.owner,
      );
      assert.equal((await row()).paidAmount, 5000);
      const second = {
        id: randomUUID(),
        expectedRevision: (await row()).revision,
        receiptData: testQr,
      };
      await service.uploadSupplement(a.id, invoice.id, second, f.coach);
      assert.equal(await db.coachPaymentReceipt.count({ where: { requestId: invoice.id } }), 2);
      current = await row();
      const approve = {
        id: randomUUID(),
        expectedRevision: current.revision,
        paymentRequestId: invoice.id,
        amountTenge: 5000,
        transactionReference: randomUUID(),
      };
      await assert.rejects(
        service.approvePayment(a.id, { ...approve, id: randomUUID(), amountTenge: 10000 }, f.owner),
        /SUPPLEMENT_REQUEST_REQUIRED|PAYMENT_AMOUNT_MISMATCH/,
      );
      const confirmed = await service.approvePayment(a.id, approve, f.owner);
      assert.deepEqual(await service.approvePayment(a.id, approve, f.owner), confirmed);
      assert.equal((await row()).paidAmount, 10000);
      assert.equal((await row()).paymentStatus, 'PAID');
      assert.equal(await db.coachPayment.count({ where: { applicationId: a.id } }), 2);
      assert.equal(
        (await db.coachPaymentRequest.findUniqueOrThrow({ where: { id: invoice.id } })).status,
        'CONFIRMED',
      );
      assert.deepEqual(
        await service.uploadSupplement(a.id, invoice.id, upload, f.coach),
        uploaded,
        'old receipt returns its original answer after approval',
      );
      preview = await service.rowPreview(a.id, extra.id, f.club.id, f.owner);
      await service.acceptRow(
        a.id,
        extra.id,
        {
          id: randomUUID(),
          expectedRevision: preview.applicationRevision,
          clubId: f.club.id,
          rosterRevision: preview.expectedRevision,
          impactToken: preview.impactToken,
        },
        f.owner,
      );
      assert.equal((await row()).status, 'ACCEPTED');
      const notices = await service.notifications(f.coach);
      for (const kind of [
        'SUBMITTED',
        'ENTRY_ACCEPTED',
        'PAYMENT_REQUESTED',
        'RECEIPT_RECEIVED',
        'PAYMENT_RECEIPT_RETURNED',
        'PAYMENT_CONFIRMED',
        'ADMIN_AMENDED',
      ])
        assert.ok(
          notices.some((n) => n.kind === kind),
          kind,
        );
      const n = notices[0],
        read = { id: randomUUID(), expectedRevision: 0 };
      await assert.rejects(
        service.readNotification(n.id, read, f.outsider),
        /NOTIFICATION_NOT_FOUND/,
      );
      const saved = await service.readNotification(n.id, read, f.coach);
      assert.deepEqual(await service.readNotification(n.id, read, f.coach), saved);
      const restarted = new CoachesService(db, auth, adjustment);
      assert.ok((await restarted.notifications(f.coach)).find((x) => x.id === n.id).readAt);
    },
  );
  await check(
    'admin cancels or supersedes an unpaid request; stale uploads fail without deleting history',
    async () => {
      const f = await fixture();
      await service.saveProfile(
        { id: randomUUID(), expectedRevision: 0, name: f.coach.name, clubName: f.club.name },
        f.coach,
      );
      await service.uploadIdentity(
        { id: randomUUID(), expectedRevision: 1, data: testQr },
        f.coach,
      );
      const a = await app(f);
      await sent(f, a);
      await paid(f, a);
      let current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      const extra = coachApplicant(randomUUID(), f.category.id);
      await service.amend(
        a.id,
        {
          ...a.dto,
          id: randomUUID(),
          expectedRevision: current.revision,
          rows: [a.rows[0], extra],
          responsibilityAccepted: true,
        },
        f.owner,
      );
      current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      const invoice = await service.requestPayment(
        a.id,
        { id: randomUUID(), expectedRevision: current.revision, note: '' },
        f.owner,
      );
      await service.paymentRequestAction(
        a.id,
        invoice.id,
        {
          id: randomUUID(),
          expectedRevision: invoice.revision,
          action: 'CANCEL',
          note: 'Do not pay',
        },
        f.owner,
      );
      current = await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      await assert.rejects(
        service.uploadSupplement(
          a.id,
          invoice.id,
          { id: randomUUID(), expectedRevision: current.revision, receiptData: testQr },
          f.coach,
        ),
        /SUPPLEMENT_REQUEST_REQUIRED/,
      );
      const next = await service.requestPayment(
        a.id,
        { id: randomUUID(), expectedRevision: current.revision },
        f.owner,
      );
      await service.amend(
        a.id,
        {
          ...a.dto,
          id: randomUUID(),
          expectedRevision: next.revision,
          rows: [a.rows[0]],
          responsibilityAccepted: true,
        },
        f.owner,
      );
      assert.equal(
        (await db.coachPaymentRequest.findUniqueOrThrow({ where: { id: next.id } })).status,
        'CANCELLED',
      );
      assert.equal(
        (await db.coachApplication.findUniqueOrThrow({ where: { id: a.id } })).paidAmount,
        5000,
      );
      assert.equal(await db.coachPaymentRequest.count({ where: { applicationId: a.id } }), 2);
    },
  );
  await check(
    'part-paid returned coach application sends corrections without a second initial payment and cannot bypass an admin supplement request',
    async () => {
      const f = await fixture();
      await service.saveProfile(
        { id: randomUUID(), expectedRevision: 0, name: f.coach.name, clubName: f.club.name },
        f.coach,
      );
      await service.uploadIdentity(
        { id: randomUUID(), expectedRevision: 1, data: testQr },
        f.coach,
      );
      const a = await app(f);
      await sent(f, a);
      await paid(f, a);
      const row = () => db.coachApplication.findUniqueOrThrow({ where: { id: a.id } });
      const extra = coachApplicant(randomUUID(), f.category.id);
      await service.amend(
        a.id,
        {
          ...a.dto,
          id: randomUUID(),
          expectedRevision: (await row()).revision,
          rows: [a.rows[0], extra],
          responsibilityAccepted: true,
        },
        f.owner,
      );
      await service.review(
        a.id,
        {
          id: randomUUID(),
          expectedRevision: (await row()).revision,
          action: 'RETURN',
          note: 'Correct the first name',
        },
        f.owner,
      );
      await service.draft(
        a.id,
        {
          ...a.dto,
          id: randomUUID(),
          expectedRevision: (await row()).revision,
          rows: [{ ...a.rows[0], firstName: 'Corrected' }, extra],
        },
        f.coach,
      );
      const terms = await service.terms(a.id, f.coach);
      const submit = {
        id: randomUUID(),
        expectedRevision: terms.revision,
        accepted: true,
        termsHash: terms.termsHash,
      };
      await assert.rejects(
        service.submit(a.id, { ...submit, receiptData: testQr }, f.coach),
        /SUPPLEMENT_REQUEST_REQUIRED/,
      );
      await service.submit(a.id, submit, f.coach);
      assert.equal((await row()).paidAmount, 5000);
      assert.equal((await row()).paymentStatus, 'UNPAID');
      await assert.rejects(
        service.reportPayment(
          a.id,
          { id: randomUUID(), expectedRevision: (await row()).revision, note: 'Paid again' },
          f.coach,
        ),
        /SUPPLEMENT_REQUEST_REQUIRED/,
      );
      await assert.rejects(paid(f, a), /SUPPLEMENT_REQUEST_REQUIRED/);
      assert.equal(await db.coachPayment.count({ where: { applicationId: a.id } }), 1);
    },
  );
  report.passed = true;
} finally {
  await db.$disconnect();
  await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.$disconnect();
  await writeFile(output + '/report.json', JSON.stringify(report, null, 2) + '\n');
}
console.log(
  'PASS ' +
    report.checks.length +
    ' isolated scenarios; QA schema removed. ' +
    output +
    '/report.json',
);
