import { BASE_URL } from '../support/env';
import { expect, test } from '../support/test';
import { hydrated, openAgentDesk, openCustomerHome, signInError } from '../support/ui';

// What every page has in common: language, title, landmarks, one h1, a skip link that works, and no console errors, page errors or failed requests.
// The `problems` fixture of support/test.ts fails each of these tests when the page logs an error, throws, or makes a request that fails.
test.describe('every page', () => {
  test('the sign in page, the call page and the agent desk have a language, a title, one main landmark and one h1', async ({ as, fresh }) => {
    const nobody = await fresh();
    await nobody.page.goto('/sign-in');
    const customer = await as('maya');
    await openCustomerHome(customer.page);
    const agent = await as('sam');
    await openAgentDesk(agent.page);
    for (const { page } of [nobody, customer, agent]) {
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await expect(page).toHaveTitle('Web call button on Sent');
      await expect(page.getByRole('main')).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.getByRole('banner')).toHaveCount(1);
    }
  });

  test('the headings run in order and the cards name themselves', async ({ as }) => {
    const customer = await as('omar');
    await openCustomerHome(customer.page);
    const levels = await customer.page.getByRole('heading').evaluateAll((nodes) => nodes.map((node) => `${node.tagName}:${node.textContent}`));
    expect(levels).toEqual(['H1:How can we help, Omar?', 'H2:Talk to a person']);
    await expect(customer.page.getByRole('region', { name: 'Talk to a person' })).toBeVisible();
    const agent = await as('dana');
    await openAgentDesk(agent.page);
    const desk = await agent.page.getByRole('heading').evaluateAll((nodes) => nodes.map((node) => `${node.tagName}:${node.textContent}`));
    expect(desk).toEqual(['H1:Agent desk', 'H2:Support desk', 'H2:How the last calls were routed']);
    await expect(agent.page.getByRole('region', { name: 'Support desk' })).toBeVisible();
    await expect(agent.page.getByRole('region', { name: 'How the last calls were routed' })).toBeVisible();
  });

  test('the skip link is the first stop, shows when it has focus, and moves on to the content', async ({ as, browserName }) => {
    // Safari on macOS does not Tab to links by default, and WebKit follows it: the first Tab does not reach the skip link there.
    test.skip(browserName === 'webkit', 'WebKit does not Tab to links');
    const { page } = await as('maya');
    await openCustomerHome(page);
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    // The link slides in over a fraction of a second, so the box is read when it has settled.
    await expect.poll(async () => (await skip.boundingBox())?.y ?? -100, { message: 'the skip link is on the screen when it has focus' }).toBeGreaterThanOrEqual(0);
    expect((await skip.boundingBox())?.x ?? -100).toBeGreaterThanOrEqual(0);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${BASE_URL}/#main`);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('radio', { name: /^Sales/ })).toBeFocused();
  });

  test('the sign in page needs no script to show its form, and the form is labelled', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE_URL, javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/sign-in');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await expect(page.getByLabel('User', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Passphrase', { exact: true })).toBeVisible();
    await context.close();
  });

  test('the next page keeps no stale error: a failed sign in message goes away when the page is opened again', async ({ fresh, problems }) => {
    problems.allow(/HTTP 401 POST \/api\/session/);
    const { page } = await fresh();
    await page.goto('/sign-in');
    await hydrated(page);
    await page.getByLabel('User', { exact: true }).fill('maya');
    await page.getByLabel('Passphrase', { exact: true }).fill('wrong wrong');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(signInError(page)).toBeVisible();
    await page.goto('/sign-in');
    await expect(signInError(page)).toHaveCount(0);
  });
});

test.describe('the 404 page and the health check', () => {
  test('an unknown address answers 404 with a page that says so', async ({ fresh, problems }) => {
    problems.allow(/HTTP 404 GET \/no-such-page/);
    const { page } = await fresh();
    const response = await page.goto('/no-such-page');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    await expect(page.getByText('This page could not be found.')).toBeVisible();
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Back to the start' })).toHaveAttribute('href', '/');
    await expect(page.locator('#main')).toHaveCount(1);
  });

  test('an unknown address is a 404 for a signed in user too, and an unknown API route answers 404', async ({ as, problems }) => {
    problems.allow(/HTTP 404 GET \/(agent\/no-desk|api\/nothing)/);
    const { page, request } = await as('sam');
    expect((await page.goto('/agent/no-desk'))?.status()).toBe(404);
    expect((await request.get('/api/nothing')).status()).toBe(404);
  });

  test('the health check answers the mode and is never cached', async ({ anon }) => {
    const answer = await anon.get('/healthz');
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ ok: true, mode: 'mock' });
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  test('a method the route does not offer is refused', async ({ anon }) => {
    expect((await anon.post('/healthz')).status).toBe(405);
    expect((await anon.send('GET', '/api/voice-token')).status).toBe(405);
    expect((await anon.send('GET', '/voice/callback')).status).toBe(405);
  });
});
