import { auditBoth } from '../support/axe';
import { within } from '../support/env';
import { expect, test } from '../support/exclusive';
import { activity, callButton, callStatus, deskCall, goOnline, hangUpButton, incomingCall, openAgentDesk, openCustomerHome, radio } from '../support/ui';

// The axe scan of the states that need a call or an agent online, at 1280 and at 390 pixels wide (see support/axe.ts: WCAG 2 A and AA, no rule switched off).
// It is an automated scan and not a session with a screen reader.
// The light theme only: these states need calls, and a customer may mint 30 voice tokens in 10 minutes, so the dark theme is scanned on the states without a call
// in a11y.spec.ts.
test.describe('axe, states with a call', () => {

  test('the customer page with a call that is ringing, connected, and after an error message', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    await auditBoth(page, 'the call page with a call connected');
    await page.getByRole('button', { name: 'Mute' }).click();
    await expect(page.getByRole('button', { name: 'Unmute' })).toHaveAttribute('aria-pressed', 'true');
    await auditBoth(page, 'the call page with the microphone muted');
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    await auditBoth(page, 'the call page after a call ended');

    await radio(page, 'billing').check();
    await callButton(page, 'billing').click();
    await expect(callStatus(page)).toHaveText('Nobody is free to take the call right now. Try again in a few minutes.', within(15_000));
    await auditBoth(page, 'the call page after the busy message');
  });

  test('the agent desk online, with an incoming call, on a call, and with the activity list', async ({ as }) => {
    const dana = await as('dana');
    await openAgentDesk(dana.page);
    await goOnline(dana.page);
    await auditBoth(dana.page, 'the desk online');

    const omar = await as('omar');
    await openCustomerHome(omar.page);
    await radio(omar.page, 'support').check();
    await callButton(omar.page, 'support').click();
    await expect(incomingCall(dana.page)).toBeVisible(within(15_000));
    await auditBoth(dana.page, 'the desk with an incoming call');

    await dana.page.getByRole('button', { name: 'Answer' }).click();
    await expect(deskCall(dana.page)).toHaveText(/^On a call/, within(15_000));
    await auditBoth(dana.page, 'the desk on a call');
    await auditBoth(omar.page, 'the call page of the caller, connected to an agent');

    await dana.page.getByRole('button', { name: 'Hang up' }).click();
    await expect(deskCall(dana.page)).toHaveCount(0, within(10_000));
    await expect(dana.page.getByTestId('desk-notice')).toHaveText('The call ended.');
    await expect(activity(dana.page).getByRole('listitem').first()).toContainText('Agent', within(10_000));
    await auditBoth(dana.page, 'the desk with the activity list and a notice');
  });

  test('the activity list with every kind of entry, on a desk with no call yet and on one with several', async ({ as }) => {
    const theo = await as('theo');
    await openAgentDesk(theo.page);
    const omar = await as('omar');
    await openCustomerHome(omar.page);
    await radio(omar.page, 'billing').check();
    await callButton(omar.page, 'billing').click();
    await expect(callStatus(omar.page)).toHaveText(/^Nobody is free/, within(15_000));
    await expect(activity(theo.page).getByRole('listitem').first()).toContainText('Turned away', within(10_000));
    await auditBoth(theo.page, 'the activity list with a turned away entry');
    const sam = await as('sam');
    await openAgentDesk(sam.page);
    await omar.page.reload();
    await callButton(omar.page, 'sales').click();
    await expect(callStatus(omar.page)).toHaveText(/^Connected to Sales/, within(15_000));
    await hangUpButton(omar.page).click();
    await expect(activity(sam.page).getByRole('listitem').first()).toContainText('Fallback phone', within(10_000));
    await auditBoth(sam.page, 'the activity list with a fallback phone entry');
  });
});
