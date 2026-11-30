import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { AccessService } from '../apps/api/dist/modules/auth/access.service.js';
import { AuthService } from '../apps/api/dist/modules/auth/auth.service.js';
import { AuthController } from '../apps/api/dist/modules/auth/auth.controller.js';
import {
  assertActivePrincipal,
  assertTatamiControl,
} from '../apps/api/dist/modules/auth/access-guards.js';
import { DrawsService } from '../apps/api/dist/modules/draws/draws.service.js';
import { currentProfile } from '../apps/api/dist/modules/rules/profile.js';
import { createMatch, applyCommand } from '@judo/engine/match';
import { createTestUser, createTestEntries } from './test-user.mjs';
const schema = 'qa_device_access_' + randomUUID().replaceAll('-', '');
const connection = new URL(process.env.DATABASE_URL);
connection.searchParams.set('schema', schema);
const adminDb = new PrismaClient();
const db = new PrismaClient({ datasources: { db: { url: connection.href } } });
try {
  await adminDb.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const migration = spawnSync(process.execPath, ['scripts/deploy-migrations.mjs'], {
    env: { ...process.env, DATABASE_URL: connection.href },
    encoding: 'utf8',
  });
  assert.equal(migration.status, 0, migration.stderr);
  const owner = await createTestUser(db);
  const access = new AccessService(db),
    auth = new AuthService(db, access);
  const adminCookie = 'judo_session=' + (await auth.session(owner.id));
  const actor = await auth.authenticate(adminCookie);
  const secondAdminCookie = 'judo_session=' + (await auth.session(owner.id));
  assert.ok(await auth.authenticate(secondAdminCookie));
  assert.ok(await auth.authenticate(adminCookie));
  const tournament = await db.tournament.create({
    data: {
      ownerId: owner.id,
      name: 'QA device access',
      city: 'QA',
      venue: 'QA',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      tatamiCount: 2,
      rulesSnapshot: currentProfile(),
      tatamis: { create: [{ number: 1 }, { number: 2 }] },
    },
    include: { tatamis: { orderBy: { number: 'asc' } } },
  });
  const [mat, otherMat] = tournament.tatamis;
  const inviteCommand = async () => ({
    id: randomUUID(),
    expectedRevision: (await db.tatami.findUniqueOrThrow({ where: { id: mat.id } })).accessRevision,
    label: 'QA judge',
    untilTournamentEnd: true,
    token: randomBytes(32).toString('hex'),
  });
  const command = await inviteCommand();
  const issued = await access.invite(actor, mat.id, command);
  assert.equal(issued.expiresAt, null);
  assert.deepEqual(await access.invite(actor, mat.id, command), issued);
  await assert.rejects(access.invite(actor, mat.id, await inviteCommand()), /TATAMI_ACCESS_EXISTS/);
  await assert.rejects(
    access.invite(actor, mat.id, { ...(await inviteCommand()), hours: 8 }),
    /INVALID_INVITATION_DURATION/,
  );
  const controller = new AuthController(auth, { cookieSecure: true });
  const headers = new Map();
  const body = await controller.accept(
    { ip: '127.0.0.1' },
    { token: issued.token, name: 'QA judge' },
    { setHeader: (key, value) => headers.set(key, value) },
  );
  assert.deepEqual(Object.keys(body).sort(), ['tatamiId', 'tournamentId']);
  const cookies = headers.get('Set-Cookie');
  assert.ok(Array.isArray(cookies) && cookies.length === 2);
  for (const cookie of cookies)
    assert.match(cookie, /HttpOnly; SameSite=Strict; Path=\/; Max-Age=34560000; Secure$/);
  const judgeCookie = cookies.map((cookie) => cookie.split(';')[0]).join('; ');
  const sessionCookie = cookies.find((cookie) => cookie.startsWith('judo_session=')).split(';')[0];
  const judge = await auth.authenticate(judgeCookie);
  assert.equal(judge.role, 'OPERATOR');
  assert.equal(judge.tatamiId, mat.id);
  assert.equal(
    await auth.authenticate(sessionCookie),
    null,
    'copied session cookie alone must not authorize another browser',
  );
  assert.equal(await auth.authenticate(sessionCookie + '; judo_device=' + '0'.repeat(64)), null);
  await assert.rejects(access.accept(issued.token, 'Second device'), /INVALID_INVITATION/);
  const session = await db.session.findUniqueOrThrow({ where: { id: judge.sessionId } });
  assert.equal(session.expiresAt, null);
  assert.match(session.deviceTokenHash, /^[a-f0-9]{64}$/);
  await assert.rejects(
    db.$transaction((tx) =>
      assertActivePrincipal(
        tx,
        { ...judge, deviceTokenHash: '0'.repeat(64) },
        { tournamentId: tournament.id, tatamiId: mat.id },
      ),
    ),
    /AUTH_REQUIRED/,
  );
  await assert.rejects(auth.owner(judge, tournament.id), /FORBIDDEN/);
  await assert.rejects(access.invite(judge, mat.id, await inviteCommand()), /FORBIDDEN/);
  await assert.rejects(
    db.$transaction((tx) =>
      assertActivePrincipal(tx, judge, { tournamentId: tournament.id, tatamiId: otherMat.id }),
    ),
    /FORBIDDEN/,
  );
  const deviceId = randomUUID();
  const claim = {
    id: randomUUID(),
    expectedRevision: (await db.tatami.findUniqueOrThrow({ where: { id: mat.id } })).accessRevision,
    deviceId,
    type: 'CLAIM',
  };
  const grant = await access.command(judge, mat.id, claim);
  assert.deepEqual(await access.command(judge, mat.id, claim), grant);
  await assert.rejects(
    access.command(judge, mat.id, {
      ...claim,
      id: randomUUID(),
      expectedRevision: grant.revision,
      deviceId: randomUUID(),
    }),
    /CONTROL_HELD/,
  );
  await assert.rejects(
    access.command(judge, otherMat.id, { ...claim, id: randomUUID(), expectedRevision: 0 }),
    /FORBIDDEN/,
  );
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import {readFileSync} from 'node:fs'; import {PrismaClient} from '@prisma/client'; import {AuthService} from './apps/api/dist/modules/auth/auth.service.js'; import {AccessService} from './apps/api/dist/modules/auth/access.service.js'; const db=new PrismaClient(); const actor=await new AuthService(db,new AccessService(db)).authenticate(readFileSync(0,'utf8')); console.log(JSON.stringify({id:actor?.sessionId,role:actor?.role})); await db.$disconnect();`,
    ],
    {
      input: judgeCookie,
      env: { ...process.env, DATABASE_URL: connection.href },
      encoding: 'utf8',
    },
  );
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), { id: judge.sessionId, role: 'OPERATOR' });
  const category = await db.category.create({
    data: {
      tournamentId: tournament.id,
      name: 'QA -30',
      format: 'ROUND_ROBIN',
      gender: 'MALE',
      birthYearFrom: 2012,
      birthYearTo: 2013,
      maxWeightGrams: 30000,
      durationSeconds: 180,
    },
  });
  await createTestEntries(
    db,
    [0, 1].map((i) => ({
      id: randomUUID(),
      categoryId: category.id,
      firstName: 'QA',
      lastName: 'Athlete' + i,
      club: 'QA',
      birthYear: 2012,
    })),
  );
  const draws = new DrawsService({ notify() {} }, db, auth);
  const preview = await draws.preview(category.id, { id: randomUUID(), expectedVersion: 0 }, actor);
  await draws.confirm(category.id, { id: randomUUID(), version: preview.version }, actor);
  const contest = await db.contest.findFirstOrThrow({ where: { drawId: preview.id } });
  let state = createMatch({
    durationMs: 180000,
    shidoLimit: 3,
    wazaForIppon: 2,
    enabledScores: ['IPPON', 'WAZA_ARI', 'YUKO'],
    holdThresholds: [{ ms: 20000, score: 'IPPON' }],
  });
  state = applyCommand(state, { id: randomUUID(), expectedVersion: state.version, type: 'START' });
  await db.contest.update({
    where: { id: contest.id },
    data: { tatamiId: mat.id, status: 'ACTIVE', state, offlineSessionId: judge.sessionId },
  });
  const revoke = {
    id: randomUUID(),
    expectedRevision: (await db.tatami.findUniqueOrThrow({ where: { id: mat.id } })).accessRevision,
    reason: '',
  };
  await assert.rejects(access.revoke(actor, issued.id, revoke), /OFFLINE_OWNED/);
  assert.ok(await auth.authenticate(judgeCookie));
  await db.contest.update({ where: { id: contest.id }, data: { offlineSessionId: null } });
  const revoked = await access.revoke(actor, issued.id, revoke);
  assert.deepEqual(await access.revoke(actor, issued.id, revoke), revoked);
  assert.equal(
    (await db.contest.findUniqueOrThrow({ where: { id: contest.id } })).state.status,
    'PAUSED',
  );
  assert.equal(await auth.authenticate(judgeCookie), null);
  const next = await access.invite(actor, mat.id, await inviteCommand());
  const accepting = await Promise.allSettled([
    access.accept(next.token, 'Replacement'),
    access.accept(next.token, 'Second browser'),
  ]);
  assert.equal(accepting.filter((value) => value.status === 'fulfilled').length, 1);
  const replacement = accepting.find((value) => value.status === 'fulfilled').value;
  const replacementCookie = `judo_session=${replacement.token}; judo_device=${replacement.deviceToken}`;
  const replacementActor = await auth.authenticate(replacementCookie);
  assert.ok(replacementActor);
  const replacementGrant = await access.command(replacementActor, mat.id, {
    id: randomUUID(),
    expectedRevision: (await db.tatami.findUniqueOrThrow({ where: { id: mat.id } })).accessRevision,
    deviceId: randomUUID(),
    type: 'CLAIM',
  });
  assert.ok(replacementGrant.control.owned);
  assert.ok(replacementGrant.control.generation > grant.control.generation);
  await assert.rejects(
    db.$transaction((tx) =>
      assertTatamiControl(tx, judge, mat.id, {
        deviceId,
        controlGeneration: grant.control.generation,
      }),
    ),
    /AUTH_REQUIRED/,
  );
  await db.tournament.update({ where: { id: tournament.id }, data: { status: 'FINISHED' } });
  assert.equal(await auth.authenticate(replacementCookie), null);
  await assert.rejects(
    access.invite(actor, mat.id, await inviteCommand()),
    /TOURNAMENT_ACCESS_CLOSED/,
  );
  const serialized = JSON.stringify(
    await db.accessCommand.findMany({ where: { tournamentId: tournament.id } }),
  );
  assert.ok(!serialized.includes(issued.token));
  const deviceSecret = cookies
    .find((cookie) => cookie.startsWith('judo_device='))
    .split(';')[0]
    .slice(12);
  assert.ok(!serialized.includes(deviceSecret));
  console.log(
    'PASS device access: no hourly expiry, secure browser-bound cookies, fresh-process recovery, single-use link, one controller, role/tatami isolation, offline transfer guard, pause on revocation, old-device rejection and tournament completion',
  );
} finally {
  await db.$disconnect();
  await adminDb.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await adminDb.$disconnect();
}
