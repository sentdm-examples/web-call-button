import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { type MockSent, startMockSent } from '../scripts/mock-sent';
import { createNumberAdmin, MintError, type NumberAdmin } from '../src/sent';
import { API_KEY, BILLING, createTestApp, fakeSecret, type Listening, registerBrowser, SALES, SECRETS, SUPPORT, serve, type TestApp, waitForCall } from './helpers';

// The number administration of the setup script, against the voice number endpoints of the mock, with the real callback served over HTTP.

let t: TestApp;
let callback: Listening;
let mock: MockSent;
let admin: NumberAdmin;
let wrap: (req: Request) => Response | Promise<Response> | null;
let seen: { body: string; headers: Headers }[];

const secrets = (over: Record<string, string> = {}) => Object.entries({ ...SECRETS, ...over });

async function boot(options: { secrets?: Record<string, string>; billingOff?: boolean; deadline?: number } = {}) {
  callback = await serve(async (req) => {
    seen.push({ body: await req.clone().text(), headers: req.headers });
    return wrap(req) ?? t.app.callback(req);
  });
  mock = await startMockSent({
    callbackUrl: callback.url,
    apiKey: API_KEY,
    numbers: secrets(options.secrets).map(([number, callbackSecret]) => ({ number, callbackSecret, ...(options.billingOff && number === BILLING.number ? { enabled: false } : {}) })),
    testDeadlineMs: options.deadline ?? 400,
    phoneRingMs: 30,
  });
  admin = createNumberAdmin({ apiKey: API_KEY, profileId: null, baseURL: mock.url });
}

beforeEach(() => {
  t = createTestApp({ realClock: true });
  seen = [];
  wrap = () => null;
});

afterEach(async () => {
  await mock?.close();
  await callback?.close();
});

const refused = (status: number, code: string) => (err: unknown) => err instanceof MintError && err.status === status && err.code === code;
const api = (path: string, init: RequestInit = {}) => fetch(`${mock.url}${path}`, { ...init, headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY, ...(init.headers ?? {}) } });

describe('reading a number', () => {
  beforeEach(() => boot({ billingOff: true }));

  test('an enabled number reads as active, answered by the callback, with its URL', async () => {
    assert.deepEqual(await admin.read(SALES.number), { number: SALES.number, status: 'ACTIVE', callbackUrl: callback.url, routesTo: 'callback' });
  });

  test('every enabled number reads, and the plus sign in the path survives', async () => {
    for (const number of [SALES.number, SUPPORT.number]) assert.equal((await admin.read(number)).number, number);
  });

  test('a number that is not enabled is 404 RESOURCE_013', async () => {
    await assert.rejects(admin.read(BILLING.number), refused(404, 'RESOURCE_013'));
    await assert.rejects(admin.read('+12125550199'), refused(404, 'RESOURCE_013'));
  });

  test('the secret is not on a read', async () => {
    const response = await api(`/v3/channels/voice/${encodeURIComponent(SALES.number)}`);
    assert.doesNotMatch(await response.text(), /callback_secret|whsec/);
  });

  test('the list holds the enabled numbers only', async () => {
    const body = (await (await api('/v3/channels/voice')).json()) as { data: { number: string }[] };
    assert.deepEqual(body.data.map((n) => n.number), [SALES.number, SUPPORT.number]);
  });

  test('a wrong key is 401 AUTH_001', async () => {
    const wrong = createNumberAdmin({ apiKey: 'wrong', profileId: null, baseURL: mock.url });
    await assert.rejects(wrong.read(SALES.number), refused(401, 'AUTH_001'));
    assert.equal((await fetch(`${mock.url}/v3/channels/voice`)).status, 401);
  });
});

describe('enabling a number', () => {
  beforeEach(() => boot({ billingOff: true }));

  test('turns voice on, sets the URL and returns the secret the callback verifies', async () => {
    const enabled = await admin.enable(BILLING.number, 'http://127.0.0.1:9/voice/callback');
    assert.deepEqual([enabled.number, enabled.status, enabled.callbackUrl, enabled.routesTo], [BILLING.number, 'ACTIVE', 'http://127.0.0.1:9/voice/callback', 'callback']);
    assert.equal(enabled.callbackSecret, BILLING.secret);
    assert.equal((await admin.read(BILLING.number)).callbackUrl, 'http://127.0.0.1:9/voice/callback');
  });

  test('the secret is the one the real callback verifies, so a question signed with it is answered', async () => {
    await admin.setCallback(SALES.number, callback.url);
    const enabled = await admin.enable(SALES.number, callback.url);
    assert.equal(enabled.callbackSecret, SALES.secret);
    const result = await admin.test(SALES.number);
    assert.equal(result.outcome, 'ok');
  });

  test('the secret is shown the first time only, and the URL is replaced meanwhile', async () => {
    assert.ok((await admin.enable(SUPPORT.number, callback.url)).callbackSecret);
    const again = await admin.enable(SUPPORT.number, 'http://127.0.0.1:9/other');
    assert.equal(again.callbackSecret, null);
    assert.equal(again.callbackUrl, 'http://127.0.0.1:9/other');
  });

  test('a request without a number is 400, because the repository never buys one', async () => {
    for (const body of [{ callback_url: callback.url }, { number: '', callback_url: callback.url }, { number: null, callback_url: callback.url }]) {
      const response = await api('/v3/channels/voice', { method: 'POST', body: JSON.stringify(body) });
      assert.equal(response.status, 400, JSON.stringify(body));
      const answer = (await response.json()) as { error: { code: string; message: string } };
      assert.equal(answer.error.code, 'VALIDATION_001');
      assert.match(answer.error.message, /never buys a number/);
    }
  });

  test('a request without a usable callback URL is 400', async () => {
    for (const callback_url of [undefined, '', 'not a url', 'ftp://example.com/x', 5]) {
      const response = await api('/v3/channels/voice', { method: 'POST', body: JSON.stringify({ number: SALES.number, callback_url }) });
      assert.equal(response.status, 400, String(callback_url));
    }
  });

  test('a number that is not one of the account numbers is 400 BUSINESS_024', async () => {
    await assert.rejects(admin.enable('+12125550199', callback.url), refused(400, 'BUSINESS_024'));
  });

  test('a token can be minted for a number only once voice is on for it', async () => {
    const mint = () => api('/v3/voice/tokens', { method: 'POST', body: JSON.stringify({ identity: 'a-theo', number: BILLING.number }) });
    assert.equal((await mint()).status, 400);
    await admin.enable(BILLING.number, callback.url);
    assert.equal((await mint()).status, 200);
  });
});

describe('changing the callback URL', () => {
  beforeEach(() => boot({ billingOff: true }));

  test('replaces the URL and keeps the number active', async () => {
    const changed = await admin.setCallback(SALES.number, 'http://127.0.0.1:9/elsewhere');
    assert.deepEqual([changed.status, changed.callbackUrl, changed.routesTo], ['ACTIVE', 'http://127.0.0.1:9/elsewhere', 'callback']);
    assert.equal((await admin.read(SALES.number)).callbackUrl, 'http://127.0.0.1:9/elsewhere');
    assert.equal((await admin.read(SUPPORT.number)).callbackUrl, callback.url, 'another number is left alone');
  });

  test('keeps the secret: a test question after the change is still signed with it', async () => {
    const second = await serve((req) => t.app.callback(req));
    try {
      await admin.setCallback(SALES.number, second.url);
      assert.equal((await admin.test(SALES.number)).outcome, 'ok');
      assert.equal(seen.length, 0, 'the old URL was not called');
    } finally {
      await second.close();
    }
  });

  test('a number that is not enabled is 404', async () => {
    await assert.rejects(admin.setCallback(BILLING.number, callback.url), refused(404, 'RESOURCE_013'));
  });

  test('a body that names nothing, or a bad URL, is 400', async () => {
    const path = `/v3/channels/voice/${encodeURIComponent(SALES.number)}`;
    assert.equal((await api(path, { method: 'PATCH', body: '{}' })).status, 400);
    assert.equal((await api(path, { method: 'PATCH', body: JSON.stringify({ callback_url: 'nope' }) })).status, 400);
    assert.equal((await admin.read(SALES.number)).callbackUrl, callback.url);
  });

  test('calls follow the new URL', async () => {
    const second = await serve((req) => t.app.callback(req));
    try {
      await admin.setCallback(SALES.number, second.url);
      const maya = await registerBrowser(mock.url, 'c-maya-sales', SALES.number);
      try {
        const callId = await maya.call('team-sales');
        await waitForCall(mock.url, callId, ['connected']);
        assert.equal(seen.length, 0);
        assert.equal(mock.state().questions[0]?.status, 200);
      } finally {
        maya.feed.close();
      }
    } finally {
      await second.close();
    }
  });
});

describe('the test question', () => {
  test('is ok against the real callback, and does not count as a call', async () => {
    await boot();
    const result = await admin.test(SALES.number);
    assert.deepEqual(result, { outcome: 'ok', detail: '' });
    assert.deepEqual(t.activity.list(), [], 'a test question is not logged');
  });

  test('is a signed call.request flagged test, on the number, with no secret in what is reported', async () => {
    await boot();
    const response = await api(`/v3/channels/voice/${encodeURIComponent(SALES.number)}/test`, { method: 'POST', body: '{}' });
    assert.equal(response.status, 200);
    const body = (await response.json()) as { data: { outcome: string; call_id: string; answer: unknown; request: { url: string; headers: Record<string, string>; body: string }; response: { status_code: number } } };
    assert.equal(body.data.outcome, 'ok');
    const question = JSON.parse(body.data.request.body) as Record<string, unknown>;
    assert.deepEqual([question.type, question.version, question.number, question.test, question.callId], ['call.request', '1', SALES.number, true, body.data.call_id]);
    assert.equal(body.data.request.url, callback.url);
    assert.equal(body.data.response.status_code, 200);
    assert.deepEqual(body.data.answer, { action: { action: 'connectToNumber', number: SALES.fallbackPhone, callerId: SALES.number, dialTimeoutSeconds: 25, record: false } });
    assert.match(body.data.request.headers['X-Webhook-Signature'] ?? '', /^v1,/);
    assert.doesNotMatch(JSON.stringify(body), /whsec/);
    assert.equal(seen[0]?.headers.get('x-webhook-signature'), body.data.request.headers['X-Webhook-Signature']);
  });

  test('names an online agent without moving the queue', async () => {
    await boot();
    // Both agents come online at the same moment, so the tie is broken by id. Two calls of Date.now() can differ by a millisecond, and then the agent
    // who came online first would go first.
    const together = Date.now();
    t.presence.heartbeat('sam', 'sales', together);
    t.presence.heartbeat('ada', 'sales', together);
    const first = (await (await api(`/v3/channels/voice/${encodeURIComponent(SALES.number)}/test`, { method: 'POST', body: '{}' })).json()) as { data: { answer: { action: { identity: string } } } };
    assert.equal(first.data.answer.action.identity, 'a-ada');
    await admin.test(SALES.number);
    assert.equal(t.presence.pick('sales', Date.now())?.userId, 'ada');
  });

  test('a secret that differs from the app is http_error with the 401 of the callback', async () => {
    await boot({ secrets: { [SALES.number]: fakeSecret('not-the-secret-of-the-app') } });
    assert.deepEqual(await admin.test(SALES.number), { outcome: 'http_error', detail: 'The callback answered 401.' });
    assert.equal((await admin.test(SUPPORT.number)).outcome, 'ok', 'the other number is signed with its own secret');
  });

  test('a callback that answers 500 is http_error', async () => {
    await boot();
    wrap = () => Response.json({ error: 'down' }, { status: 500 });
    assert.deepEqual(await admin.test(SALES.number), { outcome: 'http_error', detail: 'The callback answered 500.' });
    assert.equal(seen.length, 1, 'one attempt, no retry');
  });

  test('a callback that does not answer in time is timeout', async () => {
    await boot({ deadline: 150 });
    wrap = () => new Promise<Response>(() => {});
    assert.deepEqual(await admin.test(SALES.number), { outcome: 'timeout', detail: 'The callback did not answer in time.' });
    assert.equal(seen.length, 1);
  });

  test('a callback that cannot be reached is connection_failed', async () => {
    await boot();
    await callback.close();
    assert.deepEqual(await admin.test(SALES.number), { outcome: 'connection_failed', detail: 'The callback could not be reached.' });
  });

  test('an answer that is not an action is invalid_answer, with the field named', async () => {
    await boot();
    wrap = () => Response.json({ nothing: true });
    assert.deepEqual(await admin.test(SALES.number), { outcome: 'invalid_answer', detail: 'The answer has no action.' });
    wrap = () => Response.json({ action: { action: 'dance' } });
    assert.equal((await admin.test(SALES.number)).outcome, 'invalid_answer');
    wrap = () => new Response('not json', { status: 200 });
    assert.equal((await admin.test(SALES.number)).outcome, 'invalid_answer');
    const response = await api(`/v3/channels/voice/${encodeURIComponent(SALES.number)}/test`, { method: 'POST', body: '{}' });
    const body = (await response.json()) as { data: { error: { reason: string; path: string | null } } };
    assert.equal(body.data.error.reason, 'malformed_json');
  });

  test('a number that is not enabled is 404', async () => {
    await boot({ billingOff: true });
    await assert.rejects(admin.test(BILLING.number), refused(404, 'RESOURCE_013'));
  });

  test('the number must be enabled before a test can go to the callback it is given', async () => {
    await boot({ billingOff: true });
    await admin.enable(BILLING.number, callback.url);
    assert.equal((await admin.test(BILLING.number)).outcome, 'ok');
  });
});

describe('the mock after a reset', () => {
  test('voice numbers go back to their first state', async () => {
    await boot({ billingOff: true });
    await admin.enable(BILLING.number, callback.url);
    await admin.setCallback(SALES.number, 'http://127.0.0.1:9/x');
    await fetch(`${mock.url}/mock/reset`, { method: 'POST' });
    assert.equal((await admin.read(SALES.number)).callbackUrl, callback.url);
    await assert.rejects(admin.read(BILLING.number), refused(404, 'RESOURCE_013'));
  });
});
