import { PASSPHRASE, within } from '../support/env';
import { expect, test } from '../support/test';
import { availability, callButton, callStatus, hangUpButton, hydrated, muteButton, openAgentDesk, openCustomerHome, radio, signInError, signInWithForm } from '../support/ui';

// A short smoke subset for Firefox, WebKit and WebKit with an iPhone 13 profile (E2E_GROUP=engines). The full suite runs on Chrome.
//
// Firefox gets a fake microphone from two preferences (see playwright.config.ts), so its tests place a real simulated call. WebKit has no fake microphone and
// no way to grant one in this setup, so its tests cover sign in, the department choice, the call button and the message the page shows when the browser refuses
// the microphone, and stop before a call is placed. The three projects share one app, so nothing here changes who is online: agents are only looked at,
// and the one call goes to the Sales fallback phone, from Firefox alone.
test.describe('smoke on Firefox and WebKit', () => {
  test('sign in with the form: a wrong passphrase is refused, the right one lands on the call page', async ({ fresh, problems }) => {
    problems.allow(/HTTP 401 POST \/api\/session/);
    const { page } = await fresh();
    await signInWithForm(page, 'omar', 'not the passphrase');
    await expect(signInError(page)).toContainText('Could not sign in');
    await expect(signInError(page)).toContainText('The user or the passphrase is not right.');
    await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('How can we help, Omar?');
  });

  test('an agent signs in and sees the desk offline, and signs out', async ({ fresh, problems }) => {
    // The desk says goodbye when it unmounts, which happens after the session is gone, so that one answer can be a 401.
    problems.allow(/HTTP 401 DELETE \/api\/presence/);
    const { page } = await fresh();
    await signInWithForm(page, 'theo');
    await expect(page.getByRole('heading', { level: 1, name: 'Agent desk' })).toBeVisible();
    await expect(page.getByTestId('desk-state')).toContainText('You are offline');
    await expect(page.getByRole('button', { name: 'Go online' })).toBeEnabled();
    await hydrated(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test('the department choice is a radio group and the call button follows it', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await expect(page.getByRole('group', { name: 'Who do you need?' })).toBeVisible();
    await expect(page.getByRole('radio')).toHaveCount(3);
    await expect(radio(page, 'sales')).toBeChecked();
    await expect(callButton(page, 'sales')).toBeEnabled();
    await page.locator('label.option', { hasText: 'Billing' }).click();
    await expect(radio(page, 'billing')).toBeChecked();
    await expect(callButton(page, 'billing')).toBeEnabled();
    await expect(availability(page, 'billing')).toHaveText('Closed right now');
  });

  test('the agent desk page and the call page keep each role on its own page', async ({ as }) => {
    const customer = await as('omar');
    await customer.page.goto('/agent');
    await expect(customer.page).toHaveURL(/\/$/);
    const agent = await as('sam');
    await openAgentDesk(agent.page);
    await agent.page.goto('/');
    await expect(agent.page).toHaveURL(/\/agent$/);
  });

  test('a browser that refuses the microphone shows the message and places no call', async ({ as, browserName }) => {
    // Firefox has the fake microphone, so only WebKit is refused here.
    test.skip(browserName === 'firefox', 'Firefox has a fake microphone in this setup, so it does not refuse.');
    const { page } = await as('maya');
    await openCustomerHome(page);
    await radio(page, 'billing').check();
    await callButton(page, 'billing').click();
    await expect(callStatus(page)).toHaveText(/microphone/, within(20_000));
    await expect(hangUpButton(page)).toHaveCount(0);
    await expect(callButton(page, 'billing')).toBeEnabled();
  });

  test('a call to the Sales fallback phone connects with the fake microphone, mutes and hangs up', async ({ as, browserName }) => {
    test.skip(browserName === 'webkit', 'WebKit has no fake microphone in this setup, so no call can be placed.');
    const { page } = await as('maya');
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales\. 0:0\d$/, within(30_000));
    await muteButton(page).click();
    await expect(muteButton(page)).toHaveAttribute('aria-pressed', 'true');
    await muteButton(page).click();
    await expect(muteButton(page)).toHaveAttribute('aria-pressed', 'false');
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    await expect(callButton(page, 'sales')).toBeEnabled();
  });
});
