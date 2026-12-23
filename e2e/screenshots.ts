import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { PASSPHRASE } from './support/env';

// Takes the screenshots of the README from the offline demo: the mock of Sent, the simulated browser SDK, a simulated phone and fictional people. It starts the
// demo on its own ports (3310 and 4310), so it does not collide with the end to end suite. Set DEMO_SKIP_BUILD=1 to use the build that is already in .next.
// Run it with: npx tsx e2e/screenshots.ts
//
// 1280 by 800 viewport captures at the normal scale, light theme, never full page, so every picture has the same size and is never taller than 0.75 of its
// width. A picture over 200 KB is reduced to 256 colors with ffmpeg, which suits flat interfaces.
const APP_PORT = 3310;
const MOCK_PORT = 4310;
const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
const ROOT = new URL('..', import.meta.url).pathname;
const OUT = new URL('../docs/screenshots/', import.meta.url).pathname;
const MAX_BYTES = 200 * 1024;

async function startDemo() {
  const child = spawn('npm', ['run', 'demo:production'], { cwd: ROOT, detached: true, env: { ...process.env, DEMO_APP_PORT: String(APP_PORT), DEMO_MOCK_PORT: String(MOCK_PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The demo did not start in 5 minutes.')), 5 * 60_000);
    child.stdout.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('The demo is running.')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => reject(new Error(`The demo stopped with code ${code}.`)));
  });
  return () => process.kill(-(child.pid ?? 0), 'SIGTERM');
}

const signIn = async (page: Page, user: string) => {
  await page.goto('/sign-in');
  await page.getByLabel('User', { exact: true }).fill(user);
  await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Sign in' }).click();
};

// Keeps a picture under the limit by reducing it to 256 colors when needed.
function shrink(file: string) {
  if (statSync(file).size <= MAX_BYTES) return;
  const dir = mkdtempSync(join(tmpdir(), 'web-call-button-shot-'));
  const palette = join(dir, 'palette.png');
  const small = join(dir, 'small.png');
  const run = (args: string[]) => spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  run(['-i', file, '-vf', 'palettegen=max_colors=256:stats_mode=full', palette]);
  run(['-i', file, '-i', palette, '-lavfi', 'paletteuse=dither=none', small]);
  renameSync(small, file);
  rmSync(dir, { recursive: true, force: true });
}

const stopDemo = await startDemo();
mkdirSync(OUT, { recursive: true });
try {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const options = { baseURL: BASE_URL, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light' as const, permissions: ['microphone'] };
  const shoot = async (page: Page, name: string) => {
    const file = join(OUT, `${name}.png`);
    await page.screenshot({ path: file });
    shrink(file);
    console.log(`${name}.png ${(statSync(file).size / 1024).toFixed(0)} KB`);
  };

  const polish = (context: Awaited<ReturnType<typeof browser.newContext>>) =>
    context.addInitScript(() => {
      // A solid header, and no footer note: a capture that is scrolled would show the note, which belongs below the first screen.
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = '.topbar { background: #fdfcfc !important; } .page-foot { display: none !important; }';
        document.head.append(style);
      });
    });
  const anonymous = await browser.newContext(options);
  await polish(anonymous);
  const first = await anonymous.newPage();
  await first.goto('/sign-in');
  await first.getByLabel('User', { exact: true }).waitFor();
  await shoot(first, 'sign-in');
  await anonymous.close();

  const customerContext = await browser.newContext(options);
  const agentContext = await browser.newContext(options);
  await polish(customerContext);
  await polish(agentContext);
  const customer = await customerContext.newPage();
  const agent = await agentContext.newPage();
  await Promise.all([signIn(customer, 'maya'), signIn(agent, 'dana')]);
  await customer.getByRole('button', { name: 'Call Sales' }).waitFor();
  await agent.getByTestId('desk-state').waitFor();
  await shoot(customer, 'customer-idle');

  // No agent is online: the simulated fallback phone answers, and the timer runs.
  await customer.getByRole('radio', { name: /^Support/ }).check();
  await customer.getByRole('button', { name: 'Call Support' }).click();
  await customer.getByTestId('call-status').getByText(/^Connected to Support\. 0:0[2-9]$/).waitFor({ timeout: 20_000 });
  await customer.locator('.live').scrollIntoViewIfNeeded();
  await shoot(customer, 'customer-connected');
  await customer.getByRole('button', { name: 'Hang up' }).click();
  await customer.getByText('The call ended.').waitFor();

  // The agent goes online and the next call rings the desk.
  await agent.getByRole('button', { name: 'Go online' }).click();
  await agent.getByText(/^You are online/).waitFor();
  await customer.getByText('1 online now').waitFor({ timeout: 15_000 });
  await customer.getByRole('button', { name: 'Call Support' }).click();
  await agent.getByRole('alert').getByText(/Incoming call/).waitFor({ timeout: 15_000 });
  await agent.locator('.incoming').scrollIntoViewIfNeeded();
  await shoot(agent, 'agent-incoming');

  await agent.getByRole('button', { name: 'Answer' }).click();
  await customer.getByText(/^Connected to Support/).waitFor();
  await agent.getByTestId('desk-call').getByText(/^On a call\. 0:0[2-9]$/).waitFor({ timeout: 15_000 });
  await agent.getByRole('button', { name: 'Hang up' }).click();
  await customer.getByText('The call ended.').waitFor();
  await agent.getByTestId('activity').getByText('Agent', { exact: true }).first().waitFor({ timeout: 15_000 });
  await agent.getByTestId('activity').getByText('Fallback phone').first().waitFor({ timeout: 15_000 });
  await agent.waitForFunction(() => document.querySelector<HTMLButtonElement>('button[aria-label="Go offline"]')?.disabled === false);
  // The list is below the desk: scroll it into the viewport, so the capture shows the most telling part.
  await agent.getByRole('heading', { name: 'How the last calls were routed' }).scrollIntoViewIfNeeded();
  await shoot(agent, 'agent-routing');

  // A closed department: nobody is online for Billing and it has no fallback phone, so the page says so.
  await customer.getByRole('radio', { name: /^Billing/ }).check();
  await customer.getByRole('button', { name: 'Call Billing' }).click();
  await customer.getByText('Nobody is free to take the call right now. Try again in a few minutes.').waitFor({ timeout: 15_000 });
  await customer.evaluate(() => window.scrollTo(0, 0));
  await customer.waitForTimeout(1500); // the label of the button changes with a short transition
  await shoot(customer, 'department-closed');
  await browser.close();
} finally {
  stopDemo();
}
