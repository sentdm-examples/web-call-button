import { within } from '../support/env';
import { expect, test } from '../support/exclusive';
import { callButton, callStatus, deskCall, goOfflineButton, goOnlineButton, hangUpButton, incomingCall, muteButton, openAgentDesk, openCustomerHome, radio } from '../support/ui';

// Safari on macOS does not Tab to links and buttons unless the user turns that setting on, and WebKit follows it. Chrome and Firefox run these tests.
test.skip(({ browserName }) => browserName === 'webkit', 'WebKit does not Tab to links and buttons, as Safari on macOS does not by default');

// A call made and answered with the keyboard only, and where the focus goes when the button that was pressed is replaced by others. Without that, the focus
// falls to the top of the page and a keyboard user has to start again from the skip link.
test.describe('a call with the keyboard only', () => {
  test('the customer picks Support with the arrow keys, calls with Enter, mutes with Space, and hangs up with Enter, and the focus follows', async ({ as }) => {
    const { page } = await as('omar');
    await openCustomerHome(page);
    await radio(page, 'sales').focus();
    await page.keyboard.press('ArrowDown');
    await expect(radio(page, 'support')).toBeChecked();
    // A new department gets a new client, and the call button is disabled for a moment until it exists. Tab skips a disabled button.
    await expect(callButton(page, 'support')).toBeEnabled();
    await page.keyboard.press('Tab');
    await expect(callButton(page, 'support')).toBeFocused();
    await page.keyboard.press('Enter');

    // The call button is replaced by Mute and Hang up, and the focus goes to Hang up.
    await expect(hangUpButton(page)).toBeFocused(within(15_000));
    await expect(callStatus(page)).toHaveText(/^Connected to Support/, within(15_000));
    await page.keyboard.press('Shift+Tab');
    await expect(muteButton(page)).toBeFocused();
    await page.keyboard.press('Space');
    await expect(muteButton(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(muteButton(page)).toBeFocused();
    await page.keyboard.press('Space');
    await expect(muteButton(page)).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Tab');
    await expect(hangUpButton(page)).toBeFocused();
    await page.keyboard.press('Enter');

    // The focus is back on the call button, not lost.
    await expect(callStatus(page)).toHaveText('The call ended.');
    await expect(callButton(page, 'support')).toBeFocused();
    await expect(radio(page, 'support')).toBeEnabled();
  });

  test('the focus goes back to the call button when the call cannot be made', async ({ as }) => {
    const { page } = await as('maya');
    await openCustomerHome(page);
    await radio(page, 'billing').check();
    await expect(callButton(page, 'billing')).toBeEnabled();
    await callButton(page, 'billing').focus();
    await page.keyboard.press('Enter');
    await expect(callStatus(page)).toHaveText(/^Nobody is free/, within(15_000));
    await expect(callButton(page, 'billing')).toBeFocused();
  });

  test('the agent goes online, answers and hangs up with the keyboard, and the focus follows each change', async ({ as }) => {
    const dana = await as('dana');
    await openAgentDesk(dana.page);
    await goOnlineButton(dana.page).focus();
    await dana.page.keyboard.press('Enter');
    await expect(goOfflineButton(dana.page)).toBeFocused(within(15_000));

    const maya = await as('maya');
    await openCustomerHome(maya.page);
    await radio(maya.page, 'support').check();
    await callButton(maya.page, 'support').click();
    await expect(incomingCall(dana.page)).toBeVisible(within(15_000));
    // The alert is announced and does not take the focus, so the agent stays where they were. Answer and Decline are the next stops.
    await expect(goOfflineButton(dana.page)).toBeFocused();
    await dana.page.keyboard.press('Tab');
    await expect(dana.page.getByRole('button', { name: 'Answer' })).toBeFocused();
    await dana.page.keyboard.press('Tab');
    await expect(dana.page.getByRole('button', { name: 'Decline' })).toBeFocused();
    await dana.page.keyboard.press('Shift+Tab');
    await dana.page.keyboard.press('Enter');

    await expect(deskCall(dana.page)).toHaveText(/^On a call/, within(15_000));
    await expect(dana.page.getByRole('button', { name: 'Hang up' })).toBeFocused();
    await dana.page.keyboard.press('Enter');
    await expect(deskCall(dana.page)).toHaveCount(0, within(10_000));
    await expect(goOfflineButton(dana.page)).toBeFocused();
    await dana.page.keyboard.press('Enter');
    await expect(goOnlineButton(dana.page)).toBeFocused(within(15_000));
  });
});
