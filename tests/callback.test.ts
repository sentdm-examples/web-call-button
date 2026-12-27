import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readQuestion } from '../src/callback';
import { ask, BILLING, callbackRequest, createTestApp, fakeSecret, question, SALES, SECRETS, sign, SUPPORT, START, type TestApp } from './helpers';

const customerOf = (department: string, user = 'maya') => ({ from: { kind: 'user', identity: `c-${user}-${department}` }, to: { kind: 'user', identity: `team-${department}` } });
const dialing = (identity: string) => ({ to: { kind: 'user', identity } });
const inboundCall = (over: Record<string, unknown> = {}) => question({ direction: 'inbound', from: { kind: 'number', number: '+12125550150' }, to: { kind: 'number', number: SALES.number }, ...over });
const unauthorized = { error: 'Invalid signature' };

const setup = (): TestApp => createTestApp();

describe('signatures', () => {
  test('a question signed with the secret of its number is answered', async () => {
    const t = setup();
    const response = await ask(t);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { action: { action: 'connectToNumber', number: SALES.fallbackPhone, callerId: SALES.number, dialTimeoutSeconds: 25, record: false } });
  });

  test('a bad signature gets 401', async () => {
    const t = setup();
    const response = await ask(t, question(), { signature: 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), unauthorized);
  });

  test('a question signed with the secret of another department gets 401', async () => {
    const t = setup();
    assert.equal((await ask(t, question(), { secret: SUPPORT.secret })).status, 401);
  });

  test('an unknown number gets the same 401 as a bad signature, byte for byte', async () => {
    const t = setup();
    const bad = await ask(t, question(), { secret: fakeSecret('wrong') });
    const unknown = await ask(t, question({ number: '+12125550199' }), { secret: SALES.secret });
    assert.equal(unknown.status, 401);
    assert.equal(await unknown.text(), await bad.text());
    assert.equal(unknown.headers.get('content-type'), bad.headers.get('content-type'));
    assert.equal(unknown.headers.get('cache-control'), bad.headers.get('cache-control'));
  });

  test('a question that names one number but is signed for another is refused', async () => {
    const t = setup();
    assert.equal((await ask(t, question({ number: SUPPORT.number }), { secret: SALES.secret })).status, 401);
  });

  test('missing signature headers get 401', async () => {
    const t = setup();
    const raw = JSON.stringify(question());
    const signed = sign(raw, SALES.secret, { timestampSeconds: START / 1000 });
    for (const name of ['x-webhook-id', 'x-webhook-timestamp', 'x-webhook-signature']) {
      const headers = { ...signed.headers };
      delete headers[name];
      const response = await t.app.callback(callbackRequest({ body: raw, headers }));
      assert.equal(response.status, 401, name);
    }
  });

  test('a replayed old question gets 401, and so does one dated in the future', async () => {
    const t = setup();
    assert.equal((await ask(t, question(), { timestampSeconds: START / 1000 - 301 })).status, 401);
    assert.equal((await ask(t, question(), { timestampSeconds: START / 1000 + 301 })).status, 401);
    assert.equal((await ask(t, question(), { timestampSeconds: START / 1000 - 299 })).status, 200);
  });

  test('moving the clock past the window turns a good question into a replay', async () => {
    const t = setup();
    const raw = JSON.stringify(question());
    const signed = sign(raw, SALES.secret, { timestampSeconds: START / 1000 });
    assert.equal((await t.app.callback(callbackRequest(signed))).status, 200);
    t.clock.now += 301_000;
    assert.equal((await t.app.callback(callbackRequest(signed))).status, 401);
  });

  test('a tampered body gets 401', async () => {
    const t = setup();
    const raw = JSON.stringify(question());
    const signed = sign(raw, SALES.secret, { timestampSeconds: START / 1000 });
    const response = await t.app.callback(callbackRequest({ ...signed, body: raw.replace('team-sales', 'team-sale2') }));
    assert.equal(response.status, 401);
  });

  test('a secret that has been rotated away does not work, a list of signatures with the right one does', async () => {
    const t = setup();
    const raw = JSON.stringify(question());
    const good = sign(raw, SALES.secret, { timestampSeconds: START / 1000 }).headers['x-webhook-signature'] as string;
    const old = sign(raw, fakeSecret('rotated-away'), { timestampSeconds: START / 1000 }).headers['x-webhook-signature'] as string;
    assert.equal((await ask(t, raw, { signature: `${old} ${good}` })).status, 200);
    assert.equal((await ask(t, raw, { signature: old })).status, 401);
  });
});

describe('the body', () => {
  test('a body over 64 KiB gets 413 before anything is read', async () => {
    const t = setup();
    const raw = JSON.stringify(question({ padding: 'x'.repeat(64 * 1024) }));
    const response = await ask(t, raw, { secret: SALES.secret });
    assert.equal(response.status, 413);
  });

  test('a body of exactly 64 KiB is read', async () => {
    const t = setup();
    const base = JSON.stringify(question({ padding: '' }));
    const raw = JSON.stringify(question({ padding: 'x'.repeat(64 * 1024 - base.length) }));
    assert.equal(Buffer.byteLength(raw), 64 * 1024);
    assert.equal((await ask(t, raw, { secret: SALES.secret })).status, 200);
  });

  test('a body that is not JSON gets 400', async () => {
    const t = setup();
    const response = await ask(t, '{"type":', { secret: SALES.secret });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'The body is not a call question.' });
  });

  test('JSON that is not a call question gets 400', async () => {
    const t = setup();
    for (const raw of ['[]', 'null', '"call"', '7', '{}', JSON.stringify({ type: 'call.request', callId: 'x' }), JSON.stringify({ type: 'call.request', number: SALES.number }), JSON.stringify({ number: SALES.number, callId: 'x' }), JSON.stringify({ type: 5, number: SALES.number, callId: 'x' })]) {
      assert.equal((await ask(t, raw, { secret: SALES.secret })).status, 400, raw);
    }
  });

  test('a question of contract version 2 gets 400, after the signature check', async () => {
    const t = setup();
    for (const version of ['2', 2, '', '1.0']) {
      const response = await ask(t, question({ version }));
      assert.equal(response.status, 400, String(version));
      assert.deepEqual(await response.json(), { error: 'This app answers contract version 1 only.' });
    }
    assert.equal((await ask(t, question({ version: 1 }))).status, 200, 'a number 1 reads as version 1');
    assert.equal((await ask(t, question({ version: '2' }), { secret: fakeSecret('nope') })).status, 401);
  });

  test('an unknown question type gets 400', async () => {
    const t = setup();
    const response = await ask(t, question({ type: 'call.something' }));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Unknown question.' });
  });

  test('call.input is answered with hangup, since the app plays no menus', async () => {
    const t = setup();
    const response = await ask(t, question({ type: 'call.input', digits: '1' }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { action: { action: 'hangup' } });
    assert.deepEqual(t.activity.list(), []);
  });

  test('readQuestion keeps what routing reads and drops the rest', () => {
    const q = readQuestion(Buffer.from(JSON.stringify(question({ extra: 'ignored', test: true }))));
    assert.deepEqual(q, { type: 'call.request', version: '1', callId: 'call_test_0001', number: SALES.number, direction: 'outbound', from: { kind: 'user', identity: 'c-maya-sales' }, to: { kind: 'user', identity: 'team-sales' }, test: true });
  });

  test('readQuestion treats test as true only for the value true, and a bad direction as none', () => {
    for (const test of ['true', 1, null, 'yes']) assert.equal(readQuestion(Buffer.from(JSON.stringify(question({ test }))))?.test, false);
    for (const direction of ['sideways', 5, null, undefined]) assert.equal(readQuestion(Buffer.from(JSON.stringify(question({ direction }))))?.direction, null);
  });

  test('readQuestion turns a from or to that is not an object into an empty address', () => {
    const q = readQuestion(Buffer.from(JSON.stringify(question({ from: 'maya', to: [1] }))));
    assert.deepEqual(q?.from, {});
    assert.deepEqual(q?.to, {});
    assert.equal(readQuestion(Buffer.from(JSON.stringify({ type: 'call.request', number: 'n', callId: 'c' })))?.from, undefined);
  });

  test('readQuestion refuses bytes that are not UTF-8 JSON', () => {
    assert.equal(readQuestion(Buffer.from([0xff, 0xfe, 0x00])), null);
    assert.equal(readQuestion(Buffer.alloc(0)), null);
  });
});

describe('routing through the callback', () => {
  test('a customer who dials an agent who is online rings that agent', async () => {
    const t = setup();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    assert.deepEqual(await (await ask(t, question(dialing('a-sam')))).json(), { action: { action: 'connectToUser', identity: 'a-sam', record: false } });
  });

  test('a customer who dials the team address gets the fallback phone, even with an agent online', async () => {
    const t = setup();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    const answer = await (await ask(t)).json();
    assert.deepEqual(answer, { action: { action: 'connectToNumber', number: SALES.fallbackPhone, callerId: SALES.number, dialTimeoutSeconds: 25, record: false } });
  });

  test('an agent who went offline after the route answer ends in the fallback phone', async () => {
    const t = setup();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    t.presence.remove('sam');
    assert.equal((await (await ask(t, question(dialing('a-sam')))).json()).action.action, 'connectToNumber');
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    t.clock.now += 26_000;
    assert.equal((await (await ask(t, question(dialing('a-sam')))).json()).action.action, 'connectToNumber');
  });

  test('an agent identity nobody has gets the fallback phone and never a connectToUser', async () => {
    const t = setup();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    assert.equal((await (await ask(t, question(dialing('a-zzz')))).json()).action.action, 'connectToNumber');
  });

  test('an agent of another department who is dialed is not rung', async () => {
    const t = setup();
    t.presence.heartbeat('dana', 'support', t.clock.now);
    assert.equal((await (await ask(t, question(dialing('a-dana')))).json()).action.action, 'connectToNumber');
  });

  test('an inbound call rings the agent who has waited longest', async () => {
    const t = setup();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    t.presence.heartbeat('ada', 'sales', t.clock.now);
    assert.equal((await (await ask(t, inboundCall())).json()).action.identity, 'a-ada');
    assert.equal((await (await ask(t, inboundCall())).json()).action.identity, 'a-sam');
  });

  test('for an outbound call the callback never answers connectToUser for another identity than the one dialed', async () => {
    const t = setup();
    for (const id of ['sam', 'ada', 'zed']) t.presence.heartbeat(id, 'sales', t.clock.now);
    let rang = 0;
    for (const target of ['a-sam', 'a-ada', 'a-zed', 'a-zzz', 'a-', 'team-sales', 'team-support', 'c-omar-sales', 'a-sam\n', 'a-SAM', '']) {
      for (let i = 0; i < 3; i++) {
        const answer = (await (await ask(t, question(dialing(target)))).json()) as { action: { action: string; identity?: string } };
        if (answer.action.action !== 'connectToUser') continue;
        rang++;
        assert.equal(answer.action.identity, target);
      }
    }
    assert.equal(rang, 9);
  });

  test('each department answers with its own number and secret', async () => {
    const t = setup();
    const support = await (await ask(t, question({ number: SUPPORT.number, ...customerOf('support') }))).json();
    assert.equal(support.action.number, SUPPORT.fallbackPhone);
    assert.equal(support.action.callerId, SUPPORT.number);
    const billing = await (await ask(t, question({ number: BILLING.number, ...customerOf('billing') }))).json();
    assert.deepEqual(billing, { action: { action: 'reject', reason: 'busy' } });
  });

  test('a customer of one department who asks on the number of another is declined, not routed', async () => {
    const t = setup();
    const response = await ask(t, question({ number: SUPPORT.number }));
    assert.deepEqual(await response.json(), { action: { action: 'reject', reason: 'declined' } });
  });

  test('a call to a phone number is declined', async () => {
    const t = setup();
    const response = await ask(t, question({ to: { kind: 'number', number: SALES.fallbackPhone } }));
    assert.deepEqual(await response.json(), { action: { action: 'reject', reason: 'declined' } });
  });

  test('presence of another department does not leak into this one', async () => {
    const t = setup();
    t.presence.heartbeat('dana', 'support', t.clock.now);
    assert.equal((await (await ask(t)).json()).action.action, 'connectToNumber');
  });
});

describe('the activity log', () => {
  test('a real question is recorded with the decision', async () => {
    const t = setup();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    await ask(t, question({ callId: 'call_a', ...dialing('a-sam') }));
    await ask(t, question({ callId: 'call_b', to: { kind: 'number', number: SALES.fallbackPhone } }));
    const entries = t.activity.list('sales');
    assert.deepEqual(entries.map((e) => [e.callId, e.outcome, e.direction, e.department]), [['call_b', 'rejected', 'outbound', 'sales'], ['call_a', 'agent', 'outbound', 'sales']]);
    assert.equal(entries[1]?.detail, 'Rings a-sam.');
    assert.equal(entries[1]?.at, START);
  });

  test('a test question is answered but not logged', async () => {
    const t = setup();
    const response = await ask(t, question({ test: true }));
    assert.equal(response.status, 200);
    assert.deepEqual(t.activity.list(), []);
  });

  test('a test question does not move the queue of agents', async () => {
    const t = setup();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    t.presence.heartbeat('ada', 'sales', t.clock.now);
    await ask(t, inboundCall({ test: true }));
    await ask(t, inboundCall({ test: true }));
    assert.equal((await (await ask(t, inboundCall())).json()).action.identity, 'a-ada');
  });

  test('a refused question is not logged', async () => {
    const t = setup();
    await ask(t, question(), { secret: fakeSecret('wrong') });
    await ask(t, question({ version: '2' }));
    await ask(t, question({ type: 'call.input' }));
    assert.deepEqual(t.activity.list(), []);
  });

  test('the log has no phone number, name or identity of the caller', async () => {
    const t = setup();
    await ask(t, question({ callId: 'call_a' }));
    await ask(t, question({ callId: 'call_b', direction: 'inbound', from: { kind: 'number', number: '+12125550150' }, to: { kind: 'number', number: SALES.number } }));
    await ask(t, question({ callId: 'call_c', to: { kind: 'number', number: '+12125550177' } }));
    const text = JSON.stringify(t.activity.list());
    assert.doesNotMatch(text, /\+\d{6,}/);
    assert.doesNotMatch(text, /maya|c-maya/);
    assert.equal(t.activity.list().length, 3);
  });

  test('a question that Sent asks again, with the same call id, is logged once, as the newest decision', async () => {
    const t = setup();
    await ask(t, question({ callId: 'call_again' }));
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    await ask(t, question({ callId: 'call_other' }));
    await ask(t, question({ callId: 'call_again', to: { kind: 'user', identity: 'a-sam' } }));
    const entries = t.activity.list();
    assert.deepEqual(entries.map((entry) => entry.callId), ['call_again', 'call_other']);
    assert.equal(entries[0]?.outcome, 'agent');
  });

  test('an inbound question is logged as inbound', async () => {
    const t = setup();
    await ask(t, question({ direction: 'inbound', from: { kind: 'number', number: '+12125550150' }, to: { kind: 'number', number: SALES.number } }));
    assert.equal(t.activity.list()[0]?.direction, 'inbound');
  });

  test('the log keeps the last 50 entries, newest first', async () => {
    const t = setup();
    for (let i = 0; i < 55; i++) await ask(t, question({ callId: `call_${i}` }));
    const entries = t.activity.list();
    assert.equal(entries.length, 50);
    assert.equal(entries[0]?.callId, 'call_54');
    assert.equal(entries[49]?.callId, 'call_5');
  });
});

test('every secret in the test config is distinct', () => {
  assert.equal(new Set(Object.values(SECRETS)).size, 3);
});
