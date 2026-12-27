import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fetchActivity, fetchDepartments, fetchRoute, fetchVoiceToken, sendHeartbeat, sendOffline, sessionEnded, signIn, signOut } from '../lib/client/api';
import { describeEnd, describeError, formatDuration } from '../lib/client/messages';

interface Call {
  url: string;
  init: RequestInit | undefined;
}

const realFetch = globalThis.fetch;
let calls: Call[];
let reply: () => Response;

beforeEach(() => {
  calls = [];
  reply = () => Response.json({});
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return reply();
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const json = (body: unknown, status = 200) => () => Response.json(body, { status });

describe('the calls to the app routes', () => {
  test('signIn posts the user and the passphrase as JSON, uncached', async () => {
    await signIn('maya', 'a-passphrase');
    const [call] = calls;
    assert.equal(call?.url, '/api/session');
    assert.equal(call?.init?.method, 'POST');
    assert.equal(call?.init?.cache, 'no-store');
    assert.deepEqual(call?.init?.headers, { 'Content-Type': 'application/json' });
    assert.deepEqual(JSON.parse(String(call?.init?.body)), { userId: 'maya', passphrase: 'a-passphrase' });
  });

  test('signIn throws the sentence the server gave', async () => {
    reply = json({ error: 'The user or the passphrase is not right.' }, 401);
    await assert.rejects(signIn('maya', 'x'), { message: 'The user or the passphrase is not right.' });
  });

  test('a failure without a usable body says the status', async () => {
    for (const make of [() => new Response('<html>', { status: 502 }), json({ other: 1 }, 502), json({ error: 5 }, 502), json(null, 502), json('text', 502)]) {
      reply = make;
      await assert.rejects(signIn('maya', 'x'), { message: 'The request failed (502).' });
    }
  });

  test('signOut sends DELETE and does not throw on a failed answer', async () => {
    reply = json({}, 500);
    await signOut();
    assert.equal(calls[0]?.url, '/api/session');
    assert.equal(calls[0]?.init?.method, 'DELETE');
  });

  test('fetchDepartments returns the list', async () => {
    const departments = [{ id: 'sales', label: 'Sales', online: 1, fallback: true }];
    reply = json({ departments });
    assert.deepEqual(await fetchDepartments(), departments);
    assert.equal(calls[0]?.url, '/api/departments');
    assert.equal(calls[0]?.init?.cache, 'no-store');
  });

  test('fetchDepartments throws on a refusal', async () => {
    reply = json({ error: 'Sign in first.' }, 401);
    await assert.rejects(fetchDepartments(), { message: 'Sign in first.' });
  });

  test('fetchVoiceToken posts the department and returns the token text untouched', async () => {
    reply = () => new Response('fake-token-1\n', { headers: { 'Content-Type': 'text/plain' } });
    assert.equal(await fetchVoiceToken('support'), 'fake-token-1\n');
    assert.equal(calls[0]?.url, '/api/voice-token');
    assert.equal(calls[0]?.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), { department: 'support' });
  });

  test('fetchVoiceToken sends an empty object for an agent, who has no choice', async () => {
    reply = () => new Response('t');
    await fetchVoiceToken();
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {});
    await fetchVoiceToken('');
    assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), {});
  });

  test('fetchVoiceToken throws the message of a refusal and never returns an error body as a token', async () => {
    reply = json({ error: 'Sent did not give out a voice token (BUSINESS_024).', code: 'BUSINESS_024' }, 502);
    await assert.rejects(fetchVoiceToken('sales'), { message: 'Sent did not give out a voice token (BUSINESS_024).' });
  });

  test('sendHeartbeat posts to the presence route and throws on a refusal', async () => {
    await sendHeartbeat();
    assert.equal(calls[0]?.url, '/api/presence');
    assert.equal(calls[0]?.init?.method, 'POST');
    reply = json({ error: 'Only an agent can go online.' }, 403);
    await assert.rejects(sendHeartbeat(), { message: 'Only an agent can go online.' });
  });

  test('sendOffline sends DELETE with keepalive so it survives a closing page', async () => {
    await sendOffline();
    assert.equal(calls[0]?.url, '/api/presence');
    assert.equal(calls[0]?.init?.method, 'DELETE');
    assert.equal(calls[0]?.init?.keepalive, true);
  });

  test('fetchActivity returns the entries and throws on a refusal', async () => {
    const entries = [{ at: 1, callId: 'call_1', department: 'sales', direction: 'outbound', outcome: 'agent', detail: 'Rings a-sam.' }];
    reply = json({ entries });
    assert.deepEqual(await fetchActivity(), entries);
    assert.equal(calls[0]?.url, '/api/activity');
    reply = json({ error: 'Only an agent can read the routing activity.' }, 403);
    await assert.rejects(fetchActivity(), { message: 'Only an agent can read the routing activity.' });
  });

  test('a network failure is the error of fetch itself', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await assert.rejects(fetchVoiceToken('sales'), { message: 'fetch failed' });
  });

  test('sessionEnded is true after a 401 from the token, route, heartbeat or list routes, and false after the next good answer', async () => {
    for (const refused of [() => fetchVoiceToken('sales'), () => fetchRoute('sales'), () => sendHeartbeat(), () => fetchDepartments(), () => fetchActivity()]) {
      reply = json({ error: 'Sign in first.' }, 401);
      await assert.rejects(refused());
      assert.equal(sessionEnded(), true);
      reply = json({ to: 'team-sales', agent: false });
      await fetchRoute('sales');
      assert.equal(sessionEnded(), false);
    }
  });

  test('a wrong passphrase at sign in, a 403 and a 500 do not count as an ended sign in', async () => {
    reply = json({ error: 'The user or the passphrase is not right.' }, 401);
    await assert.rejects(signIn('maya', 'wrong'));
    reply = json({ error: 'This request did not come from this site.' }, 403);
    await assert.rejects(fetchRoute('sales'));
    reply = json({ error: 'Something went wrong.' }, 500);
    await assert.rejects(fetchVoiceToken('sales'));
    assert.equal(sessionEnded(), false);
  });
});

describe('describeEnd', () => {
  test('each end state has its own sentence', () => {
    assert.equal(describeEnd('completed'), 'The call ended.');
    assert.equal(describeEnd('busy'), 'Nobody is free to take the call right now. Try again in a few minutes.');
    assert.equal(describeEnd('noAnswer'), 'Nobody picked up. Try again in a few minutes.');
    assert.equal(describeEnd('failed'), 'The call could not be connected. Try again.');
  });

  test('a failure from the network says the connection was lost', () => {
    assert.equal(describeEnd('failed', { code: 'NETWORK' }), 'The connection was lost, so the call ended.');
    assert.equal(describeEnd('failed', { code: 'OTHER' }), 'The call could not be connected. Try again.');
    assert.equal(describeEnd('failed', {}), 'The call could not be connected. Try again.');
  });

  test('the error only matters for a failure', () => {
    assert.equal(describeEnd('busy', { code: 'NETWORK' }), describeEnd('busy'));
  });
});

describe('describeError', () => {
  test('known codes have a sentence that says what to do', () => {
    assert.match(describeError({ code: 'MEDIA_PERMISSION_DENIED' }), /microphone/);
    assert.match(describeError({ code: 'CALL_IN_PROGRESS' }), /already in progress/);
    assert.match(describeError({ code: 'NETWORK' }), /could not be reached/);
    assert.match(describeError({ code: 'TOKEN_INVALID' }), /Reload the page/);
    assert.match(describeError({ code: 'NOT_REGISTERED' }), /not ready yet/);
  });

  test('an error with an unknown code gives its own message', () => {
    const err = Object.assign(new Error('Something specific.'), { code: 'MYSTERY' });
    assert.equal(describeError(err), 'Something specific.');
  });

  test('the code wins over the message', () => {
    const err = Object.assign(new Error('raw sdk text'), { code: 'MEDIA_PERMISSION_DENIED' });
    assert.match(describeError(err), /microphone/);
  });

  test('anything else gets the general sentence', () => {
    for (const value of [null, undefined, 5, 'text', {}, new Error(''), { code: 5 }, { message: 'x' }]) assert.equal(describeError(value), 'The call could not be started.', String(value));
  });

  test('a plain error keeps its message', () => {
    assert.equal(describeError(new Error('The user or the passphrase is not right.')), 'The user or the passphrase is not right.');
  });

  test('when the sign in has ended the sentence says so, whatever the SDK reported', () => {
    const hidden = Object.assign(new Error('The token provider failed to fetch a voice token.'), { code: 'NETWORK' });
    assert.equal(describeError(hidden, true), 'Your sign in has ended. Reload the page to sign in again.');
    assert.match(describeError(hidden, false), /could not be reached/);
  });
});

describe('formatDuration', () => {
  test('shows minutes and seconds with two digit seconds', () => {
    assert.deepEqual([0, 5, 59, 60, 61, 599, 3600, 3661].map(formatDuration), ['0:00', '0:05', '0:59', '1:00', '1:01', '9:59', '60:00', '61:01']);
  });
});
