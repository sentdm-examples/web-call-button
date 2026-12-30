import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SESSION_COOKIE, SESSION_SECONDS, signSession } from '../src/sessions';
import { API_KEY, ask, question, cookieOf, createTestApp, DEMO_PASSPHRASE, mintError, request, SALES, SESSION_SECRET, signInAs, type TestApp } from './helpers';

const ORIGIN_EVIL = { origin: 'http://evil.example' };

async function everything(response: Response): Promise<string> {
  const headers = [...response.headers].map(([k, v]) => `${k}: ${v}`).join('\n');
  return `${headers}\n${await response.clone().text()}`;
}

const signInRequest = (body: unknown, headers: Record<string, string> = {}) => request('/api/session', { body, headers: { 'x-forwarded-for': '198.51.100.7', ...headers } });

describe('sign in', () => {
  test('succeeds with the right passphrase and answers the public user', async () => {
    const t = createTestApp();
    const response = await t.app.signIn(signInRequest({ userId: 'sam', passphrase: DEMO_PASSPHRASE }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { user: { id: 'sam', name: 'Sam Whitaker', role: 'agent', department: 'sales' } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  test('the answer never holds a passphrase', async () => {
    const t = createTestApp();
    const response = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }));
    assert.ok(!(await everything(response)).includes(DEMO_PASSPHRASE));
  });

  test('sets a session cookie that is HttpOnly and SameSite=Lax', async () => {
    const t = createTestApp();
    const response = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }));
    const cookie = response.headers.get('set-cookie') ?? '';
    assert.match(cookie, new RegExp(`^${SESSION_COOKIE}=`));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Path=\//);
    assert.match(cookie, new RegExp(`Max-Age=${SESSION_SECONDS}`));
    assert.doesNotMatch(cookie, /Secure/);
  });

  test('the cookie is Secure over https and behind a proxy that says https', async () => {
    const t = createTestApp();
    const direct = await t.app.signIn(new Request('https://calls.test/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'maya', passphrase: DEMO_PASSPHRASE }) }));
    assert.match(direct.headers.get('set-cookie') ?? '', /; Secure$/);
    const proxied = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { 'x-forwarded-proto': 'https' }));
    assert.match(proxied.headers.get('set-cookie') ?? '', /; Secure$/);
    const plain = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { 'x-forwarded-proto': 'http' }));
    assert.doesNotMatch(plain.headers.get('set-cookie') ?? '', /Secure/);
  });

  test('the user id is trimmed and lower cased', async () => {
    const t = createTestApp();
    const response = await t.app.signIn(signInRequest({ userId: '  Maya ', passphrase: DEMO_PASSPHRASE }));
    assert.equal(response.status, 200);
  });

  test('a wrong passphrase and an unknown user get the same status and message', async () => {
    const t = createTestApp();
    const wrong = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: 'not-the-passphrase' }));
    const unknown = await t.app.signIn(signInRequest({ userId: 'nobody', passphrase: DEMO_PASSPHRASE }));
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(await wrong.text(), await unknown.text());
    assert.equal(wrong.headers.get('set-cookie'), null);
    assert.equal(unknown.headers.get('set-cookie'), null);
  });

  test('the failure message is plain and names neither user nor passphrase', async () => {
    const t = createTestApp();
    const response = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: 'wrong-passphrase-here' }));
    assert.deepEqual(await response.json(), { error: 'The user or the passphrase is not right.' });
  });

  test('a passphrase that is a prefix or an extension of the right one fails', async () => {
    const t = createTestApp();
    for (const passphrase of [DEMO_PASSPHRASE.slice(0, -1), `${DEMO_PASSPHRASE}x`, '', ' ' + DEMO_PASSPHRASE]) {
      assert.equal((await t.app.signIn(signInRequest({ userId: 'omar', passphrase }))).status, 401, JSON.stringify(passphrase));
    }
  });

  test('bodies of the wrong shape get 401 without throwing', async () => {
    const t = createTestApp();
    const odd = [{}, { userId: 5, passphrase: 5 }, { userId: 'maya' }, { passphrase: DEMO_PASSPHRASE }, { userId: ['maya'], passphrase: DEMO_PASSPHRASE }, [], 'text', null];
    for (const [index, body] of odd.entries()) {
      const response = await t.app.signIn(request('/api/session', { body: JSON.stringify(body), headers: { 'x-forwarded-for': `198.51.100.${index + 20}` } }));
      assert.equal(response.status, 401, JSON.stringify(body));
    }
  });

  test('a body that is not JSON, or has another content type, gets 401', async () => {
    const t = createTestApp();
    assert.equal((await t.app.signIn(request('/api/session', { body: '{"userId":', headers: { 'x-forwarded-for': '198.51.100.40' } }))).status, 401);
    const form = request('/api/session', { body: `userId=maya&passphrase=${DEMO_PASSPHRASE}`, json: false, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '198.51.100.41' } });
    assert.equal((await t.app.signIn(form)).status, 401);
  });

  test('is rate limited per address and user: the eleventh attempt in a minute is 429', async () => {
    const t = createTestApp();
    const attempt = () => t.app.signIn(signInRequest({ userId: 'maya', passphrase: 'wrong-passphrase-here' }));
    for (let i = 0; i < 10; i++) assert.equal((await attempt()).status, 401);
    const limited = await attempt();
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { error: 'Too many attempts. Wait a minute and try again.' });
  });

  test('a rate limited user cannot sign in even with the right passphrase', async () => {
    const t = createTestApp();
    for (let i = 0; i < 10; i++) await t.app.signIn(signInRequest({ userId: 'maya', passphrase: 'wrong-passphrase-here' }));
    assert.equal((await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }))).status, 429);
  });

  test('the limit is per address and per user, and the window ends', async () => {
    const t = createTestApp();
    for (let i = 0; i < 11; i++) await t.app.signIn(signInRequest({ userId: 'maya', passphrase: 'wrong-passphrase-here' }));
    assert.equal((await t.app.signIn(signInRequest({ userId: 'omar', passphrase: DEMO_PASSPHRASE }))).status, 200, 'another user from the same address');
    assert.equal((await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { 'x-forwarded-for': '198.51.100.99' }))).status, 200, 'the same user from another address');
    t.clock.now += 60_000;
    assert.equal((await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }))).status, 200, 'a minute later');
  });

  test('only the first address of x-forwarded-for counts', async () => {
    const t = createTestApp();
    const attempt = (chain: string) => t.app.signIn(signInRequest({ userId: 'maya', passphrase: 'wrong-passphrase-here' }, { 'x-forwarded-for': chain }));
    for (let i = 0; i < 10; i++) await attempt(`198.51.100.5, 10.0.0.${i}`);
    assert.equal((await attempt('198.51.100.5, 10.0.0.250')).status, 429);
  });

  test('a script that sends a new x-forwarded-for with every guess is stopped by the limit per user', async () => {
    const t = createTestApp();
    const guess = (n: number) => t.app.signIn(signInRequest({ userId: 'maya', passphrase: `wrong-passphrase-${n}` }, { 'x-forwarded-for': `203.0.113.${n}` }));
    for (let n = 1; n <= 30; n++) assert.equal((await guess(n)).status, 401, `guess ${n}`);
    const limited = await guess(31);
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { error: 'Too many attempts. Wait a few minutes and try again.' });
    assert.equal((await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { 'x-forwarded-for': '203.0.113.200' }))).status, 429, 'the right passphrase too');
    assert.equal((await t.app.signIn(signInRequest({ userId: 'omar', passphrase: DEMO_PASSPHRASE }, { 'x-forwarded-for': '203.0.113.201' }))).status, 200, 'another user is not affected');
    t.clock.now += 600_000;
    assert.equal((await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { 'x-forwarded-for': '203.0.113.202' }))).status, 200, 'ten minutes later');
  });

  test('a session cookie that is not valid percent encoding is no session and not an error', async () => {
    const t = createTestApp();
    const response = t.app.me(request('/api/session', { cookie: `${SESSION_COOKIE}=%E0%A4%A` }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { user: null });
  });

  test('a cross-origin request is refused with 403 before the passphrase is looked at', async () => {
    const t = createTestApp();
    const response = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, ORIGIN_EVIL));
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.deepEqual(await response.json(), { error: 'This request did not come from this site.' });
  });

  test('an Origin that names this host is accepted, with or without a forwarded host behind a trusted proxy', async () => {
    const t = createTestApp({ env: { TRUST_PROXY: 'true' } });
    assert.equal((await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { origin: 'http://localhost:3000' }))).status, 200);
    const behind = await t.app.signIn(signInRequest({ userId: 'omar', passphrase: DEMO_PASSPHRASE }, { origin: 'https://calls.test', 'x-forwarded-host': 'calls.test' }));
    assert.equal(behind.status, 200);
  });

  test('an Origin that is not a URL, or names another port or scheme host, is refused', async () => {
    const t = createTestApp();
    for (const origin of ['null', 'not a url', 'http://localhost:3001', 'http://localhost', 'http://localhost.evil.example:3000']) {
      assert.equal((await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { origin }))).status, 403, origin);
    }
  });

  test('a forwarded host decides over the URL host behind a trusted proxy', async () => {
    const t = createTestApp({ env: { TRUST_PROXY: 'true' } });
    const response = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { origin: 'http://localhost:3000', 'x-forwarded-host': 'calls.test' }));
    assert.equal(response.status, 403);
  });

  test('without a trusted proxy a forwarded host written by the client changes nothing', async () => {
    const t = createTestApp();
    const forged = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { origin: 'https://evil.example', 'x-forwarded-host': 'evil.example' }));
    assert.equal(forged.status, 403);
    assert.equal(forged.headers.get('set-cookie'), null);
    const own = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }, { origin: 'http://localhost:3000', 'x-forwarded-host': 'evil.example' }));
    assert.equal(own.status, 200);
  });
});

describe('who is signed in', () => {
  test('me answers null when signed out and the public user when signed in', async () => {
    const t = createTestApp();
    assert.deepEqual(await t.app.me(request('/api/session')).json(), { user: null });
    const cookie = await signInAs(t, 'dana');
    assert.deepEqual(await t.app.me(request('/api/session', { cookie })).json(), { user: { id: 'dana', name: 'Dana Okafor', role: 'agent', department: 'support' } });
  });

  test('a customer has no department', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'maya');
    assert.equal(((await t.app.me(request('/api/session', { cookie })).json()) as { user: { department: unknown } }).user.department, null);
  });

  test('a tampered cookie is signed out', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'maya');
    const [payload, signature] = cookie.slice(SESSION_COOKIE.length + 1).split('.') as [string, string];
    const forged = `${SESSION_COOKIE}=${Buffer.from(JSON.stringify({ u: 'sam', exp: 9_999_999_999 })).toString('base64url')}.${signature}`;
    assert.deepEqual(await t.app.me(request('/api/session', { cookie: forged })).json(), { user: null });
    assert.deepEqual(await t.app.me(request('/api/session', { cookie: `${SESSION_COOKIE}=${payload}.AAAA` })).json(), { user: null });
  });

  test('a session expires after eight hours', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'maya');
    t.clock.now += (SESSION_SECONDS - 1) * 1000;
    assert.notEqual((await t.app.me(request('/api/session', { cookie })).json()).user, null);
    t.clock.now += 2000;
    assert.equal((await t.app.me(request('/api/session', { cookie })).json()).user, null);
  });

  test('a validly signed session of a user that is not configured is signed out', async () => {
    const t = createTestApp();
    const cookie = `${SESSION_COOKIE}=${signSession('removed_user', SESSION_SECRET, t.clock.now)}`;
    assert.equal(t.app.readSession(request('/api/session', { cookie })), null);
  });

  test('a session signed with another secret is signed out', async () => {
    const t = createTestApp();
    const cookie = `${SESSION_COOKIE}=${signSession('maya', 'a-different-secret-0123456789-abcdefghijklmnop', t.clock.now)}`;
    assert.equal(t.app.readSession(request('/api/session', { cookie })), null);
  });

  test('readSession returns the configured user', async () => {
    const t = createTestApp();
    assert.equal(t.app.readSession(request('/x', { cookie: await signInAs(t, 'sam') }))?.id, 'sam');
  });
});

describe('sign out', () => {
  test('clears the cookie', async () => {
    const t = createTestApp();
    const response = await t.app.signOut(request('/api/session', { method: 'DELETE', cookie: await signInAs(t, 'maya') }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.match(response.headers.get('set-cookie') ?? '', /Max-Age=0/);
  });

  test('an agent who signs out is no longer online', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'sam');
    await t.app.heartbeat(request('/api/presence', { method: 'POST', cookie, body: {} }));
    assert.equal(t.presence.online('sales', t.clock.now).length, 1);
    await t.app.signOut(request('/api/session', { method: 'DELETE', cookie }));
    assert.equal(t.presence.online('sales', t.clock.now).length, 0);
  });

  test('a customer signing out leaves the agents online', async () => {
    const t = createTestApp();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    await t.app.signOut(request('/api/session', { method: 'DELETE', cookie: await signInAs(t, 'maya') }));
    assert.equal(t.presence.online('sales', t.clock.now).length, 1);
  });

  test('signing out when signed out still clears the cookie', async () => {
    const t = createTestApp();
    assert.equal((await t.app.signOut(request('/api/session', { method: 'DELETE' }))).status, 200);
  });

  test('a cross-origin sign out is refused and keeps the agent online', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'sam');
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    const response = await t.app.signOut(request('/api/session', { method: 'DELETE', cookie, headers: ORIGIN_EVIL }));
    assert.equal(response.status, 403);
    assert.equal(t.presence.online('sales', t.clock.now).length, 1);
  });

  test('the cleared cookie is Secure behind an https proxy', async () => {
    const t = createTestApp();
    const response = await t.app.signOut(request('/api/session', { method: 'DELETE', headers: { 'x-forwarded-proto': 'https' } }));
    assert.match(response.headers.get('set-cookie') ?? '', /Secure/);
  });
});

describe('the token endpoint', () => {
  const mint = (t: TestApp, cookie: string | undefined, body?: unknown, headers: Record<string, string> = {}) => t.app.voiceToken(request('/api/voice-token', { cookie, body: body ?? {}, headers }));

  test('a customer gets a token bound to the department they ask for', async () => {
    const t = createTestApp();
    const response = await mint(t, await signInAs(t, 'maya'), { department: 'support' });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'fake-token-1');
    assert.deepEqual(t.minter.calls, [{ identity: 'c-maya-support', number: '+12125550120', ttlSeconds: 300 }]);
  });

  test('an agent gets a token for their own identity and department', async () => {
    const t = createTestApp();
    const response = await mint(t, await signInAs(t, 'sam'), {});
    assert.equal(response.status, 200);
    assert.deepEqual(t.minter.calls, [{ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 }]);
  });

  test('an agent cannot choose a department', async () => {
    const t = createTestApp();
    await mint(t, await signInAs(t, 'sam'), { department: 'billing' });
    assert.deepEqual(t.minter.calls, [{ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 }]);
  });

  test('the token is text/plain and never cached', async () => {
    const t = createTestApp();
    const response = await mint(t, await signInAs(t, 'maya'), { department: 'sales' });
    assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  test('the time to live comes from the configuration', async () => {
    const t = createTestApp({ env: { TOKEN_TTL_SECONDS: '900' } });
    await mint(t, await signInAs(t, 'maya'), { department: 'sales' });
    assert.equal(t.minter.calls[0]?.ttlSeconds, 900);
  });

  test('signed out gets 401 and mints nothing', async () => {
    const t = createTestApp();
    const response = await mint(t, undefined, { department: 'sales' });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Sign in first.' });
    assert.equal(t.minter.calls.length, 0);
  });

  test('an unknown, missing or malformed department gets 400 and mints nothing', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'maya');
    for (const department of ['nope', '', 'SALES', 'sales ', 5, null, ['sales'], { id: 'sales' }]) {
      const response = await mint(t, cookie, { department });
      assert.equal(response.status, 400, JSON.stringify(department));
      assert.deepEqual(await response.json(), { error: 'Choose one of the departments.' });
    }
    assert.equal((await mint(t, cookie, {})).status, 400);
    assert.equal((await t.app.voiceToken(request('/api/voice-token', { cookie, body: 'not json', headers: { 'content-type': 'application/json' } }))).status, 400);
    assert.equal((await t.app.voiceToken(request('/api/voice-token', { cookie, body: '{"department":"sales"}', json: false, headers: { 'content-type': 'text/plain' } }))).status, 400);
    assert.equal(t.minter.calls.length, 0);
  });

  test('a department id cannot carry an identity or a number', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'maya');
    await mint(t, cookie, { department: 'sales', identity: 'a-sam', number: '+12125550199' });
    assert.deepEqual(t.minter.calls, [{ identity: 'c-maya-sales', number: SALES.number, ttlSeconds: 300 }]);
  });

  test('a cross-origin request is refused', async () => {
    const t = createTestApp();
    const response = await mint(t, await signInAs(t, 'maya'), { department: 'sales' }, ORIGIN_EVIL);
    assert.equal(response.status, 403);
    assert.equal(t.minter.calls.length, 0);
  });

  test('is limited to 30 tokens per user in ten minutes', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'maya');
    for (let i = 0; i < 30; i++) assert.equal((await mint(t, cookie, { department: 'sales' })).status, 200, `request ${i + 1}`);
    const limited = await mint(t, cookie, { department: 'sales' });
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { error: 'Too many token requests. Wait a few minutes and try again.' });
    assert.equal(t.minter.calls.length, 30);
    assert.equal((await mint(t, await signInAs(t, 'omar'), { department: 'sales' })).status, 200, 'another user is not limited');
    t.clock.now += 600_000;
    assert.equal((await mint(t, cookie, { department: 'sales' })).status, 200, 'ten minutes later');
  });

  test('a refusal from Sent with 429 is mapped to 429 with its code', async () => {
    const t = createTestApp();
    t.minter.failure = mintError(429, 'RATE_001');
    const response = await mint(t, await signInAs(t, 'maya'), { department: 'sales' });
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), { error: 'Sent did not give out a voice token (RATE_001).', code: 'RATE_001' });
  });

  test('every other refusal from Sent is mapped to 502, with the code when there is one', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'maya');
    for (const status of [400, 401, 403, 404, 500, 503, undefined]) {
      t.minter.failure = mintError(status, 'BUSINESS_024');
      const response = await mint(t, cookie, { department: 'sales' });
      assert.equal(response.status, 502, String(status));
      assert.deepEqual(await response.json(), { error: 'Sent did not give out a voice token (BUSINESS_024).', code: 'BUSINESS_024' });
    }
    t.minter.failure = mintError(500);
    const plain = await mint(t, cookie, { department: 'sales' });
    assert.deepEqual(await plain.json(), { error: 'Sent did not give out a voice token.' });
  });

  test('the message of a Sent error is not passed on to the browser', async () => {
    const t = createTestApp();
    t.minter.failure = mintError(400, 'VALIDATION_011', 'internal detail about the account');
    const text = await everything(await mint(t, await signInAs(t, 'maya'), { department: 'sales' }));
    assert.ok(!text.includes('internal detail'));
  });

  test('an error that is not a Sent error is not swallowed', async () => {
    const t = createTestApp();
    t.minter.failure = new Error('boom');
    await assert.rejects(mint(t, await signInAs(t, 'maya'), { department: 'sales' }), /boom/);
  });

  test('the API key is in no response or header of any endpoint', async () => {
    const t = createTestApp();
    const maya = await signInAs(t, 'maya');
    const sam = await signInAs(t, 'sam');
    const responses = [
      await mint(t, maya, { department: 'sales' }),
      await mint(t, undefined, {}),
      await mint(t, maya, { department: 'nope' }),
      t.app.me(request('/api/session', { cookie: maya })),
      await t.app.departments(request('/api/departments', { cookie: maya })),
      await t.app.heartbeat(request('/api/presence', { method: 'POST', cookie: sam, body: {} })),
      await t.app.activity(request('/api/activity', { cookie: sam })),
      t.app.health(),
      await t.app.route(request('/api/route', { cookie: maya, body: { department: 'sales' } })),
      await t.app.signIn(signInRequest({ userId: 'maya', passphrase: 'wrong-passphrase-here' })),
      await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE })),
    ];
    t.minter.failure = mintError(500, 'X_1');
    responses.push(await mint(t, maya, { department: 'sales' }));
    for (const response of responses) {
      const text = await everything(response);
      assert.ok(!text.includes(API_KEY), text);
      assert.ok(!text.includes(SESSION_SECRET), text);
    }
  });
});

describe('departments', () => {
  test('signed out gets 401', async () => {
    const t = createTestApp();
    assert.equal((await t.app.departments(request('/api/departments'))).status, 401);
  });

  test('lists every department with the number of agents online and whether a fallback exists', async () => {
    const t = createTestApp();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    t.presence.heartbeat('ada', 'sales', t.clock.now);
    t.presence.heartbeat('dana', 'support', t.clock.now);
    const response = await t.app.departments(request('/api/departments', { cookie: await signInAs(t, 'maya') }));
    assert.deepEqual(await response.json(), {
      departments: [
        { id: 'sales', label: 'Sales', online: 2, fallback: true },
        { id: 'support', label: 'Support', online: 1, fallback: true },
        { id: 'billing', label: 'Billing', online: 0, fallback: false },
      ],
    });
  });

  test('shows no number, no secret and no fallback phone', async () => {
    const t = createTestApp();
    const text = await everything(await t.app.departments(request('/api/departments', { cookie: await signInAs(t, 'maya') })));
    assert.doesNotMatch(text, /\+\d{6,}/);
    assert.doesNotMatch(text, /2125550/);
    assert.doesNotMatch(text, /whsec|callbackSecret|fallbackPhone|number/i);
  });

  test('an agent whose heartbeat expired is not counted', async () => {
    const t = createTestApp();
    t.presence.heartbeat('sam', 'sales', t.clock.now);
    t.clock.now += 26_000;
    const cookie = await signInAs(t, 'maya');
    assert.equal(((await (await t.app.departments(request('/api/departments', { cookie }))).json()) as { departments: { online: number }[] }).departments[0]?.online, 0);
  });

  test('departmentList works without a session, for the server rendered page', async () => {
    const t = createTestApp();
    assert.equal((await t.app.departmentList()).length, 3);
  });
});

describe('the route endpoint', () => {
  const route = (t: TestApp, cookie: string | undefined, body: unknown = { department: 'sales' }, headers: Record<string, string> = {}) => t.app.route(request('/api/route', { cookie, body, headers }));
  const online = (t: TestApp, ...agents: [string, string][]) => {
    for (const [id, department] of agents) t.presence.heartbeat(id, department, t.clock.now);
  };

  test('answers the agent identity of the department who is online', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales']);
    const response = await route(t, await signInAs(t, 'maya'));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { to: 'a-sam', agent: true });
  });

  test('answers the team address when nobody is up', async () => {
    const t = createTestApp();
    assert.deepEqual(await (await route(t, await signInAs(t, 'maya'))).json(), { to: 'team-sales', agent: false });
  });

  test('an agent of another department or an agent whose heartbeat lapsed does not count', async () => {
    const t = createTestApp();
    online(t, ['dana', 'support'], ['sam', 'sales']);
    t.clock.now += 26_000;
    online(t, ['theo', 'billing']);
    const cookie = await signInAs(t, 'maya');
    assert.deepEqual(await (await route(t, cookie, { department: 'sales' })).json(), { to: 'team-sales', agent: false });
    assert.deepEqual(await (await route(t, cookie, { department: 'billing' })).json(), { to: 'a-theo', agent: true });
    assert.deepEqual(await (await route(t, cookie, { department: 'support' })).json(), { to: 'team-support', agent: false });
  });

  test('goes round the agents by longest wait, over several calls', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales'], ['ada', 'sales'], ['lee', 'sales']);
    const cookie = await signInAs(t, 'maya');
    const chosen: string[] = [];
    for (let i = 0; i < 6; i++) {
      t.clock.now += 1000;
      online(t, ['sam', 'sales'], ['ada', 'sales'], ['lee', 'sales']);
      chosen.push(((await (await route(t, cookie)).json()) as { to: string }).to);
    }
    assert.deepEqual(chosen, ['a-ada', 'a-lee', 'a-sam', 'a-ada', 'a-lee', 'a-sam']);
  });

  test('a choice counts as a ring, so the next customer gets the next agent', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales'], ['ada', 'sales']);
    const first = ((await (await route(t, await signInAs(t, 'maya'))).json()) as { to: string }).to;
    const second = ((await (await route(t, await signInAs(t, 'omar'))).json()) as { to: string }).to;
    assert.deepEqual([first, second], ['a-ada', 'a-sam']);
    assert.equal(t.presence.online('sales', t.clock.now).find((a) => a.userId === 'ada')?.lastRung, t.clock.now);
  });

  test('the team address does not count as a ring', async () => {
    const t = createTestApp();
    await route(t, await signInAs(t, 'maya'));
    online(t, ['sam', 'sales'], ['ada', 'sales']);
    assert.equal(t.presence.online('sales', t.clock.now).every((a) => a.lastRung === 0), true);
  });

  test('signed out gets 401', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales']);
    const response = await route(t, undefined);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Sign in first.' });
    assert.equal(t.presence.online('sales', t.clock.now)[0]?.lastRung, 0, 'nobody was picked');
  });

  test('an agent gets 403, and does not move the queue', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales']);
    const response = await route(t, await signInAs(t, 'dana'));
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Only a customer places calls.' });
    assert.equal(t.presence.online('sales', t.clock.now)[0]?.lastRung, 0);
  });

  test('a cross-origin request gets 403 and does not move the queue', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales']);
    const response = await route(t, await signInAs(t, 'maya'), { department: 'sales' }, ORIGIN_EVIL);
    assert.equal(response.status, 403);
    assert.equal(t.presence.online('sales', t.clock.now)[0]?.lastRung, 0);
  });

  test('an unknown, missing or malformed department gets 400 and does not move the queue', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales']);
    const cookie = await signInAs(t, 'maya');
    for (const department of ['nope', '', 'SALES', 5, null, ['sales'], undefined]) {
      const response = await route(t, cookie, { department });
      assert.equal(response.status, 400, JSON.stringify(department));
      assert.deepEqual(await response.json(), { error: 'Choose one of the departments.' });
    }
    assert.equal((await route(t, cookie, 'not json')).status, 400);
    assert.equal((await t.app.route(request('/api/route', { cookie, body: '{"department":"sales"}', json: false, headers: { 'content-type': 'text/plain' } }))).status, 400);
    assert.equal(t.presence.online('sales', t.clock.now)[0]?.lastRung, 0);
  });

  test('is limited to twice the token limit per user in ten minutes', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'maya');
    for (let i = 0; i < 60; i++) assert.equal((await route(t, cookie)).status, 200, `request ${i + 1}`);
    const limited = await route(t, cookie);
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { error: 'Too many calls. Wait a few minutes and try again.' });
    assert.equal((await route(t, await signInAs(t, 'omar'))).status, 200, 'another user is not limited');
    t.clock.now += 600_000;
    assert.equal((await route(t, cookie)).status, 200, 'ten minutes later');
  });

  test('follows TOKEN_RATE_LIMIT', async () => {
    const t = createTestApp({ env: { TOKEN_RATE_LIMIT: '2' } });
    const cookie = await signInAs(t, 'maya');
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await route(t, cookie)).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 429]);
  });

  test('shows no number and no secret', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales']);
    const text = await everything(await route(t, await signInAs(t, 'maya')));
    assert.doesNotMatch(text, /\+\d{6,}|whsec|2125550/);
    assert.ok(!text.includes(API_KEY));
  });

  test('the identity it answers is the one the callback rings, and the callback does not pick again', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales'], ['ada', 'sales']);
    const { to } = (await (await route(t, await signInAs(t, 'maya'))).json()) as { to: string };
    assert.equal(to, 'a-ada');
    const answer = await (await ask(t, question({ to: { kind: 'user', identity: to } }))).json();
    assert.deepEqual(answer, { action: { action: 'connectToUser', identity: 'a-ada', record: false } });
    const next = (await (await route(t, await signInAs(t, 'omar'))).json()) as { to: string };
    assert.equal(next.to, 'a-sam', 'the callback did not move the queue a second time');
  });

  test('an agent who went offline after the route answer ends in the fallback phone at the callback', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales']);
    const { to } = (await (await route(t, await signInAs(t, 'maya'))).json()) as { to: string };
    assert.equal(to, 'a-sam');
    await t.app.heartbeat(request('/api/presence', { method: 'DELETE', cookie: await signInAs(t, 'sam') }));
    const answer = (await (await ask(t, question({ to: { kind: 'user', identity: to } }))).json()) as { action: { action: string; number?: string } };
    assert.equal(answer.action.action, 'connectToNumber');
    assert.equal(answer.action.number, SALES.fallbackPhone);
  });

  test('the team address the route answers with ends in the fallback phone at the callback', async () => {
    const t = createTestApp();
    const { to } = (await (await route(t, await signInAs(t, 'maya'))).json()) as { to: string };
    assert.equal(to, 'team-sales');
    assert.equal(((await (await ask(t, question({ to: { kind: 'user', identity: to } }))).json()) as { action: { action: string } }).action.action, 'connectToNumber');
  });

  test('an unknown agent identity gets the fallback phone and never a connectToUser', async () => {
    const t = createTestApp();
    online(t, ['sam', 'sales']);
    const answer = (await (await ask(t, question({ to: { kind: 'user', identity: 'a-zzz' } }))).json()) as { action: { action: string } };
    assert.equal(answer.action.action, 'connectToNumber');
  });
});

describe('presence', () => {
  const beat = (t: TestApp, cookie: string | undefined, method = 'POST', headers: Record<string, string> = {}) => t.app.heartbeat(request('/api/presence', { method, cookie, body: method === 'POST' ? {} : undefined, headers }));

  test('an agent goes online with a heartbeat', async () => {
    const t = createTestApp();
    const response = await beat(t, await signInAs(t, 'sam'));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { online: true });
    assert.deepEqual(t.presence.online('sales', t.clock.now).map((a) => a.userId), ['sam']);
  });

  test('an agent is listed under their own department, not another', async () => {
    const t = createTestApp();
    await beat(t, await signInAs(t, 'dana'));
    assert.equal(t.presence.online('sales', t.clock.now).length, 0);
    assert.equal(t.presence.online('support', t.clock.now).length, 1);
  });

  test('DELETE takes the agent offline', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'sam');
    await beat(t, cookie);
    const response = await beat(t, cookie, 'DELETE');
    assert.deepEqual(await response.json(), { online: false });
    assert.equal(t.presence.online('sales', t.clock.now).length, 0);
  });

  test('a customer gets 403', async () => {
    const t = createTestApp();
    const response = await beat(t, await signInAs(t, 'maya'));
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Only an agent can go online.' });
    assert.equal((await beat(t, await signInAs(t, 'omar'), 'DELETE')).status, 403);
  });

  test('signed out gets 401', async () => {
    const t = createTestApp();
    assert.equal((await beat(t, undefined)).status, 401);
  });

  test('a cross-origin heartbeat is refused', async () => {
    const t = createTestApp();
    assert.equal((await beat(t, await signInAs(t, 'sam'), 'POST', ORIGIN_EVIL)).status, 403);
    assert.equal(t.presence.online('sales', t.clock.now).length, 0);
  });

  test('a heartbeat stays online while it is repeated and lapses when it stops', async () => {
    const t = createTestApp();
    const cookie = await signInAs(t, 'sam');
    for (let i = 0; i < 4; i++) {
      await beat(t, cookie);
      t.clock.now += 20_000;
    }
    assert.equal(t.presence.online('sales', t.clock.now).length, 1);
    t.clock.now += 6000;
    assert.equal(t.presence.online('sales', t.clock.now).length, 0);
  });
});

describe('activity', () => {
  test('signed out gets 401 and a customer gets 403', async () => {
    const t = createTestApp();
    assert.equal((await t.app.activity(request('/api/activity'))).status, 401);
    const response = await t.app.activity(request('/api/activity', { cookie: await signInAs(t, 'maya') }));
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Only an agent can read the routing activity.' });
  });

  test('an agent reads the entries of their own department only', async () => {
    const t = createTestApp();
    const entry = { at: t.clock.now, direction: 'outbound' as const, outcome: 'agent' as const, detail: 'x' };
    t.activity.record({ ...entry, callId: 'call_s', department: 'sales' });
    t.activity.record({ ...entry, callId: 'call_p', department: 'support' });
    const sales = await (await t.app.activity(request('/api/activity', { cookie: await signInAs(t, 'sam') }))).json();
    assert.deepEqual(sales.entries.map((e: { callId: string }) => e.callId), ['call_s']);
    const support = await (await t.app.activity(request('/api/activity', { cookie: await signInAs(t, 'dana') }))).json();
    assert.deepEqual(support.entries.map((e: { callId: string }) => e.callId), ['call_p']);
    const billing = await (await t.app.activity(request('/api/activity', { cookie: await signInAs(t, 'theo') }))).json();
    assert.deepEqual(billing.entries, []);
  });

  test('a decision made by the callback shows up for the agent', async () => {
    const t = createTestApp();
    await ask(t);
    const body = await (await t.app.activity(request('/api/activity', { cookie: await signInAs(t, 'sam') }))).json();
    assert.equal(body.entries.length, 1);
    assert.equal(body.entries[0].outcome, 'fallback');
  });
});

describe('health and the cookie helper', () => {
  test('health reports the mode and nothing else', async () => {
    const t = createTestApp();
    assert.deepEqual(await t.app.health().json(), { ok: true, mode: 'mock' });
    assert.deepEqual(await createTestApp({ env: { VOICE_MODE: 'live' } }).app.health().json(), { ok: true, mode: 'live' });
  });

  test('cookieOf reads the session cookie from a response', async () => {
    const t = createTestApp();
    const response = await t.app.signIn(signInRequest({ userId: 'maya', passphrase: DEMO_PASSPHRASE }));
    assert.match(cookieOf(response), new RegExp(`^${SESSION_COOKIE}=[\\w-]+\\.[\\w-]+$`));
    assert.equal(cookieOf(new Response('')), '');
  });
});
