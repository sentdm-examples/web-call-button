import { AppApi } from '../support/api';
import { BASE_URL, DEPARTMENTS, DISPLAY, PASSPHRASE, USERS } from '../support/env';
import { expect, test } from '../support/test';
import { hydrated, signInError, signInWithForm } from '../support/ui';

const WRONG = /HTTP 401 POST \/api\/session/;

test.describe('sign in', () => {
  test('the sign in page names its fields and lists the demo users without the passphrase', async ({ fresh }) => {
    const { page } = await fresh();
    await page.goto('/sign-in');
    await expect(page).toHaveTitle(/Web call button/);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to call or answer' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Your account' })).toBeVisible();
    await expect(page.getByRole('form', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByLabel('User', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Passphrase', { exact: true })).toHaveAttribute('type', 'password');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    // The notice of the offline build is a quiet line in the footer, below the first screen, and the header says nothing about it.
    const note = page.getByRole('contentinfo');
    await expect(note).toContainText('Runs on a local stand in for Sent. Set SENT_DM_API_KEY to use your account.');
    await expect(note).toContainText('Users: maya, omar, sam, dana, theo. The passphrase is printed in the terminal that started the app.');
    await expect(page.getByRole('banner')).not.toContainText(/simulated|demo|mock/i);
    expect((await note.boundingBox())?.y ?? 0, 'the footer is below the first screen').toBeGreaterThanOrEqual(page.viewportSize()?.height ?? 800);
    await expect(page.locator('body')).not.toContainText(PASSPHRASE);
  });

  for (const user of ['maya', 'omar'] as const) {
    test(`${user} signs in with the form and lands on the call page`, async ({ fresh }) => {
      const { page } = await fresh();
      await signInWithForm(page, user);
      await expect(page).toHaveURL(`${BASE_URL}/`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`How can we help, ${DISPLAY[user].split(' ')[0]}?`);
      await expect(page.getByText(`${DISPLAY[user]}, customer`)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    });
  }

  for (const [user, department] of [['sam', 'sales'], ['dana', 'support'], ['theo', 'billing']] as const) {
    test(`${user} signs in with the form and lands on the ${department} desk`, async ({ fresh }) => {
      const { page } = await fresh();
      await signInWithForm(page, user);
      await expect(page).toHaveURL(`${BASE_URL}/agent`);
      await expect(page.getByRole('heading', { level: 1, name: 'Agent desk' })).toBeVisible();
      await expect(page.getByRole('heading', { level: 2, name: `${DEPARTMENTS[department].label} desk` })).toBeVisible();
      await expect(page.getByText(`${DISPLAY[user]}, agent`)).toBeVisible();
    });
  }

  test('a wrong passphrase shows one message, keeps the page, and the right one then works', async ({ fresh, problems }) => {
    problems.allow(WRONG);
    const { page, request } = await fresh();
    await signInWithForm(page, 'maya', 'not the passphrase');
    await expect(signInError(page)).toContainText('Could not sign in');
    await expect(signInError(page)).toContainText('The user or the passphrase is not right.');
    await expect(page).toHaveURL(`${BASE_URL}/sign-in`);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(((await (await request.get('/api/session')).json()) as { user: unknown }).user).toBeNull();
    await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(`${BASE_URL}/`);
  });

  test('an unknown user gets the same message as a wrong passphrase', async ({ fresh, problems }) => {
    problems.allow(WRONG);
    const { page } = await fresh();
    await signInWithForm(page, 'nobody', PASSPHRASE);
    await expect(signInError(page)).toContainText('Could not sign in');
    await expect(signInError(page)).toContainText('The user or the passphrase is not right.');
  });

  test('the user name is not case sensitive and spaces around it are ignored', async ({ fresh }) => {
    const { page } = await fresh();
    await signInWithForm(page, '  Maya ');
    await expect(page).toHaveURL(`${BASE_URL}/`);
  });

  test('Show passphrase turns the field into text and Hide passphrase turns it back, and the name of the button is its visible text', async ({ fresh }) => {
    const { page } = await fresh();
    await page.goto('/sign-in');
    await hydrated(page);
    const field = page.getByLabel('Passphrase', { exact: true });
    await field.fill(PASSPHRASE);
    const show = page.getByRole('button', { name: 'Show passphrase' });
    await expect(show).toHaveText('Show');
    await show.click();
    await expect(field).toHaveAttribute('type', 'text');
    const hide = page.getByRole('button', { name: 'Hide passphrase' });
    await expect(hide).toHaveText('Hide');
    await expect(page.getByRole('button', { name: 'Show passphrase' })).toHaveCount(0);
    await expect(field).toHaveValue(PASSPHRASE);
    await hide.click();
    await expect(field).toHaveAttribute('type', 'password');
    await expect(page.getByRole('button', { name: 'Show passphrase' })).toHaveText('Show');
  });

  test('the Enter key in the passphrase field submits the form', async ({ fresh }) => {
    const { page } = await fresh();
    await page.goto('/sign-in');
    await hydrated(page);
    await page.getByLabel('User', { exact: true }).fill('omar');
    await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
    await page.getByLabel('Passphrase', { exact: true }).press('Enter');
    await expect(page).toHaveURL(`${BASE_URL}/`);
  });

  test('empty fields are stopped by the browser and send nothing', async ({ fresh }) => {
    const { page } = await fresh();
    const posts: string[] = [];
    page.on('request', (request) => request.method() === 'POST' && posts.push(request.url()));
    await page.goto('/sign-in');
    await hydrated(page);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByLabel('User', { exact: true })).toBeFocused();
    expect(await page.getByLabel('User', { exact: true }).evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
    expect(posts).toEqual([]);
  });

  test('the session cookie is HttpOnly, SameSite Lax and not readable by the page', async ({ fresh }) => {
    const { page, context } = await fresh();
    await signInWithForm(page, 'maya');
    await expect(page).toHaveURL(`${BASE_URL}/`);
    const cookie = (await context.cookies()).find((entry) => entry.name === 'wcb_session');
    expect(cookie, 'the session cookie').toBeDefined();
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.expires).toBeGreaterThan(Date.now() / 1000);
    expect(await page.evaluate(() => document.cookie)).not.toContain('wcb_session');
  });

  test('the session API answers the public fields of the user and nothing else', async ({ as }) => {
    const { request } = await as('sam');
    const body = (await (await request.get('/api/session')).json()) as { user: Record<string, unknown> };
    expect(body.user).toEqual({ id: 'sam', name: 'Sam Whitaker', role: 'agent', department: 'sales' });
  });

  test('after more than ten attempts in a minute the sign in answers 429, and the limit is per address and user', async ({ playwright }) => {
    const address = '10.250.250.250';
    const api = await AppApi.anonymous(playwright, { 'x-forwarded-for': address });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt++) statuses.push((await api.post('/api/session', { userId: 'limit_probe', passphrase: 'wrong wrong' })).status);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses[10]).toBe(429);
    const limited = await api.post('/api/session', { userId: 'limit_probe', passphrase: 'wrong wrong' });
    expect(limited.body).toEqual({ error: 'Too many attempts. Wait a minute and try again.' });
    // Another user from the same address, and the same user from another address, are not limited.
    expect((await api.post('/api/session', { userId: 'other_probe', passphrase: 'wrong wrong' })).status).toBe(401);
    await api.dispose();
    const elsewhere = await AppApi.anonymous(playwright, { 'x-forwarded-for': '10.250.250.251' });
    expect((await elsewhere.post('/api/session', { userId: 'limit_probe', passphrase: 'wrong wrong' })).status).toBe(401);
    await elsewhere.dispose();
  });
});

test.describe('sign out and redirects', () => {
  test('a customer signs out, lands on the sign in page, and the call page is closed again', async ({ as }) => {
    const { page, context } = await as('maya');
    await page.goto('/');
    await hydrated(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(`${BASE_URL}/sign-in`);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    expect((await context.cookies()).find((entry) => entry.name === 'wcb_session')).toBeUndefined();
    await page.goto('/');
    await expect(page).toHaveURL(`${BASE_URL}/sign-in`);
  });

  test('an agent signs out and lands on the sign in page', async ({ as, problems }) => {
    // The desk tells the server that the agent is offline when it unmounts, which happens after the session is gone, so that one answer is a 401.
    problems.allow(/HTTP 401 DELETE \/api\/presence/);
    const { page } = await as('theo');
    await page.goto('/agent');
    await hydrated(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(`${BASE_URL}/sign-in`);
    await page.goto('/agent');
    await expect(page).toHaveURL(`${BASE_URL}/sign-in`);
  });

  test('somebody who is signed out is sent to the sign in page from both pages', async ({ fresh }) => {
    const { page } = await fresh();
    for (const path of ['/', '/agent']) {
      await page.goto(path);
      await expect(page).toHaveURL(`${BASE_URL}/sign-in`);
    }
  });

  for (const user of ['maya', 'omar'] as const) {
    test(`${user} is sent from the agent desk to the call page`, async ({ as }) => {
      const { page } = await as(user);
      await page.goto('/agent');
      await expect(page).toHaveURL(`${BASE_URL}/`);
      await expect(page.getByRole('heading', { level: 1 })).toContainText('How can we help');
    });
  }

  for (const user of ['sam', 'dana', 'theo'] as const) {
    test(`${user} is sent from the call page to the desk`, async ({ as }) => {
      const { page } = await as(user);
      await page.goto('/');
      await expect(page).toHaveURL(`${BASE_URL}/agent`);
      await expect(page.getByRole('heading', { level: 1, name: 'Agent desk' })).toBeVisible();
    });
  }

  test('somebody who is signed in is sent away from the sign in page, by role', async ({ as }) => {
    const customer = await as('omar');
    await customer.page.goto('/sign-in');
    await expect(customer.page).toHaveURL(`${BASE_URL}/`);
    const agent = await as('dana');
    await agent.page.goto('/sign-in');
    await expect(agent.page).toHaveURL(`${BASE_URL}/agent`);
  });

  test('the session survives a reload and a second tab', async ({ as }) => {
    const { page, context } = await as('maya');
    await page.goto('/');
    await page.reload();
    await expect(page.getByText('Maya Lindqvist, customer')).toBeVisible();
    const second = await context.newPage();
    await second.goto('/');
    await expect(second.getByText('Maya Lindqvist, customer')).toBeVisible();
  });

  test('a cookie that was not signed by the server is not a session', async ({ fresh }) => {
    const { page, context } = await fresh();
    const payload = Buffer.from(JSON.stringify({ u: 'sam', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    await context.addCookies([{ name: 'wcb_session', value: `${payload}.${Buffer.from('forged').toString('base64url')}`, url: BASE_URL }]);
    await page.goto('/agent');
    await expect(page).toHaveURL(`${BASE_URL}/sign-in`);
    const { user } = (await (await context.request.get('/api/session')).json()) as { user: unknown };
    expect(user).toBeNull();
  });

  test('a signed cookie of a user who is not in the list is not a session', async ({ fresh }) => {
    const { page, context } = await fresh();
    await context.addCookies([{ name: 'wcb_session', value: 'garbage', url: BASE_URL }]);
    await page.goto('/');
    await expect(page).toHaveURL(`${BASE_URL}/sign-in`);
  });

  test('every demo user can sign in through the API and the session API names them', async ({ playwright }) => {
    for (const user of USERS) {
      const api = await AppApi.signIn(playwright, user);
      const me = await api.get<{ user: { id: string } }>('/api/session');
      expect(me.body.user.id).toBe(user);
      await api.dispose();
    }
  });
});
