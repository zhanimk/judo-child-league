import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { TournamentsService } from '../apps/api/dist/modules/tournaments/tournaments.service.js';
import { DrawsService } from '../apps/api/dist/modules/draws/draws.service.js';
import { currentProfile } from '../apps/api/dist/modules/rules/profile.js';
import { assertUnusedCommandIds } from '../apps/api/dist/modules/matches/command-ids.js';
import { createTestUser, createTestEntries } from './test-user.mjs';
const schema = 'qa_lifecycle_' + randomUUID().replaceAll('-', '');
const connection = new URL(process.env.DATABASE_URL);
connection.searchParams.set('schema', schema);
const admin = new PrismaClient();
const db = new PrismaClient({ datasources: { db: { url: connection.href } } });
try {
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const migration = spawnSync(process.execPath, ['scripts/deploy-migrations.mjs'], {
    env: { ...process.env, DATABASE_URL: connection.href },
    encoding: 'utf8',
  });
  assert.equal(migration.status, 0, migration.stderr);
  const user = await createTestUser(db);
  const session = await db.session.create({
    data: { userId: user.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000) },
  });
  const principal = {
    id: user.id,
    sessionId: session.id,
    name: user.name,
    role: user.role,
    tatamiId: null,
  };
  const auth = {
    owner: async (actor, id) => {
      const t = await db.tournament.findUnique({ where: { id } });
      assert.equal(t?.ownerId, actor.id);
    },
  };
  const live = { notify() {} };
  const service = new TournamentsService(db, live, auth, {}),
    draws = new DrawsService(live, db, auth);
  const t = await db.tournament.create({
    data: {
      ownerId: user.id,
      name: 'QA lifecycle',
      city: 'QA',
      venue: 'QA',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      tatamiCount: 1,
      rulesSnapshot: currentProfile(),
      tatamis: { create: { number: 1 } },
    },
  });
  const category = await db.category.create({
    data: {
      tournamentId: t.id,
      name: 'QA -30',
      maxWeightGrams: 30000,
      gender: 'MALE',
      birthYearFrom: 2012,
      birthYearTo: 2013,
      durationSeconds: 180,
      format: 'ROUND_ROBIN',
    },
  });
  await createTestEntries(
    db,
    Array.from({ length: 4 }, (_, i) => ({
      id: randomUUID(),
      categoryId: category.id,
      firstName: 'QA' + i,
      lastName: 'Synthetic',
      club: 'QA',
      birthYear: 2012,
    })),
  );
  const preview = await draws.preview(
    category.id,
    { id: randomUUID(), expectedVersion: 0 },
    principal,
  );
  const confirmId = randomUUID();
  await draws.confirm(category.id, { id: confirmId, version: preview.version }, principal);
  const entries = await db.entry.findMany({ where: { categoryId: category.id } });
  const request = { categoryId: category.id, entryId: entries[0].id };
  const row = await db.contest.findFirst({ where: { drawId: preview.id } });
  await db.contest.update({ where: { id: row.id }, data: { offlineSessionId: session.id } });
  await assert.rejects(service.rebuildImpact(t.id, request, principal), /REBUILD_STARTED/);
  await db.contest.update({
    where: { id: row.id },
    data: { offlineSessionId: null, status: 'ACTIVE' },
  });
  await assert.rejects(service.rebuildImpact(t.id, request, principal), /REBUILD_STARTED/);
  await db.contest.update({ where: { id: row.id }, data: { status: 'READY' } });
  const impact = await service.rebuildImpact(t.id, request, principal);
  const command = {
    ...request,
    id: randomUUID(),
    expectedRevision: impact.expectedRevision,
    expectedVersion: impact.expectedVersion,
    impactToken: impact.impactToken,
  };
  await assert.rejects(
    service.rebuildCategory(t.id, { ...command, impactToken: '0'.repeat(64) }, principal),
    /REBUILD_STALE/,
  );
  const rebuilt = await service.rebuildCategory(t.id, command, principal);
  assert.deepEqual(await service.rebuildCategory(t.id, command, principal), rebuilt);
  assert.ok((await db.entry.findUnique({ where: { id: entries[0].id } })).archivedAt);
  const next = await db.drawRecord.findUnique({
    where: { id: preview.id },
    include: { contests: true },
  });
  assert.equal(next.status, 'PREVIEW');
  assert.equal(next.version, preview.version + 1);
  assert.equal(next.contests.length, 0);
  assert.equal(next.snapshot.positions.filter(Boolean).length, 3);
  assert.equal(await db.entry.count({ where: { categoryId: category.id } }), 4);
  const deletion = {
    id: randomUUID(),
    expectedRevision: rebuilt.administrationRevision,
    confirmationName: t.name,
  };
  await assert.rejects(
    service.deleteTournament(t.id, { ...deletion, confirmationName: 'wrong' }, principal),
    /TOURNAMENT_CONFIRMATION_MISMATCH/,
  );
  await draws.confirm(category.id, { id: randomUUID(), version: next.version }, principal);
  const active = await db.contest.findFirst({ where: { drawId: preview.id } });
  await db.contest.update({ where: { id: active.id }, data: { status: 'ACTIVE' } });
  await assert.rejects(
    service.deleteTournament(t.id, deletion, principal),
    /TOURNAMENT_DELETE_ACTIVE/,
  );
  await db.contest.update({ where: { id: active.id }, data: { status: 'READY' } });
  const failing = new TournamentsService(
    {
      $transaction: (callback, options) =>
        db.$transaction(
          (tx) =>
            callback(
              new Proxy(tx, {
                get(target, key) {
                  if (key === 'tournament')
                    return new Proxy(target.tournament, {
                      get(model, method) {
                        return method === 'delete'
                          ? async () => {
                              throw new Error('injected final deletion failure');
                            }
                          : model[method];
                      },
                    });
                  return target[key];
                },
              }),
            ),
          options,
        ),
    },
    live,
    auth,
    {},
  );
  await assert.rejects(failing.deleteTournament(t.id, deletion, principal), /injected/);
  assert.ok(await db.tournament.findUnique({ where: { id: t.id } }));
  assert.ok(await db.contest.count({ where: { drawId: preview.id } }));
  assert.equal(await db.auditEvent.findUnique({ where: { id: deletion.id } }), null);
  const deleted = await service.deleteTournament(t.id, deletion, principal);
  assert.equal(deleted.deleted, true);
  assert.deepEqual(await service.deleteTournament(t.id, deletion, principal), deleted);
  assert.equal(await db.tournament.findUnique({ where: { id: t.id } }), null);
  const audit = await db.auditEvent.findUnique({ where: { id: deletion.id } });
  const backup = JSON.parse(gunzipSync(Buffer.from(audit.payload.backup, 'base64')));
  assert.equal(backup.categories[0].entries.length, 4);
  assert.ok(backup.drawCommands.length >= 2);
  await assert.rejects(
    db.$transaction((tx) => assertUnusedCommandIds(tx, [confirmId], null)),
    /COMMAND_ID_REUSED/,
  );
  const foreign = await createTestUser(db),
    foreignSession = await db.session.create({
      data: {
        userId: foreign.id,
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
  await assert.rejects(
    service.deleteTournament(t.id, deletion, {
      ...principal,
      id: foreign.id,
      sessionId: foreignSession.id,
    }),
    /COMMAND_ID_REUSED/,
  );
  console.log(
    'PASS lifecycle: preview, rebuild, history, exact receipts, active/offline guards, deletion confirmation, atomic rollback, compressed backup and command ID retention',
  );
} finally {
  await db.$disconnect();
  await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.$disconnect();
}
