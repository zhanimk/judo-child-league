import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRoundRobin, generateDraw, resolveMatches } from '@judo/engine/draw';
import {
  balanceIdleQueues,
  distributeQueuedBouts,
} from '../apps/api/dist/modules/tournaments/queue-balancing.js';
import { requireCompetitionCategories } from '../apps/api/dist/modules/tournaments/active-categories.js';
import { scheduleCategories } from '../apps/api/dist/modules/tournaments/scheduling.js';
import { categoryQueueLoads } from '../apps/api/dist/modules/tournaments/queue-summary.js';
import { unfinishedRound } from '../apps/api/dist/modules/tatamis/queue.js';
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

test('balancing splits a category across mats, preserving active work, snapshots and exact replanning', async () => {
  const h = balancingHarness();
  const before = structuredClone(h.categories);
  const moves = await balanceIdleQueues(h.tx, 'tournament', 'judge', 'confirmed-command');
  assert.ok(moves.length > 0);
  const rows = h.categories.flatMap((c) => c.draw.contests);
  assert.deepEqual(
    ['one', 'two'].map((id) => rows.filter((r) => r.tatamiId === id).length),
    [3, 3],
  );
  assert.equal(new Set(h.categories[0].draw.contests.map((r) => r.tatamiId)).size, 2);
  assert.deepEqual(h.categories[1].draw.contests[0], before[1].draw.contests[0]);
  for (const [ci, category] of h.categories.entries()) {
    assert.equal(category.homeTatamiId, before[ci].homeTatamiId);
    assert.deepEqual(category.draw.snapshot, before[ci].draw.snapshot);
    for (const [i, row] of category.draw.contests.entries()) {
      const old = before[ci].draw.contests[i];
      assert.deepEqual(
        { ...row, tatamiId: old.tatamiId, queueOrder: old.queueOrder, revision: old.revision },
        old,
      );
    }
  }
  for (const mat of ['one', 'two']) {
    const orders = rows.filter((r) => r.tatamiId === mat).map((r) => r.queueOrder);
    assert.equal(new Set(orders).size, orders.length);
  }
  assert.equal(h.audit[0].payload.commandId, 'confirmed-command');
  assert.equal(h.audit[0].actorId, 'judge');
  assert.equal(h.notices[0].tatamiId, null);
  assert.equal(h.notices[0].kind, 'queue');
  assert.deepEqual(await balanceIdleQueues(h.tx, 'tournament', 'judge', 'confirmed-command'), []);
  assert.equal(h.audit.length, 1);
});

test('redistribution preserves played history, scores, IDs and rest timestamps', async () => {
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
  await balanceIdleQueues(h.tx, 'tournament', 'judge', 'finish');
  assert.deepEqual(row, history);
  assert.ok(!h.writes.some((w) => w.id === row.id));
});

test('offline metadata freezes the whole category; active, paused and holding reservations never move', async () => {
  for (const change of [
    { offlineSessionId: 'offline' },
    { offlineActorId: 'legacy-owner' },
    { offlineControlGeneration: 0 },
    { status: 'ACTIVE', state: { status: 'PAUSED' } },
    { state: { status: 'PAUSED', hold: {} } },
  ]) {
    const h = balancingHarness();
    const category = h.categories[0];
    Object.assign(category.draw.contests[0], change);
    const before = structuredClone(category);
    await balanceIdleQueues(h.tx, 'tournament', 'judge', 'finish');
    assert.deepEqual(category.draw.contests[0], before.draw.contests[0]);
    assert.ok(!h.writes.some((w) => w.id === category.draw.contests[0].id));
    if (
      'offlineSessionId' in change ||
      'offlineActorId' in change ||
      'offlineControlGeneration' in change
    )
      assert.deepEqual(category, before);
  }
});

test('Auto-distribution repairs real 128/7/5/4/2 entrant draws from 131/10/11 to 51/51/50', async () => {
  const h = balancingHarness();
  const user = {
    id: 'owner',
    sessionId: 'session',
    role: 'ORGANIZER',
    name: 'Owner',
    tatamiId: null,
  };
  const matIds = ['one', 'two', 'three'];
  const sizes = [128, 7, 5, 4, 2];
  const homes = ['one', 'two', 'three', 'three', 'two'];
  const categories = sizes.map((size, ci) => {
    const c = structuredClone(h.categories[0]);
    c.id = `category-${ci}`;
    c.name = c.id;
    c.homeTatamiId = homes[ci];
    c._count = { entries: size };
    c.birthYearFrom = 2014;
    c.birthYearTo = 2015;
    c.maxWeightGrams = 30000;
    const snapshot = generateDraw(
      'REPECHAGE',
      Array.from({ length: size }, (_, i) => ({ id: `c${ci}-e${i}`, clubId: String(i) })),
      17,
      'KNOCKOUT_FROM_FIVE',
    );
    const base = c.draw.contests[0];
    c.draw = {
      status: 'CONFIRMED',
      snapshot,
      contests: resolveMatches(snapshot, {}).map((m, i) => ({
        ...base,
        id: `bout-${ci}-${i}`,
        key: m.id,
        round: m.round,
        whiteEntryId: m.whiteEntryId ?? null,
        blueEntryId: m.blueEntryId ?? null,
        status: m.ready ? 'READY' : 'WAITING',
        tatamiId: m.ready ? homes[ci] : null,
        queueOrder: m.ready ? ci * 1000 + i + 1 : null,
      })),
    };
    return c;
  });
  h.categories.splice(0, h.categories.length, ...categories);
  h.tx.$queryRaw = async () => [];
  h.tx.session = {
    findUnique: async () => ({
      id: user.sessionId,
      userId: user.id,
      user: { id: user.id, role: user.role },
      expiresAt: new Date('2099-01-01'),
    }),
  };
  h.tx.tournament.findUnique = async () => ({ id: 'tournament', ownerId: user.id });
  h.tx.tournament.findUniqueOrThrow = async () => ({
    id: 'tournament',
    categories: structuredClone(h.categories),
    tatamis: matIds.map((id) => ({ id })),
  });
  const old = structuredClone(h.categories);
  assert.deepEqual(
    matIds.map((id) =>
      old.filter((c) => c.homeTatamiId === id).reduce((sum, c) => sum + c.draw.contests.length, 0),
    ),
    [131, 10, 11],
  );
  // The maximum order covers all existing categories on the target mat.
  h.tx.contest.aggregate = async ({ where }) => ({
    _max: {
      queueOrder: Math.max(
        0,
        ...h.categories
          .flatMap((c) => c.draw.contests)
          .filter((r) => r.tatamiId === where.tatamiId)
          .map((r) => r.queueOrder ?? 0),
      ),
    },
  });
  const plan = await scheduleCategories(h.tx, 'tournament', user);
  assert.deepEqual(
    plan.loads.map((load) => load.matches).sort((a, b) => b - a),
    [51, 51, 50],
  );
  assert.equal(new Set(h.categories[0].draw.contests.map((row) => row.tatamiId)).size, 3);
  for (const [ci, c] of h.categories.entries()) {
    assert.deepEqual(c.draw.snapshot, old[ci].draw.snapshot);
    for (const [i, r] of c.draw.contests.entries()) {
      const before = old[ci].draw.contests[i];
      assert.deepEqual(
        {
          ...r,
          tatamiId: before.tatamiId,
          queueOrder: before.queueOrder,
          revision: before.revision,
        },
        before,
      );
    }
  }
  const beforeRetry = structuredClone(h.categories);
  assert.equal((await scheduleCategories(h.tx, 'tournament', user)).queued, 0);
  assert.deepEqual(h.categories, beforeRetry);
});

test('mat cards count actual shared-category assignments and exclude played time', () => {
  assert.deepEqual(
    categoryQueueLoads({
      homeTatamiId: 'one',
      durationSeconds: 120,
      draw: {
        contests: [
          { tatamiId: 'one', status: 'CONFIRMED' },
          { tatamiId: 'two', status: 'READY' },
          { tatamiId: 'two', status: 'WAITING' },
          { tatamiId: null, status: 'WAITING' },
        ],
      },
    }),
    [
      { tatamiId: 'one', total: 2, remaining: 1, seconds: 120 },
      { tatamiId: 'two', total: 2, remaining: 2, seconds: 240 },
    ],
  );
});

test('a later round on another mat stays blocked by the shared category previous round', async () => {
  const h = balancingHarness();
  const category = h.categories[0];
  category.draw.contests[0].tatamiId = 'one';
  category.draw.contests[1].tatamiId = 'one';
  category.draw.contests[2].tatamiId = 'two';
  const queries = [];
  const db = {
    contest: { aggregate: async () => ({ _min: { round: 2 } }) },
    category: {
      findMany: async (args) => {
        queries.push(args);
        return [category];
      },
    },
  };
  assert.equal(await unfinishedRound(db, 'two'), 1);
  assert.ok(queries[0].where.OR.some((clause) => clause.draw?.contests.some.tatamiId === 'two'));
});

for (const format of ['SINGLE_ELIMINATION', 'REPECHAGE', 'ROUND_ROBIN', 'MIXED']) {
  test(`${format}: an already running historical draw spreads remaining work across every mat while preserving played and active rows`, async () => {
    const h = balancingHarness();
    const members = Array.from({ length: 16 }, (_, i) => ({
      id: `entry-${i}`,
      clubId: `club-${i}`,
    }));
    const snapshot = generateDraw(format, members, 37);
    const winners = {};
    for (let i = 0; i < 3; i++) {
      const next = resolveMatches(snapshot, winners).find((m) => m.ready && !winners[m.id]);
      assert.ok(next);
      winners[next.id] = next.whiteEntryId;
    }
    const c = structuredClone(h.categories[0]);
    const base = c.draw.contests[0];
    c.draw = {
      status: 'CONFIRMED',
      snapshot,
      contests: resolveMatches(snapshot, winners).map((m, i) => ({
        ...base,
        id: `bout-${i}`,
        key: m.id,
        round: m.round,
        whiteEntryId: m.whiteEntryId ?? null,
        blueEntryId: m.blueEntryId ?? null,
        status: winners[m.id] ? 'CONFIRMED' : m.ready ? 'READY' : 'WAITING',
        tatamiId: 'one',
        queueOrder: i + 1,
        winnerEntryId: winners[m.id] ?? null,
        state: winners[m.id]
          ? { status: 'CONFIRMED', outcome: { winner: 'WHITE', reason: 'IPPON' } }
          : null,
        confirmedAt: winners[m.id] ? new Date(200 + i) : null,
        endedAt: winners[m.id] ? new Date(100 + i) : null,
      })),
    };
    const active = c.draw.contests.find((r) => r.status === 'READY');
    assert.ok(active);
    active.status = 'ACTIVE';
    active.state = { status: 'RUNNING', elapsedMs: 1000 };
    h.categories.splice(0, h.categories.length, c);
    const before = structuredClone(c);
    const mats = ['one', 'two', 'three', 'four'];
    const plan = await distributeQueuedBouts(h.tx, h.categories, mats);
    assert.ok(plan.loads.every((load) => load.matches > 0));
    assert.ok(
      Math.max(...plan.loads.map((l) => l.matches)) -
        Math.min(...plan.loads.map((l) => l.matches)) <=
        1,
    );
    assert.equal(plan.assignments.length, c.draw.contests.length - 3);
    assert.deepEqual(c.draw.snapshot, before.draw.snapshot);
    for (const [i, row] of c.draw.contests.entries()) {
      const old = before.draw.contests[i];
      if (['CONFIRMED', 'ACTIVE'].includes(old.status)) assert.deepEqual(row, old);
      else
        assert.deepEqual(
          { ...row, tatamiId: old.tatamiId, queueOrder: old.queueOrder, revision: old.revision },
          old,
        );
    }
    assert.deepEqual((await distributeQueuedBouts(h.tx, h.categories, mats)).moves, []);
  });
}
