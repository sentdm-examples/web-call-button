import type { Page } from '@playwright/test';
import { DEPARTMENTS, within } from '../support/env';
import { expect, test } from '../support/exclusive';
import type { Session } from '../support/test';
import { mock } from '../support/mock';
import { callButton, callStatus, goOnline, hangUpButton, incomingCall, openAgentDesk, openCustomerHome, radio } from '../support/ui';

// Sent rings the user the browser DIALED. The first design had the customer dial `team-<department>` and the callback answer connectToUser for an agent. A live
// run and a probe on 2026-12-22 showed that rings nobody: the call ended as no answer after 10 seconds. The page now asks POST /api/route first, which names the
// agent who has waited longest (a-<user>) or, with nobody up, the team address, and dials that. The tests here pin that design.
const BUSY = 'Nobody is free to take the call right now. Try again in a few minutes.';

// Counts the requests a page makes to a path, and remembers what each route answer said.
function watchRoute(page: Page) {
  const asked: { department: string }[] = [];
  const answers: { to: string; agent: boolean }[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/route') && request.method() === 'POST') asked.push(request.postDataJSON() as { department: string });
  });
  page.on('response', async (response) => {
    if (response.url().endsWith('/api/route') && response.status() === 200) answers.push((await response.json()) as { to: string; agent: boolean });
  });
  return { asked, answers };
}

test.describe('the page dials the agent the app chose', () => {
  test('with an agent online the question names that agent, the answer is connectToUser for the same agent, nobody is redirected, and the desk rings', async ({ as }) => {
    // This is the defect of the first design: the question said team-support, the answer said a-dana, and Sent rang nobody. The mock behaves like Sent there,
    // so with the old behavior `redirected` holds the call, the desk never gets Incoming call, and the call ends as no answer.
    const dana = await as('dana');
    await openAgentDesk(dana.page);
    await goOnline(dana.page);
    const maya = await as('maya');
    const route = watchRoute(maya.page);
    await openCustomerHome(maya.page);
    await radio(maya.page, 'support').check();
    await callButton(maya.page, 'support').click();

    await expect(incomingCall(dana.page)).toContainText('Incoming call for Support', within(15_000));
    const ringing = await mock.state();
    expect(ringing.questions).toHaveLength(1);
    expect(ringing.questions[0]?.question).toMatchObject({ direction: 'outbound', number: DEPARTMENTS.support.number, from: { kind: 'user', identity: 'c-maya-support' }, to: { kind: 'user', identity: 'a-dana' } });
    expect(ringing.questions[0]?.answer).toEqual({ action: { action: 'connectToUser', identity: 'a-dana', record: false } });
    expect(ringing.redirected, 'the answer names the user that was dialed').toEqual([]);
    expect(ringing.dialed, 'no phone rang').toEqual([]);
    expect(route.asked).toEqual([{ department: 'support' }]);
    expect(route.answers).toEqual([{ to: 'a-dana', agent: true }]);

    await dana.page.getByRole('button', { name: 'Answer' }).click();
    await expect(callStatus(maya.page)).toHaveText(/^Connected to Support\. 0:0\d$/, within(15_000));
    expect((await mock.state()).calls[0]).toMatchObject({ state: 'connected', dialed: null });
    await hangUpButton(maya.page).click();
  });

  test('the call does not wait out the ring time: with an agent online the desk rings within a few seconds, not after ten', async ({ as }) => {
    const sam = await as('sam');
    await openAgentDesk(sam.page);
    await goOnline(sam.page);
    const omar = await as('omar');
    await openCustomerHome(omar.page);
    const started = Date.now();
    await callButton(omar.page, 'sales').click();
    await expect(incomingCall(sam.page)).toBeVisible(within(9000));
    expect(Date.now() - started).toBeLessThan(9000 * (Number(process.env.E2E_TIMEOUT_FACTOR) || 1));
    expect((await mock.state()).calls.map((call) => call.state)).not.toContain('noAnswer');
    await omar.page.getByRole('button', { name: 'Hang up' }).click();
  });

  test('with nobody online the page dials the team address, and the app answers the fallback phone', async ({ as }) => {
    const { page } = await as('omar');
    const route = watchRoute(page);
    await openCustomerHome(page);
    await radio(page, 'support').check();
    await callButton(page, 'support').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Support/, within(15_000));
    const state = await mock.state();
    expect(route.answers).toEqual([{ to: 'team-support', agent: false }]);
    expect(state.questions[0]?.question).toMatchObject({ to: { kind: 'user', identity: 'team-support' } });
    expect(state.questions[0]?.answer?.action).toMatchObject({ action: 'connectToNumber', number: DEPARTMENTS.support.fallbackPhone });
    expect(state.redirected).toEqual([]);
    await hangUpButton(page).click();
  });

  test('the page asks /api/route before every call, with the department it shows, and again on a second call', async ({ as }) => {
    const { page } = await as('maya');
    const route = watchRoute(page);
    await openCustomerHome(page);
    expect(route.asked, 'opening the page asks nothing').toEqual([]);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    expect(route.asked).toEqual([{ department: 'sales' }]);
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    expect(route.asked, 'a second call asks again, because who is up may have changed').toEqual([{ department: 'sales' }, { department: 'sales' }]);
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    await radio(page, 'support').check();
    await callButton(page, 'support').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Support/, within(15_000));
    expect(route.asked.map((entry) => entry.department)).toEqual(['sales', 'sales', 'support']);
    await hangUpButton(page).click();
    expect((await mock.state()).tokens, 'registering is not repeated for the second call').toBe(2);
  });

  test('the second call follows who is up now: the first rings the phone, then the agent goes online and the second rings the desk', async ({ as }) => {
    const { page } = await as('omar');
    const route = watchRoute(page);
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');

    const sam = await as('sam');
    await openAgentDesk(sam.page);
    await goOnline(sam.page);
    await callButton(page, 'sales').click();
    await expect(incomingCall(sam.page)).toBeVisible(within(15_000));
    expect(route.answers).toEqual([{ to: 'team-sales', agent: false }, { to: 'a-sam', agent: true }]);
    const state = await mock.state();
    expect(state.questions.map((entry) => entry.question.to.identity).reverse()).toEqual(['team-sales', 'a-sam']);
    await page.getByRole('button', { name: 'Hang up' }).click();
  });

  test('a route request that fails shows the message, places no call, and the button works again', async ({ as, problems }) => {
    problems.allow(/HTTP 503 POST \/api\/route/);
    const { page } = await as('maya');
    await openCustomerHome(page);
    await page.route('**/api/route', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'The app could not choose.' }) }));
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText('The app could not choose.', within(15_000));
    await expect(callButton(page, 'sales')).toBeEnabled();
    expect((await mock.state()).calls).toEqual([]);
    await page.unroute('**/api/route');
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    await hangUpButton(page).click();
  });
});

test.describe('an agent goes offline between the route answer and the callback', () => {
  // The agent is online for the server (a heartbeat through the API, so no desk page sends another one while the test holds the request). The page gets the
  // route answer, which names the agent, and the test holds that answer back, takes the agent offline, and lets it through. The page then dials the agent.
  async function raceFor(department: 'support' | 'billing', agent: 'dana' | 'theo', customer: 'maya' | 'omar', as: (user: 'dana' | 'theo' | 'maya' | 'omar') => Promise<Session>) {
    const desk = await as(agent);
    expect((await desk.request.post('/api/presence', { data: {} })).status()).toBe(200);
    const { page } = await as(customer);
    await openCustomerHome(page);
    await radio(page, department).check();
    await expect(callButton(page, department)).toBeEnabled();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let answered: { to: string; agent: boolean } | null = null;
    await page.route('**/api/route', async (route) => {
      const response = await route.fetch();
      answered = (await response.json()) as { to: string; agent: boolean };
      await held;
      await route.fulfill({ response });
    });
    await callButton(page, department).click();
    await expect.poll(() => answered, within(10_000)).not.toBeNull();
    expect(answered, 'the route answer named the agent').toEqual({ to: `a-${agent}`, agent: true });
    expect((await desk.request.delete('/api/presence')).status()).toBe(200);
    release();
    return page;
  }

  test('the call falls back to the phone when the department has one', async ({ as }) => {
    const page = await raceFor('support', 'dana', 'maya', as);
    await expect(callStatus(page)).toHaveText(/^Connected to Support\. 0:0\d$/, within(15_000));
    const state = await mock.state();
    expect(state.questions).toHaveLength(1);
    expect(state.questions[0]?.question).toMatchObject({ to: { kind: 'user', identity: 'a-dana' } });
    expect(state.questions[0]?.answer?.action).toMatchObject({ action: 'connectToNumber', number: DEPARTMENTS.support.fallbackPhone });
    expect(state.dialed.map((entry) => entry.number)).toEqual([DEPARTMENTS.support.fallbackPhone]);
    expect(state.redirected).toEqual([]);
    await hangUpButton(page).click();
  });

  test('the call ends as busy, with the busy message, when the department has no fallback phone', async ({ as }) => {
    const page = await raceFor('billing', 'theo', 'omar', as);
    await expect(callStatus(page)).toHaveText(BUSY, within(15_000));
    const state = await mock.state();
    expect(state.questions[0]?.question).toMatchObject({ to: { kind: 'user', identity: 'a-theo' } });
    expect(state.questions[0]?.answer).toEqual({ action: { action: 'reject', reason: 'busy' } });
    expect(state.dialed).toEqual([]);
    expect(state.calls[0]).toMatchObject({ state: 'busy' });
    await expect(callButton(page, 'billing')).toBeEnabled();
  });
});

// Two agents of one department taking calls in turn by the longest wait is not tested here. The demo has one agent for each department (sam for Sales, dana for
// Support, theo for Billing), so a browser test cannot put two agents of one department online. The order is covered at the unit level in tests/handlers.test.ts
// ("goes round the agents by longest wait, over several calls").
