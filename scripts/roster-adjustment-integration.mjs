import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { generateDraw, resolveMatches, lateEntryCandidates } from '@judo/engine/draw';
import { AdjustmentService } from '../apps/api/dist/modules/roster/adjustment.service.js';
import { AuthService } from '../apps/api/dist/modules/auth/auth.service.js';
import { currentProfile } from '../apps/api/dist/modules/rules/profile.js';
import { entryFingerprint } from '../apps/api/dist/modules/draws/draws.service.js';
import {
  lockContestAthletes,
  requireAvailableAthletes,
} from '../apps/api/dist/modules/matches/athlete-guards.js';
import { adjustmentEntry } from '../fixtures/roster-adjustments.mjs';
const schema = `qa_adjustments_${randomUUID().replaceAll('-', '')}`;
const connection = new URL(process.env.DATABASE_URL);
connection.searchParams.set('schema', schema);
const admin = new PrismaClient(),
  db = new PrismaClient({ datasources: { db: { url: connection.href } } });
const output = `tmp/roster-adjustments/${schema}`;
await mkdir(output, { recursive: true });
const auth = new AuthService(db, {}),
  service = new AdjustmentService(db, auth, { notify() {} });
const report = { schema, passed: false, checks: [] };
let sequence = 0;
async function fixture(a = 6, b = 5) {
  const user = await db.user.create({ data: { name: 'QA', role: 'ORGANIZER' } });
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash('sha256').update(randomUUID()).digest('hex'),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  const principal = {
    id: user.id,
    role: user.role,
    name: user.name,
    sessionId: session.id,
    tatamiId: null,
  };
  const tournament = await db.tournament.create({
    data: {
      ownerId: user.id,
      name: 'QA adjustments',
      city: 'QA',
      venue: 'QA',
      startDate: '2026-12-02',
      endDate: '2026-12-02',
      tatamiCount: 2,
      status: 'RUNNING',
      rulesSnapshot: currentProfile(),
    },
  });
  const club = await db.club.create({
    data: { tournamentId: tournament.id, name: 'QA club', normalizedName: 'qa club' },
  });
  const categories = [];
  for (const [i, count] of [a, b].entries()) {
    const mat = await db.tatami.create({ data: { tournamentId: tournament.id, number: i + 1 } });
    const c = await db.category.create({
      data: {
        tournamentId: tournament.id,
        name: `QA ${i}`,
        format: 'REPECHAGE',
        gender: 'MALE',
        birthYearFrom: 2012,
        birthYearTo: 2013,
        maxWeightGrams: (38 + i * 4) * 1000,
        durationSeconds: 180,
        homeTatamiId: mat.id,
      },
    });
    const entries = [];
    for (let j = 0; j < count; j++) {
      const athlete = await db.athlete.create({ data: { ownerId: user.id } });
      entries.push(
        await db.entry.create({
          data: {
            ...adjustmentEntry(++sequence),
            categoryId: c.id,
            athleteId: athlete.id,
            clubId: club.id,
            club: club.name,
          },
        }),
      );
    }
    const snapshot = {
      ...generateDraw(
        'REPECHAGE',
        entries.map((e) => ({ id: e.id, clubId: club.id })),
        21,
        'KNOCKOUT_FROM_FIVE',
      ),
      tieBreak: 'REMATCH',
      tieRanking: 'WINS_ONLY',
      tieMany: 'ADMIN_REVIEW',
      roundRobinMedals: 'TWO_BRONZE_FOR_FOUR_FIVE',
    };
    const draw = await db.drawRecord.create({
      data: {
        categoryId: c.id,
        status: 'CONFIRMED',
        snapshot,
        fingerprint: entryFingerprint(entries),
        confirmedAt: new Date(),
        publishedAt: new Date(),
      },
    });
    const rows = [];
    let order = 0;
    for (const m of resolveMatches(snapshot, {}))
      rows.push(
        await db.contest.create({
          data: {
            drawId: draw.id,
            key: m.id,
            round: m.round,
            whiteEntryId: m.whiteEntryId ?? null,
            blueEntryId: m.blueEntryId ?? null,
            status: m.ready ? 'READY' : 'WAITING',
            tatamiId: mat.id,
            queueOrder: ++order,
          },
        }),
      );
    categories.push({ ...c, entries, draw: { ...draw, snapshot }, rows });
  }
  return { id: tournament.id, principal, club, categories };
}
function dto(f, action, entry = null, target = f.categories[0]) {
  return {
    action,
    ...(entry ? { entryId: entry.id } : {}),
    proposedEntryId: randomUUID(),
    categoryId: target.id,
    clubId: f.club.id,
    ...(entry
      ? {
          firstName: entry.firstName,
          lastName: entry.lastName,
          birthYear: entry.birthYear,
          gender: entry.gender,
        }
      : adjustmentEntry(++sequence)),
    reason: '',
  };
}
async function preview(f, d) {
  return service.preview(f.id, d, f.principal);
}
async function apply(f, d) {
  const p = await preview(f, d);
  assert.equal(p.canSave, true, JSON.stringify(p.errors));
  const command = {
    ...d,
    id: randomUUID(),
    expectedRevision: p.expectedRevision,
    impactToken: p.impactToken,
  };
  return { result: await service.commit(f.id, command, f.principal), command, p };
}
async function played(c) {
  const row = c.rows.find((r) => r.status === 'READY');
  assert.ok(row);
  const timestamp = new Date();
  return db.contest.update({
    where: { id: row.id },
    data: {
      status: 'CONFIRMED',
      winnerEntryId: row.whiteEntryId,
      resultReason: 'IPPON',
      confirmedAt: timestamp,
      endedAt: timestamp,
    },
  });
}
async function check(name, fn) {
  await fn();
  report.checks.push(name);
  console.log('PASS ' + name);
}
try {
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const child = spawn(process.execPath, ['scripts/deploy-migrations.mjs'], {
    env: { ...process.env, DATABASE_URL: connection.href },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (x) => (logs += x));
  child.stderr.on('data', (x) => (logs += x));
  const [code] = await once(child, 'exit');
  await writeFile(`${output}/migrations.log`, logs);
  assert.equal(code, 0);
  await check(
    'edit during and after competition: warning-only eligibility, immutable contests and IDs',
    async () => {
      const f = await fixture();
      const row = await played(f.categories[0]);
      const before = await db.contest.findMany({
        where: { drawId: f.categories[0].draw.id },
        orderBy: { id: 'asc' },
      });
      const e = f.categories[0].entries[0],
        d = { ...dto(f, 'EDIT', e), firstName: 'Исправленное', gender: 'FEMALE', birthYear: 2010 };
      const p = await preview(f, d);
      assert.ok(p.warnings.includes('GENDER_MISMATCH'));
      assert.ok(p.warnings.includes('BIRTH_YEAR_OUT_OF_RANGE'));
      await apply(f, d);
      assert.deepEqual(
        await db.contest.findMany({
          where: { drawId: f.categories[0].draw.id },
          orderBy: { id: 'asc' },
        }),
        before,
      );
      assert.equal((await db.entry.findUnique({ where: { id: e.id } })).athleteId, e.athleteId);
      await db.tournament.update({ where: { id: f.id }, data: { status: 'FINISHED' } });
      await apply(f, { ...d, lastName: 'После завершения' });
      assert.equal(
        (await db.contest.findUnique({ where: { id: row.id } })).winnerEntryId,
        row.winnerEntryId,
      );
    },
  );
  await check(
    'forgotten entrant: atomic confirmed redraw, idempotent receipt and reused-ID rejection',
    async () => {
      const f = await fixture();
      const d = dto(f, 'ADD');
      const { result, command } = await apply(f, d);
      assert.equal(result.entry.id, d.proposedEntryId);
      assert.equal(
        await db.entry.count({ where: { categoryId: d.categoryId, archivedAt: null } }),
        7,
      );
      assert.deepEqual(await service.commit(f.id, command, f.principal), result);
      assert.equal(await db.entry.count({ where: { categoryId: d.categoryId } }), 7);
      await assert.rejects(
        service.commit(f.id, { ...command, firstName: 'Другой' }, f.principal),
        /COMMAND_ID_REUSED/,
      );
      assert.equal(
        await db.auditEvent.count({
          where: { tournamentId: f.id, action: 'ADMIN_ROSTER_ADJUSTED' },
        }),
        1,
      );
    },
  );
  await check(
    'transfer before either category fights keeps original entry and athlete IDs',
    async () => {
      const f = await fixture(),
        e = f.categories[0].entries[0];
      const { result } = await apply(f, dto(f, 'TRANSFER', e, f.categories[1]));
      assert.equal(result.entry.id, e.id);
      assert.equal(result.entry.athleteId, e.athleteId);
      assert.equal(result.entry.categoryId, f.categories[1].id);
      assert.equal(
        await db.entry.count({ where: { categoryId: f.categories[0].id, archivedAt: null } }),
        5,
      );
      assert.equal(
        await db.entry.count({ where: { categoryId: f.categories[1].id, archivedAt: null } }),
        6,
      );
    },
  );
  await check(
    'late entrant uses a safe first-round BYE without changing an unrelated played bout',
    async () => {
      const f = await fixture(7, 5),
        row = await played(f.categories[0]);
      const original = await db.contest.findUnique({ where: { id: row.id } });
      const d = dto(f, 'ADD');
      const p = await preview(f, d);
      assert.equal(p.changes[0].mode, 'INSERT');
      await apply(f, d);
      assert.deepEqual(await db.contest.findUnique({ where: { id: row.id } }), original);
    },
  );
  await check(
    'transfer after fighting keeps source facts, same athlete identity, historical Entry and cross-category rest',
    async () => {
      const f = await fixture(8, 7),
        row = await played(f.categories[0]);
      await played(f.categories[1]);
      const original = await db.contest.findUnique({ where: { id: row.id } });
      const e = f.categories[0].entries.find((e) => e.id === row.whiteEntryId);
      const d = dto(f, 'TRANSFER', e, f.categories[1]);
      const { result } = await apply(f, d);
      assert.notEqual(result.entry.id, e.id);
      assert.equal(result.entry.athleteId, e.athleteId);
      assert.deepEqual(await db.contest.findUnique({ where: { id: row.id } }), original);
      const old = await db.entry.findUnique({ where: { id: e.id } });
      assert.ok(old.archivedAt);
      assert.equal(old.transferredToEntryId, result.entry.id);
      const current = await db.contest.findFirst({
        where: {
          drawId: f.categories[1].draw.id,
          OR: [{ whiteEntryId: result.entry.id }, { blueEntryId: result.entry.id }],
        },
      });
      assert.ok(current);
      await db.$transaction(async (tx) => {
        const withDraw = { ...current, draw: { categoryId: f.categories[1].id } };
        const ids = await lockContestAthletes(tx, withDraw);
        assert.ok(ids.entryIds.includes(e.id));
        await assert.rejects(
          requireAvailableAthletes(tx, withDraw, ids, { restMs: 600000, tatamiId: null }),
          /REST_REQUIRED/,
        );
      });
    },
  );
  await check(
    'no safe destination: rejected commit leaves original participation and BOTH draws untouched',
    async () => {
      const f = await fixture(8, 8);
      await played(f.categories[0]);
      await played(f.categories[1]);
      const e = f.categories[0].entries[0],
        d = dto(f, 'TRANSFER', e, f.categories[1]);
      const before = await db.drawRecord.findMany({
        where: { categoryId: { in: f.categories.map((c) => c.id) } },
        include: { contests: true },
        orderBy: { id: 'asc' },
      });
      const p = await preview(f, d);
      assert.equal(p.canSave, false);
      assert.ok(p.errors.includes('NO_SAFE_FIRST_ROUND_SLOT'));
      await assert.rejects(
        service.commit(
          f.id,
          {
            ...d,
            id: randomUUID(),
            expectedRevision: p.expectedRevision,
            impactToken: p.impactToken,
          },
          f.principal,
        ),
        /NO_SAFE_FIRST_ROUND_SLOT/,
      );
      assert.equal((await db.entry.findUnique({ where: { id: e.id } })).archivedAt, null);
      assert.deepEqual(
        await db.drawRecord.findMany({
          where: { categoryId: { in: f.categories.map((c) => c.id) } },
          include: { contests: true },
          orderBy: { id: 'asc' },
        }),
        before,
      );
    },
  );
  await check(
    'preview becomes stale when a bout changes; offline ownership and judge/revoked access block writes',
    async () => {
      const f = await fixture(7, 5),
        d = dto(f, 'ADD');
      const p = await preview(f, d);
      await played(f.categories[0]);
      await assert.rejects(
        service.commit(
          f.id,
          {
            ...d,
            id: randomUUID(),
            expectedRevision: p.expectedRevision,
            impactToken: p.impactToken,
          },
          f.principal,
        ),
        /IMPACT_CHANGED/,
      );
      const row = f.categories[0].rows.find((r) => r.status === 'READY');
      await db.contest.update({ where: { id: row.id }, data: { offlineActorId: f.principal.id } });
      assert.ok((await preview(f, d)).errors.includes('OFFLINE_RECONCILIATION_REQUIRED'));
      await assert.rejects(
        service.preview(f.id, d, { ...f.principal, role: 'OPERATOR' }),
        /FORBIDDEN/,
      );
      await db.session.delete({ where: { id: f.principal.sessionId } });
      await assert.rejects(preview(f, d), /AUTH_REQUIRED/);
    },
  );
  report.passed = true;
} finally {
  await db.$disconnect();
  await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.$disconnect();
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2) + '\n');
}
console.log(
  `PASS: ${report.checks.length} isolated scenarios; QA schema removed. ${output}/report.json`,
);
