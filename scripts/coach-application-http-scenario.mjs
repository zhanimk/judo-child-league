import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { testQr, coachApplicant } from '../fixtures/coach-applications.mjs';

/** Real HTTP and database, synthetic QR/payment references, never a bank transaction. */
export async function coachApplicationHttpScenario({ db, auth, fixture, databaseUrl, output }) {
  assert.match(new URL(databaseUrl).searchParams.get('schema'), /^qa_coaches_[a-f0-9]{32}$/);
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  let log = '';
  const server = spawn(process.execPath, ['dist/main.js'], {
    cwd: process.cwd() + '/apps/api',
    env: { ...process.env, DATABASE_URL: databaseUrl, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(server, 'exit');
  server.stdout.on('data', (x) => (log += x));
  server.stderr.on('data', (x) => (log += x));
  const base = `http://127.0.0.1:${port}/api/v1`;
  try {
    const deadline = Date.now() + 15000;
    while (true) {
      try {
        if ((await fetch(base + '/health/ready', { signal: AbortSignal.timeout(500) })).ok) break;
      } catch {}
      if (server.exitCode !== null || Date.now() > deadline)
        throw new Error('QA_HTTP_API_START_FAILED');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const f = await fixture();
    const cookies = new Map();
    for (const actor of [f.coach, f.owner, f.outsider])
      cookies.set(actor.id, `judo_session=${await auth.session(actor.id)}`);
    const raw = (path, data, actor = f.coach) =>
      fetch(base + path, {
        method: data === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Judo-Client': 'web',
          Cookie: actor ? cookies.get(actor.id) : '',
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
    async function call(path, data, actor = f.coach, status = data === undefined ? 200 : 201) {
      const r = await raw(path, data, actor);
      const body = await r.json();
      assert.equal(r.status, status, `${path}: ${JSON.stringify(body)}`);
      return body;
    }
    await call('/coach/profile', {
      id: randomUUID(),
      expectedRevision: 0,
      name: f.coach.name,
      clubName: f.club.name,
    });
    await call('/coach/profile/document', { id: randomUUID(), expectedRevision: 1, data: testQr });
    const profile = await call('/coach/profile');
    await call('/coach/profile/agreement', {
      id: randomUUID(),
      expectedRevision: profile.revision,
      accepted: true,
      termsHash: profile.agreement.termsHash,
    });
    const id = randomUUID(),
      path = `/coach/applications/${id}`,
      row = coachApplicant(randomUUID(), f.category.id);
    const draft = {
      id: randomUUID(),
      expectedRevision: 0,
      tournamentId: f.t.id,
      source: 'COACH',
      coachName: f.coach.name,
      clubName: f.club.name,
      rows: [row],
    };
    await call(path, { ...draft, rows: [row, { ...row }] }, f.coach, 400);
    await call(path, draft);
    const quote = await call(path + '/terms');
    const submit = {
      id: randomUUID(),
      expectedRevision: quote.revision,
      accepted: true,
      termsHash: quote.termsHash,
      receiptData: testQr,
    };
    await call(path + '/submit', { ...submit, id: randomUUID() }, f.owner, 403);
    await call(
      path + '/submit',
      { ...submit, id: randomUUID(), termsHash: '0'.repeat(64) },
      f.coach,
      409,
    );
    await call(
      path + '/submit',
      { ...submit, id: randomUUID(), receiptData: undefined },
      f.coach,
      409,
    );
    const sent = await Promise.all([
      call(path + '/submit', submit),
      call(path + '/submit', submit),
    ]);
    assert.deepEqual(sent[0], sent[1]);
    assert.equal(await db.coachSubmission.count({ where: { applicationId: id } }), 1);
    await call(
      path,
      { ...draft, id: randomUUID(), expectedRevision: sent[0].revision },
      f.coach,
      409,
    );
    await call('/coach/applications/' + randomUUID(), { ...draft, id: randomUUID() }, f.coach, 409);
    assert.equal((await raw(path + '/payment-receipt', undefined, null)).status, 401);
    assert.equal((await raw(path + '/payment-receipt', undefined, f.outsider)).status, 403);
    const receipt = await raw(path + '/payment-receipt');
    assert.equal(receipt.status, 200);
    assert.match(receipt.headers.get('cache-control'), /no-store/);
    assert.equal(receipt.headers.get('content-type').split(';')[0], 'image/png');
    assert.deepEqual(
      Buffer.from(await receipt.arrayBuffer()),
      Buffer.from(testQr.split(',')[1], 'base64'),
    );
    const previewPath = path + `/rows/${row.id}/preview`;
    await call(previewPath, { clubId: f.club.id }, f.owner, 409);
    const payment = {
      id: randomUUID(),
      expectedRevision: sent[0].revision,
      amountTenge: quote.conditions.amountTenge,
      transactionReference: randomUUID(),
    };
    await call(path + '/payment-approve', payment, f.coach, 403);
    await call(
      path + '/payment-approve',
      { ...payment, id: randomUUID(), amountTenge: 1 },
      f.owner,
      400,
    );
    const paid = await Promise.all([
      call(path + '/payment-approve', payment, f.owner),
      call(path + '/payment-approve', payment, f.owner),
    ]);
    assert.deepEqual(paid[0], paid[1]);
    assert.equal(await db.coachPayment.count({ where: { applicationId: id } }), 1);
    const preview = await call(previewPath, { clubId: f.club.id }, f.owner);
    assert.equal(preview.canSave, true);
    const accept = {
      id: randomUUID(),
      expectedRevision: preview.applicationRevision,
      clubId: f.club.id,
      rosterRevision: preview.expectedRevision,
      impactToken: preview.impactToken,
    };
    const accepted = await call(path + `/rows/${row.id}/accept`, accept, f.owner);
    assert.deepEqual(await call(path + `/rows/${row.id}/accept`, accept, f.owner), accepted);
    const saved = await db.coachApplication.findUniqueOrThrow({ where: { id } });
    assert.equal(saved.status, 'ACCEPTED');
    assert.equal(saved.paymentStatus, 'PAID');
    assert.equal(await db.entry.count({ where: { id: row.id } }), 1);
    const listed = await call('/coach/applications');
    assert.equal(listed.find((a) => a.id === id).rows[0].entryId, row.id);

    const extra = coachApplicant(randomUUID(), f.category.id);
    const amended = await call(
      path + '/amend',
      {
        ...draft,
        id: randomUUID(),
        expectedRevision: saved.revision,
        rows: [row, extra],
        responsibilityAccepted: true,
      },
      f.owner,
    );
    const review = await call(
      path + `/rows/${extra.id}/review`,
      {
        id: randomUUID(),
        expectedRevision: amended.revision,
        status: 'CHANGES_REQUESTED',
        note: 'Confirm the birth year',
      },
      f.owner,
    );
    const coachView = (await call('/coach/applications')).find((a) => a.id === id);
    assert.equal(coachView.rowReviews[extra.id].status, 'CHANGES_REQUESTED');
    assert.equal(coachView.rowReviews[extra.id].note, 'Confirm the birth year');
    await call(
      path + '/payment-requests',
      { id: randomUUID(), expectedRevision: review.revision },
      f.coach,
      403,
    );
    const invoice = await call(
      path + '/payment-requests',
      { id: randomUUID(), expectedRevision: review.revision, note: 'One additional athlete' },
      f.owner,
    );
    assert.equal(invoice.amountTenge, 5000);
    const receiptBody = {
      id: randomUUID(),
      expectedRevision: invoice.revision,
      receiptData: testQr,
    };
    const receiptSaved = await call(path + `/payment-requests/${invoice.id}/receipt`, receiptBody);
    assert.deepEqual(
      await call(path + `/payment-requests/${invoice.id}/receipt`, receiptBody),
      receiptSaved,
    );
    const binary = await raw(path + `/payment-requests/${invoice.id}/receipts/${receiptBody.id}`);
    assert.equal(binary.status, 200);
    assert.match(binary.headers.get('cache-control'), /no-store/);
    assert.deepEqual(
      Buffer.from(await binary.arrayBuffer()),
      Buffer.from(testQr.split(',')[1], 'base64'),
    );
    assert.equal(
      (
        await raw(
          path + `/payment-requests/${invoice.id}/receipts/${receiptBody.id}`,
          undefined,
          f.outsider,
        )
      ).status,
      403,
    );
    const supplement = {
      id: randomUUID(),
      expectedRevision: receiptSaved.revision,
      amountTenge: 5000,
      paymentRequestId: invoice.id,
      transactionReference: randomUUID(),
    };
    const supplementSaved = await call(path + '/payment-approve', supplement, f.owner);
    assert.deepEqual(await call(path + '/payment-approve', supplement, f.owner), supplementSaved);
    await call(path + `/rows/${extra.id}/preview`, { clubId: f.club.id }, f.owner, 409);
    await call(
      path + `/rows/${extra.id}/review`,
      {
        id: randomUUID(),
        expectedRevision: supplementSaved.revision,
        status: 'PENDING',
        note: 'Birth year checked',
      },
      f.owner,
    );
    const extraPreview = await call(
      path + `/rows/${extra.id}/preview`,
      { clubId: f.club.id },
      f.owner,
    );
    await call(
      path + `/rows/${extra.id}/accept`,
      {
        id: randomUUID(),
        expectedRevision: extraPreview.applicationRevision,
        rosterRevision: extraPreview.expectedRevision,
        impactToken: extraPreview.impactToken,
        clubId: f.club.id,
      },
      f.owner,
    );
    assert.equal(await db.coachPayment.count({ where: { applicationId: id } }), 2);
    assert.equal(await db.entry.count({ where: { id: { in: [row.id, extra.id] } } }), 2);
    const notifications = await call('/coach/notifications');
    assert.ok(notifications.some((n) => n.kind === 'PAYMENT_REQUESTED'));
    assert.ok(
      notifications.some((n) => n.kind === 'ROW_REVIEW' && n.message === 'Confirm the birth year'),
    );
    const notification = notifications[0],
      readBody = { id: randomUUID(), expectedRevision: 0 };
    await call(`/coach/notifications/${notification.id}/read`, readBody, f.outsider, 404);
    const read = await call(`/coach/notifications/${notification.id}/read`, readBody);
    assert.deepEqual(await call(`/coach/notifications/${notification.id}/read`, readBody), read);
    assert.ok((await call('/coach/notifications')).find((n) => n.id === notification.id).readAt);
    await writeFile(
      output + '/http-evidence.json',
      JSON.stringify(
        {
          passed: true,
          applicationId: id,
          confirmedPayments: 2,
          admittedEntries: 2,
          submissionVersions: 1,
          synthetic: true,
          realSms: false,
          realBankTransfer: false,
        },
        null,
        2,
      ) + '\n',
    );
  } finally {
    server.kill('SIGTERM');
    await exited;
    await writeFile(output + '/http-api.log', log);
  }
}
