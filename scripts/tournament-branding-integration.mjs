import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { TournamentsService } from '../apps/api/dist/modules/tournaments/tournaments.service.js';
import { PublicService } from '../apps/api/dist/modules/public/public.service.js';
import { currentProfile } from '../apps/api/dist/modules/rules/profile.js';
import { createTestUser } from './test-user.mjs';
const schema = 'qa_branding_' + randomUUID().replaceAll('-', '');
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
  const owner = await createTestUser(db);
  const session = await db.session.create({
    data: { userId: owner.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000) },
  });
  const actor = {
    id: owner.id,
    sessionId: session.id,
    name: owner.name,
    role: owner.role,
    tatamiId: null,
  };
  const auth = {
    owner: async (user, id) => {
      const t = await db.tournament.findUnique({ where: { id } });
      assert.equal(t.ownerId, user.id);
    },
  };
  const service = new TournamentsService(db, { notify() {} }, auth, {});
  const publicService = new PublicService(db, {});
  const tournament = await db.tournament.create({
    data: {
      ownerId: owner.id,
      name: 'QA Branding',
      city: 'QA',
      venue: 'QA',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      tatamiCount: 1,
      publishedAt: new Date(),
      rulesSnapshot: currentProfile(),
      tatamis: { create: { number: 1 } },
    },
  });
  const png =
    'data:image/png;base64,' + Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
  const content = {
    description: 'QA description',
    weighing: '',
    address: 'QA address',
    mapUrl: '',
    imageData: png,
    logoData: png,
  };
  const command = async (action, fields = {}) => {
    const t = await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } });
    return {
      id: randomUUID(),
      expectedRevision: t.administrationRevision,
      action,
      ...content,
      ...fields,
    };
  };
  await service.saveInformation(tournament.id, await command('SAVE'), actor);
  assert.equal((await service.list(actor))[0].logoData, png);
  assert.equal((await service.get(tournament.id, actor)).logoData, png);
  assert.equal((await publicService.list())[0].logoData, '');
  assert.equal((await publicService.information(tournament.id)).information, null);
  const publish = await command('PUBLISH');
  const receipt = await service.saveInformation(tournament.id, publish, actor);
  assert.deepEqual(await service.saveInformation(tournament.id, publish, actor), receipt);
  assert.equal((await publicService.list())[0].logoData, png);
  assert.ok(!('publicInformation' in (await publicService.list())[0]));
  await service.saveInformation(
    tournament.id,
    await command('SAVE', { logoData: '', description: 'NEXT DRAFT' }),
    actor,
  );
  assert.equal((await service.list(actor))[0].logoData, '');
  assert.equal((await publicService.list())[0].logoData, png);
  assert.equal(
    (await publicService.information(tournament.id)).information.description,
    content.description,
  );
  for (const fields of [{ imageData: '' }, { description: '' }]) {
    const before = await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } });
    await assert.rejects(
      service.saveInformation(tournament.id, await command('PUBLISH', fields), actor),
      /описание соревнования и изображение положения/,
    );
    assert.deepEqual(
      await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } }),
      before,
    );
  }
  await service.saveInformation(tournament.id, await command('HIDE'), actor);
  assert.equal((await publicService.list())[0].logoData, '');
  assert.equal((await publicService.information(tournament.id)).information, null);
  assert.equal(
    await db.auditEvent.count({
      where: { tournamentId: tournament.id, action: 'ADMINISTRATION_INFORMATION' },
    }),
    4,
  );
  assert.equal(await db.tournamentCommand.count({ where: { tournamentId: tournament.id } }), 4);
  console.log(
    'PASS branding: persisted draft logo, public publication boundary, exact receipt, optional map, mandatory regulation/description, rollback and hiding',
  );
} finally {
  await db.$disconnect();
  await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.$disconnect();
}
