import { audit } from '../support/axe';
import { within } from '../support/env';
import { expect, test } from '../support/exclusive';
import { callButton, callStatus, deskCall, goOffline, hangUpButton, incomingCall, muteButton, noSidewaysScroll, openAgentDesk, openCustomerHome, radio } from '../support/ui';

// A phone: 390 by 844 pixels, touch, Chrome with its fake microphone. Pages fit without sideways scrolling, controls are big enough for a finger, and a call
// is placed, muted, answered and ended with taps. This project runs after the Chrome project and before the exclusive one, one test at a time, because it
// places calls too (the exclusive fixture starts each test with every agent offline and an empty mock).
test.describe('on a phone', () => {
  test('the page asks the browser for a screen sized layout, and the project really is 390 wide with touch', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    // WebKit reports no touch points for a touch profile, so its coarse pointer and touch events count as well.
    expect(await page.evaluate(() => ({ width: window.innerWidth, touch: navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window }))).toEqual({ width: 390, touch: true });
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /width=device-width/);
  });

  test('the sign in page, the call page, the agent desk and the 404 page fit the screen', async ({ as, fresh, problems }) => {
    problems.allow(/HTTP 404 GET \/no-such-page/);
    const nobody = await fresh();
    await nobody.page.goto('/sign-in');
    await expect(nobody.page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    expect(await noSidewaysScroll(nobody.page), 'the sign in page').toBe(true);
    await nobody.page.goto('/no-such-page');
    expect(await noSidewaysScroll(nobody.page), 'the 404 page').toBe(true);

    const customer = await as('maya');
    await openCustomerHome(customer.page);
    expect(await noSidewaysScroll(customer.page), 'the call page').toBe(true);
    const agent = await as('sam');
    await openAgentDesk(agent.page);
    expect(await noSidewaysScroll(agent.page), 'the agent desk').toBe(true);
  });

  test('the buttons and the department choices are big enough to touch', async ({ as }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    const boxes = {
      callButton: await callButton(page).boundingBox(),
      signOut: await page.getByRole('button', { name: 'Sign out' }).boundingBox(),
      sales: await page.locator('label.option').nth(0).boundingBox(),
      support: await page.locator('label.option').nth(1).boundingBox(),
      billing: await page.locator('label.option').nth(2).boundingBox(),
    };
    for (const [name, box] of Object.entries(boxes)) {
      expect(box, name).not.toBeNull();
      expect(box?.height ?? 0, `${name} is at least 40 pixels high`).toBeGreaterThanOrEqual(40);
      expect(box?.width ?? 0, `${name} is at least 40 pixels wide`).toBeGreaterThanOrEqual(40);
    }
    // The rows of the department group do not overlap, so a tap lands on one choice.
    expect((boxes.support?.y ?? 0) >= (boxes.sales?.y ?? 0) + (boxes.sales?.height ?? 0) - 1).toBe(true);
    expect((boxes.billing?.y ?? 0) >= (boxes.support?.y ?? 0) + (boxes.support?.height ?? 0) - 1).toBe(true);
  });

  test('a customer picks a department, calls, mutes and hangs up with taps, and the page never scrolls sideways', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await page.locator('label.option', { hasText: 'Support' }).tap();
    await expect(radio(page, 'support')).toBeChecked();
    await callButton(page, 'support').tap();
    await expect(callStatus(page)).toHaveText(/^Connected to Support\. 0:0\d$/, within(15_000));
    expect(await noSidewaysScroll(page)).toBe(true);
    const buttons = [await muteButton(page).boundingBox(), await hangUpButton(page).boundingBox()];
    for (const box of buttons) expect(box && box.x >= 0 && box.x + box.width <= 390 && box.height >= 40, 'Mute and Hang up are on the screen and big enough').toBe(true);
    await muteButton(page).tap();
    await expect(muteButton(page)).toHaveAttribute('aria-pressed', 'true');
    await audit(page, 'the call page on a phone, connected and muted');
    await hangUpButton(page).tap();
    await expect(callStatus(page)).toHaveText('The call ended.');
    await expect(callButton(page, 'support')).toBeVisible();
  });

  test('a long message wraps inside the card', async ({ as }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    await radio(page, 'billing').check();
    await callButton(page, 'billing').tap();
    await expect(callStatus(page)).toHaveText('Nobody is free to take the call right now. Try again in a few minutes.', within(15_000));
    const fits = await callStatus(page).evaluate((node) => node.scrollWidth <= node.clientWidth + 1 && node.getBoundingClientRect().right <= window.innerWidth);
    expect(fits).toBe(true);
    expect(await noSidewaysScroll(page)).toBe(true);
  });

  test('an agent goes online, answers an incoming call and hangs up with taps', async ({ as }) => {
    const agent = await as('dana');
    await openAgentDesk(agent.page);
    await agent.page.getByRole('button', { name: 'Go online' }).tap();
    await expect(agent.page.getByTestId('desk-state')).toContainText('You are online', within(15_000));
    const customer = await as('maya');
    await openCustomerHome(customer.page);
    await radio(customer.page, 'support').check();
    await callButton(customer.page, 'support').tap();
    await expect(incomingCall(agent.page)).toBeVisible(within(15_000));
    expect(await noSidewaysScroll(agent.page)).toBe(true);
    await audit(agent.page, 'the agent desk on a phone with an incoming call');
    await agent.page.getByRole('button', { name: 'Answer' }).tap();
    await expect(deskCall(agent.page)).toHaveText(/^On a call/, within(15_000));
    await expect(callStatus(customer.page)).toHaveText(/^Connected to Support/, within(15_000));
    await agent.page.getByRole('button', { name: 'Hang up' }).tap();
    await expect(callStatus(customer.page)).toHaveText('The call ended.', within(10_000));
    await goOffline(agent.page);
  });
});
