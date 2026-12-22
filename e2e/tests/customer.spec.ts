import { DEPARTMENTS, type DepartmentId, within } from '../support/env';
import { mock } from '../support/mock';
import { expect, test } from '../support/test';
import { availability, callButton, callStatus, departmentGroup, microphoneTracks, openCustomerHome, option, radio } from '../support/ui';

// The customer page before any call: the department choice, its availability text and the call button. Nothing here places a call or changes
// who is online, so these tests run in parallel with the others. The calls are in the exclusive project.
const PILL = { sales: 'Phone', support: 'Phone', billing: 'Closed' } as const;
const HINT = { sales: 'Rings the team phone', support: 'Rings the team phone', billing: 'Closed right now' } as const;

test.describe('the customer page', () => {
  test('it greets the customer by first name and explains what the page needs', async ({ as }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    await expect(page).toHaveTitle(/Web call button/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('How can we help, Omar?');
    await expect(page.getByText('Call a department from this page.')).toBeVisible();
    await expect(page.getByText('Pick who you need. The call starts in this page, so you need a microphone and no phone number.')).toBeVisible();
    await expect(page.getByText('Call us', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Talk to a person' })).toBeVisible();
    await expect(page.getByRole('banner').getByRole('link', { name: 'Juniper Home Services' })).toHaveAttribute('href', '/');
    await expect(page.getByRole('banner').getByText('Customer', { exact: true })).toBeVisible();
    await expect(page.getByRole('banner')).not.toContainText(/simulated|demo|mock/i);
    await expect(page.getByRole('contentinfo')).toContainText('Runs on a local stand in for Sent.');
  });

  test('the departments are one radio group with a name, and Sales is chosen first', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await expect(departmentGroup(page)).toBeVisible();
    await expect(page.getByRole('radio')).toHaveCount(3);
    await expect(page.getByRole('radio').nth(0)).toHaveAccessibleName(/^Sales/);
    await expect(page.getByRole('radio').nth(1)).toHaveAccessibleName(/^Support/);
    await expect(page.getByRole('radio').nth(2)).toHaveAccessibleName(/^Billing/);
    await expect(radio(page, 'sales')).toBeChecked();
    await expect(radio(page, 'support')).not.toBeChecked();
    await expect(radio(page, 'billing')).not.toBeChecked();
  });

  for (const id of Object.keys(DEPARTMENTS) as DepartmentId[]) {
    test(`${DEPARTMENTS[id].label} says "${HINT[id]}" when no agent is online`, async ({ as }) => {
      const { page } = await as('maya');
      await openCustomerHome(page);
      await expect(availability(page, id)).toHaveText(HINT[id]);
      await expect(option(page, id).locator('.pill')).toHaveText(PILL[id]);
      await expect(radio(page, id)).toHaveAccessibleName(new RegExp(`^${DEPARTMENTS[id].label}`));
    });
  }

  test('choosing a department changes the name of the call button, starts registering in the background, and places no call', async ({ as }) => {
    const { page } = await as('omar');
    const requests: string[] = [];
    page.on('request', (request) => request.url().includes('/api/voice-token') && requests.push(request.url()));
    await openCustomerHome(page);
    await expect(callButton(page)).toHaveAccessibleName('Call Sales');
    await radio(page, 'support').check();
    await expect(callButton(page)).toHaveAccessibleName('Call Support');
    await radio(page, 'billing').check();
    await expect(callButton(page)).toHaveAccessibleName('Call Billing');
    await expect(radio(page, 'sales')).not.toBeChecked();
    await expect(callStatus(page)).toHaveText('');
    // The first touch of the card is a user gesture, so registering starts there: the token is asked for, and the browser is registered by the time the
    // button is pressed. No call is placed and the microphone stays closed until the button is pressed.
    await expect(page.getByTestId('voice-state')).toHaveText('Ready to call.', within(10_000));
    expect(requests.length, 'a voice token is asked for after the first touch').toBeGreaterThanOrEqual(1);
    expect((await mock.state()).calls, 'no call is placed before the button is pressed').toEqual([]);
    expect(await microphoneTracks(page), 'the microphone is not opened before the button is pressed').toEqual([]);
  });

  test('opening the page asks for no token and does not touch the microphone', async ({ as }) => {
    const { page } = await as('maya');
    const tokens: string[] = [];
    page.on('request', (request) => request.url().includes('/api/voice-token') && tokens.push(request.url()));
    await openCustomerHome(page);
    await page.waitForTimeout(1500);
    expect(tokens).toEqual([]);
    expect(await microphoneTracks(page)).toEqual([]);
  });

  test('the status line is a polite live region and starts empty', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    // The call status is the only live region of the page.
    await expect(page.getByRole('status')).toHaveCount(1);
    const status = page.getByTestId('call-status');
    await expect(status).toHaveAttribute('role', 'status');
    await expect(status).toHaveAttribute('aria-live', 'polite');
    await expect(status).toHaveText('');
  });

  test('the call page does not warn about an insecure page on localhost', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    expect(await page.evaluate(() => window.isSecureContext)).toBe(true);
    await expect(page.getByText('This page is not secure')).toHaveCount(0);
  });

  test('the list of departments the page loads holds no phone number', async ({ as }) => {
    const { page, request } = await as('maya');
    await openCustomerHome(page);
    const answer = await request.get('/api/departments');
    expect(answer.status()).toBe(200);
    const text = await answer.text();
    expect(text).not.toMatch(/\+1\d{10}/);
    expect(JSON.parse(text)).toEqual({
      departments: [
        { id: 'sales', label: 'Sales', online: 0, fallback: true },
        { id: 'support', label: 'Support', online: 0, fallback: true },
        { id: 'billing', label: 'Billing', online: 0, fallback: false },
      ],
    });
    await expect(page.locator('body')).not.toContainText(/\+1\s?212/);
  });

  test('a reload keeps the customer signed in and starts on Sales again', async ({ as }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    await radio(page, 'billing').check();
    await page.reload();
    await expect(callButton(page, 'sales')).toBeEnabled();
    await expect(radio(page, 'sales')).toBeChecked();
  });
});

test.describe('the agent desk before going online', () => {
  test('it says the agent is offline, offers Go online, and shows the routing list', async ({ as }) => {
    const { page } = await as('theo');
    await page.goto('/agent');
    await expect(page.getByRole('heading', { level: 2, name: 'Billing desk' })).toBeVisible();
    await expect(page.getByTestId('desk-state')).toHaveText('You are offline. Calls to this department go to the fallback phone.');
    await expect(page.getByRole('button', { name: 'Go online' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Go offline' })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'How the last calls were routed' })).toBeVisible();
    // The list is empty on a fresh app. An app that has taken calls already lists them, so either is right here.
    await expect(page.getByText('No call has reached billing yet.').or(page.getByTestId('activity'))).toBeVisible();
    await expect(page.getByText('Offline', { exact: true })).toBeVisible();
    await expect(page.getByTestId('desk-call')).toHaveCount(0);
  });

  test('opening the desk does not put the agent online or ask for a token', async ({ as }) => {
    const { page, request } = await as('sam');
    const tokens: string[] = [];
    page.on('request', (request) => request.url().includes('/api/voice-token') && tokens.push(request.url()));
    await page.goto('/agent');
    await expect(page.getByTestId('desk-state')).toContainText('You are offline');
    await page.waitForTimeout(1500);
    expect(tokens).toEqual([]);
    expect(await microphoneTracks(page)).toEqual([]);
    const { departments } = (await (await request.get('/api/departments')).json()) as { departments: { id: string; online: number }[] };
    expect(departments.find((entry) => entry.id === 'sales')?.online).toBe(0);
  });
});
