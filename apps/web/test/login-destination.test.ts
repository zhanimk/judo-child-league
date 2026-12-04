import assert from 'node:assert/strict';
import test from 'node:test';
import { loginDestination } from '../src/features/auth/login-destination.ts';

test('direct administrator login opens tournaments instead of the public root', () => {
  for (const role of ['SUPER_ADMIN', 'ORGANIZER'])
    for (const next of [null, '', '/'])
      assert.equal(loginDestination(role, null, next), '/tournaments');
});

test('administrator login preserves a requested internal tournament page', () => {
  const next = '/tournaments/qa?section=roster#entry';
  assert.equal(loginDestination('ORGANIZER', null, next), next);
});

test('judge login always opens its assigned tatami', () => {
  assert.equal(loginDestination('OPERATOR', 'mat-id', '/tournaments'), '/operator/mat-id');
});

test('external, backslash and control-character targets fall back to tournaments', () => {
  for (const next of [
    'https://example.com',
    '//example.com',
    '/\\example.com',
    '/\n/example.com',
    '/\t/example.com',
    ' /tournaments',
  ])
    assert.equal(loginDestination('ORGANIZER', null, next), '/tournaments');
});

test('coach login stays in its own cabinet even when an administrative next URL is supplied', () => {
  for (const next of [null, '/tournaments', '/admin/coaches', '/operator/tatami'])
    assert.equal(loginDestination('COACH', null, next), '/coach');
});
