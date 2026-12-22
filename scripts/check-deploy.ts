import AxeBuilder from '@axe-core/playwright';
import { type Browser, type BrowserContext, chromium, type Page } from '@playwright/test';
import { signPayload } from '../src/signature';

// Drives a deployed copy of the app, for example the Vercel or Render address, and checks what only a real deployment shows: that who is
// online is shared by requests that may run on different instances, that the callback refuses a question that is not signed, and that the
// pages load without errors and pass an accessibility scan. It places no call and needs no Sent account: the Sent key of the deployment
// can be a placeholder, and the token route is then expected to answer that Sent did not give out a token.
//
//   CHECK_ADDRESS=https://your-address CHECK_PASSPHRASE=... CALLBACK_SECRET_SALES=... SALES_NUMBER=+1... npx tsx scripts/check-deploy.ts
//
// The deployment needs a customer `maya` and an agent `sam` of the department `sales`, who share the passphrase, and the department `sales`.

const env = (name: string): string => {
  const value = (process.env[name] ?? '').trim();
  if (value === '') {
    console.error(`${name} is not set. See the comment at the top of scripts/check-deploy.ts.`);
    process.exit(2);
  }
  return value;
};

const base = env('CHECK_ADDRESS').replace(/\/+$/, '');
const passphrase = env('CHECK_PASSPHRASE');
const callbackSecret = env('CALLBACK_SECRET_SALES');
const salesNumber = env('SALES_NUMBER');

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

const json = { 'content-type': 'application/json' };

async function signIn(browser: Browser, id: string): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  const response = await context.request.post('/api/session', { data: { userId: id, passphrase }, headers: json });
  check(`${id} signs in`, response.status() === 200, `status ${response.status()}`);
  return { context, page, errors };
}

async function axe(page: Page, what: string) {
  for (const [width, height] of [[1280, 800], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => document.title.trim() !== '');
    await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'));
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
    check(`axe finds nothing on ${what} at ${width} pixels`, results.violations.length === 0, results.violations.map((v) => v.id).join(', '));
  }
}

// What Sent sends: a signed question about a call, here from a customer of sales who dials the agent.
function signed(body: object, secret: string, id = 'cfg_check'): { body: string; headers: Record<string, string> } {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  return { body: raw, headers: { ...json, 'x-webhook-id': id, 'x-webhook-timestamp': timestamp, 'x-webhook-signature': signPayload(raw, id, timestamp, secret) } };
}

const question = (to: string) => ({
  version: '1',
  type: 'call.request',
  callId: `call_check_${Date.now()}`,
  number: salesNumber,
  direction: 'outbound',
  from: { kind: 'user', identity: 'c-maya-sales' },
  to: { kind: 'user', identity: to },
});

const browser = await chromium.launch();
try {
  const health = await fetch(`${base}/healthz`);
  check('the health check answers 200', health.status === 200);

  const anonymous = await browser.newContext({ baseURL: base });
  const signInPage = await anonymous.newPage();
  const signInErrors: string[] = [];
  signInPage.on('console', (message) => message.type() === 'error' && signInErrors.push(message.text()));
  await signInPage.goto('/sign-in');
  await signInPage.getByLabel('User', { exact: true }).waitFor();
  check('the sign in page loads without console errors', signInErrors.length === 0, signInErrors.join(' | '));
  await axe(signInPage, 'the sign in page');
  await anonymous.close();

  // The deployment is asked as a stranger would ask.
  const bare = await fetch(`${base}/voice/callback`, { method: 'POST', headers: json, body: JSON.stringify(question('team-sales')) });
  check('a callback question with no signature gets 401', bare.status === 401, `status ${bare.status}`);
  const forged = signed(question('team-sales'), Buffer.from('another secret').toString('base64'));
  const forgedAnswer = await fetch(`${base}/voice/callback`, { method: 'POST', headers: forged.headers, body: forged.body });
  check('a callback question signed with another secret gets 401', forgedAnswer.status === 401, `status ${forgedAnswer.status}`);
  check('the protected API answers 401 without a session', (await fetch(`${base}/api/departments`)).status === 401);

  const agent = await signIn(browser, 'sam');
  const customer = await signIn(browser, 'maya');

  const before = await customer.context.request.post('/api/route', { data: { department: 'sales' }, headers: json });
  check('with nobody online the route answer is the team address', (await before.json()).to === 'team-sales');

  const beat = await agent.context.request.post('/api/presence', { data: {}, headers: json });
  check('the agent goes online', beat.status() === 200 && (await beat.json()).online === true);

  // Requests in a row, and at the same time, so that they reach more than one instance when the host runs more than one.
  const answers = await Promise.all(Array.from({ length: 12 }, () => customer.context.request.get('/api/departments')));
  const online = await Promise.all(answers.map(async (answer) => ((await answer.json()).departments as { id: string; online: number }[]).find((d) => d.id === 'sales')?.online));
  check('every one of 12 requests sees the agent online', online.every((count) => count === 1), online.join(','));

  const route = await customer.context.request.post('/api/route', { data: { department: 'sales' }, headers: json });
  const routed = await route.json();
  check('the customer is told to dial the agent', routed.to === 'a-sam' && routed.agent === true, route.status().toString());

  const times: number[] = [];
  let rings = 0;
  for (let i = 0; i < 8; i++) {
    const request = signed(question('a-sam'), callbackSecret, `cfg_check_${i}`);
    const started = Date.now();
    const answer = await fetch(`${base}/voice/callback`, { method: 'POST', headers: request.headers, body: request.body });
    times.push(Date.now() - started);
    const body = (await answer.json()) as { action?: { action?: string; identity?: string } };
    if (answer.status === 200 && body.action?.action === 'connectToUser' && body.action.identity === 'a-sam') rings++;
  }
  check('the signed callback rings the agent who is online, 8 of 8', rings === 8, `${rings} of 8`);
  const sorted = [...times].sort((a, b) => a - b);
  console.log(`info the callback answered in a median of ${sorted[Math.floor(sorted.length / 2)]} ms and at most ${sorted.at(-1)} ms, measured from this machine, with the first request counted`);
  const log = await agent.context.request.get('/api/activity');
  const entries = ((await log.json()).entries ?? []) as { outcome: string }[];
  check('the routing list shows the answers, shared by every request', entries.filter((entry) => entry.outcome === 'agent').length >= 8, `${entries.length} entries`);

  // The pages of the signed in users.
  await customer.page.goto('/');
  await customer.page.getByRole('radio', { name: /^Sales/ }).waitFor();
  check('the customer page shows Sales with an agent online', (await customer.page.getByText('Agent online').count()) >= 1);
  await axe(customer.page, 'the customer page');
  check('the customer page has no console errors', customer.errors.length === 0, customer.errors.join(' | '));

  await agent.page.goto('/agent');
  await agent.page.getByTestId('desk-state').waitFor();
  await axe(agent.page, 'the agent desk');
  check('the agent desk has no console errors', agent.errors.length === 0, agent.errors.join(' | '));

  const token = await customer.context.request.post('/api/voice-token', { data: { department: 'sales' }, headers: json });
  console.log(`info the token route answered ${token.status()} with a placeholder Sent key: ${JSON.stringify(await token.json().catch(() => ({})))}`);

  const off = await agent.context.request.delete('/api/presence');
  check('the agent goes offline', off.status() === 200 && (await off.json()).online === false);
  const after = await customer.context.request.post('/api/route', { data: { department: 'sales' }, headers: json });
  check('then the route answer is the team address again', (await after.json()).to === 'team-sales');
  const offAnswer = signed(question('a-sam'), callbackSecret, 'cfg_check_off');
  const fallback = await fetch(`${base}/voice/callback`, { method: 'POST', headers: offAnswer.headers, body: offAnswer.body });
  const fallbackBody = (await fallback.json()) as { action?: { action?: string } };
  check('and the callback no longer rings that agent', fallbackBody.action?.action !== 'connectToUser', fallbackBody.action?.action ?? '');
} finally {
  await browser.close();
}

if (failures > 0) {
  console.error(`\n${failures} check${failures === 1 ? '' : 's'} failed.`);
  process.exit(1);
}
console.log('\nThe deployment works.');
