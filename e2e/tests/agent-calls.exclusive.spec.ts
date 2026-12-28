import { AppApi } from '../support/api';
import { DEPARTMENTS, within } from '../support/env';
import { expect, test } from '../support/exclusive';
import { mock } from '../support/mock';
import { activity, availability, callButton, callStatus, deskCall, deskState, goOffline, goOfflineButton, goOnline, goOnlineButton, hangUpButton, incomingCall, microphoneTracks, muteButton, openAgentDesk, openCustomerHome, radio } from '../support/ui';

// An agent signs in at /agent and presses Go online. The callback then answers connectToUser for that agent, and a second browser context plays the
// customer. Agents are online only in this project, one test at a time, and each test starts with every agent offline (support/exclusive.ts).
const BUSY = 'Nobody is free to take the call right now. Try again in a few minutes.';

test.describe('availability on the call page', () => {
  test('the text under each department changes when an agent goes online and goes back when the agent goes offline', async ({ as }) => {
    const customer = await as('maya');
    await openCustomerHome(customer.page);
    await expect(availability(customer.page, 'support')).toHaveText('Rings the team phone');
    await expect(availability(customer.page, 'billing')).toHaveText('Closed right now');

    const dana = await as('dana');
    await openAgentDesk(dana.page);
    await goOnline(dana.page);
    // The page polls every 5 seconds, so this waits for the poll and not for a reload.
    await expect(availability(customer.page, 'support')).toHaveText('1 online now', within(15_000));
    await expect(availability(customer.page, 'sales')).toHaveText('Rings the team phone');

    const theo = await as('theo');
    await openAgentDesk(theo.page);
    await goOnline(theo.page);
    await expect(availability(customer.page, 'billing')).toHaveText('1 online now', within(15_000));

    await goOffline(dana.page);
    await expect(availability(customer.page, 'support')).toHaveText('Rings the team phone', within(15_000));
    await expect(availability(customer.page, 'billing')).toHaveText('1 online now');
  });

  test('going online registers the desk with Sent under the agent identity, and going offline takes it back', async ({ as }) => {
    const { page } = await as('sam');
    await openAgentDesk(page);
    await expect(goOnlineButton(page)).toBeEnabled();
    await goOnline(page);
    await expect(deskState(page)).toHaveText('You are online. Calls to this department ring here first.');
    await expect(goOfflineButton(page)).toBeEnabled();
    let state = await mock.state();
    expect(state.tokens).toBe(1);
    expect(state.instances).toContainEqual({ identity: 'a-sam', number: DEPARTMENTS.sales.number, online: true });

    await goOffline(page);
    await expect(deskState(page)).toHaveText('You are offline. Calls to this department go to the fallback phone.');
    await expect(goOnlineButton(page)).toBeEnabled();
    state = await mock.state();
    expect(state.instances.filter((entry) => entry.identity === 'a-sam' && entry.online), 'the registration is gone').toEqual([]);
    const { request } = await as('maya');
    const list = (await (await request.get('/api/departments')).json()) as { departments: { id: string; online: number }[] };
    expect(list.departments.find((entry) => entry.id === 'sales')?.online).toBe(0);
  });

  test('the desk keeps the agent online past the time to live by sending a heartbeat, and a closed tab drops out after it', async ({ as, playwright, browserName }) => {
    test.setTimeout(120_000);
    const dana = await as('dana');
    await openAgentDesk(dana.page);
    await goOnline(dana.page);
    const theo = await as('theo');
    await openAgentDesk(theo.page);
    await goOnline(theo.page);
    const maya = await AppApi.fromFile(playwright, 'maya');
    const online = async () => {
      const { departments } = (await maya.get<{ departments: { id: string; online: number }[] }>('/api/departments')).body;
      return Object.fromEntries(departments.map((entry) => [entry.id, entry.online]));
    };
    expect(await online()).toMatchObject({ support: 1, billing: 1 });

    // Theo's tab closes with no sign out and no Go offline. Chrome runs no cleanup of the page then, and the server only stops hearing from it. WebKit may still
    // deliver the pagehide request of the page (the agent is then offline at once, which is right), so only Chrome asserts the interim state.
    await theo.context.close();
    if (browserName === 'chromium') expect(await online(), 'the server cannot know yet').toMatchObject({ billing: 1 });
    // The time to live is 25 seconds and the heartbeat comes every 8. Dana's desk is still open the whole time.
    await expect.poll(online, { timeout: 45_000 * (Number(process.env.E2E_TIMEOUT_FACTOR) || 1), intervals: [1000] }).toMatchObject({ support: 1, billing: 0 });
    await maya.dispose();
  });

  test('signing out takes the agent offline at once', async ({ as, problems }) => {
    // The desk tells the server that the agent is offline when it unmounts, which happens after the session is gone, so that one answer is a 401.
    problems.allow(/HTTP 401 DELETE \/api\/presence/);
    const customer = await as('omar');
    await openCustomerHome(customer.page);
    const sam = await as('sam');
    await openAgentDesk(sam.page);
    await goOnline(sam.page);
    await expect(availability(customer.page, 'sales')).toHaveText('1 online now', within(15_000));
    await sam.page.getByRole('button', { name: 'Sign out' }).click();
    await expect(sam.page).toHaveURL(/\/sign-in$/);
    await expect(availability(customer.page, 'sales')).toHaveText('Rings the team phone', within(15_000));
  });
});

test.describe('a call answered by an agent', () => {
  test('the desk shows Incoming call, Answer connects both, and the customer hangs up', async ({ as }) => {
    const dana = await as('dana');
    await openAgentDesk(dana.page);
    await goOnline(dana.page);
    const maya = await as('maya');
    await openCustomerHome(maya.page);
    await radio(maya.page, 'support').check();
    await callButton(maya.page, 'support').click();

    await expect(maya.page.getByTestId('call-status')).toHaveText('Calling Support. Waiting for someone to pick up.', within(15_000));
    await expect(incomingCall(dana.page)).toContainText('Incoming call for Support', within(15_000));
    await expect(dana.page.getByRole('button', { name: 'Answer' })).toBeVisible();
    await expect(dana.page.getByRole('button', { name: 'Decline' })).toBeVisible();
    // No phone rang: the call went to the agent.
    expect((await mock.state()).dialed).toEqual([]);

    await dana.page.getByRole('button', { name: 'Answer' }).click();
    await expect(deskCall(dana.page)).toHaveText(/^On a call\. 0:0\d$/, within(15_000));
    await expect(callStatus(maya.page)).toHaveText(/^Connected to Support\. 0:0\d$/, within(15_000));
    await expect(incomingCall(dana.page)).toHaveCount(0);
    await expect(deskCall(dana.page)).toHaveText(/^On a call\. 0:0[2-9]$/, within(10_000));
    const state = await mock.state();
    expect(state.questions[0]?.question).toMatchObject({ from: { identity: 'c-maya-support' }, to: { kind: 'user', identity: 'a-dana' } });
    expect(state.questions[0]?.answer).toEqual({ action: { action: 'connectToUser', identity: 'a-dana', record: false } });
    expect(state.redirected).toEqual([]);
    expect(state.calls[0]).toMatchObject({ state: 'connected', dialed: null, number: DEPARTMENTS.support.number });

    // The agent's activity list says an agent took the call.
    await expect(activity(dana.page).getByRole('listitem').first()).toContainText('Agent', within(10_000));
    await expect(activity(dana.page).getByRole('listitem').first()).toContainText('Rings a-dana.');

    await hangUpButton(maya.page).click();
    await expect(callStatus(maya.page)).toHaveText('The call ended.');
    await expect(deskCall(dana.page)).toHaveCount(0, within(10_000));
    await expect(dana.page.getByTestId('desk-notice')).toHaveText('The call ended.');
    await expect(dana.page.getByRole('button', { name: 'Go offline' })).toBeEnabled();
    await expect.poll(async () => (await mock.state()).calls[0]?.state, within(10_000)).toBe('completed');
    expect((await mock.state()).calls[0]?.price, 'a call between two browsers has no phone price').toBeNull();
  });

  test('the agent hangs up and the customer is told the call ended', async ({ as }) => {
    const sam = await as('sam');
    await openAgentDesk(sam.page);
    await goOnline(sam.page);
    const omar = await as('omar');
    await openCustomerHome(omar.page);
    await callButton(omar.page, 'sales').click();
    await expect(incomingCall(sam.page)).toBeVisible(within(15_000));
    await sam.page.getByRole('button', { name: 'Answer' }).click();
    await expect(callStatus(omar.page)).toHaveText(/^Connected to Sales/, within(15_000));
    await expect(deskCall(sam.page)).toHaveText(/^On a call/);
    await sam.page.getByRole('button', { name: 'Hang up' }).click();
    await expect(callStatus(omar.page)).toHaveText('The call ended.', within(10_000));
    await expect(callButton(omar.page, 'sales')).toBeEnabled();
    await expect(deskCall(sam.page)).toHaveCount(0);
    await expect(sam.page.getByTestId('desk-notice')).toHaveText('The call ended.');
  });

  test('the agent can mute, and the agent microphone track follows', async ({ as }) => {
    const theo = await as('theo');
    await openAgentDesk(theo.page);
    await goOnline(theo.page);
    const maya = await as('maya');
    await openCustomerHome(maya.page);
    await radio(maya.page, 'billing').check();
    await callButton(maya.page, 'billing').click();
    await expect(incomingCall(theo.page)).toBeVisible(within(15_000));
    await theo.page.getByRole('button', { name: 'Answer' }).click();
    await expect(deskCall(theo.page)).toHaveText(/^On a call/, within(15_000));
    expect(await microphoneTracks(theo.page)).toEqual([expect.objectContaining({ label: expect.any(String), enabled: true, readyState: 'live' })]);
    await muteButton(theo.page).click();
    await expect(muteButton(theo.page)).toHaveAttribute('aria-pressed', 'true');
    expect((await microphoneTracks(theo.page))[0]).toMatchObject({ enabled: false });
    await muteButton(theo.page).click();
    await expect(muteButton(theo.page)).toHaveAttribute('aria-pressed', 'false');
    expect((await microphoneTracks(theo.page))[0]).toMatchObject({ enabled: true });
    await theo.page.getByRole('button', { name: 'Hang up' }).click();
    await expect(callStatus(maya.page)).toHaveText('The call ended.', within(10_000));
    // The agent's own call ends when the end reaches the desk, a moment after the caller sees it.
    await expect.poll(async () => (await microphoneTracks(theo.page))[0]?.readyState, within(10_000)).toBe('ended');
  });

  test('the agent declines and the customer is told that nobody is free', async ({ as }) => {
    const dana = await as('dana');
    await openAgentDesk(dana.page);
    await goOnline(dana.page);
    const omar = await as('omar');
    await openCustomerHome(omar.page);
    await radio(omar.page, 'support').check();
    await callButton(omar.page, 'support').click();
    await expect(incomingCall(dana.page)).toBeVisible(within(15_000));
    await dana.page.getByRole('button', { name: 'Decline' }).click();
    await expect(incomingCall(dana.page)).toHaveCount(0);
    await expect(callStatus(omar.page)).toHaveText(BUSY, within(10_000));
    await expect(callButton(omar.page, 'support')).toBeEnabled();
    expect((await mock.state()).calls[0]?.state).toBe('busy');
    await expect(deskCall(dana.page)).toHaveCount(0);
    // The desk is still online, and the next call rings it again.
    await expect(deskState(dana.page)).toContainText('You are online');
    await callButton(omar.page, 'support').click();
    await expect(incomingCall(dana.page)).toBeVisible(within(15_000));
  });

  test('the customer hangs up before the answer and the incoming call goes away', async ({ as }) => {
    const sam = await as('sam');
    await openAgentDesk(sam.page);
    await goOnline(sam.page);
    const maya = await as('maya');
    await openCustomerHome(maya.page);
    await callButton(maya.page, 'sales').click();
    await expect(incomingCall(sam.page)).toBeVisible(within(15_000));
    await hangUpButton(maya.page).click();
    await expect(callStatus(maya.page)).toHaveText('The call ended.');
    await expect(incomingCall(sam.page)).toHaveCount(0, within(10_000));
    await expect(deskCall(sam.page)).toHaveCount(0);
    await expect.poll(async () => (await mock.state()).calls[0]?.state, within(10_000)).toBe('completed');
    // The desk can take the next call.
    await callButton(maya.page, 'sales').click();
    await expect(incomingCall(sam.page)).toBeVisible(within(15_000));
  });

  test('an agent of another department is not rung, and the customer reaches the fallback phone', async ({ as }) => {
    const sam = await as('sam');
    await openAgentDesk(sam.page);
    await goOnline(sam.page);
    const omar = await as('omar');
    await openCustomerHome(omar.page);
    await radio(omar.page, 'support').check();
    await callButton(omar.page, 'support').click();
    await expect(callStatus(omar.page)).toHaveText(/^Connected to Support/, within(15_000));
    await expect(incomingCall(sam.page)).toHaveCount(0);
    const state = await mock.state();
    expect(state.dialed.map((entry) => entry.number)).toEqual([DEPARTMENTS.support.fallbackPhone]);
    await hangUpButton(omar.page).click();
  });

  test('when the agent goes offline the next call rings the fallback phone', async ({ as }) => {
    const dana = await as('dana');
    await openAgentDesk(dana.page);
    await goOnline(dana.page);
    await goOffline(dana.page);
    const maya = await as('maya');
    await openCustomerHome(maya.page);
    await radio(maya.page, 'support').check();
    await callButton(maya.page, 'support').click();
    await expect(callStatus(maya.page)).toHaveText(/^Connected to Support/, within(15_000));
    await expect(incomingCall(dana.page)).toHaveCount(0);
    expect((await mock.state()).questions[0]?.answer?.action.action).toBe('connectToNumber');
    await hangUpButton(maya.page).click();
  });

  test('the desk lists how each call was routed, newest first: agent, then turned away, and never the calls of another department', async ({ as }) => {
    const theo = await as('theo');
    await openAgentDesk(theo.page);
    const omar = await as('omar');
    await openCustomerHome(omar.page);
    await radio(omar.page, 'billing').check();

    // 1. Nobody is online and Billing has no fallback phone: turned away.
    await callButton(omar.page, 'billing').click();
    await expect(callStatus(omar.page)).toHaveText(BUSY, within(15_000));
    // 2. Theo goes online and answers.
    await goOnline(theo.page);
    await callButton(omar.page, 'billing').click();
    await expect(incomingCall(theo.page)).toBeVisible(within(15_000));
    await theo.page.getByRole('button', { name: 'Answer' }).click();
    await expect(callStatus(omar.page)).toHaveText(/^Connected to Billing/, within(15_000));
    await hangUpButton(omar.page).click();
    await expect(callStatus(omar.page)).toHaveText('The call ended.');

    // The list reloads every 3 seconds. Earlier tests left entries, so the two newest are the ones this test made.
    const items = activity(theo.page).getByRole('listitem');
    await expect(items.nth(0)).toContainText('Agent', within(10_000));
    await expect(items.nth(0)).toContainText('Rings a-theo.');
    await expect(items.nth(1)).toContainText('Turned away');
    await expect(items.nth(1)).toContainText('No agent was chosen for this call. The department has no fallback phone.');

    // A Sales call is a fallback phone entry on the Sales desk and does not appear on the Billing desk.
    const maya = await as('maya');
    await openCustomerHome(maya.page);
    await callButton(maya.page, 'sales').click();
    await expect(callStatus(maya.page)).toHaveText(/^Connected to Sales/, within(15_000));
    await hangUpButton(maya.page).click();
    const sam = await as('sam');
    await openAgentDesk(sam.page);
    const salesItems = activity(sam.page).getByRole('listitem');
    await expect(salesItems.first()).toContainText('Fallback phone', within(10_000));
    await expect(salesItems.first()).toContainText('No agent was chosen for this call. The fallback phone rings.');
    const billing = ((await (await theo.request.get('/api/activity')).json()) as { entries: { department: string; outcome: string }[] }).entries;
    const sales = ((await (await sam.request.get('/api/activity')).json()) as { entries: { department: string; outcome: string }[] }).entries;
    expect(billing.length).toBeGreaterThanOrEqual(2);
    expect(billing.every((entry) => entry.department === 'billing')).toBe(true);
    expect(sales.every((entry) => entry.department === 'sales')).toBe(true);
    expect(billing.slice(0, 2).map((entry) => entry.outcome)).toEqual(['agent', 'rejected']);
    expect(sales[0]?.outcome).toBe('fallback');
  });
});
