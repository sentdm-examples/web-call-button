import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { type MockSent, startMockSent } from '../scripts/mock-sent';
import { API_KEY, type Browser, BILLING, createTestApp, DEMO_PASSPHRASE, type Listening, mockState, registerBrowser, request, SALES, SECRETS, SUPPORT, serve, signInAs, type TestApp, waitFor, waitForCall } from './helpers';

// The mock of Sent, with the real callback of the app served over HTTP, the way Sent reaches it in production.

interface Seen {
  headers: Headers;
  body: string;
}

let t: TestApp;
let callback: Listening;
let mock: MockSent;
let seen: Seen[];
let browsers: Browser[];
let wrap: (req: Request, next: (req: Request) => Promise<Response>) => Response | Promise<Response> | null;

const numbers = (secrets: Record<string, string> = SECRETS) => Object.entries(secrets).map(([number, callbackSecret]) => ({ number, callbackSecret }));

async function boot(secrets: Record<string, string> = SECRETS, options: { noAnswerMs?: number } = {}) {
  callback = await serve(async (req) => {
    seen.push({ headers: req.headers, body: await req.clone().text() });
    return wrap(req, t.app.callback) ?? t.app.callback(req);
  });
  mock = await startMockSent({ callbackUrl: callback.url, apiKey: API_KEY, numbers: numbers(secrets), phoneRingMs: 40, noAnswerMs: options.noAnswerMs ?? 250 });
}

beforeEach(() => {
  t = createTestApp({ realClock: true });
  seen = [];
  browsers = [];
  wrap = () => null;
});

afterEach(async () => {
  for (const b of browsers) b.feed.close();
  await mock?.close();
  await callback?.close();
});

const browser = async (identity: string, number: string) => {
  const b = await registerBrowser(mock.url, identity, number);
  browsers.push(b);
  return b;
};

const answerOf = (callId: string) => mock.state().questions.find((q) => q.callId === callId);

describe('the Sent API of the mock', () => {
  beforeEach(() => boot());

  const post = (path: string, body: unknown, headers: Record<string, string> = { 'x-api-key': API_KEY }) => fetch(`${mock.url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

  test('a token request without a key, or with the wrong key, is 401 AUTH_001', async () => {
    for (const headers of [{}, { 'x-api-key': '' }, { 'x-api-key': 'wrong' }] as Record<string, string>[]) {
      const response = await post('/v3/voice/tokens', { identity: 'a-sam', number: SALES.number }, headers);
      assert.equal(response.status, 401);
      const body = (await response.json()) as { success: boolean; error: { code: string } };
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'AUTH_001');
    }
  });

  test('a valid token request answers the Sent envelope', async () => {
    const response = await post('/v3/voice/tokens', { identity: 'a-sam', number: SALES.number, ttl: 120 });
    assert.equal(response.status, 200);
    const body = (await response.json()) as { success: boolean; error: unknown; data: Record<string, string>; meta: Record<string, string> };
    assert.equal(body.success, true);
    assert.equal(body.error, null);
    assert.deepEqual([body.data.identity, body.data.number], ['a-sam', SALES.number]);
    assert.ok(body.data.token);
    assert.match(body.meta.request_id ?? '', /^req_/);
    assert.equal(body.meta.version, 'v3');
  });

  test('the identity is validated with VALIDATION_011', async () => {
    for (const identity of [undefined, 5, '', 'a b', 'a.b', 'x'.repeat(201)]) {
      const response = await post('/v3/voice/tokens', { identity, number: SALES.number });
      assert.equal(response.status, 400, String(identity));
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'VALIDATION_011');
    }
    assert.equal((await post('/v3/voice/tokens', { identity: 'x'.repeat(200), number: SALES.number })).status, 200);
  });

  test('the ttl is validated with VALIDATION_001, and defaults when left out', async () => {
    for (const ttl of [0, 3601, 1.5, 'soon', -1]) {
      const response = await post('/v3/voice/tokens', { identity: 'a-sam', number: SALES.number, ttl });
      assert.equal(response.status, 400, String(ttl));
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'VALIDATION_001');
    }
    for (const ttl of [1, 3600, undefined]) assert.equal((await post('/v3/voice/tokens', { identity: 'a-sam', number: SALES.number, ttl })).status, 200, String(ttl));
  });

  test('a number that is not served is BUSINESS_024', async () => {
    for (const number of [undefined, '', '+12125550199', 5]) {
      const response = await post('/v3/voice/tokens', { identity: 'a-sam', number });
      assert.equal(response.status, 400);
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'BUSINESS_024');
    }
  });

  test('identity is checked before ttl, and ttl before number', async () => {
    const code = async (body: Record<string, unknown>) => ((await (await post('/v3/voice/tokens', body)).json()) as { error: { code: string } }).error.code;
    assert.equal(await code({ identity: 'a b', ttl: 0, number: 'x' }), 'VALIDATION_011');
    assert.equal(await code({ identity: 'a-sam', ttl: 0, number: 'x' }), 'VALIDATION_001');
    assert.equal(await code({ identity: 'a-sam', ttl: 5, number: 'x' }), 'BUSINESS_024');
  });

  test('counts the tokens it minted', async () => {
    assert.equal(mock.state().tokens, 0);
    await post('/v3/voice/tokens', { identity: 'a-sam', number: SALES.number });
    await post('/v3/voice/tokens', { identity: 'a-sam', number: 'nope' });
    assert.equal(mock.state().tokens, 1);
  });

  test('an unknown path under /v3 is 404 with a Sent style error, and needs the key first', async () => {
    const withKey = await fetch(`${mock.url}/v3/voice/other`, { headers: { 'x-api-key': API_KEY } });
    assert.equal(withKey.status, 404);
    assert.equal(((await withKey.json()) as { success: boolean }).success, false);
    assert.equal((await fetch(`${mock.url}/v3/voice/other`)).status, 401);
  });

  test('lists calls for the Sent API with a key', async () => {
    assert.equal((await fetch(`${mock.url}/v3/voice/calls`)).status, 401);
    const response = await fetch(`${mock.url}/v3/voice/calls`, { headers: { 'x-api-key': API_KEY } });
    assert.equal(response.status, 200);
    const body = (await response.json()) as { data: { calls: unknown[]; pagination: { total_count: number } } };
    assert.deepEqual(body.data.calls, []);
    assert.equal(body.data.pagination.total_count, 0);
  });

  test('answers health and CORS preflight', async () => {
    assert.deepEqual(await (await fetch(`${mock.url}/healthz`)).json(), { ok: true });
    const preflight = await fetch(`${mock.url}/anything`, { method: 'OPTIONS' });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /x-profile-id/);
  });

  test('registration needs a token the mock minted', async () => {
    for (const token of [undefined, '', 'made-up']) assert.equal((await post('/engine/register', { token }, {})).status, 401);
    const minted = (await (await post('/v3/voice/tokens', { identity: 'a-sam', number: SALES.number })).json()) as { data: { token: string } };
    const response = await post('/engine/register', { token: minted.data.token }, {});
    assert.equal(response.status, 200);
    const body = (await response.json()) as { instance: string; identity: string; number: string };
    assert.deepEqual([body.identity, body.number], ['a-sam', SALES.number]);
    assert.ok(body.instance);
  });

  test('the event stream of an unknown instance is 404, and a call needs a registered instance and a target', async () => {
    assert.equal((await fetch(`${mock.url}/engine/events/unknown`)).status, 404);
    assert.equal((await post('/engine/calls', { instance: 'unknown', to: 'team-sales' }, {})).status, 400);
    const b = await browser('c-maya-sales', SALES.number);
    assert.equal((await post('/engine/calls', { instance: b.instance }, {})).status, 400);
    assert.equal((await post('/engine/calls/call_unknown/hangup', { instance: b.instance }, {})).status, 404);
  });

  test('an unknown route is 404', async () => {
    assert.equal((await fetch(`${mock.url}/nothing-here`)).status, 404);
  });

  test('phones are set and the state resets', async () => {
    assert.equal((await post('/mock/phones', { number: SALES.fallbackPhone, behavior: 'busy' }, {})).status, 200);
    await post('/mock/phones', { number: SALES.fallbackPhone, behavior: 'invalid' }, {});
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    await waitForCall(mock.url, callId, ['busy']);
    assert.equal((await post('/mock/reset', {}, {})).status, 200);
    const state = await mockState(mock.url);
    assert.deepEqual([state.calls.length, state.questions.length, state.dialed.length, state.tokens], [0, 0, 0, 0]);
  });
});

describe('a call to the department with nobody online', () => {
  beforeEach(() => boot());

  test('the fallback phone answers and the call completes with a price', async () => {
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    await waitForCall(mock.url, callId, ['connected']);
    await b.hangup(callId);
    const call = await waitForCall(mock.url, callId, ['completed']);
    assert.equal(call.dialed, SALES.fallbackPhone);
    assert.equal(call.price, 0.018);
    assert.equal(call.durationSeconds, 0);
    assert.equal(call.failureReason, null);
    const [dial] = mock.state().dialed;
    assert.deepEqual([dial?.number, dial?.callerId, dial?.behavior], [SALES.fallbackPhone, SALES.number, 'answer']);
    assert.deepEqual(answerOf(callId)?.answer, { action: { action: 'connectToNumber', number: SALES.fallbackPhone, callerId: SALES.number, dialTimeoutSeconds: 25, record: false } });
    await waitFor(() => b.feed.find('state', (d) => d.state === 'completed'), 'the caller to see completed');
    assert.deepEqual(b.feed.frames.filter((f) => f.event === 'state').map((f) => f.data.state), ['ringing', 'answered', 'connected', 'completed']);
  });

  test('the question the callback saw was signed for the number and had the call shape', async () => {
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    await waitForCall(mock.url, callId, ['connected']);
    const first = seen[0];
    assert.equal(first?.headers.get('x-webhook-id'), 'cfg_0110');
    assert.match(first?.headers.get('x-webhook-signature') ?? '', /^v1,/);
    const body = JSON.parse(first?.body ?? '{}') as Record<string, unknown>;
    assert.deepEqual([body.type, body.version, body.number, body.direction], ['call.request', '1', SALES.number, 'outbound']);
    assert.deepEqual(body.from, { kind: 'user', identity: 'c-maya-sales' });
    assert.deepEqual(body.to, { kind: 'user', identity: 'team-sales' });
  });

  test('the activity of the department shows the decision', async () => {
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    await waitForCall(mock.url, callId, ['connected']);
    assert.deepEqual(t.activity.list('sales').map((e) => [e.callId, e.outcome]), [[callId, 'fallback']]);
  });

  test('a phone that is busy ends the call as busy', async () => {
    mock.setPhone(SALES.fallbackPhone, 'busy');
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    const call = await waitForCall(mock.url, callId, ['busy']);
    assert.equal(call.dialed, SALES.fallbackPhone);
    assert.equal(call.price, null);
    await waitFor(() => b.feed.find('state', (d) => d.state === 'busy'), 'the caller to see busy');
  });

  test('a phone that never answers ends the call as noAnswer', async () => {
    mock.setPhone(SALES.fallbackPhone, 'noanswer');
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    const ringing = await waitForCall(mock.url, callId, ['ringing']);
    assert.equal(ringing.dialed, SALES.fallbackPhone);
    const call = await waitForCall(mock.url, callId, ['noAnswer']);
    assert.equal(call.price, null);
  });

  test('a phone behavior is per number', async () => {
    mock.setPhone(SUPPORT.fallbackPhone, 'busy');
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    await waitForCall(mock.url, callId, ['connected']);
  });

  test('a department with no fallback phone answers busy and dials nobody', async () => {
    const b = await browser('c-maya-billing', BILLING.number);
    const callId = await b.call('team-billing');
    const call = await waitForCall(mock.url, callId, ['busy']);
    assert.equal(call.dialed, null);
    assert.deepEqual(answerOf(callId)?.answer, { action: { action: 'reject', reason: 'busy' } });
    assert.deepEqual(mock.state().dialed, []);
  });

  test('a call to a phone number is turned away and no number is dialed', async () => {
    const b = await browser('c-maya-sales', SALES.number);
    for (const target of [SALES.fallbackPhone as string, '+12125550199']) {
      const callId = await b.call(target);
      const call = await waitForCall(mock.url, callId, ['failed']);
      assert.equal(call.failureReason, 'rejected');
      assert.deepEqual(answerOf(callId)?.answer, { action: { action: 'reject', reason: 'declined' } });
    }
    assert.deepEqual(mock.state().dialed, []);
  });

  test('a call to the team of another department is turned away', async () => {
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-support');
    assert.equal((await waitForCall(mock.url, callId, ['failed'])).failureReason, 'rejected');
    assert.deepEqual(mock.state().dialed, []);
  });

  test('a call to any other user is turned away', async () => {
    const b = await browser('c-maya-sales', SALES.number);
    for (const target of ['c-omar-sales', 'somebody', 'a-sam-extra']) {
      const callId = await b.call(target);
      assert.equal((await waitForCall(mock.url, callId, ['failed'])).failureReason, 'rejected', target);
    }
  });

  test('a call to an agent who is not online rings the fallback phone, not the agent', async () => {
    const sam = await browser('a-sam', SALES.number);
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('a-sam');
    const call = await waitForCall(mock.url, callId, ['connected']);
    assert.equal(call.dialed, SALES.fallbackPhone);
    assert.equal(sam.feed.find('invite'), undefined);
    assert.deepEqual(mock.state().redirected, []);
  });

  test('a call to an agent identity nobody has rings the fallback phone and never an agent', async () => {
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('a-zzz');
    assert.equal((await waitForCall(mock.url, callId, ['connected'])).dialed, SALES.fallbackPhone);
    assert.deepEqual(mock.state().redirected, []);
  });

  test('a token minted for another department with this number is turned away', async () => {
    const b = await browser('c-maya-support', SALES.number);
    const callId = await b.call('team-sales');
    assert.equal((await waitForCall(mock.url, callId, ['failed'])).failureReason, 'rejected');
  });

  test('an agent identity cannot place a call to the team', async () => {
    const b = await browser('a-sam', SALES.number);
    const callId = await b.call('team-sales');
    assert.equal((await waitForCall(mock.url, callId, ['failed'])).failureReason, 'rejected');
  });

  test('each department rings its own fallback phone', async () => {
    const maya = await browser('c-maya-support', SUPPORT.number);
    const callId = await maya.call('team-support');
    const call = await waitForCall(mock.url, callId, ['connected']);
    assert.equal(call.dialed, SUPPORT.fallbackPhone);
    assert.equal(answerOf(callId)?.question.number, SUPPORT.number);
  });
});

describe('a call to the department with an agent online', () => {
  beforeEach(() => boot());

  async function goOnline(userId: string) {
    const cookie = await signInAs(t, userId);
    const response = await t.app.heartbeat(request('/api/presence', { method: 'POST', cookie, body: {} }));
    assert.equal(response.status, 200);
  }

  // What the page does: ask the route endpoint who to dial, then dial that.
  async function dialLikeThePage(maya: Browser, user = 'maya'): Promise<{ callId: string; to: string }> {
    const response = await t.app.route(request('/api/route', { cookie: await signInAs(t, user), body: { department: 'sales' } }));
    assert.equal(response.status, 200);
    const { to } = (await response.json()) as { to: string };
    return { callId: await maya.call(to), to };
  }

  test('the agent gets the invite over the event stream, and answering connects both sides', async () => {
    const sam = await browser('a-sam', SALES.number);
    await goOnline('sam');
    const maya = await browser('c-maya-sales', SALES.number);
    const { callId, to } = await dialLikeThePage(maya);
    assert.equal(to, 'a-sam');
    const invite = await waitFor(() => sam.feed.find('invite', (d) => d.callId === callId), 'the invite');
    assert.deepEqual(invite.data.from, { kind: 'user', identity: 'c-maya-sales' });
    assert.deepEqual(invite.data.to, { kind: 'user', identity: 'a-sam' });
    assert.deepEqual(answerOf(callId)?.answer, { action: { action: 'connectToUser', identity: 'a-sam', record: false } });
    await sam.answer(callId);
    const call = await waitForCall(mock.url, callId, ['connected']);
    assert.equal(call.dialed, null);
    await waitFor(() => maya.feed.find('state', (d) => d.state === 'connected'), 'the caller to be connected');
    await waitFor(() => sam.feed.find('state', (d) => d.state === 'connected'), 'the agent to be connected');
    assert.deepEqual(mock.state().dialed, [], 'no phone rang');
    await sam.hangup(callId);
    const ended = await waitForCall(mock.url, callId, ['completed']);
    assert.equal(ended.price, null, 'a call between two browsers has no phone price');
    await waitFor(() => maya.feed.find('state', (d) => d.state === 'completed'), 'the caller to see the end');
  });

  test('an agent who declines ends the call as busy for the caller', async () => {
    const sam = await browser('a-sam', SALES.number);
    await goOnline('sam');
    const maya = await browser('c-maya-sales', SALES.number);
    const { callId } = await dialLikeThePage(maya);
    await waitFor(() => sam.feed.find('invite', (d) => d.callId === callId), 'the invite');
    await sam.reject(callId);
    await waitForCall(mock.url, callId, ['busy']);
    await waitFor(() => maya.feed.find('state', (d) => d.state === 'busy'), 'the caller to see busy');
  });

  test('a caller who hangs up before the answer cancels the invite of the agent', async () => {
    const sam = await browser('a-sam', SALES.number);
    await goOnline('sam');
    const maya = await browser('c-maya-sales', SALES.number);
    const { callId } = await dialLikeThePage(maya);
    await waitFor(() => sam.feed.find('invite', (d) => d.callId === callId), 'the invite');
    await maya.hangup(callId);
    await waitForCall(mock.url, callId, ['completed']);
    const ended = await waitFor(() => sam.feed.find('state', (d) => d.callId === callId && d.state === 'completed'), 'the agent to see the call end');
    assert.equal(ended.data.callId, callId);
    await sam.answer(callId);
    assert.equal((await mockState(mock.url)).calls.find((c) => c.id === callId)?.state, 'completed', 'a late answer changes nothing');
  });

  test('an agent who is online beats the fallback phone, which then does not ring', async () => {
    const sam = await browser('a-sam', SALES.number);
    await goOnline('sam');
    const maya = await browser('c-maya-sales', SALES.number);
    await dialLikeThePage(maya);
    await waitFor(() => sam.feed.find('invite'), 'the invite');
    assert.deepEqual(mock.state().dialed, []);
  });

  test('the old way fails: dialing the team address with an agent online rings the fallback phone and the agent gets no invite', async () => {
    const sam = await browser('a-sam', SALES.number);
    await goOnline('sam');
    const maya = await browser('c-maya-sales', SALES.number);
    const callId = await maya.call('team-sales');
    const call = await waitForCall(mock.url, callId, ['connected']);
    assert.equal(call.dialed, SALES.fallbackPhone);
    assert.equal(sam.feed.find('invite'), undefined);
    assert.equal(answerOf(callId)?.answer && JSON.stringify(answerOf(callId)?.answer).includes('connectToUser'), false);
  });

  test('a callback that answers connectToUser for another identity than the one dialed rings nobody and the call ends as noAnswer', async () => {
    const sam = await browser('a-sam', SALES.number);
    await goOnline('sam');
    wrap = () => Response.json({ action: { action: 'connectToUser', identity: 'a-sam', record: false } });
    const maya = await browser('c-maya-sales', SALES.number);
    const started = Date.now();
    const callId = await maya.call('team-sales');
    await waitForCall(mock.url, callId, ['noAnswer']);
    assert.ok(Date.now() - started < 3000);
    assert.equal(sam.feed.find('invite'), undefined, 'the agent was never rung');
    assert.deepEqual(mock.state().dialed, []);
    const [entry] = mock.state().redirected;
    assert.deepEqual([entry?.callId, entry?.dialed, entry?.answered], [callId, 'team-sales', 'a-sam']);
    assert.equal(typeof entry?.at, 'number');
    await waitFor(() => maya.feed.find('state', (d) => d.state === 'noAnswer'), 'the caller to see noAnswer');
  });

  test('a callback that answers for the identity that was dialed does ring it, and is not listed as redirected', async () => {
    const sam = await browser('a-sam', SALES.number);
    await goOnline('sam');
    wrap = () => Response.json({ action: { action: 'connectToUser', identity: 'a-sam', record: false } });
    const maya = await browser('c-maya-sales', SALES.number);
    const callId = await maya.call('a-sam');
    await waitFor(() => sam.feed.find('invite', (d) => d.callId === callId), 'the invite');
    assert.deepEqual(mock.state().redirected, []);
  });

  test('the redirected list is emptied by a reset', async () => {
    wrap = () => Response.json({ action: { action: 'connectToUser', identity: 'a-sam', record: false } });
    const maya = await browser('c-maya-sales', SALES.number);
    await waitForCall(mock.url, await maya.call('team-sales'), ['noAnswer']);
    assert.equal(mock.state().redirected.length, 1);
    await fetch(`${mock.url}/mock/reset`, { method: 'POST' });
    assert.deepEqual(mock.state().redirected, []);
  });

  test('the app never redirects: over many calls to many addresses no call is listed as redirected', async () => {
    await goOnline('sam');
    t.presence.heartbeat('ada', 'sales', Date.now());
    await browser('a-sam', SALES.number);
    await browser('a-ada', SALES.number);
    const maya = await browser('c-maya-sales', SALES.number);
    const ids: string[] = [];
    for (const target of ['a-sam', 'a-ada', 'a-zzz', 'team-sales', 'a-sam', 'team-support', 'a-dana', 'somebody']) ids.push(await maya.call(target));
    for (const id of ids) await waitForCall(mock.url, id, ['ringing', 'connected', 'failed', 'busy', 'noAnswer', 'completed']);
    for (const id of ids) await maya.hangup(id);
    assert.deepEqual(mock.state().redirected, []);
    const answers = mock.state().questions.map((q) => (q.answer as { action?: { action?: string; identity?: string } } | null)?.action);
    for (const [index, id] of ids.entries()) {
      const answer = mock.state().questions.find((q) => q.callId === id)?.answer as { action: { action: string; identity?: string } } | null;
      if (answer?.action.action === 'connectToUser') assert.equal(answer.action.identity, ['a-sam', 'a-ada', 'a-zzz', 'team-sales', 'a-sam', 'team-support', 'a-dana', 'somebody'][index]);
    }
    assert.ok(answers.length >= 8);
  });

  test('two agents online take calls in turn', async () => {
    const sam = await browser('a-sam', SALES.number);
    await goOnline('sam');
    t.presence.heartbeat('ada', 'sales', Date.now());
    const ada = await browser('a-ada', SALES.number);
    const maya = await browser('c-maya-sales', SALES.number);
    const first = (await dialLikeThePage(maya)).callId;
    const firstInvite = await waitFor(() => sam.feed.find('invite', (d) => d.callId === first) ?? ada.feed.find('invite', (d) => d.callId === first), 'the first invite');
    const firstAgent = (firstInvite.data.to as { identity: string }).identity;
    const second = (await dialLikeThePage(maya, 'omar')).callId;
    await waitFor(() => (sam.feed.find('invite', (d) => d.callId === second) ?? ada.feed.find('invite', (d) => d.callId === second)) && true, 'the second invite');
    const secondAgent = answerOf(second)?.answer as { action: { identity: string } };
    assert.notEqual(secondAgent.action.identity, firstAgent);
  });

  test('an agent who went offline after the route answer is not rung: the fallback phone rings', async () => {
    const sam = await browser('a-sam', SALES.number);
    await goOnline('sam');
    const maya = await browser('c-maya-sales', SALES.number);
    const response = await t.app.route(request('/api/route', { cookie: await signInAs(t, 'maya'), body: { department: 'sales' } }));
    const { to } = (await response.json()) as { to: string };
    t.presence.remove('sam');
    const callId = await maya.call(to);
    assert.equal((await waitForCall(mock.url, callId, ['connected'])).dialed, SALES.fallbackPhone);
    assert.equal(sam.feed.find('invite'), undefined);
  });

  test('an agent of another department is not rung for this one', async () => {
    const dana = await browser('a-dana', SUPPORT.number);
    t.presence.heartbeat('dana', 'support', Date.now());
    const maya = await browser('c-maya-sales', SALES.number);
    const callId = await maya.call('team-sales');
    await waitForCall(mock.url, callId, ['connected']);
    assert.equal(dana.feed.find('invite'), undefined);
  });

  test('an agent who is listed online but has no registered browser fails the call as unreachable', async () => {
    await goOnline('sam');
    const maya = await browser('c-maya-sales', SALES.number);
    const callId = await maya.call('a-sam');
    assert.equal((await waitForCall(mock.url, callId, ['failed'])).failureReason, 'agent_unreachable');
  });

  test('an agent whose heartbeat has lapsed is not rung, the fallback is', async () => {
    const sam = await browser('a-sam', SALES.number);
    t.presence.heartbeat('sam', 'sales', Date.now() - 60_000);
    const maya = await browser('c-maya-sales', SALES.number);
    const callId = await maya.call('a-sam');
    await waitForCall(mock.url, callId, ['connected']);
    assert.equal(sam.feed.find('invite'), undefined);
  });

  test('an agent who went offline through the app is not rung', async () => {
    const sam = await browser('a-sam', SALES.number);
    const cookie = await signInAs(t, 'sam');
    await t.app.heartbeat(request('/api/presence', { method: 'POST', cookie, body: {} }));
    await t.app.heartbeat(request('/api/presence', { method: 'DELETE', cookie }));
    const maya = await browser('c-maya-sales', SALES.number);
    const callId = await maya.call('a-sam');
    await waitForCall(mock.url, callId, ['connected']);
    assert.equal(sam.feed.find('invite'), undefined);
  });

  test('the state of the mock lists the registered browsers and what the callback answered', async () => {
    await browser('a-sam', SALES.number);
    const maya = await browser('c-maya-sales', SALES.number);
    const callId = await maya.call('team-sales');
    await waitForCall(mock.url, callId, ['connected']);
    const state = mock.state();
    assert.deepEqual(state.instances.map((i) => i.identity).sort(), ['a-sam', 'c-maya-sales']);
    assert.ok(state.instances.every((i) => i.number === SALES.number && i.online));
    assert.equal(state.questions[0]?.status, 200);
    assert.equal(state.questions[0]?.callId, callId);
  });

  test('a customer who signed in through the app gets a token the mock accepts', async () => {
    const response = await t.app.voiceToken(request('/api/voice-token', { cookie: await signInAs(t, 'maya', DEMO_PASSPHRASE), body: { department: 'sales' } }));
    assert.equal(response.status, 200);
    assert.equal(t.minter.calls[0]?.identity, 'c-maya-sales');
  });
});

describe('when the callback cannot be trusted or reached', () => {
  test('a callback secret that differs from the app makes the call fail as rejected, after one ask', async () => {
    await boot({ ...SECRETS, [SALES.number]: `${'whsec'}_${Buffer.from('this-is-not-the-secret-of-the-app').toString('base64')}` });
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    const call = await waitForCall(mock.url, callId, ['failed']);
    assert.equal(call.failureReason, 'rejected');
    assert.equal(seen.length, 1, 'a 4xx answer is not retried');
    assert.equal(answerOf(callId)?.status, 401);
    assert.deepEqual(t.activity.list(), []);
  });

  test('a callback that answers 500 twice ends the call as callback_timeout after two asks', async () => {
    await boot();
    wrap = () => Response.json({ error: 'down' }, { status: 500 });
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    const call = await waitForCall(mock.url, callId, ['failed']);
    assert.equal(call.failureReason, 'callback_timeout');
    assert.equal(seen.length, 2);
    assert.equal(seen[1]?.headers.get('x-sent-retry'), '1');
    assert.equal(seen[0]?.headers.get('x-sent-retry'), null);
  });

  test('a callback that fails once and then answers connects the call on the retry', async () => {
    await boot();
    let first = true;
    wrap = (_req, next) => {
      if (!first) return next(_req);
      first = false;
      return Promise.resolve(Response.json({ error: 'hiccup' }, { status: 503 }));
    };
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    await waitForCall(mock.url, callId, ['connected']);
    assert.equal(seen.length, 2);
  });

  test('a callback that answers something that is not an action fails the call as invalid_answer', async () => {
    await boot();
    wrap = () => Response.json({ action: { action: 'dance' } });
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    assert.equal((await waitForCall(mock.url, callId, ['failed'])).failureReason, 'invalid_answer');
  });

  test('a callback that answers hangup completes the call', async () => {
    await boot();
    wrap = () => Response.json({ action: { action: 'hangup' } });
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    await waitForCall(mock.url, callId, ['completed']);
  });

  test('a callback that never answers makes the call fail as callback_timeout after two deadlines', { timeout: 20_000 }, async () => {
    await boot();
    wrap = () => new Promise<Response>(() => {});
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    const started = Date.now();
    const call = await waitForCall(mock.url, callId, ['failed'], 12_000);
    assert.equal(call.failureReason, 'callback_timeout');
    assert.ok(Date.now() - started >= 4900, 'the mock waited 2.5 seconds twice');
    assert.equal(mock.state().questions.length, 2);
    assert.deepEqual(mock.state().questions.map((q) => q.status), [0, 0]);
  });

  test('a callback address that refuses connections fails the call as callback_timeout', async () => {
    await boot();
    await callback.close();
    const b = await browser('c-maya-sales', SALES.number);
    const callId = await b.call('team-sales');
    assert.equal((await waitForCall(mock.url, callId, ['failed'])).failureReason, 'callback_timeout');
  });
});

describe('a slow registration', () => {
  test('POST /mock/latency delays /engine/register, and reset puts it back', async () => {
    await boot();
    const minting = await fetch(`${mock.url}/v3/voice/tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY }, body: JSON.stringify({ identity: 'c-maya-sales', number: SALES.number }) });
    const minted = (await minting.json()) as { data: { token: string } };
    const register = async () => {
      const started = Date.now();
      const response = await fetch(`${mock.url}/engine/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: minted.data.token }) });
      return { status: response.status, ms: Date.now() - started };
    };
    assert.ok((await register()).ms < 150, 'a registration is quick by default');
    await fetch(`${mock.url}/mock/latency`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ registerMs: 400 }) });
    const slow = await register();
    assert.equal(slow.status, 200);
    assert.ok(slow.ms >= 380, `the registration waited ${slow.ms} ms`);
    await fetch(`${mock.url}/mock/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.ok((await register()).ms < 150, 'reset removes the delay');
  });
});

// A browser that calls the department's own number. Sent sends the call out through the phone network and it comes back in as an inbound call to that
// number, with the number itself as the caller. The live harness uses it to test the inbound path without a phone. The outbound question is answered by the
// test (the app declines a number), and the inbound question goes to the real callback of the app.
describe('a browser that calls the department number itself', () => {
  beforeEach(() => boot());

  const loop = () => {
    wrap = async (req, next) => {
      const body = JSON.parse(await req.clone().text()) as { direction?: string; to?: { kind?: string } };
      if (body.direction === 'outbound' && body.to?.kind === 'number') return Response.json({ action: { action: 'connectToNumber', number: SALES.number } });
      return next(req);
    };
  };

  async function agentOnline(userId: string) {
    const cookie = await signInAs(t, userId);
    assert.equal((await t.app.heartbeat(request('/api/presence', { method: 'POST', cookie, body: {} }))).status, 200);
  }

  test('with an agent online the inbound question is answered connectToUser for the agent, and answering connects both ends', async () => {
    loop();
    const sam = await browser('a-sam', SALES.number);
    await agentOnline('sam');
    const caller = await browser('h-harness', SALES.number);
    const outer = await caller.call(SALES.number);
    const invite = await waitFor(() => sam.feed.find('invite'), 'the invite of the inbound call');
    const inbound = mock.state().questions.find((q) => (q.question as { direction?: string }).direction === 'inbound');
    assert.ok(inbound, 'Sent asked an inbound question');
    assert.deepEqual((inbound.question as { from?: unknown }).from, { kind: 'number', number: SALES.number }, 'the caller is the number itself');
    assert.deepEqual(inbound.answer, { action: { action: 'connectToUser', identity: 'a-sam', record: false } });
    assert.notEqual(invite.data.callId, outer, 'the agent is rung for the inbound call, not for the outbound one');
    await sam.answer(String(invite.data.callId));
    await waitForCall(mock.url, outer, ['connected']);
    await waitFor(() => caller.feed.find('state', (d) => d.state === 'connected'), 'the browser caller to be connected');
    await sam.hangup(String(invite.data.callId));
    await waitForCall(mock.url, outer, ['completed']);
    await waitFor(() => caller.feed.find('state', (d) => d.state === 'completed'), 'the browser caller to see the end');
    assert.deepEqual(mock.state().redirected, []);
  });

  test('with nobody online and no fallback phone the inbound call is turned away and the browser caller ends as busy', async () => {
    loop();
    wrap = async (req, next) => {
      const body = JSON.parse(await req.clone().text()) as { direction?: string; to?: { kind?: string } };
      if (body.direction === 'outbound' && body.to?.kind === 'number') return Response.json({ action: { action: 'connectToNumber', number: BILLING.number } });
      return next(req);
    };
    const caller = await browser('h-harness', BILLING.number);
    const outer = await caller.call(BILLING.number);
    await waitForCall(mock.url, outer, ['busy']);
    const inbound = mock.state().questions.find((q) => (q.question as { direction?: string }).direction === 'inbound');
    assert.deepEqual(inbound?.answer, { action: { action: 'reject', reason: 'busy' } });
    await waitFor(() => caller.feed.find('state', (d) => d.state === 'busy'), 'the browser caller to see busy');
  });

  test('the browser caller hanging up ends the inbound call and cancels the invite of the agent', async () => {
    loop();
    const sam = await browser('a-sam', SALES.number);
    await agentOnline('sam');
    const caller = await browser('h-harness', SALES.number);
    const outer = await caller.call(SALES.number);
    await waitFor(() => sam.feed.find('invite'), 'the invite');
    await caller.hangup(outer);
    await waitFor(() => sam.feed.find('state', (d) => d.state === 'completed'), 'the agent to see the call end');
  });
});
