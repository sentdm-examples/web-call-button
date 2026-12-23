import { within } from '../support/env';
import { expect, test } from '../support/exclusive';
import { mock } from '../support/mock';
import { callButton, callStatus, goOnlineButton, hangUpButton, openAgentDesk, openCustomerHome, radio } from '../support/ui';

// A live run on 2026-12-22 found that registering a browser with the real SDK took 36 seconds, and the page said "Getting ready to call." the whole time, so
// the person gave up and the call was never placed. The offline demo registers at once, which hid it. These tests make the mock slow (POST /mock/latency)
// and check that the page shows that it is waiting, starts registering at the first touch, and gives up with a sentence and a way to try again.
// The demo app runs with REGISTER_TIMEOUT_SECONDS=8, so the timeout shows in seconds.
test.describe('a slow registration', () => {
  test('the page says it is still connecting after a few seconds, and the call goes through when the registration ends', async ({ as }) => {
    const { page } = await as('maya');
    await mock.registerLatency(6000);
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText('Getting ready to call.');
    await expect(callStatus(page)).toHaveText(/^Connecting to the call service\. This is taking longer than usual, \d seconds so far\./, within(8000));
    await expect(callStatus(page)).toHaveText(/^Connected to Sales\./, within(15_000));
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
  });

  test('registering starts at the first touch, so the call starts at once when the button is pressed', async ({ as }) => {
    const { page } = await as('omar');
    await mock.registerLatency(3000);
    await openCustomerHome(page);
    await radio(page, 'support').check();
    await expect(page.getByTestId('voice-state')).toHaveText('Ready to call.', within(10_000));
    await expect(page.locator('[data-voice-state="registered"]')).toBeVisible();
    await callButton(page, 'support').click();
    // The registration is done, so the status never shows the preparing text for long: it goes to calling at once.
    await expect(callStatus(page)).toHaveText(/^(Calling Support\.|Connected to Support\.)/, within(2000));
    await hangUpButton(page).click();
  });

  test('a registration that takes longer than the timeout shows an error and a Try again button, and trying again works', async ({ as }) => {
    const { page } = await as('maya');
    await mock.registerLatency(11_000);
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText('The call service did not answer in time. Check the connection and try again.', within(12_000));
    await expect(callButton(page, 'sales')).toBeEnabled();
    const again = page.getByRole('button', { name: 'Try again' });
    await expect(again).toBeVisible();
    // No call was placed while the registration was pending.
    expect((await mock.state()).calls).toHaveLength(0);
    await mock.registerLatency(0);
    await again.click();
    // The retry joins the registration that is still running, so it ends when that one does.
    await expect(callStatus(page)).toHaveText(/^Connected to Sales\./, within(15_000));
    await expect(again).toHaveCount(0);
    await hangUpButton(page).click();
  });

  test('an agent who goes online on a slow registration sees that it is waiting, and then is online', async ({ as }) => {
    const { page } = await as('sam');
    await mock.registerLatency(6000);
    await openAgentDesk(page);
    await goOnlineButton(page).click();
    await expect(page.getByTestId('desk-notice')).toHaveText(/^Going online\. This is taking longer than usual, \d seconds so far\./, within(9000));
    await expect(page.getByTestId('desk-state')).toContainText('You are online', within(15_000));
  });

  test('an agent whose registration times out sees the sentence and can press Go online again', async ({ as }) => {
    const { page } = await as('dana');
    await mock.registerLatency(11_000);
    await openAgentDesk(page);
    await goOnlineButton(page).click();
    await expect(page.getByTestId('desk-notice')).toHaveText('The call service did not answer in time. Check the connection and try again.', within(12_000));
    await expect(goOnlineButton(page)).toBeEnabled();
    await expect(page.getByTestId('desk-state')).toContainText('You are offline');
  });
});
