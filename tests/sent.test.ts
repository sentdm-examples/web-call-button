import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { startMockSent, type MockSent } from '../scripts/mock-sent';
import { createTokenMinter, MintError } from '../src/sent';
import { API_KEY, SALES, SECRETS } from './helpers';

let mock: MockSent;
before(async () => {
  mock = await startMockSent({ callbackUrl: 'http://127.0.0.1:9/never', apiKey: API_KEY, numbers: Object.entries(SECRETS).map(([number, callbackSecret]) => ({ number, callbackSecret })) });
});
after(() => mock.close());

const minterFor = (over: Partial<Parameters<typeof createTokenMinter>[0]> = {}) => createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: mock.url, ...over });

interface Captured {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

// A server that records what the SDK sends and answers with a canned reply.
async function capture(reply: (n: number) => { status: number; body: unknown }): Promise<{ url: string; seen: Captured[]; close: () => Promise<void> }> {
  const seen: Captured[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown> });
      const { status, body } = reply(seen.length);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { url: `http://127.0.0.1:${port}`, seen, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) };
}

const envelope = (data: unknown) => ({ success: true, data, error: null, meta: { request_id: 'req_test', timestamp: '2026-12-22T10:00:00Z', version: 'v3' } });
const problem = (status: number, code: string, message: string) => ({ success: false, status, data: null, error: { code, message }, meta: { request_id: 'req_test', timestamp: '2026-12-22T10:00:00Z', version: 'v3' } });
const okToken = envelope({ token: 'fake-token-from-sent', identity: 'c-maya-sales', number: SALES.number, expires_at: '2026-12-22T10:05:00Z' });

describe('against the mock of Sent', () => {
  test('mints a token for an identity and a voice number', async () => {
    const minted = await minterFor().mint({ identity: 'c-maya-sales', number: SALES.number, ttlSeconds: 300 });
    assert.match(minted.token, /^[A-Za-z0-9_-]{16,}$/);
    assert.equal(minted.identity, 'c-maya-sales');
    assert.equal(minted.number, SALES.number);
    assert.ok(Date.parse(minted.expiresAt) > Date.now() + 250_000 && Date.parse(minted.expiresAt) <= Date.now() + 301_000);
    assert.equal(mock.state().tokens >= 1, true);
  });

  test('every token is different, and the time to live decides the expiry', async () => {
    const minter = minterFor();
    const a = await minter.mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 60 });
    const b = await minter.mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 3600 });
    assert.notEqual(a.token, b.token);
    assert.ok(Date.parse(b.expiresAt) - Date.parse(a.expiresAt) > 3_000_000);
  });

  test('the mock refuses a wrong API key with 401 and the code AUTH_001', async () => {
    await assert.rejects(minterFor({ apiKey: 'some-other-key' }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 }), (err: unknown) => err instanceof MintError && err.status === 401 && err.code === 'AUTH_001');
  });

  test('an identity with characters Sent does not allow is VALIDATION_011', async () => {
    for (const identity of ['', 'has space', 'semi;colon', 'a'.repeat(201), 'ünï']) {
      await assert.rejects(minterFor().mint({ identity, number: SALES.number, ttlSeconds: 300 }), (err: unknown) => err instanceof MintError && err.status === 400 && err.code === 'VALIDATION_011', JSON.stringify(identity));
    }
  });

  test('a time to live outside 1 to 3600 is VALIDATION_001', async () => {
    for (const ttlSeconds of [0, 3601, -5, 1.5]) {
      await assert.rejects(minterFor().mint({ identity: 'a-sam', number: SALES.number, ttlSeconds }), (err: unknown) => err instanceof MintError && err.status === 400 && err.code === 'VALIDATION_001', String(ttlSeconds));
    }
  });

  test('a number that is not one of the voice numbers is BUSINESS_024', async () => {
    await assert.rejects(minterFor().mint({ identity: 'a-sam', number: '+12125550199', ttlSeconds: 300 }), (err: unknown) => err instanceof MintError && err.status === 400 && err.code === 'BUSINESS_024' && /voice-enabled/.test(err.message));
  });

  test('a mint error carries the message of Sent, the status and the code', async () => {
    try {
      await minterFor().mint({ identity: 'bad id', number: SALES.number, ttlSeconds: 300 });
      assert.fail('expected a MintError');
    } catch (err) {
      assert.ok(err instanceof MintError);
      assert.equal(err.name, 'MintError');
      assert.match(err.message, /identity/);
    }
  });

  test('a server that cannot be reached is a MintError with no status and no code', async () => {
    const dead = await capture(() => ({ status: 200, body: {} }));
    await dead.close();
    await assert.rejects(createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: dead.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 }), (err: unknown) => err instanceof MintError && err.status === undefined && err.code === undefined && err.message === 'Connection error.');
  });
});

describe('what the SDK sends', () => {
  test('posts to /v3/voice/tokens with the key, the identity, the number and the ttl', async () => {
    const server = await capture(() => ({ status: 200, body: okToken }));
    try {
      await createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: server.url }).mint({ identity: 'c-maya-sales', number: SALES.number, ttlSeconds: 300 });
      const [seen] = server.seen;
      assert.equal(seen?.method, 'POST');
      assert.equal(seen?.url, '/v3/voice/tokens');
      assert.equal(seen?.headers['x-api-key'], API_KEY);
      assert.deepEqual(seen?.body, { identity: 'c-maya-sales', number: SALES.number, ttl: 300 });
      assert.equal(seen?.headers['x-profile-id'], undefined, 'no profile header when none is configured');
    } finally {
      await server.close();
    }
  });

  test('sends x-profile-id when a profile is configured, and not in the body', async () => {
    const server = await capture(() => ({ status: 200, body: okToken }));
    try {
      await createTokenMinter({ apiKey: API_KEY, profileId: 'profile-one', sandbox: false, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 });
      assert.equal(server.seen[0]?.headers['x-profile-id'], 'profile-one');
      assert.equal('x-profile-id' in (server.seen[0]?.body ?? {}), false);
    } finally {
      await server.close();
    }
  });

  test('passes sandbox: true through when the sandbox is on, and leaves it out otherwise', async () => {
    const server = await capture(() => ({ status: 200, body: okToken }));
    try {
      await createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: true, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 });
      await createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 });
      assert.equal(server.seen[0]?.body.sandbox, true);
      assert.equal('sandbox' in (server.seen[1]?.body ?? {}), false);
    } finally {
      await server.close();
    }
  });

  test('profile and sandbox can be combined', async () => {
    const server = await capture(() => ({ status: 200, body: okToken }));
    try {
      await createTokenMinter({ apiKey: API_KEY, profileId: 'profile-two', sandbox: true, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 90 });
      assert.deepEqual(server.seen[0]?.body, { identity: 'a-sam', number: SALES.number, ttl: 90, sandbox: true });
      assert.equal(server.seen[0]?.headers['x-profile-id'], 'profile-two');
    } finally {
      await server.close();
    }
  });
});

describe('what Sent answers', () => {
  test('a response without a token is a MintError', async () => {
    const server = await capture(() => ({ status: 200, body: envelope({ identity: 'a-sam' }) }));
    try {
      await assert.rejects(createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 }), (err: unknown) => err instanceof MintError && err.message === 'Sent answered without a voice token.' && err.status === undefined);
    } finally {
      await server.close();
    }
  });

  test('a response with only a token falls back to the identity and number asked for', async () => {
    const server = await capture(() => ({ status: 200, body: envelope({ token: 'fake-token-only' }) }));
    try {
      const minted = await createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 });
      assert.deepEqual(minted, { token: 'fake-token-only', identity: 'a-sam', number: SALES.number, expiresAt: '' });
    } finally {
      await server.close();
    }
  });

  test('a 429 from Sent keeps its status and code', async () => {
    const server = await capture(() => ({ status: 429, body: problem(429, 'RATE_001', 'Slow down.') }));
    try {
      await assert.rejects(createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 }), (err: unknown) => err instanceof MintError && err.status === 429 && err.code === 'RATE_001' && err.message === 'Slow down.');
    } finally {
      await server.close();
    }
  });

  test('a 500 is retried once, then reported with its status', async () => {
    const server = await capture(() => ({ status: 500, body: problem(500, 'SERVER_001', 'Broken.') }));
    try {
      await assert.rejects(createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 }), (err: unknown) => err instanceof MintError && err.status === 500 && err.code === 'SERVER_001');
      assert.equal(server.seen.length, 2, 'maxRetries is 1');
    } finally {
      await server.close();
    }
  });

  test('a failure that then succeeds on the retry gives a token', async () => {
    const server = await capture((n) => (n === 1 ? { status: 503, body: problem(503, 'SERVER_002', 'Try again.') } : { status: 200, body: okToken }));
    try {
      const minted = await createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 });
      assert.equal(minted.token, 'fake-token-from-sent');
    } finally {
      await server.close();
    }
  });

  test('an error body that is not the Sent envelope still gives a MintError with the status', async () => {
    const server = await capture(() => ({ status: 400, body: { oops: true } }));
    try {
      await assert.rejects(createTokenMinter({ apiKey: API_KEY, profileId: null, sandbox: false, baseURL: server.url }).mint({ identity: 'a-sam', number: SALES.number, ttlSeconds: 300 }), (err: unknown) => err instanceof MintError && err.status === 400 && err.code === undefined);
    } finally {
      await server.close();
    }
  });
});

describe('MintError', () => {
  test('holds status and code, both optional', () => {
    const full = new MintError('m', 429, 'RATE_001');
    assert.deepEqual([full.message, full.status, full.code, full.name], ['m', 429, 'RATE_001', 'MintError']);
    const bare = new MintError('m');
    assert.deepEqual([bare.status, bare.code], [undefined, undefined]);
    assert.ok(bare instanceof Error);
  });
});
