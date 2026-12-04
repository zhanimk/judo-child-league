import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  phoneNumber,
  quotedTerms,
  readFileData,
  encryptIdentity,
  decryptIdentity,
} from '../apps/api/dist/modules/coaches/coach-model.js';
import { PhoneVerificationService } from '../apps/api/dist/modules/coaches/phone-verification.service.js';
import {
  ApplicationDraftDto,
  SubmitApplicationDto,
  AmendApplicationDto,
  PhoneVerifyDto,
} from '../apps/api/dist/modules/coaches/coaches.dto.js';
import { testQr, testCoachTerms, coachApplicant } from '../fixtures/coach-applications.mjs';
test('phone normalization joins +7 and domestic 8 while rejecting malformed identities', () => {
  assert.equal(phoneNumber('+7 (777) 123-45-67'), '+77771234567');
  assert.equal(phoneNumber('8 777 123 45 67'), '+77771234567');
  for (const bad of ['abc', '123', '+7<script>7771234567']) assert.throws(() => phoneNumber(bad));
});
test('prices are exact positive integer tenge, per entrant or fixed per team', () => {
  assert.equal(quotedTerms(testCoachTerms, 3).amountTenge, 15000);
  assert.equal(quotedTerms({ ...testCoachTerms, priceUnit: 'TEAM' }, 30).amountTenge, 5000);
  assert.throws(() => quotedTerms({ ...testCoachTerms, priceTenge: Number.MAX_SAFE_INTEGER }, 2));
});
test('identity files are encrypted, bound to their owner, and reject altered bytes', () => {
  const old = process.env.COACH_DOCUMENT_KEY;
  process.env.COACH_DOCUMENT_KEY = randomBytes(32).toString('hex');
  try {
    const file = readFileData(testQr);
    const encrypted = encryptIdentity(file.bytes, 'coach-a');
    assert.notDeepEqual(encrypted, file.bytes);
    assert.deepEqual(decryptIdentity(encrypted, 'coach-a'), file.bytes);
    assert.throws(() => decryptIdentity(encrypted, 'coach-b'));
    encrypted[30] ^= 1;
    assert.throws(() => decryptIdentity(encrypted, 'coach-a'));
    assert.throws(() => readFileData('data:image/png;base64,SGVsbG8='));
    assert.throws(() => readFileData('data:text/html;base64,PHNjcmlwdD4='));
  } finally {
    if (old) process.env.COACH_DOCUMENT_KEY = old;
    else delete process.env.COACH_DOCUMENT_KEY;
  }
});
test('SMS fails closed without real provider configuration and never creates a challenge or a test code', async () => {
  const old = [
    process.env.TWILIO_ACCOUNT_SID,
    process.env.TWILIO_AUTH_TOKEN,
    process.env.TWILIO_VERIFY_SERVICE_SID,
  ];
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_VERIFY_SERVICE_SID;
  try {
    const service = new PhoneVerificationService({
      $transaction() {
        throw new Error('must not create');
      },
    });
    assert.equal(service.available(), false);
    await assert.rejects(
      service.request({ id: randomUUID(), phone: '+77771234567', purpose: 'REGISTER' }, 'ip'),
      /SMS_NOT_CONFIGURED/,
    );
  } finally {
    for (const [i, name] of [
      'TWILIO_ACCOUNT_SID',
      'TWILIO_AUTH_TOKEN',
      'TWILIO_VERIFY_SERVICE_SID',
    ].entries()) {
      if (old[i]) process.env[name] = old[i];
    }
  }
});
test('DTOs reject invented roles, duplicate row IDs, missing responsibility acknowledgement and malformed preview IDs', async () => {
  const row = coachApplicant(randomUUID(), randomUUID());
  const dto = {
    id: randomUUID(),
    expectedRevision: 0,
    tournamentId: randomUUID(),
    coachName: 'Coach',
    clubName: 'Club',
    rows: [row],
  };
  assert.equal(
    (
      await validate(plainToInstance(ApplicationDraftDto, dto), {
        whitelist: true,
        forbidNonWhitelisted: true,
      })
    ).length,
    0,
  );
  assert.ok(
    (
      await validate(plainToInstance(ApplicationDraftDto, { ...dto, role: 'SUPER_ADMIN' }), {
        whitelist: true,
        forbidNonWhitelisted: true,
      })
    ).length,
  );
  assert.ok(
    (await validate(plainToInstance(ApplicationDraftDto, { ...dto, rows: [row, row] }))).length,
  );
  assert.ok(
    (
      await validate(
        plainToInstance(SubmitApplicationDto, {
          id: randomUUID(),
          expectedRevision: 0,
          termsHash: 'a'.repeat(64),
        }),
      )
    ).length,
  );
  assert.equal(
    (
      await validate(
        plainToInstance(AmendApplicationDto, {
          ...dto,
          responsibilityAccepted: true,
          responsibilityBasis: '',
        }),
      )
    ).length,
    0,
  );
  assert.equal(
    (await validate(plainToInstance(PhoneVerifyDto, { challengeId: randomUUID(), code: '123456' })))
      .length,
    0,
  );
});
