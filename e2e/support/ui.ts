import { expect, type Page } from '@playwright/test';
import { DEPARTMENTS, type DepartmentId, PASSPHRASE, within } from './env';

// Selectors the specs share. They use roles, labels and the data-testid hooks of the app, never CSS classes.
export const callButton = (page: Page, department?: DepartmentId) => page.getByRole('button', { name: department ? `Call ${DEPARTMENTS[department].label}` : /^Call / });
export const hangUpButton = (page: Page) => page.getByRole('button', { name: 'Hang up' });
export const muteButton = (page: Page) => page.getByRole('button', { name: /^(Mute|Unmute)$/ });
export const callStatus = (page: Page) => page.getByTestId('call-status');
export const radio = (page: Page, department: DepartmentId) => page.getByRole('radio', { name: new RegExp(`^${DEPARTMENTS[department].label}`) });
// One department choice: the label with its name, the line under it and the pill. The accessible name of the radio is the text of this label.
export const option = (page: Page, department: DepartmentId) => page.locator('label.option').filter({ has: page.locator('strong', { hasText: new RegExp(`^${DEPARTMENTS[department].label}$`) }) });
export const availability = (page: Page, department: DepartmentId) => option(page, department).locator('.sub');
export const departmentGroup = (page: Page) => page.getByRole('group', { name: 'Who do you need?' });

export const deskState = (page: Page) => page.getByTestId('desk-state');
export const deskCall = (page: Page) => page.getByTestId('desk-call');
export const activity = (page: Page) => page.getByTestId('activity');
export const goOfflineButton = (page: Page) => page.getByRole('button', { name: 'Go offline' });
export const goOnlineButton = (page: Page) => page.getByRole('button', { name: 'Go online' });
export const incomingCall = (page: Page) => page.getByRole('alert').filter({ hasText: 'Incoming call' });
// Next.js keeps an empty alert of its own for route changes, so an empty one does not count.
export const alerts = (page: Page) => page.getByRole('alert').filter({ hasText: /\S/ });
// The message of a refused sign in: a heading line and the sentence from the server.
export const signInError = (page: Page) => page.locator('.error-note[role="alert"]');

// Waits until React has taken over the first form or button of the page. A press before that would act on the server rendered markup.
export const hydrated = (page: Page) => page.waitForFunction(() => Object.keys(document.querySelector('main button, main form') ?? {}).some((key) => key.startsWith('__reactProps')));

export async function signInWithForm(page: Page, user: string, passphrase = PASSPHRASE) {
  await page.goto('/sign-in');
  await hydrated(page);
  await page.getByLabel('User', { exact: true }).fill(user);
  await page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function openCustomerHome(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('How can we help');
  await expect(callButton(page)).toBeEnabled();
  await hydrated(page);
}

export async function openAgentDesk(page: Page) {
  await page.goto('/agent');
  await expect(page.getByRole('heading', { level: 1, name: 'Agent desk' })).toBeVisible();
  await hydrated(page);
}

export async function goOnline(page: Page) {
  await goOnlineButton(page).click();
  await expect(deskState(page)).toContainText('You are online', within(15_000));
}

export async function goOffline(page: Page) {
  await goOfflineButton(page).click();
  await expect(deskState(page)).toContainText('You are offline', within(15_000));
}

// Presses the call button for a department and waits until the page shows a call that is live.
export async function placeCall(page: Page, department: DepartmentId) {
  await radio(page, department).check();
  await callButton(page, department).click();
  await expect(hangUpButton(page)).toBeVisible(within(15_000));
}

// The microphone tracks of the streams the page opened, read in the page. The fake microphone of Chrome is labelled "Fake".
export async function microphoneTracks(page: Page): Promise<{ label: string; enabled: boolean; readyState: string }[]> {
  return page.evaluate(() => window.__streams.flatMap((stream) => stream.getAudioTracks().map((track) => ({ label: track.label, enabled: track.enabled, readyState: track.readyState }))));
}

export const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

// Records every text the call status line shows, in order, from now on. A test that walks a call reads the list at the end, which catches a text
// that is on screen for a moment only. The timer of a connected call is shown as "#" so that the ticks do not fill the list.
export async function recordStatus(page: Page) {
  await page.evaluate(() => {
    const target = document.querySelector('[data-testid="call-status"]');
    const log: string[] = [];
    window.__statusLog = log;
    if (!target) return;
    const note = () => {
      const text = (target.textContent ?? '').replace(/\d+:\d{2}$/, '#');
      if (log.at(-1) !== text) log.push(text);
    };
    note();
    new MutationObserver(note).observe(target, { childList: true, characterData: true, subtree: true });
  });
}

export const statusLog = (page: Page) => page.evaluate(() => window.__statusLog);
