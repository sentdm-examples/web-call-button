import { BASE_URL, PASSPHRASE } from '../support/env';
import { expect, test } from '../support/test';
import { callButton, deskState, goOnlineButton, hydrated, openAgentDesk, openCustomerHome, radio, signInError } from '../support/ui';

// Safari on macOS does not Tab to links and buttons unless the user turns that setting on, and WebKit follows it, so the order of the stops cannot be
// walked with the Tab key there. Chrome and Firefox run these tests.
test.skip(({ browserName }) => browserName === 'webkit', 'WebKit does not Tab to links and buttons, as Safari on macOS does not by default');

// Operation with the keyboard only, the order of the stops, and the accessible names of the controls, read through getByRole. Nothing here places a call.
// The keyboard walk through a call is in keyboard.exclusive.spec.ts.
test.describe('the keyboard', () => {
  test('the sign in form can be filled and sent with the keyboard alone, in the order of the page', async ({ fresh }) => {
    const { page } = await fresh();
    await page.goto('/sign-in');
    await hydrated(page);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Juniper Home Services' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('User', { exact: true })).toBeFocused();
    await page.keyboard.type('maya');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Passphrase', { exact: true })).toBeFocused();
    await page.keyboard.type(PASSPHRASE);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Show passphrase' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${BASE_URL}/`);
  });

  test('on the call page the stops are the skip link, the brand link, Sign out, the department group and the call button', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Juniper Home Services' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(radio(page, 'sales'), 'the group is one stop, on the chosen radio').toBeFocused();
    await page.keyboard.press('Tab');
    await expect(callButton(page, 'sales')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(radio(page, 'sales')).toBeFocused();
  });

  test('the arrow keys move through the departments, choose them, and wrap around', async ({ as }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    await radio(page, 'sales').focus();
    await page.keyboard.press('ArrowDown');
    await expect(radio(page, 'support')).toBeFocused();
    await expect(radio(page, 'support')).toBeChecked();
    await expect(callButton(page, 'support')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(radio(page, 'billing')).toBeChecked();
    await expect(callButton(page, 'billing')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(radio(page, 'sales'), 'wraps from the last to the first').toBeChecked();
    await page.keyboard.press('ArrowUp');
    await expect(radio(page, 'billing'), 'wraps from the first to the last').toBeChecked();
    // A new department gets a new client, and the call button is disabled for a moment until it exists. Tab skips a disabled button.
    await expect(callButton(page, 'billing')).toBeEnabled();
    await page.keyboard.press('Tab');
    await expect(callButton(page, 'billing')).toBeFocused();
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(1);
  });

  test('the controls of the call page have these accessible names and no others', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    expect(await page.getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.textContent))).toEqual(['Sign out', 'Call Sales']);
    expect(await page.getByRole('link').evaluateAll((nodes) => nodes.map((node) => node.textContent))).toEqual(['Skip to content', 'Juniper Home Services']);
    await expect(page.getByRole('group', { name: 'Who do you need?' }).getByRole('radio')).toHaveCount(3);
    await expect(page.getByTestId('call-status')).toHaveAccessibleName('');
    await expect(page.getByRole('region', { name: 'Talk to a person' })).toBeVisible();
  });

  test('the controls of the agent desk have these accessible names and no others', async ({ as }) => {
    const { page } = await as('theo');
    await openAgentDesk(page);
    expect(await page.getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.textContent))).toEqual(['Sign out', 'Go online']);
    // The state of the desk and the notice line, which is empty until something happens. The call line is only there during a call.
    await expect(page.getByRole('status')).toHaveCount(2);
    await expect(deskState(page)).toBeVisible();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(goOnlineButton(page)).toBeFocused();
  });

  test('Sign out works with the keyboard', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await page.getByRole('button', { name: 'Sign out' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${BASE_URL}/sign-in`);
  });

  test('the sign in form has a visible error that a screen reader is told about, and the fields keep what was typed', async ({ fresh, problems }) => {
    problems.allow(/HTTP 401 POST \/api\/session/);
    const { page } = await fresh();
    await page.goto('/sign-in');
    await hydrated(page);
    await page.getByLabel('User', { exact: true }).fill('maya');
    await page.getByLabel('Passphrase', { exact: true }).fill('wrong wrong');
    await page.getByLabel('Passphrase', { exact: true }).press('Enter');
    await expect(signInError(page)).toContainText('Could not sign in');
    await expect(signInError(page)).toContainText('The user or the passphrase is not right.');
    await expect(page.getByLabel('User', { exact: true })).toHaveValue('maya');
  });
});
