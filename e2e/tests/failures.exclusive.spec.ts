import { chromium } from '@playwright/test';
import { authFile, BASE_URL, DEPARTMENTS, within } from '../support/env';
import { expect, test } from '../support/exclusive';
import { mock } from '../support/mock';
import { availability, callButton, callStatus, deskCall, goOnline, hangUpButton, incomingCall, openAgentDesk, openCustomerHome, radio } from '../support/ui';

// Calls that do not connect, and the message the customer reads for each. The mock of Sent plays the phones: a number can answer, be busy or never answer.
const BUSY = 'Nobody is free to take the call right now. Try again in a few minutes.';
const NO_ANSWER = 'Nobody picked up. Try again in a few minutes.';
const NO_MIC = 'The browser has no access to the microphone. Allow it in the address bar and press the button again.';

test.describe('calls that end without a conversation', () => {
  test('Billing has no fallback phone, so with nobody online the call ends as busy with the busy message', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await radio(page, 'billing').check();
    await callButton(page, 'billing').click();
    await expect(callStatus(page)).toHaveText(BUSY, within(15_000));
    await expect(callButton(page, 'billing')).toBeEnabled();
    await expect(hangUpButton(page)).toHaveCount(0);
    const state = await mock.state();
    expect(state.questions).toHaveLength(1);
    expect(state.questions[0]?.status).toBe(200);
    expect(state.questions[0]?.answer).toEqual({ action: { action: 'reject', reason: 'busy' } });
    expect(state.dialed, 'no number was dialed').toEqual([]);
    expect(state.calls[0]).toMatchObject({ state: 'busy', dialed: null, number: DEPARTMENTS.billing.number });
    expect(state.calls[0]?.price).toBeNull();
  });

  test('a fallback phone that is busy gives the busy message, and the next call goes through once it is free', async ({ as }) => {
    await mock.phone(DEPARTMENTS.support.fallbackPhone as string, 'busy');
    const { page } = await as('omar');
    await openCustomerHome(page);
    await radio(page, 'support').check();
    await callButton(page, 'support').click();
    await expect(callStatus(page)).toHaveText(BUSY, within(15_000));
    await expect(callButton(page, 'support')).toBeEnabled();
    let state = await mock.state();
    expect(state.dialed).toEqual([expect.objectContaining({ number: DEPARTMENTS.support.fallbackPhone, behavior: 'busy' })]);
    expect(state.calls[0]).toMatchObject({ state: 'busy', dialed: DEPARTMENTS.support.fallbackPhone });
    expect(state.calls[0]?.price, 'a call that never connected has no price').toBeNull();

    await mock.phone(DEPARTMENTS.support.fallbackPhone as string, 'answer');
    await callButton(page, 'support').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Support/, within(15_000));
    state = await mock.state();
    expect(state.calls.map((call) => call.state)).toEqual(['busy', 'connected']);
    expect(state.tokens, 'the second call used the same registration').toBe(1);
    await hangUpButton(page).click();
  });

  test('a fallback phone that never answers gives the no answer message after it rang for a while', async ({ as }) => {
    await mock.phone(DEPARTMENTS.sales.fallbackPhone as string, 'noanswer');
    const { page } = await as('maya');
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText('Calling Sales. Waiting for someone to pick up.', within(15_000));
    await expect(hangUpButton(page)).toBeVisible();
    await expect(callStatus(page)).toHaveText(NO_ANSWER, within(20_000));
    await expect(callButton(page, 'sales')).toBeEnabled();
    const state = await mock.state();
    expect(state.dialed).toEqual([expect.objectContaining({ number: DEPARTMENTS.sales.fallbackPhone, behavior: 'noanswer' })]);
    expect(state.calls[0]).toMatchObject({ state: 'noAnswer', dialed: DEPARTMENTS.sales.fallbackPhone });
  });

  test('a phone behavior belongs to one number: a busy Sales phone leaves Support alone', async ({ as }) => {
    await mock.phone(DEPARTMENTS.sales.fallbackPhone as string, 'busy');
    const { page } = await as('omar');
    await openCustomerHome(page);
    await radio(page, 'support').check();
    await callButton(page, 'support').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Support/, within(15_000));
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
  });

  test('an agent that is listed online but has no registered browser fails the call, and the customer can try again', async ({ as }) => {
    const dana = await as('dana');
    // The server believes the agent is online, because a heartbeat came, but no browser of the agent is registered with Sent.
    expect((await dana.request.post('/api/presence', { data: {} })).status()).toBe(200);
    const { page } = await as('maya');
    await openCustomerHome(page);
    await radio(page, 'support').check();
    await expect(availability(page, 'support')).toHaveText('1 online now');
    await callButton(page, 'support').click();
    await expect(callStatus(page)).toHaveText('The call could not be connected. Try again.', within(15_000));
    await expect(callButton(page, 'support')).toBeEnabled();
    const state = await mock.state();
    expect(state.questions[0]?.answer?.action).toMatchObject({ action: 'connectToUser', identity: 'a-dana' });
    expect(state.calls[0]).toMatchObject({ state: 'failed', failureReason: 'agent_unreachable' });
  });
});

test.describe('the microphone', () => {
  // These start a Chrome of their own, without the fake permission prompt, whatever browser the project runs.
  test.skip(({ browserName }) => browserName !== 'chromium', 'they start their own Chrome');
  // Chrome's fake permission prompt accepts every request, so a refusal needs a browser started without it.
  async function withoutMicrophone(user: 'maya' | 'dana') {
    const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream'] });
    const context = await browser.newContext({ baseURL: BASE_URL, storageState: authFile(user), permissions: [] });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    return { browser, context, page, errors };
  }

  test('a customer whose browser refuses the microphone reads the message, and no call is placed', async () => {
    const { browser, page, errors } = await withoutMicrophone('maya');
    try {
      const routeRequests: string[] = [];
      page.on('request', (request) => request.url().endsWith('/api/route') && routeRequests.push(request.method()));
      await openCustomerHome(page);
      await radio(page, 'support').check();
      await callButton(page, 'support').click();
      await expect(callStatus(page)).toHaveText(NO_MIC, within(15_000));
      await expect(callButton(page, 'support')).toBeEnabled();
      await expect(callButton(page, 'support')).toBeFocused();
      await expect(hangUpButton(page)).toHaveCount(0);
      const state = await mock.state();
      expect(state.calls, 'the call never reached Sent').toEqual([]);
      expect(state.questions).toEqual([]);
      expect(state.dialed).toEqual([]);
      expect(errors).toEqual([]);
      expect(routeRequests, 'the app was not asked whom to dial, so no agent was chosen and no ring was counted').toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test('an agent whose browser refuses the microphone cannot answer, reads the message, and the caller is not connected', async ({ as }) => {
    const { browser, page } = await withoutMicrophone('dana');
    try {
      await openAgentDesk(page);
      await goOnline(page);
      const omar = await as('omar');
      await openCustomerHome(omar.page);
      await radio(omar.page, 'support').check();
      await callButton(omar.page, 'support').click();
      await expect(incomingCall(page)).toBeVisible(within(15_000));
      await page.getByRole('button', { name: 'Answer' }).click();
      await expect(page.getByTestId('desk-notice')).toHaveText(NO_MIC, within(10_000));
      await expect(deskCall(page)).toHaveCount(0);
      expect((await mock.state()).calls[0]?.state).not.toBe('connected');
      await page.getByRole('button', { name: 'Decline' }).click();
      await expect(callStatus(omar.page)).toHaveText(BUSY, within(10_000));
    } finally {
      await page.request.delete('/api/presence').catch(() => undefined);
      await browser.close();
    }
  });
});

test.describe('the voice token', () => {
  test('when the server cannot mint a token the customer reads that the service could not be reached, and a retry works', async ({ as, problems }) => {
    problems.allow(/HTTP 502 POST \/api\/voice-token/);
    const { page } = await as('omar');
    await openCustomerHome(page);
    await page.route('**/api/voice-token', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Sent did not give out a voice token.' }) }));
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText('The call service could not be reached. Check the connection and try again.', within(15_000));
    await expect(callButton(page, 'sales')).toBeEnabled();
    expect((await mock.state()).calls).toEqual([]);

    await page.unroute('**/api/voice-token');
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    await hangUpButton(page).click();
  });

  test('a customer who signed out in another tab cannot call: the page says the sign in has ended, and no call is placed', async ({ as, problems }) => {
    problems.allow(/HTTP 401 POST \/api\/voice-token/);
    const { page, request } = await as('maya');
    await openCustomerHome(page);
    expect((await request.delete('/api/session')).status()).toBe(200);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText('Your sign in has ended. Reload the page to sign in again.', within(15_000));
    await expect(callButton(page, 'sales')).toBeEnabled();
    const state = await mock.state();
    expect(state.tokens).toBe(0);
    expect(state.calls).toEqual([]);
  });

  test('an agent whose sign in ended while the desk is online reads that on the desk', async ({ as, problems }) => {
    problems.allow(/HTTP 401 (POST \/api\/presence|GET \/api\/activity)/);
    const { page, request } = await as('theo');
    await openAgentDesk(page);
    await goOnline(page);
    expect((await request.delete('/api/session')).status()).toBe(200);
    await expect(page.getByTestId('desk-notice')).toHaveText('Your sign in has ended. Reload the page to sign in again.', within(20_000));
  });
});
