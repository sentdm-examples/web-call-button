import { auditBoth } from '../support/axe';
import { expect, test } from '../support/test';
import { callButton, deskState, hydrated, openAgentDesk, openCustomerHome, radio, signInError } from '../support/ui';

// An axe scan (WCAG 2.0, 2.1 and 2.2 A and AA, see support/axe.ts) of every page and of the states that need no call and no agent online, at 1280 and at
// 390 pixels wide. The states that need a call are scanned in a11y.exclusive.spec.ts. It is an automated scan and not a session with a screen reader.
for (const scheme of ['light', 'dark'] as const) {
  test.describe(`axe, ${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

  test('the sign in page, empty and after a refused sign in', async ({ fresh, problems }) => {
    problems.allow(/HTTP 401 POST \/api\/session/);
    const { page } = await fresh();
    await page.goto('/sign-in');
    await hydrated(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await auditBoth(page, 'the sign in page');
    await page.getByLabel('User', { exact: true }).fill('maya');
    await page.getByLabel('Passphrase', { exact: true }).fill('wrong wrong');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(signInError(page)).toContainText('Could not sign in');
    await expect(signInError(page)).toContainText('The user or the passphrase is not right.');
    await auditBoth(page, 'the sign in page with an error');
  });

  test('the call page for a customer, with each department chosen', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await auditBoth(page, 'the call page');
    await radio(page, 'support').check();
    await expect(callButton(page, 'support')).toBeVisible();
    await auditBoth(page, 'the call page with Support chosen');
    await radio(page, 'billing').check();
    await expect(callButton(page, 'billing')).toBeVisible();
    await auditBoth(page, 'the call page with Billing chosen');
  });

  test('the agent desk offline, for an agent of each department', async ({ as }) => {
    for (const user of ['sam', 'dana', 'theo'] as const) {
      const { page } = await as(user);
      await openAgentDesk(page);
      await expect(deskState(page)).toContainText('You are offline');
      await auditBoth(page, `the desk of ${user}, offline`);
    }
  });

  test('the 404 page', async ({ fresh, problems }) => {
    problems.allow(/HTTP 404 GET \/no-such-page/);
    const { page } = await fresh();
    await page.goto('/no-such-page');
    await expect(page.getByText('This page could not be found.')).toBeVisible();
    await auditBoth(page, 'the 404 page');
  });

  test('the focus ring is visible on every control of the call page and the sign in page', async ({ as, fresh, browserName }) => {
    test.skip(browserName === 'webkit', 'The test moves the focus with the Tab key, which does not reach links and buttons in WebKit, as in Safari on macOS by default');
    const nobody = await fresh();
    await nobody.page.goto('/sign-in');
    await hydrated(nobody.page);
    const customer = await as('omar');
    await openCustomerHome(customer.page);
    for (const { page, stops } of [{ page: nobody.page, stops: 6 }, { page: customer.page, stops: 5 }]) {
      for (let stop = 0; stop < stops; stop++) {
        await page.keyboard.press('Tab');
        const ring = await page.evaluate(() => {
          const style = getComputedStyle(document.activeElement as Element);
          return { outline: style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= 2, shadow: style.boxShadow !== 'none', tag: (document.activeElement as Element).tagName };
        });
        // The ring is an outline or a box shadow. A control with neither shows no focus.
        expect(ring.outline || ring.shadow, `a focus ring on stop ${stop + 1}, ${ring.tag}`).toBe(true);
      }
    }
  });
  });
}
