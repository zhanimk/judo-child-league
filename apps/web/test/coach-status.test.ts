import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canCreateApplication,
  registrationIsOpen,
  tournamentPhase,
  tournamentPhaseLabel,
} from '../src/features/coaches/coach-status.ts';
import type { CoachTournament } from '../src/features/coaches/model.ts';
const now = Date.parse('2026-12-04T10:00:00Z');
const t: CoachTournament = {
  id: 't',
  name: 'Tournament',
  status: 'DRAFT',
  registrationOpen: true,
  registrationSettings: {
    open: true,
    priceUnit: 'ATHLETE',
    priceTenge: 1000,
    recipient: 'Club',
    qrData: 'image',
    agreement: 'Terms',
  },
  categories: [],
};
test('coach can start one application only while real tournament registration is open', () => {
  assert.equal(canCreateApplication(t, [], now), true);
  assert.equal(canCreateApplication(t, [{ tournamentId: 't' }], now), false);
  for (const change of [
    { status: 'FINISHED' },
    { archivedAt: '2026-12-04T09:00:00Z' },
    { registrationOpen: false },
    { registrationSettings: { ...t.registrationSettings!, open: false } },
    { registrationSettings: { ...t.registrationSettings!, closesAt: '2026-12-04T10:00:00Z' } },
  ])
    assert.equal(registrationIsOpen({ ...t, ...change }, now), false);
});
test('tournament phase is independent from application/payment status and uses archived state first', () => {
  assert.equal(tournamentPhase(t), 'UPCOMING');
  assert.equal(tournamentPhase({ ...t, status: 'RUNNING' }), 'RUNNING');
  assert.equal(tournamentPhase({ ...t, status: 'FINISHED' }), 'FINISHED');
  assert.equal(tournamentPhase({ ...t, status: 'FINISHED', archivedAt: 'date' }), 'ARCHIVED');
  assert.equal(tournamentPhaseLabel({ status: 'RUNNING' }, false), 'Турнир идёт');
  assert.equal(tournamentPhaseLabel({ status: 'FINISHED' }, true), 'Аяқталды');
});
