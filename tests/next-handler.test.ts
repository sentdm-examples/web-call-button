import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { API_ROUTES, apiRoute, callbackRoute, handle } from '../src/next-handler';
import { getApp, getRuntime } from '../src/runtime';
import { testEnv } from './helpers';

// Each test file runs in its own process, so the runtime built here is not shared with the other files.
const saved = { ...process.env };
const set = (env: NodeJS.ProcessEnv) => {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, env);
};
const reset = () => {
  (globalThis as { __webCallButton?: unknown }).__webCallButton = undefined;
};

before(() => set({ PATH: saved.PATH }));
after(() => {
  set(saved);
  reset();
});

describe('route handlers', () => {
  test('a missing setting answers 500 with the sentence that names it, never cached', async () => {
    reset();
    const response = await handle((app) => (req) => app.me(req))(new Request('http://localhost/api/session'));
    assert.equal(response.status, 500);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(((await response.json()) as { error: string }).error, /^SESSION_SECRET needs at least 32 characters/);
  });

  test('a failure that is not a configuration error answers a plain 500 without details', async () => {
    reset();
    set(testEnv());
    const original = console.error;
    const logged: unknown[][] = [];
    console.error = (...args: unknown[]) => void logged.push(args);
    try {
      const response = await handle(() => () => {
        throw new Error('secret detail from inside');
      })(new Request('http://localhost/x'));
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: 'Something went wrong.' });
      assert.equal(logged.length, 1);
    } finally {
      console.error = original;
    }
  });

  test('a handler of the app is run with the request', async () => {
    reset();
    set(testEnv());
    const response = await handle((app) => () => app.health())(new Request('http://localhost/healthz'));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, mode: 'mock' });
  });

  test('an async handler is awaited', async () => {
    reset();
    set(testEnv());
    const response = await handle(() => async () => Response.json({ late: true }))(new Request('http://localhost/x'));
    assert.deepEqual(await response.json(), { late: true });
  });
});

describe('the runtime', () => {
  test('is built once per process and shared', () => {
    reset();
    set(testEnv());
    assert.equal(getRuntime(), getRuntime());
    assert.equal(getApp(), getRuntime().app);
  });

  test('is built from the environment: the config has the departments', () => {
    reset();
    set(testEnv({ BUSINESS_NAME: 'Harbor Plumbing' }));
    assert.equal(getRuntime().config.businessName, 'Harbor Plumbing');
    assert.equal(getRuntime().config.departments.length, 3);
  });

  test('a bad environment throws on first use and nothing is kept', () => {
    reset();
    set({ PATH: saved.PATH });
    assert.throws(() => getRuntime(), /SESSION_SECRET/);
    set(testEnv());
    assert.doesNotThrow(() => getRuntime());
  });

  test('a mock mode app talks to SENT_BASE_URL for tokens', async () => {
    reset();
    set(testEnv({ SENT_BASE_URL: 'http://127.0.0.1:1' }));
    const { app } = getRuntime();
    const signIn = await app.signIn(new Request('http://localhost:3000/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'maya', passphrase: 'demo-passphrase' }) }));
    const cookie = (signIn.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const response = await app.voiceToken(new Request('http://localhost:3000/api/voice-token', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ department: 'sales' }) }));
    assert.equal(response.status, 502, 'port 1 refuses the connection, so Sent could not be reached');
    assert.deepEqual(await response.json(), { error: 'Sent did not give out a voice token.' });
  });
});

describe('the catch all route of a host app', () => {
  test('it serves the same routes as the route files of the demo, by the first segment after /api/', () => {
    assert.deepEqual([...API_ROUTES].sort(), ['activity', 'departments', 'presence', 'route', 'session', 'voice-token']);
  });

  test('an unknown name, or a verb a route does not offer, answers 404 and never reaches the app', async () => {
    reset();
    const { GET, POST, DELETE } = apiRoute();
    for (const [verb, path] of [[GET, 'nothing'], [POST, 'activity'], [DELETE, 'voice-token'], [GET, 'constructor'], [POST, '__proto__'], [GET, '']] as const) {
      const response = await verb(new Request(`http://localhost/api/${path}`));
      assert.equal(response.status, 404, `${path}`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  });

  test('a known route reaches the app: a missing setting answers 500 with the sentence that names it', async () => {
    reset();
    set({ PATH: saved.PATH });
    const response = await apiRoute().POST(new Request('http://localhost/api/voice-token', { method: 'POST' }));
    assert.equal(response.status, 500);
    assert.match(((await response.json()) as { error: string }).error, /^SESSION_SECRET needs at least 32 characters/);
    const callback = await callbackRoute().POST(new Request('http://localhost/voice/callback', { method: 'POST', body: '{}' }));
    assert.equal(callback.status, 500);
  });
});
