import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { RosterService } from '../apps/api/dist/modules/roster/roster.service.js';
import { DrawsService } from '../apps/api/dist/modules/draws/draws.service.js';
import { currentProfile } from '../apps/api/dist/modules/rules/profile.js';
import { createTestUser, createTestEntries } from './test-user.mjs';

const schema = 'qa_club_name_' + randomUUID().replaceAll('-', '');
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
      const tournament = await db.tournament.findUnique({ where: { id } });
      if (tournament?.ownerId !== actor.id) throw new Error('FORBIDDEN');
    },
  };
  const live = { notify() {} };
  const service = new RosterService(db, auth, live);
  const draws = new DrawsService(live, db, auth);
  const t = await db.tournament.create({
    data: {
      ownerId: user.id,
      name: 'QA club rename',
      city: 'QA',
      venue: 'QA',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      tatamiCount: 1,
      rulesSnapshot: currentProfile(),
      tatamis: { create: { number: 1 } },
    },
  });
  const club = await db.club.create({
    data: { tournamentId: t.id, name: 'Original', normalizedName: 'original' },
  });
  const other = await db.club.create({
    data: { tournamentId: t.id, name: 'Other', normalizedName: 'other' },
  });
  const category = await db.category.create({
    data: {
      tournamentId: t.id,
      name: 'QA -30',
      gender: 'MALE',
      birthYearFrom: 2012,
      birthYearTo: 2013,
      maxWeightGrams: 30000,
      durationSeconds: 180,
      format: 'ROUND_ROBIN',
    },
  });
  await createTestEntries(
    db,
    Array.from({ length: 3 }, (_, i) => ({
      id: randomUUID(),
      categoryId: category.id,
      firstName: 'QA',
      lastName: 'Athlete' + i,
      birthYear: 2012,
      clubId: club.id,
      club: club.name,
      ...(i === 2 ? { archivedAt: new Date() } : {}),
    })),
  );
  const preview = await draws.preview(
    category.id,
    { id: randomUUID(), expectedVersion: 0 },
    principal,
  );
  await draws.confirm(category.id, { id: randomUUID(), version: preview.version }, principal);
  const sport = () =>
    db.drawRecord.findMany({
      where: { categoryId: category.id },
      include: { contests: { orderBy: { id: 'asc' } } },
    });
  const beforeSport = await sport();
  const entries = await db.entry.findMany({
    where: { categoryId: category.id },
    orderBy: { id: 'asc' },
  });
  const rename = async (name, extra = {}) => {
    const current = await db.tournament.findUniqueOrThrow({ where: { id: t.id } });
    return service.renameClub(
      t.id,
      club.id,
      { id: randomUUID(), expectedRevision: current.rosterRevision, name, ...extra },
      principal,
    );
  };
  const first = { id: randomUUID(), expectedRevision: 0, name: '  New   Name  ' };
  const receipt = await service.renameClub(t.id, club.id, first, principal);
  assert.equal(receipt.club.name, 'New Name');
  assert.equal(receipt.club._count.entries, 2);
  assert.deepEqual(await service.renameClub(t.id, club.id, first, principal), receipt);
  await assert.rejects(service.renameClub(t.id, other.id, first, principal), /COMMAND_ID_REUSED/);
  await assert.rejects(rename('New Name'), /CLUB_NAME_UNCHANGED/);
  await assert.rejects(rename(' OTHER '), /CLUB_ALREADY_EXISTS/);
  await assert.rejects(rename('Stale', { expectedRevision: 0 }), /VERSION_CONFLICT/);
  await assert.rejects(rename('x'), /CLUB_NAME_REQUIRED/);
  await assert.rejects(rename('Unexpected', { clubId: other.id }), /UNEXPECTED_CLUB_PAYLOAD/);
  await assert.rejects(
    service.renameClub(
      t.id,
      club.id,
      { ...first, id: randomUUID() },
      { ...principal, id: randomUUID() },
    ),
    /FORBIDDEN/,
  );
  for (const status of ['RUNNING', 'FINISHED']) {
    await db.tournament.update({ where: { id: t.id }, data: { status } });
    await rename('Club ' + status);
  }
  const current = await db.tournament.findUniqueOrThrow({ where: { id: t.id } });
  const race = await Promise.allSettled(
    ['Race A', 'Race B'].map((name) => rename(name, { expectedRevision: current.rosterRevision })),
  );
  assert.equal(race.filter((result) => result.status === 'fulfilled').length, 1);
  assert.match(
    race.find((result) => result.status === 'rejected').reason.message,
    /VERSION_CONFLICT/,
  );
  const latest = await db.club.findUniqueOrThrow({ where: { id: club.id } });
  assert.deepEqual(await sport(), beforeSport);
  const after = await db.entry.findMany({
    where: { categoryId: category.id },
    orderBy: { id: 'asc' },
  });
  assert.deepEqual(
    after.map(({ club: label, ...rest }) => rest),
    entries.map(({ club: label, ...rest }) => rest),
  );
  assert.ok(after.every((entry) => entry.club === latest.name));
  assert.equal((await db.club.findUniqueOrThrow({ where: { id: other.id } })).name, 'Other');
  const audit = await db.auditEvent.findMany({
    where: { tournamentId: t.id, action: 'CLUB_RENAMED' },
  });
  assert.equal(audit.length, 4);
  assert.ok(
    audit.every((event) => event.actorId === user.id && event.payload.entriesBefore.length === 3),
  );
  await db.tournament.update({ where: { id: t.id }, data: { archivedAt: new Date() } });
  await assert.rejects(rename('Archived'), /TOURNAMENT_ARCHIVED/);
  assert.deepEqual(await service.renameClub(t.id, club.id, first, principal), receipt);
  await db.session.update({ where: { id: session.id }, data: { expiresAt: new Date(0) } });
  await assert.rejects(service.renameClub(t.id, club.id, first, principal), /AUTH_REQUIRED/);
  console.log(
    'PASS club rename: confirmed draw, DRAFT/RUNNING/FINISHED, normalized duplicates, exact receipts, path/actor/version guards, concurrent commands, archived entries, audit and unchanged sporting snapshots',
  );
} finally {
  await db.$disconnect();
  await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.$disconnect();
}
