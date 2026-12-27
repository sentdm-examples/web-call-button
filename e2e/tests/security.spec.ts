import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { signPayload } from '../../src/signature';
import { AppApi, freshAddress } from '../support/api';
import { BASE_URL, DEPARTMENTS, PASSPHRASE } from '../support/env';
import { expect, test } from '../support/test';

// The headers every response carries, the API refusals (no session, wrong role, another origin), and the callback that must refuse anything Sent did not sign.
// None of these tests places a call or mints a token, apart from the three that ask for a token and are refused.
const EVIL = 'https://evil.example';
const QUESTION = { type: 'call.request', version: '1', callId: 'call_probe', number: DEPARTMENTS.sales.number, direction: 'outbound', from: { kind: 'user', identity: 'c-maya-sales' }, to: { kind: 'user', identity: 'team-sales' }, test: false };

test.describe('response headers', () => {
  const paths = ['/sign-in', '/healthz', '/api/session', '/no-such-page'];
  for (const path of paths) {
    test(`${path} carries the security headers and does not name the server software`, async ({ anon, problems }) => {
      problems.allow(/./);
      const { headers } = await anon.get(path);
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(headers['permissions-policy']).toBe('camera=(), microphone=(self), geolocation=()');
      expect(headers['x-powered-by']).toBeUndefined();
    });
  }

  test('the pages of a signed in user carry the same headers, and the microphone is allowed for this site only', async ({ as }) => {
    for (const [user, path] of [['maya', '/'], ['sam', '/agent']] as const) {
      const { request } = await as(user);
      const answer = await request.get(path);
      expect(answer.status()).toBe(200);
      const policy = answer.headers()['permissions-policy'] ?? '';
      expect(policy).toContain('microphone=(self)');
      expect(policy).toContain('camera=()');
      expect(policy).toContain('geolocation=()');
      expect(policy).not.toMatch(/microphone=\(\*\)|microphone=\*/);
      expect(answer.headers()['x-frame-options']).toBe('DENY');
    }
  });

  test('the browser agrees: the page may use the microphone and may not use the camera', async ({ as, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox has no document.permissionsPolicy to ask; the header test above pins the value, and Chrome and WebKit ask the browser');
    const { page } = await as('maya');
    await page.goto('/');
    const allowed = await page.evaluate(() => {
      const policy = (document as unknown as { permissionsPolicy?: { allowsFeature: (name: string) => boolean } }).permissionsPolicy ?? (document as unknown as { featurePolicy?: { allowsFeature: (name: string) => boolean } }).featurePolicy;
      return policy ? { microphone: policy.allowsFeature('microphone'), camera: policy.allowsFeature('camera'), geolocation: policy.allowsFeature('geolocation') } : null;
    });
    expect(allowed).toEqual({ microphone: true, camera: false, geolocation: false });
  });

  test('the API never lets a browser or a proxy keep an answer', async ({ as, anon }) => {
    const { request } = await as('sam');
    for (const path of ['/api/session', '/api/departments', '/api/activity']) expect((await request.get(path)).headers()['cache-control'], path).toBe('no-store');
    expect((await anon.get('/api/departments')).headers['cache-control']).toBe('no-store');
  });

  test('the page cannot be put in a frame: the browser refuses to display it', async ({ as, problems }) => {
    // The refusal is what this test looks for, so the console error and the blocked request that come with it are expected.
    problems.allow(/Refused to display|denied by .X-Frame-Options|ERR_BLOCKED_BY_RESPONSE|SEC_ERROR_UNKNOWN/);
    const { page } = await as('maya');
    await page.goto('/');
    const refusal = page.waitForEvent('console', { predicate: (message) => /Refused to display .* in a frame because it set 'X-Frame-Options' to 'deny'|in a frame is denied by .X-Frame-Options. directive set to .deny./i.test(message.text()), timeout: 10_000 });
    await page.evaluate((src) => {
      const frame = document.createElement('iframe');
      frame.src = src;
      document.body.append(frame);
    }, `${BASE_URL}/sign-in`);
    await refusal;
  });
});

test.describe('who may call the API', () => {
  test('somebody who is not signed in is refused by every route that needs a session', async ({ anon }) => {
    for (const [method, path] of [['GET', '/api/departments'], ['GET', '/api/activity'], ['POST', '/api/voice-token'], ['POST', '/api/route'], ['POST', '/api/presence'], ['DELETE', '/api/presence']] as const) {
      const answer = await anon.send(method, path, method === 'GET' ? undefined : {});
      expect(answer.status, `${method} ${path}`).toBe(401);
      expect(answer.body).toEqual({ error: 'Sign in first.' });
    }
  });

  test('POST /api/route is for customers only: an agent is refused with 403, and nobody with 401', async ({ as, anon }) => {
    for (const user of ['sam', 'dana', 'theo'] as const) {
      const { request } = await as(user);
      const answer = await request.post('/api/route', { data: { department: DEPARTMENTS.sales.id } });
      expect(answer.status(), user).toBe(403);
      expect(await answer.json()).toEqual({ error: 'Only a customer places calls.' });
    }
    const nobody = await anon.post('/api/route', { department: 'sales' });
    expect(nobody.status).toBe(401);
    expect(nobody.body).toEqual({ error: 'Sign in first.' });
  });

  test('POST /api/route needs a department the app knows, and answers the team address when nobody is up, with nothing stored', async ({ as }) => {
    const { request } = await as('omar');
    for (const department of ['nope', 'sales; drop', 7, null]) {
      const answer = await request.post('/api/route', { data: { department } });
      expect(answer.status(), JSON.stringify(department)).toBe(400);
      expect(await answer.json()).toEqual({ error: 'Choose one of the departments.' });
    }
    expect((await request.post('/api/route', { data: {} })).status()).toBe(400);
    const form = await request.post('/api/route', { form: { department: 'sales' } });
    expect(form.status(), 'the route reads JSON only').toBe(400);
    for (const id of ['sales', 'support', 'billing'] as const) {
      const answer = await request.post('/api/route', { data: { department: id } });
      expect(answer.status()).toBe(200);
      expect(answer.headers()['cache-control']).toBe('no-store');
      expect(await answer.json(), 'the chooser names the team address and not a person when nobody is up').toEqual({ to: `team-${id}`, agent: false });
    }
  });

  test('the session route says nobody is signed in, and signing out when nobody is signed in is harmless', async ({ anon }) => {
    expect((await anon.get('/api/session')).body).toEqual({ user: null });
    expect((await anon.delete('/api/session')).status).toBe(200);
  });

  test('the voice token route answers 401 with no token in the body for nobody', async ({ anon }) => {
    const answer = await anon.post('/api/voice-token', { department: 'sales' });
    expect(answer.status).toBe(401);
    expect(answer.text).not.toMatch(/vt_|token/i);
  });

  test('a customer cannot go online or read the routing activity', async ({ as }) => {
    const { request } = await as('omar');
    const presence = await request.post('/api/presence', { data: {} });
    expect(presence.status()).toBe(403);
    expect(await presence.json()).toEqual({ error: 'Only an agent can go online.' });
    const activity = await request.get('/api/activity');
    expect(activity.status()).toBe(403);
    expect(await activity.json()).toEqual({ error: 'Only an agent can read the routing activity.' });
  });

  test('a voice token needs a department the app knows, and asks nothing of Sent for a bad one', async ({ as }) => {
    const { request } = await as('omar');
    for (const department of ['nope', 'sales; drop', 7]) {
      const answer = await request.post('/api/voice-token', { data: { department } });
      expect(answer.status(), JSON.stringify(department)).toBe(400);
      expect(await answer.json()).toEqual({ error: 'Choose one of the departments.' });
    }
  });

  test('the sign in reads JSON only: a form post with the right passphrase does not sign in', async ({ playwright, problems }) => {
    problems.allow(/./);
    const api = await AppApi.anonymous(playwright, { 'x-forwarded-for': freshAddress() });
    const answer = await api.request.post('/api/session', { form: { userId: 'maya', passphrase: PASSPHRASE } });
    expect(answer.status()).toBe(401);
    expect(answer.headers()['set-cookie']).toBeUndefined();
    await api.dispose();
  });

  test('guessing at one user from a new forwarded address each time is stopped after thirty attempts', async ({ playwright, problems }) => {
    problems.allow(/./);
    const user = `ghost${randomBytes(3).toString('hex')}`;
    const statuses: number[] = [];
    for (let n = 0; n < 32; n++) {
      const api = await AppApi.anonymous(playwright, { 'x-forwarded-for': freshAddress() });
      statuses.push((await api.post('/api/session', { userId: user, passphrase: 'wrong-passphrase' })).status);
      await api.dispose();
    }
    expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true);
    expect(statuses.slice(30)).toEqual([429, 429]);
  });

  test('a cookie that is not valid percent encoding is no session, on the API and on the pages, and never an error', async ({ playwright, problems }) => {
    problems.allow(/./);
    const api = await AppApi.anonymous(playwright, { cookie: 'wcb_session=%E0%A4%A' });
    expect((await api.get('/api/session')).body).toEqual({ user: null });
    expect((await api.get('/api/departments')).status).toBe(401);
    for (const path of ['/', '/agent', '/sign-in']) expect((await api.get(path)).status, path).toBeLessThan(500);
    await api.dispose();
  });
});

test.describe('a request from another site', () => {
  test('a sign in with the right passphrase from another origin is refused and sets no cookie', async ({ playwright }) => {
    const api = await AppApi.anonymous(playwright, { 'x-forwarded-for': freshAddress() });
    const answer = await api.post('/api/session', { userId: 'maya', passphrase: PASSPHRASE }, { Origin: EVIL });
    expect(answer.status).toBe(403);
    expect(answer.body).toEqual({ error: 'This request did not come from this site.' });
    expect(answer.headers['set-cookie']).toBeUndefined();
    const same = await api.post('/api/session', { userId: 'maya', passphrase: PASSPHRASE }, { Origin: BASE_URL });
    expect(same.status, 'the same request from this origin is accepted').toBe(200);
    await api.dispose();
  });

  test('a sign out, a voice token and a heartbeat from another origin are refused, and the session stays', async ({ as }) => {
    const { request } = await as('sam');
    const headers = { Origin: EVIL };
    const attempts = [
      await request.delete('/api/session', { headers }),
      await request.post('/api/voice-token', { headers, data: {} }),
      await request.post('/api/presence', { headers, data: {} }),
      await request.delete('/api/presence', { headers }),
    ];
    expect(attempts.map((answer) => answer.status())).toEqual([403, 403, 403, 403]);
    // The route is checked on its own with a customer, because an agent would be refused for the role first.
    const me = (await (await request.get('/api/session')).json()) as { user: { id: string } | null };
    expect(me.user?.id, 'the session is still there').toBe('sam');
    const online = (await (await request.get('/api/departments')).json()) as { departments: { id: string; online: number }[] };
    expect(online.departments.find((entry) => entry.id === 'sales')?.online, 'the refused heartbeat did not put the agent online').toBe(0);
  });

  test('POST /api/route from another origin is refused, before the role and before anybody is chosen', async ({ as }) => {
    const { request } = await as('maya');
    for (const origin of [EVIL, `${BASE_URL}.evil.example`, 'null']) {
      const answer = await request.post('/api/route', { headers: { Origin: origin }, data: { department: 'sales' } });
      expect(answer.status(), origin).toBe(403);
      expect(await answer.json()).toEqual({ error: 'This request did not come from this site.' });
    }
    const same = await request.post('/api/route', { headers: { Origin: BASE_URL }, data: { department: 'sales' } });
    expect(same.status(), 'the same request from this origin is accepted').toBe(200);
    const agent = await as('sam');
    expect((await agent.request.post('/api/route', { headers: { Origin: EVIL }, data: { department: 'sales' } })).status(), 'an agent from another origin gets 403 too').toBe(403);
  });

  test('an origin that only looks like this one is refused', async ({ as }) => {
    const { request } = await as('maya');
    for (const origin of [`${BASE_URL}.evil.example`, 'http://127.0.0.1:1', 'null', 'not a url']) {
      const answer = await request.post('/api/voice-token', { headers: { Origin: origin }, data: { department: 'sales' } });
      expect(answer.status(), origin).toBe(403);
    }
  });

  test('a page of another origin cannot read the answers: the API sends no CORS headers', async ({ as }) => {
    const { request } = await as('maya');
    const answer = await request.get('/api/session', { headers: { Origin: EVIL } });
    expect(answer.headers()['access-control-allow-origin']).toBeUndefined();
    const preflight = await request.fetch('/api/voice-token', { method: 'OPTIONS', headers: { Origin: EVIL, 'Access-Control-Request-Method': 'POST' } });
    expect(preflight.headers()['access-control-allow-origin']).toBeUndefined();
  });
});

test.describe('the callback of the voice numbers', () => {
  const secret = () => `${'whsec'}_${randomBytes(24).toString('base64')}`;

  async function post(playwright: Parameters<typeof AppApi.anonymous>[0], body: string, headers: Record<string, string> = {}) {
    const api = await AppApi.anonymous(playwright);
    const answer = await api.request.post('/voice/callback', { data: body, headers: { 'Content-Type': 'application/json', ...headers }, failOnStatusCode: false });
    const result = { status: answer.status(), body: await answer.text() };
    await api.dispose();
    return result;
  }

  async function signed(playwright: Parameters<typeof AppApi.anonymous>[0], question: object, key: string, at = Math.floor(Date.now() / 1000)) {
    const raw = JSON.stringify(question);
    return post(playwright, raw, { 'X-Webhook-ID': 'cfg_probe', 'X-Webhook-Timestamp': String(at), 'X-Webhook-Signature': signPayload(raw, 'cfg_probe', String(at), key) });
  }

  test('a question with no signature is refused with 401', async ({ playwright }) => {
    const answer = await post(playwright, JSON.stringify(QUESTION));
    expect(answer.status).toBe(401);
    expect(JSON.parse(answer.body)).toEqual({ error: 'Invalid signature' });
  });

  test('a question signed with a secret that is not the number\'s is refused, and so is a question for a number nobody serves', async ({ playwright }) => {
    const wrong = await signed(playwright, QUESTION, secret());
    const unknown = await signed(playwright, { ...QUESTION, number: '+12125550199' }, secret());
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body, 'a probe cannot tell a served number from an unserved one').toBe(wrong.body);
  });

  test('a signature that is five minutes old is refused even when it is well formed', async ({ playwright }) => {
    const old = await signed(playwright, QUESTION, secret(), Math.floor(Date.now() / 1000) - 3600);
    expect(old.status).toBe(401);
  });

  test('a body that is not a call question is refused with 400 before any signature is read', async ({ playwright }) => {
    expect((await post(playwright, 'not json')).status).toBe(400);
    expect((await post(playwright, JSON.stringify({ hello: 'world' }))).status).toBe(400);
    expect((await post(playwright, JSON.stringify([1, 2]))).status).toBe(400);
  });

  test('a body over 64 kilobytes is refused with 413', async ({ playwright }) => {
    const answer = await post(playwright, JSON.stringify({ ...QUESTION, filler: 'x'.repeat(70 * 1024) }));
    expect(answer.status).toBe(413);
  });

  test('the callback is POST only', async ({ anon }) => {
    expect((await anon.send('GET', '/voice/callback')).status).toBe(405);
    expect((await anon.delete('/voice/callback')).status).toBe(405);
  });
});

const FORGED = [
  ['sam', '/api/presence'],
  ['maya', '/api/route'],
  ['maya', '/api/voice-token'],
  ['maya', '/api/session'],
].flatMap(([user, path]) => ['text/plain', 'application/x-www-form-urlencoded'].map((enc) => ({ user: user as 'sam' | 'maya', path: path as string, enc })));

test.describe('a form on another site, in a real browser', () => {
  let other: Server;
  let otherUrl = '';
  test.beforeAll(async () => {
    // The pages are fixed: the request only picks one of them by number, and nothing of the request is written into a page.
    const pages = FORGED.map(({ path, enc }) => `<form id="f" method="POST" action="${BASE_URL}${path}" enctype="${enc}"><input name="a" value="b"></form><script>document.getElementById('f').submit()</script>`);
    other = createServer((request, response) => {
      const page = pages[Number((request.url ?? '').split('/')[1])];
      response.writeHead(page ? 200 : 404, { 'content-type': 'text/html' });
      // The browser sends the cookie of the app with this post, because another port of the same host is the same site. Only the Origin header tells them apart.
      response.end(page ?? '');
    });
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const address = other.address();
    otherUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });
  test.afterAll(() => void other.close());

  FORGED.forEach(({ user, path, enc }, index) => {
    test(`a ${enc} form post to ${path} from another site answers 403 and changes nothing`, async ({ as, problems }) => {
      problems.allow(/HTTP 403/);
      const { context, page } = await as(user);
      const answered = page.waitForResponse((response) => response.url() === `${BASE_URL}${path}`);
      await page.goto(`${otherUrl}/${index}`);
      expect((await answered).status()).toBe(403);
      const me = await context.request.get('/api/session');
      expect((await me.json()).user.id, 'still signed in').toBe(user);
      if (user === 'maya') {
        const departments = await context.request.get('/api/departments');
        expect(((await departments.json()) as { departments: { online: number }[] }).departments.every((d) => d.online === 0)).toBe(true);
      }
    });
  });
});
