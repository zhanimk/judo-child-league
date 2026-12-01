import assert from 'node:assert/strict';
import test from 'node:test';
import { balanceCategoryLoads } from '../src/draw/index.ts';
test('category balancing counts every bout and never splits or moves a pinned category', () => {
  const categories = [
    { id: 'a', matches: 7 },
    { id: 'b', matches: 7 },
    { id: 'c', matches: 3 },
    { id: 'd', matches: 3 },
  ];
  const plan = balanceCategoryLoads(categories, ['one', 'two']);
  assert.deepEqual(
    plan.loads.map((m) => m.matches),
    [10, 10],
  );
  assert.equal(plan.assignments.length, 4);
  assert.equal(new Set(plan.assignments.map((a) => a.categoryId)).size, 4);
  assert.deepEqual(
    balanceCategoryLoads([...categories].reverse(), ['one', 'two']).loads,
    plan.loads,
  );
  const fixed = balanceCategoryLoads(
    [{ id: 'fixed', matches: 30, tatamiId: 'one' }, ...categories],
    ['one', 'two'],
  );
  assert.equal(fixed.assignments.find((a) => a.categoryId === 'fixed')!.tatamiId, 'one');
  assert.deepEqual(
    fixed.loads.map((m) => m.matches),
    [30, 20],
  );
  assert.equal(
    balanceCategoryLoads([{ id: 'done', matches: 0, tatamiId: 'two' }], ['one', 'two'])
      .assignments[0].tatamiId,
    'two',
  );
  assert.equal(balanceCategoryLoads(categories, ['one']).loads[0].matches, 20);
  assert.deepEqual(
    categories.map((c) => c.matches),
    [7, 7, 3, 3],
  );
});
test('invalid category loads and foreign fixed tatamis are rejected', () => {
  assert.throws(() => balanceCategoryLoads([], []));
  assert.throws(() =>
    balanceCategoryLoads([{ id: 'a', matches: 2, tatamiId: 'foreign' }], ['one']),
  );
  assert.throws(() => balanceCategoryLoads([{ id: 'a', matches: -1 }], ['one']));
  assert.throws(() =>
    balanceCategoryLoads(
      [
        { id: 'a', matches: 2 },
        { id: 'a', matches: 2 },
      ],
      ['one'],
    ),
  );
});

test('tatami order is by round, youngest age group, lightest weight; queue position cannot bypass a round', async () => {
  const { compareScheduledBouts } = await import('../src/draw/index.ts');
  const base = {
    birthYearFrom: 2014,
    birthYearTo: 2015,
    maxWeightGrams: 30000,
    round: 1,
    categoryId: 'a',
    queueOrder: 1,
    key: 'r1-m1',
  };
  const rows = [
    { ...base, categoryId: 'older', birthYearFrom: 2012, birthYearTo: 2013, maxWeightGrams: 20000 },
    { ...base, categoryId: 'heavy', maxWeightGrams: 40000 },
    { ...base, categoryId: 'open', maxWeightGrams: null },
    { ...base, categoryId: 'young', birthYearFrom: 2016, birthYearTo: 2017, maxWeightGrams: 50000 },
    { ...base, categoryId: 'round2', round: 2, queueOrder: 0 },
    { ...base, categoryId: 'light' },
  ];
  assert.deepEqual(
    rows.sort(compareScheduledBouts).map((r) => r.categoryId),
    ['young', 'light', 'heavy', 'open', 'older', 'round2'],
  );
});

test('different open weight lower bounds sort by weight before category identifiers', async () => {
  const { compareScheduledBouts } = await import('../src/draw/index.ts');
  const base = {
    round: 1,
    birthYearFrom: 2014,
    birthYearTo: 2015,
    maxWeightGrams: null,
    queueOrder: 1,
    key: 'r1-m1',
  };
  const rows = [
    { ...base, categoryId: 'a-heavy', minWeightGrams: 70000 },
    { ...base, categoryId: 'z-light', minWeightGrams: 30000 },
    { ...base, categoryId: 'bounded', maxWeightGrams: 90000, minWeightGrams: null },
  ];
  assert.deepEqual(
    rows.sort(compareScheduledBouts).map((row) => row.categoryId),
    ['bounded', 'z-light', 'a-heavy'],
  );
});

test('initial allocation balances estimated time when categories have different clocks', () => {
  const plan = balanceCategoryLoads(
    [
      { id: 'long', matches: 4, durationSeconds: 240 },
      { id: 'short-a', matches: 4, durationSeconds: 120 },
      { id: 'short-b', matches: 4, durationSeconds: 120 },
    ],
    ['one', 'two'],
  );
  assert.deepEqual(plan.assignments, [
    { categoryId: 'long', tatamiId: 'one' },
    { categoryId: 'short-a', tatamiId: 'two' },
    { categoryId: 'short-b', tatamiId: 'two' },
  ]);
  assert.throws(() =>
    balanceCategoryLoads([{ id: 'bad', matches: 1, durationSeconds: 0 }], ['one']),
  );
});

test('exhausted mats receive whole categories without emptying the donor or moving fixed work', async () => {
  const { fillIdleTatamis } = await import('../src/draw/index.ts');
  const work = [
    { id: 'active', tatamiId: 'one', seconds: 240, movable: false },
    { id: 'weight-a', tatamiId: 'one', seconds: 720, movable: true },
    { id: 'weight-b', tatamiId: 'one', seconds: 480, movable: true },
  ];
  const before = structuredClone(work);
  assert.deepEqual(fillIdleTatamis(work, ['one', 'two', 'three']), [
    { categoryId: 'weight-a', fromTatamiId: 'one', tatamiId: 'two' },
    { categoryId: 'weight-b', fromTatamiId: 'one', tatamiId: 'three' },
  ]);
  assert.deepEqual(work, before);
  assert.deepEqual(fillIdleTatamis([work[1]!], ['one', 'two']), []);
  assert.deepEqual(fillIdleTatamis(work, ['one']), []);
});

test('busy and review-blocked mats do not receive automatic transfers; planning is deterministic', async () => {
  const { fillIdleTatamis } = await import('../src/draw/index.ts');
  const work = [
    { id: 'a', tatamiId: 'one', seconds: 600, movable: true },
    { id: 'b', tatamiId: 'one', seconds: 600, movable: true },
    { id: 'review', tatamiId: 'two', seconds: 1, movable: false },
  ];
  assert.deepEqual(fillIdleTatamis(work, ['one', 'two']), []);
  assert.deepEqual(
    fillIdleTatamis(work, ['one', 'two', 'three']),
    fillIdleTatamis([...work].reverse(), ['one', 'two', 'three']),
  );
  assert.throws(() => fillIdleTatamis([{ ...work[0]!, seconds: -1 }], ['one']));
  assert.throws(() => fillIdleTatamis(work, ['one', 'one']));
});

test('physical bouts of one large category use all three mats, with stable repeated allocation', async () => {
  const { balanceScheduledBouts } = await import('../src/draw/index.ts');
  const bouts = Array.from({ length: 152 }, (_, i) => ({
    id: `bout-${i}`,
    round: 1,
    categoryId: i < 131 ? 'large' : 'small',
    key: `r1-${i}`,
    queueOrder: i,
    birthYearFrom: 2014,
    birthYearTo: 2015,
    maxWeightGrams: 30000,
    durationSeconds: 180,
    tatamiId: i < 131 ? 'one' : i < 141 ? 'two' : 'three',
    fixed: false,
  }));
  const plan = balanceScheduledBouts(bouts, ['one', 'two', 'three']);
  assert.deepEqual(
    plan.loads.map((load) => load.matches).sort((a, b) => b - a),
    [51, 51, 50],
  );
  assert.equal(
    new Set(
      plan.assignments.filter((a) => Number(a.contestId.slice(5)) < 131).map((a) => a.tatamiId),
    ).size,
    3,
  );
  const assigned = new Map(plan.assignments.map((a) => [a.contestId, a.tatamiId]));
  assert.deepEqual(
    balanceScheduledBouts(
      bouts.map((b) => ({ ...b, tatamiId: assigned.get(b.id)! })),
      ['one', 'two', 'three'],
    ),
    plan,
  );
});

test('physical time balancing preserves active reservations and handles different match durations', async () => {
  const { balanceScheduledBouts } = await import('../src/draw/index.ts');
  const base = {
    round: 1,
    categoryId: 'cat',
    key: 'bout',
    queueOrder: 0,
    birthYearFrom: 2014,
    birthYearTo: 2015,
    maxWeightGrams: 30000,
    tatamiId: 'one',
  };
  const plan = balanceScheduledBouts(
    [
      { ...base, id: 'active', durationSeconds: 240, fixed: true },
      { ...base, id: 'long', durationSeconds: 240, fixed: false },
      { ...base, id: 'short1', durationSeconds: 120, fixed: false },
      { ...base, id: 'short2', durationSeconds: 120, fixed: false },
    ],
    ['one', 'two'],
  );
  assert.equal(plan.assignments.find((a) => a.contestId === 'active')!.tatamiId, 'one');
  assert.deepEqual(
    plan.loads.map((load) => load.seconds),
    [360, 360],
  );
  assert.throws(() =>
    balanceScheduledBouts(
      [{ ...base, id: 'bad', tatamiId: null, durationSeconds: 120, fixed: true }],
      ['one'],
    ),
  );
});
