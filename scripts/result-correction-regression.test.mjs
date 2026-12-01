import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { generateDraw, resolveMatches, placements } from '@judo/engine/draw';
import { createMatch } from '@judo/engine/match';
import { ControlService } from '../apps/api/dist/modules/control/control.service.js';
import { currentProfile, matchRules } from '../apps/api/dist/modules/rules/profile.js';
import { propagateDraw } from '../apps/api/dist/modules/draws/draw-propagation.js';
import { readyQueue } from '../apps/api/dist/modules/tatamis/queue.js';
import { attemptRestUntil } from '../apps/api/dist/modules/matches/athlete-guards.js';

function harness({ activeFinal = false, failAudit = false } = {}) {
  const owner = {
    id: randomUUID(),
    sessionId: randomUUID(),
    name: 'Admin',
    role: 'ORGANIZER',
    tatamiId: null,
  };
  const tournamentId = randomUUID(),
    categoryId = randomUUID(),
    drawId = randomUUID(),
    matId = randomUUID();
  const entries = Array.from({ length: 4 }, (_, i) => ({
    id: randomUUID(),
    athleteId: randomUUID(),
    categoryId,
    firstName: `Name${i}`,
    lastName: `Athlete${i}`,
    club: `Club${i}`,
    clubId: `club${i}`,
    archivedAt: null,
  }));
  const snapshot = generateDraw(
    'SINGLE_ELIMINATION',
    entries.map((e) => ({ id: e.id, clubId: e.clubId })),
    37,
  );
  const winners = {};
  while (true) {
    const next = resolveMatches(snapshot, winners).find((m) => m.ready);
    if (!next) break;
    winners[next.id] = next.whiteEntryId;
  }
  const rulesSnapshot = currentProfile();
  const state = (winner) => ({
    ...createMatch(matchRules(rulesSnapshot, categoryId, 180)),
    status: 'CONFIRMED',
    elapsedMs: 1000,
    outcome: { winner, reason: 'IPPON' },
  });
  let saved = {
    tournament: {
      id: tournamentId,
      ownerId: owner.id,
      status: activeFinal ? 'RUNNING' : 'FINISHED',
      rulesSnapshot,
      archivedAt: null,
      administrationRevision: 0,
    },
    category: {
      id: categoryId,
      tournamentId,
      homeTatamiId: matId,
      durationSeconds: 180,
      name: 'Category',
    },
    record: { id: drawId, categoryId, snapshot, status: 'CONFIRMED', version: 1 },
    entries,
    rows: resolveMatches(snapshot, winners).map((m, i) => ({
      id: randomUUID(),
      drawId,
      key: m.id,
      round: m.round,
      status: 'CONFIRMED',
      whiteEntryId: m.whiteEntryId,
      blueEntryId: m.blueEntryId,
      winnerEntryId: m.winnerEntryId,
      state: state(m.winnerEntryId === m.whiteEntryId ? 'WHITE' : 'BLUE'),
      resultReason: 'IPPON',
      tatamiId: matId,
      queueOrder: i + 1,
      revision: 4,
      replayPriority: false,
      endedAt: new Date(Date.now() - 2000),
      confirmedAt: new Date(Date.now() - 1000),
      clockAnchorMs: null,
      clockEpoch: null,
      offlineSessionId: null,
      offlineActorId: null,
      offlineControlGeneration: null,
    })),
    mats: [{ id: matId, tournamentId, number: 1 }],
    attempts: [],
    events: [],
    audits: [],
    outbox: [],
    revoked: false,
  };
  if (activeFinal)
    Object.assign(saved.rows.at(-1), {
      status: 'ACTIVE',
      winnerEntryId: null,
      confirmedAt: null,
      endedAt: null,
      state: { ...saved.rows.at(-1).state, status: 'RUNNING', outcome: null },
    });
  const find = (data, where) =>
    data.rows.filter(
      (r) =>
        (!where?.id || (typeof where.id === 'string' ? r.id === where.id : true)) &&
        (!where?.drawId || r.drawId === where.drawId) &&
        (!where?.tatamiId || r.tatamiId === where.tatamiId) &&
        (!where?.status || r.status === where.status),
    );
  const txFor = (data) => ({
    $queryRaw: async () => [],
    session: {
      findUnique: async () =>
        data.revoked
          ? null
          : {
              id: owner.sessionId,
              userId: owner.id,
              user: { id: owner.id, role: owner.role },
              expiresAt: new Date('2099-01-01'),
            },
    },
    tournament: {
      findUnique: async () => data.tournament,
      findUniqueOrThrow: async () => data.tournament,
      update: async ({ data: change }) =>
        Object.assign(data.tournament, {
          ...change,
          administrationRevision:
            data.tournament.administrationRevision +
            (change.administrationRevision?.increment ?? 0),
        }),
    },
    category: {
      findUniqueOrThrow: async () => data.category,
      findMany: async () => [
        { ...data.category, entries: data.entries, draw: { ...data.record, contests: data.rows } },
      ],
    },
    entry: {
      findMany: async ({ where }) => data.entries.filter((e) => where.id?.in.includes(e.id)),
    },
    contest: {
      findFirst: async ({ where }) => {
        const r = find(data, where)[0];
        return r ? structuredClone({ ...r, draw: data.record }) : null;
      },
      findMany: async ({ where }) => structuredClone(find(data, where)),
      aggregate: async ({ where }) => ({
        _max: { queueOrder: Math.max(0, ...find(data, where).map((r) => r.queueOrder ?? 0)) },
      }),
      update: async ({ where, data: change }) => {
        const row = data.rows.find((r) => r.id === where.id);
        const update = structuredClone(change);
        if (change.state === Prisma.DbNull) update.state = null;
        if (change.tatami?.connect) update.tatamiId = change.tatami.connect.id;
        delete update.tatami;
        Object.assign(row, {
          ...update,
          revision: row.revision + (change.revision?.increment ?? 0),
        });
        return structuredClone(row);
      },
    },
    contestAttempt: {
      create: async ({ data: attempt }) => {
        data.attempts.push({
          ...structuredClone(attempt),
          id: randomUUID(),
          createdAt: new Date(),
        });
      },
      findMany: async ({ where }) =>
        data.attempts.filter((attempt) =>
          where.OR.some(
            (clause) =>
              clause.whiteEntryId?.in.includes(attempt.whiteEntryId) ||
              clause.blueEntryId?.in.includes(attempt.blueEntryId),
          ),
        ),
    },
    drawRecord: {
      update: async ({ data: change }) => {
        Object.assign(data.record, {
          ...change,
          version: data.record.version + (change.version?.increment ?? 0),
        });
        return structuredClone(data.record);
      },
      findMany: async () => [{ ...data.record, contests: data.rows }],
    },
    tatami: {
      findFirst: async ({ where }) =>
        data.mats.find((m) => m.id === where.id && m.tournamentId === where.tournamentId) ?? null,
    },
    matchEvent: {
      findUnique: async ({ where }) => data.events.find((e) => e.id === where.id) ?? null,
      findFirst: async () => null,
      create: async ({ data: event }) => data.events.push(structuredClone(event)),
    },
    tournamentCommand: { findFirst: async () => null },
    rosterCommand: { findFirst: async () => null },
    accessCommand: { findFirst: async () => null },
    drawCommand: { findFirst: async () => null },
    protocolCommand: { findFirst: async () => null },
    auditEvent: {
      create: async ({ data: event }) => {
        if (failAudit) throw Error('audit unavailable');
        data.audits.push(structuredClone(event));
      },
    },
    liveOutbox: { create: async ({ data: event }) => data.outbox.push(event) },
  });
  const db = {
    contest: {
      findFirst: async (args) => txFor(saved).contest.findFirst(args),
      findMany: async (args) => txFor(saved).contest.findMany(args),
    },
    entry: { findMany: async (args) => txFor(saved).entry.findMany(args) },
    $transaction: async (fn) => {
      const draft = structuredClone(saved);
      const result = await fn(txFor(draft));
      saved = draft;
      return result;
    },
  };
  const service = new ControlService(
    db,
    {
      owner: async (user) => {
        if (user.id !== owner.id || user.role !== 'ORGANIZER') throw Error('FORBIDDEN');
      },
    },
    {},
    { notify: () => {} },
  );
  return {
    service,
    owner,
    tournamentId,
    matId,
    snapshot: () => structuredClone(saved),
    mutate: (fn) => fn(saved),
    async packet(type, index = 0) {
      const row = saved.rows[index];
      const impact = await service.impact(tournamentId, row.id, owner);
      return {
        id: randomUUID(),
        expectedRevision: row.revision,
        impactToken: impact.resultImpactToken,
        reason: '',
        type,
        ...(type === 'REPLAY' ? { tatamiId: matId } : { winner: 'BLUE' }),
      };
    },
    send: (packet, index = 0, actor = owner) =>
      service.command(tournamentId, saved.rows[index].id, packet, actor),
    propagate: async () =>
      db.$transaction((tx) =>
        propagateDraw(tx, structuredClone(saved.record), matId, owner.id, tournamentId),
      ),
    queue: async () => readyQueue(txFor(saved), matId),
    rest: async (ids) => attemptRestUntil(txFor(saved), ids, 600000),
  };
}

test('winner correction archives the old attempt, invalidates changed played pairs and preserves an immutable receipt', async () => {
  const h = harness();
  const old = h.snapshot();
  const packet = await h.packet('CHANGE_WINNER');
  const result = await h.send(packet);
  const after = h.snapshot();
  assert.equal(after.rows[0].winnerEntryId, old.rows[0].blueEntryId);
  assert.equal(after.rows[0].resultReason, 'MANUAL_DECISION');
  assert.deepEqual(after.rows.at(-1), old.rows.at(-1));
  assert.equal(after.attempts.length, 1);
  assert.deepEqual(after.attempts[0].state, old.rows[0].state);
  assert.equal(after.attempts[0].endedAt.getTime(), old.rows[0].endedAt.getTime());
  assert.ok(after.record.snapshot.reviewMatchIds.includes(old.rows.at(-1).key));
  assert.equal(after.tournament.status, 'RUNNING');
  assert.equal(
    placements(
      after.record.snapshot,
      Object.fromEntries(
        after.rows.filter((r) => r.winnerEntryId).map((r) => [r.key, r.winnerEntryId]),
      ),
    ),
    null,
  );
  assert.deepEqual(await h.send(packet), result);
  assert.deepEqual(h.snapshot(), after);
  await assert.rejects(h.send({ ...packet, winner: 'WHITE' }), /COMMAND_ID_REUSED/);
});

test('a replay leaves the running final untouched, then becomes the next queued pair with old rest preserved', async () => {
  const h = harness({ activeFinal: true });
  const old = h.snapshot();
  const result = await h.send(await h.packet('REPLAY'));
  const after = h.snapshot();
  assert.equal(result.waitingForCurrent, true);
  assert.deepEqual(after.rows.at(-1), old.rows.at(-1));
  assert.equal(after.rows[0].status, 'READY');
  assert.equal(after.rows[0].state, null);
  assert.equal(after.rows[0].replayPriority, true);
  assert.equal(after.rows[0].endedAt, null);
  assert.equal((await h.queue()).length, 0, 'the running dependency must finish first');
  assert.ok((await h.rest([old.rows[0].whiteEntryId, old.rows[0].blueEntryId])) > Date.now());
  h.mutate((data) =>
    Object.assign(data.rows.at(-1), {
      status: 'CONFIRMED',
      winnerEntryId: old.rows.at(-1).whiteEntryId,
      endedAt: new Date(),
      confirmedAt: new Date(),
    }),
  );
  await h.propagate();
  const queue = await h.queue();
  assert.equal(queue[0].id, old.rows[0].id);
  assert.equal(queue[0].replayPriority, true);
});

test('correcting the reviewed final explicitly updates its actual pair and final places without inventing a new rest period', async () => {
  const h = harness();
  await h.send(await h.packet('CHANGE_WINNER'));
  const prior = h.snapshot();
  const packet = await h.packet('CHANGE_WINNER', 2);
  await h.send(packet, 2);
  const after = h.snapshot();
  assert.deepEqual(after.record.snapshot.reviewMatchIds, []);
  assert.equal(after.rows[2].whiteEntryId, prior.rows[0].blueEntryId);
  assert.equal(after.rows[2].endedAt, null);
  assert.equal(after.rows[2].confirmedAt, null);
  assert.equal(after.tournament.status, 'FINISHED');
  assert.equal(after.attempts.length, 2);
  assert.ok(
    placements(
      after.record.snapshot,
      Object.fromEntries(after.rows.map((r) => [r.key, r.winnerEntryId])),
    ),
  );
});

test('audit failure rolls back rows, history, review state and publication notifications', async () => {
  const h = harness({ failAudit: true });
  const before = h.snapshot();
  const packet = await h.packet('REPLAY');
  await assert.rejects(h.send(packet), /audit unavailable/);
  assert.deepEqual(h.snapshot(), before);
});

test('offline ownership and stale plans cannot change results, and a revoked session cannot replay a receipt', async () => {
  const h = harness();
  const packet = await h.packet('CHANGE_WINNER');
  h.mutate((d) => {
    d.rows[2].offlineActorId = 'partial';
  });
  const blocked = h.snapshot();
  await assert.rejects(h.send(packet), /IMPACT_CHANGED/);
  assert.deepEqual(h.snapshot(), blocked);
  h.mutate((d) => {
    d.rows[2].offlineActorId = null;
  });
  await h.send(packet);
  h.mutate((d) => {
    d.revoked = true;
  });
  const revoked = h.snapshot();
  await assert.rejects(h.send(packet), (error) => error.getStatus() === 401);
  assert.deepEqual(h.snapshot(), revoked);
});

test('a not-yet-played dependent pair updates automatically and unrelated athletes receive no invented rest', async () => {
  const h = harness();
  h.mutate((data) =>
    Object.assign(data.rows[2], {
      status: 'READY',
      state: null,
      winnerEntryId: null,
      resultReason: null,
      endedAt: null,
      confirmedAt: null,
    }),
  );
  const before = h.snapshot();
  await h.send(await h.packet('CHANGE_WINNER'));
  const after = h.snapshot();
  assert.deepEqual(after.record.snapshot.reviewMatchIds, []);
  assert.equal(after.rows[2].status, 'READY');
  assert.equal(after.rows[2].whiteEntryId, before.rows[0].blueEntryId);
  assert.equal(after.rows[2].state, null);
  assert.equal(after.rows[2].winnerEntryId, null);
  assert.deepEqual(after.rows[1], before.rows[1]);
  assert.equal(await h.rest([randomUUID()]), 0);
});

test('a fresh preview still cannot bypass partial offline ownership in an affected played bout', async () => {
  const h = harness();
  h.mutate((data) => {
    data.rows[2].offlineControlGeneration = 0;
  });
  const packet = await h.packet('REPLAY');
  const before = h.snapshot();
  await assert.rejects(h.send(packet), /OFFLINE_OWNED/);
  assert.deepEqual(h.snapshot(), before);
});
