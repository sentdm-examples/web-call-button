import { DEPARTMENTS, within } from '../support/env';
import { expect, test } from '../support/exclusive';
import { mock } from '../support/mock';
import { callButton, callStatus, hangUpButton, microphoneTracks, muteButton, openCustomerHome, placeCall, radio, recordStatus, statusLog } from '../support/ui';

// A customer calls and no agent is online, so the app's callback answers connectToNumber and the simulated fallback phone rings. In the browser the SDK is the
// simulation of lib/sim/voice-client.ts: it opens the microphone for real (Chrome's fake one), and the mock of Sent plays the network and the phone.
// Each test starts from an empty mock and with every agent offline (support/exclusive.ts).
test.describe('a call that rings the fallback phone', () => {
  test('the status runs from preparing to calling to connected with a timer, then the call ends and the mock saw the whole call', async ({ as }) => {
    const { page } = await as('maya');
    // The token request is held for a moment, so the first status is on screen long enough to be seen.
    await page.route('**/api/voice-token', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await openCustomerHome(page);
    await radio(page, 'support').check();
    await recordStatus(page);
    await callButton(page, 'support').click();

    // Nothing here waits for a text that is on screen for a moment: the MutationObserver of recordStatus keeps every text, however briefly it showed, and the
    // list is compared at the end. A slow machine can delay the test between two steps, and the list still holds each of them.
    await expect(callStatus(page)).toHaveText(/^Connected to Support\. \d+:\d\d$/, within(15_000));
    await expect(callStatus(page)).toHaveText(/^Connected to Support\. 0:(0[2-9]|[1-5]\d)$/, within(10_000));
    await expect(hangUpButton(page)).toBeVisible();
    await expect(callButton(page)).toHaveCount(0);

    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    await expect(callButton(page, 'support')).toBeEnabled();
    await expect(hangUpButton(page)).toHaveCount(0);
    expect(await statusLog(page)).toEqual(['', 'Getting ready to call.', 'Calling Support. Waiting for someone to pick up.', 'Connected to Support. #', 'The call ended.']);

    // The mock of Sent saw the signed question, the answer of the app, the number it dialed and the price.
    await expect.poll(async () => (await mock.state()).calls[0]?.state, within(10_000)).toBe('completed');
    const state = await mock.state();
    expect(state.tokens).toBe(1);
    expect(state.instances).toContainEqual({ identity: 'c-maya-support', number: DEPARTMENTS.support.number, online: expect.any(Boolean) });
    expect(state.questions).toHaveLength(1);
    const [asked] = state.questions;
    expect(asked?.status).toBe(200);
    expect(asked?.question).toMatchObject({ type: 'call.request', number: DEPARTMENTS.support.number, direction: 'outbound', from: { kind: 'user', identity: 'c-maya-support' }, to: { kind: 'user', identity: 'team-support' } });
    expect(asked?.answer).toEqual({ action: { action: 'connectToNumber', number: DEPARTMENTS.support.fallbackPhone, callerId: DEPARTMENTS.support.number, dialTimeoutSeconds: 25, record: false } });
    expect(state.dialed).toEqual([expect.objectContaining({ number: DEPARTMENTS.support.fallbackPhone, callerId: DEPARTMENTS.support.number, behavior: 'answer' })]);
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]).toMatchObject({ number: DEPARTMENTS.support.number, state: 'completed', dialed: DEPARTMENTS.support.fallbackPhone, failureReason: null });
    expect(state.calls[0]?.durationSeconds).toBeGreaterThanOrEqual(2);
    expect(state.calls[0]?.price, 'the call has a price once it ended').toBeGreaterThan(0);
  });

  test('a call to Sales rings the Sales fallback phone with the Sales number as caller id', async ({ as }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales\. 0:0\d$/, within(15_000));
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    await expect.poll(async () => (await mock.state()).calls[0]?.state, within(10_000)).toBe('completed');
    const state = await mock.state();
    expect(state.questions[0]?.question).toMatchObject({ number: DEPARTMENTS.sales.number, from: { identity: 'c-omar-sales' }, to: { identity: 'team-sales' } });
    expect(state.questions[0]?.answer?.action).toMatchObject({ action: 'connectToNumber', number: DEPARTMENTS.sales.fallbackPhone, callerId: DEPARTMENTS.sales.number });
    expect(state.dialed.map((entry) => entry.number)).toEqual([DEPARTMENTS.sales.fallbackPhone]);
  });

  test('the fake microphone really is opened, mute disables its track and unmute enables it, and hanging up releases it', async ({ as, browserName }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    expect(await microphoneTracks(page)).toEqual([]);
    await placeCall(page, 'support');
    await expect(callStatus(page)).toHaveText(/^Connected to Support/, within(15_000));

    const [permission, track, ...others] = await microphoneTracks(page);
    expect(others, 'two streams: one opened to ask for the permission before the route, one for the call').toEqual([]);
    expect(permission, 'the first stream was let go at once').toMatchObject({ readyState: 'ended' });
    // Only Chrome names its fake device "Fake"; the other engines name theirs in their own way.
    if (browserName === 'chromium') expect(track?.label).toMatch(/fake/i);
    expect(track).toMatchObject({ enabled: true, readyState: 'live' });

    const mute = muteButton(page);
    await expect(mute).toHaveAccessibleName('Mute');
    await expect(mute).toHaveAttribute('aria-pressed', 'false');
    await mute.click();
    await expect(mute).toHaveAccessibleName('Unmute');
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    expect((await microphoneTracks(page)).at(-1), 'the track is disabled while muted').toMatchObject({ enabled: false, readyState: 'live' });
    // The call goes on while muted.
    await expect(callStatus(page)).toHaveText(/^Connected to Support/);

    await mute.click();
    await expect(mute).toHaveAccessibleName('Mute');
    await expect(mute).toHaveAttribute('aria-pressed', 'false');
    expect((await microphoneTracks(page)).at(-1)).toMatchObject({ enabled: true, readyState: 'live' });

    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    expect((await microphoneTracks(page)).at(-1), 'the track is stopped after the call').toMatchObject({ readyState: 'ended' });
  });

  test('hanging up while the phone is still ringing ends the call as completed', async ({ as }) => {
    await mock.phone(DEPARTMENTS.sales.fallbackPhone as string, 'noanswer');
    const { page } = await as('maya');
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText('Calling Sales. Waiting for someone to pick up.', within(15_000));
    await expect.poll(async () => (await mock.state()).dialed.length, within(10_000)).toBe(1);
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    await expect(callButton(page, 'sales')).toBeEnabled();
    await expect.poll(async () => (await mock.state()).calls[0]?.state, within(10_000)).toBe('completed');
    expect((await mock.state()).calls[0]?.price, 'a call that never connected has no price').toBeNull();
  });

  test('a call that is live cannot be doubled: the call button is gone and a double click on it places one call', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await callButton(page, 'sales').dblclick();
    await expect(hangUpButton(page)).toBeVisible(within(15_000));
    await expect(page.getByRole('button', { name: /^Call / })).toHaveCount(0);
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    expect((await mock.state()).calls).toHaveLength(1);
    expect((await mock.state()).questions).toHaveLength(1);
  });

  test('a second call after the first reuses the registration: one token, two calls', async ({ as }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    for (const attempt of [1, 2]) {
      await callButton(page, 'sales').click();
      await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
      await hangUpButton(page).click();
      await expect(callStatus(page)).toHaveText('The call ended.');
      await expect(callButton(page, 'sales')).toBeEnabled();
      expect((await mock.state()).calls, `after call ${attempt}`).toHaveLength(attempt);
    }
    const state = await mock.state();
    expect(state.tokens).toBe(1);
    expect(state.instances.filter((entry) => entry.identity === 'c-omar-sales' && entry.online), 'one browser registered').toHaveLength(1);
    expect(state.questions.map((entry) => entry.status)).toEqual([200, 200]);
  });

  test('switching the department registers again: a token for each department, each bound to its own number', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    expect((await mock.state()).tokens).toBe(1);

    await radio(page, 'support').check();
    await expect(callStatus(page), 'the status of the earlier call is gone with its department').toHaveText('');
    await callButton(page, 'support').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Support/, within(15_000));
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');

    const state = await mock.state();
    expect(state.tokens).toBe(2);
    // The mock keeps the instances of browsers that closed in earlier tests, so this looks for the two registrations rather than counting.
    expect(state.instances).toContainEqual({ identity: 'c-maya-sales', number: DEPARTMENTS.sales.number, online: expect.any(Boolean) });
    expect(state.instances).toContainEqual({ identity: 'c-maya-support', number: DEPARTMENTS.support.number, online: true });
    expect(state.instances.filter((entry) => entry.identity.startsWith('c-maya-') && entry.number !== DEPARTMENTS[entry.identity.slice(7) as 'sales' | 'support'].number)).toEqual([]);
    expect(state.questions.map((entry) => entry.question.number).sort()).toEqual([DEPARTMENTS.sales.number, DEPARTMENTS.support.number]);
    expect(state.dialed.map((entry) => entry.number).sort()).toEqual([DEPARTMENTS.sales.fallbackPhone, DEPARTMENTS.support.fallbackPhone]);
  });

  test('the department cannot be changed during a live call', async ({ as }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    for (const department of ['sales', 'support', 'billing'] as const) await expect(radio(page, department)).toBeDisabled();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/);
    await hangUpButton(page).click();
    await expect(callStatus(page)).toHaveText('The call ended.');
    for (const department of ['sales', 'support', 'billing'] as const) await expect(radio(page, department)).toBeEnabled();
  });

  test('the token is renewed before it expires, the call stays up, and the registration is the same one', async ({ as }) => {
    const { page } = await as('maya');
    const tokenRequests: string[] = [];
    page.on('request', (request) => request.url().includes('/api/voice-token') && tokenRequests.push(request.url()));
    // The app's token lasts 300 seconds and the SDK renews at 80 percent of that. A fake clock moves the page past it, instead of waiting four minutes.
    await page.clock.install();
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    expect(tokenRequests).toHaveLength(1);
    await page.clock.fastForward(241_000);
    await expect.poll(() => tokenRequests.length, within(15_000)).toBe(2);
    await expect.poll(async () => (await mock.state()).tokens, within(15_000)).toBe(2);
    const state = await mock.state();
    expect(state.instances.filter((entry) => entry.identity === 'c-maya-sales' && entry.online), 'renewing keeps the registration').toHaveLength(1);
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/);
    await expect(hangUpButton(page)).toBeVisible();
  });
});
