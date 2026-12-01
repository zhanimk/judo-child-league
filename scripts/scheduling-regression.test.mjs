import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRoundRobin, generateDraw, resolveMatches } from '@judo/engine/draw';
import { balanceIdleQueues } from '../apps/api/dist/modules/tournaments/queue-balancing.js';
import { requireCompetitionCategories } from '../apps/api/dist/modules/tournaments/active-categories.js';
import { scheduleCategories } from '../apps/api/dist/modules/tournaments/scheduling.js';
import { protocolScope } from '../apps/api/dist/modules/protocols/protocol-scope.js';
import { ProtocolsService } from '../apps/api/dist/modules/protocols/protocols.service.js';

const category = (id, count, status = null) => ({
  id,
  name: id,
  _count: { entries: count },
  draw: status ? { status, contests: [] } : null,
});
const conflict = (code) => (error) => error.getStatus() === 409 && error.message === code;

test('empty and archived-only configurations remain immutable and do not require draws', () => {
  const rows = [
    category('empty', 0),
    category('archived', 0, 'STALE'),
    category('active', 2, 'CONFIRMED'),
  ];
  const before = structuredClone(rows);
  assert.deepEqual(requireCompetitionCategories(rows), [rows[2]]);
  assert.deepEqual(rows, before);
});

test('a tournament without active categories cannot start or be scheduled', () => {
  for (const rows of [[], [category('empty', 0)], [category('archived', 0, 'STALE')]])
    assert.throws(() => requireCompetitionCategories(rows), conflict('NO_ACTIVE_CATEGORIES'));
});

test('single admissions name every category requiring an opponent before draw checks', () => {
  const rows = [
    category('first', 1),
    category('needs-draw', 2),
    category('second', 1),
    category('empty', 0),
  ];
  assert.throws(
    () => requireCompetitionCategories(rows),
    (error) => {
      assert.equal(error.getStatus(), 409);
      assert.deepEqual(error.getResponse(), {
        message: 'CATEGORY_NEEDS_OPPONENT',
        categories: [
          { id: 'first', name: 'first' },
          { id: 'second', name: 'second' },
        ],
      });
      return true;
    },
  );
});

test('every populated category still requires a current confirmed draw', () => {
  for (const status of [null, 'PREVIEW', 'STALE'])
    assert.throws(
      () => requireCompetitionCategories([category('active', 2, status)]),
      conflict('ALL_DRAWS_REQUIRED'),
    );
});

test('scheduling locks tatamis before checking the live administrator and mutates only active categories', async () => {
  const user = {
    id: 'owner',
    sessionId: 'session',
    role: 'ORGANIZER',
    name: 'Owner',
    tatamiId: null,
  };
  const rows = [
    category('empty', 0),
    category('archived', 0, 'STALE'),
    category('active', 2, 'CONFIRMED'),
  ];
  const queries = [],
    writes = [];
  const tx = {
    $queryRaw: async (strings) => {
      queries.push(strings.join(''));
      return [];
    },
    session: {
      findUnique: async () => ({
        id: user.sessionId,
        userId: user.id,
        user: { id: user.id, role: user.role },
        expiresAt: new Date('2099-01-01'),
      }),
    },
    tournament: {
      findUnique: async () => ({ id: 'tournament', ownerId: user.id }),
      findUniqueOrThrow: async () => ({
        id: 'tournament',
        categories: rows,
        tatamis: [{ id: 'mat' }],
      }),
    },
    contest: { aggregate: async () => ({ _max: { queueOrder: null } }) },
    category: { update: async ({ where }) => writes.push(where.id) },
    drawCommand: { findFirst: async () => null },
    protocolCommand: { findFirst: async () => null },
    liveOutbox: { create: async () => ({ id: 1n }) },
    auditEvent: { create: async () => {} },
  };
  const plan = await scheduleCategories(tx, 'tournament', user);
  assert.deepEqual(plan.assignments, [{ categoryId: 'active', tatamiId: 'mat' }]);
  assert.deepEqual(writes, ['active']);
  assert.ok(queries[0].includes('FROM "Tatami"'));
  assert.ok(queries[1].includes('FROM "Session"'));
  writes.length = 0;
  tx.session.findUnique = async () => null;
  await assert.rejects(
    scheduleCategories(tx, 'tournament', user),
    (error) => error.getStatus() === 401,
  );
  assert.deepEqual(writes, []);
});

test('draw PDF scope ignores empty stale snapshots but still blocks stale populated draws', () => {
  const empty = { entries: [], draw: { status: 'STALE' } };
  const active = { entries: [{ id: 'entry' }], draw: { status: 'CONFIRMED' } };
  assert.deepEqual(protocolScope([empty, active], 'DRAW'), [active]);
  assert.throws(() => protocolScope([empty], 'DRAW'), conflict('NO_ACTIVE_CATEGORIES'));
  assert.throws(
    () => protocolScope([{ ...active, draw: { status: 'STALE' } }], 'DRAW'),
    conflict('DRAW_ENTRIES_CHANGED'),
  );
  const all = [empty, active];
  assert.equal(protocolScope(all, 'PARTICIPANTS'), all);
});

test('PDF validates every selected category ID before filtering an empty category', async () => {
  const db = {
    $transaction: (callback) =>
      callback({
        tournament: {
          findUniqueOrThrow: async () => ({
            categories: [{ id: 'empty', entries: [], draw: { status: 'STALE' } }],
          }),
        },
      }),
  };
  const service = new ProtocolsService(db, { owner: async () => {} });
  await assert.rejects(
    service.create('tournament', undefined, 'ru', {}, 'DRAW', ['empty', 'foreign']),
    (error) => error.getStatus() === 404 && error.message === 'CATEGORY_NOT_FOUND',
  );
  await assert.rejects(
    service.create('tournament', 'empty', 'ru', {}, 'DRAW'),
    conflict('NO_ACTIVE_CATEGORIES'),
  );
});

function balancingHarness() {
  const makeCategory = (id) => {
    const snapshot = generateDraw(
      'SINGLE_ELIMINATION',
      Array.from({ length: 4 }, (_, i) => ({ id: `${id}-e${i}`, clubId: `${i}` })),
      17,
    );
    return {
      id,
      homeTatamiId: 'one',
      durationSeconds: 180,
      draw: {
        status: 'CONFIRMED',
        snapshot,
        contests: resolveMatches(snapshot, {}).map((m, i) => ({
          id: `${id}-${i}`,
          key: m.id,
          round: m.round,
          status: m.ready ? 'READY' : 'WAITING',
          tatamiId: m.ready ? 'one' : null,
          queueOrder: m.ready ? i + 1 : null,
          revision: 4,
          whiteEntryId: m.whiteEntryId ?? null,
          blueEntryId: m.blueEntryId ?? null,
          state: null,
          winnerEntryId: null,
          confirmedAt: null,
          endedAt: null,
          offlineSessionId: null,
          offlineActorId: null,
          offlineControlGeneration: null,
        })),
      },
    };
  };
  const categories = [makeCategory('a'), makeCategory('b')];
  // Keep the donor busy, so only category a can migrate.
  categories[1].draw.contests[0].status = 'ACTIVE';
  categories[1].draw.contests[0].state = { status: 'RUNNING' };
  const audit = [],
    notices = [],
    writes = [];
  const tx = {
    tatami: { findMany: async () => [{ id: 'one' }, { id: 'two' }] },
    category: {
      findMany: async () => structuredClone(categories),
      update: async ({ where, data }) =>
        Object.assign(
          categories.find((c) => c.id === where.id),
          data,
        ),
    },
    contest: {
      aggregate: async () => ({ _max: { queueOrder: 10 } }),
      update: async ({ where, data }) => {
        const row = categories.flatMap((c) => c.draw.contests).find((r) => r.id === where.id);
        writes.push(structuredClone({ id: row.id, data }));
        Object.assign(row, { ...data, revision: row.revision + data.revision.increment });
      },
    },
    tournament: { update: async () => {} },
    auditEvent: { create: async ({ data }) => audit.push(structuredClone(data)) },
    liveOutbox: { create: async ({ data }) => notices.push(data) },
  };
  return { tx, categories, audit, notices, writes };
}

test('automatic balancing transfers all unstarted rounds and home mat, preserving active work and exact retries', async () => {
  const h = balancingHarness();
  const before = structuredClone(h.categories);
  const moves = await balanceIdleQueues(h.tx, 'tournament', 'judge', 'confirmed-command');
  assert.deepEqual(moves, [{ categoryId: 'a', fromTatamiId: 'one', tatamiId: 'two' }]);
  assert.equal(h.categories[0].homeTatamiId, 'two');
  assert.deepEqual(h.categories[1], before[1]);
  for (const [i, row] of h.categories[0].draw.contests.entries()) {
    const old = before[0].draw.contests[i];
    assert.equal(row.tatamiId, 'two');
    assert.equal(row.revision, old.revision + 1);
    assert.deepEqual(
      { ...row, tatamiId: old.tatamiId, queueOrder: old.queueOrder, revision: old.revision },
      old,
    );
  }
  assert.equal(new Set(h.categories[0].draw.contests.map((r) => r.queueOrder)).size, 3);
  assert.deepEqual(h.categories[0].draw.snapshot, before[0].draw.snapshot);
  assert.equal(h.audit[0].payload.commandId, 'confirmed-command');
  assert.equal(h.audit[0].actorId, 'judge');
  assert.equal(h.notices[0].tatamiId, null);
  assert.equal(h.notices[0].kind, 'queue');
  assert.deepEqual(await balanceIdleQueues(h.tx, 'tournament', 'judge', 'confirmed-command'), []);
  assert.equal(h.audit.length, 1);
});

test('automatic transfers preserve played history, scores, IDs and rest timestamps', async () => {
  const h = balancingHarness();
  const row = h.categories[0].draw.contests[0];
  Object.assign(row, {
    status: 'CONFIRMED',
    state: { status: 'CONFIRMED', score: 1 },
    winnerEntryId: row.whiteEntryId,
    confirmedAt: new Date(100),
    endedAt: new Date(90),
  });
  const history = structuredClone(row);
  const moves = await balanceIdleQueues(h.tx, 'tournament', 'judge', 'finish');
  assert.equal(moves.length, 1);
  assert.deepEqual(row, history);
  assert.ok(!h.writes.some((w) => w.id === row.id));
});

test('offline leases, paused/holding states and manual individual moves prevent category transfer', async () => {
  for (const change of [
    { offlineSessionId: 'offline' },
    { offlineActorId: 'legacy-owner' },
    { offlineControlGeneration: 0 },
    { status: 'ACTIVE', state: { status: 'PAUSED' } },
    { state: { status: 'PAUSED', hold: {} } },
    { tatamiId: 'two' },
  ]) {
    const h = balancingHarness();
    Object.assign(h.categories[0].draw.contests[0], change);
    const before = structuredClone(h.categories);
    assert.deepEqual(await balanceIdleQueues(h.tx, 'tournament', 'judge', 'finish'), []);
    assert.deepEqual(h.categories, before);
    assert.equal(h.writes.length, 0);
    assert.equal(h.audit.length, 0);
  }
});

test('a mat awaiting a three-way ranking review is not treated as exhausted', async () => {
  const h = balancingHarness();
  const members = Array.from({ length: 3 }, (_, i) => ({ id: `review-${i}`, clubId: `${i}` }));
  const snapshot = {
    ...createRoundRobin(members, 19),
    tieRanking: 'WINS_ONLY',
    tieMany: 'ADMIN_REVIEW',
    tieBreak: 'REMATCH',
  };
  const winners = Object.fromEntries(
    snapshot.matches.map((m) => {
      const a = members.findIndex((e) => e.id === m.white.entryId);
      const b = members.findIndex((e) => e.id === m.blue.entryId);
      return [m.id, (b - a + 3) % 3 === 1 ? m.white.entryId : m.blue.entryId];
    }),
  );
  h.categories.push({
    id: 'review',
    homeTatamiId: 'two',
    durationSeconds: 120,
    draw: {
      status: 'CONFIRMED',
      snapshot,
      contests: snapshot.matches.map((m) => ({
        key: m.id,
        status: 'CONFIRMED',
        winnerEntryId: winners[m.id],
        resultReason: 'IPPON',
      })),
    },
  });
  const before = structuredClone(h.categories);
  assert.deepEqual(await balanceIdleQueues(h.tx, 'tournament', 'judge', 'finish'), []);
  assert.deepEqual(h.categories, before);
});
