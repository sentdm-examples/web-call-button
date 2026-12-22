import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { PASSPHRASE } from './support/env';

// npm run demo:gif records docs/demo.gif: one browser window, 1280 by 800, that tells one story in about 28 seconds. A customer signs in, picks Support, calls,
// is connected with the timer running and hangs up. Then an agent signs in, goes online, a call arrives, and the agent answers. No caption, no test control.
// Nothing leaves the machine and no secret is used: the app runs against the offline mock of Sent, with a simulated SDK and fictional people. The second
// customer who calls the agent is a second browser context that is not recorded.
//
// It needs ffmpeg. It starts the demo on its own ports (3310 and 4310), so it does not collide with the end to end suite, which uses 3210 and 4210. It builds
// the app, so do not run it while another process serves the same .next folder.
const APP_PORT = 3310;
const MOCK_PORT = 4310;
const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
const ROOT = new URL('..', import.meta.url).pathname;
const OUTPUT = new URL('../docs/demo.gif', import.meta.url).pathname;
const MAX_BYTES = 3 * 1024 * 1024;
const PANE = { width: 1280, height: 800 };

// The pauses are the time a viewer needs to read the screen. PACE scales them all, so the GIF runs about 28 seconds.
const PACE = Number(process.env.DEMO_PACE ?? 1.45);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms * PACE));

async function startDemo() {
  // The demo runs in its own process group, so stopping it also stops the app and the mock that npm starts.
  const child = spawn('npm', ['run', 'demo:production'], { cwd: ROOT, detached: true, env: { ...process.env, DEMO_APP_PORT: String(APP_PORT), DEMO_MOCK_PORT: String(MOCK_PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  // The project's TypeScript target has no Promise.withResolvers, so this uses the executor form.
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

// Scrolls a part of the page to the middle of the window, smoothly.
const show = (page: Page, selector: string) => page.locator(selector).first().evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'smooth' }));
const top = (page: Page) => page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));

async function signIn(page: Page, user: string) {
  await page.goto('/sign-in');
  await page.getByLabel('User', { exact: true }).pressSequentially(user, { delay: 70 });
  await page.getByLabel('Passphrase', { exact: true }).pressSequentially(PASSPHRASE, { delay: 30 });
  await pause(500);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function walk(page: Page, caller: Page) {
  // The customer signs in, picks Support and calls. Nobody is online there, so the call goes to the team phone.
  await signIn(page, 'maya');
  await page.getByRole('button', { name: /^Call / }).waitFor();
  await pause(1200);
  await page.getByRole('radio', { name: /^Support/ }).check();
  await pause(900);
  await page.getByRole('button', { name: 'Call Support' }).click();
  await page.getByText(/^Connected to Support/).waitFor();
  await show(page, '.live');
  await pause(3000);
  await page.getByRole('button', { name: 'Hang up' }).click();
  await page.getByText('The call ended.').waitFor();
  await pause(1200);

  // The agent signs in and goes online. A customer calls Support and the desk rings.
  await top(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('User', { exact: true }).waitFor();
  await signIn(page, 'dana');
  await page.getByTestId('desk-state').waitFor();
  await pause(1200);
  await page.getByRole('button', { name: 'Go online' }).click();
  await page.getByText(/^You are online/).waitFor();
  await pause(900);
  await caller.getByRole('button', { name: 'Call Support' }).click();
  await page.getByRole('alert').getByText(/Incoming call/).waitFor({ timeout: 15_000 });
  await show(page, '.incoming');
  await pause(1800);
  await page.getByRole('button', { name: 'Answer' }).click();
  await page.getByTestId('desk-call').waitFor();
  await show(page, '.live');
  await pause(2800);
  await page.getByRole('button', { name: 'Hang up' }).click();
  await page.getByTestId('activity').getByText('Agent', { exact: true }).first().waitFor({ timeout: 15_000 });
  await show(page, '[data-testid="activity"]');
  await pause(2200);
}

function ffmpeg(args: string[], what: string) {
  const result = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${what}.`);
}

// Two passes, as ffmpeg recommends for GIFs: the first makes a palette from the whole picture, the second paints with it.
function convert(video: string) {
  const palette = join(tmpdir(), `demo-palette-${process.pid}.png`);
  const fps = Number(process.env.DEMO_FPS ?? 10);
  const colors = Number(process.env.DEMO_COLORS ?? 96);
  const scale = `fps=${fps},scale=800:-2:flags=lanczos`;
  ffmpeg(['-i', video, '-vf', `${scale},palettegen=max_colors=${colors}:stats_mode=diff`, palette], 'palettegen');
  ffmpeg(['-i', video, '-i', palette, '-lavfi', `${scale}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4`, '-loop', '0', OUTPUT], 'paletteuse');
  rmSync(palette, { force: true });
}

const ffmpegVersion = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
if (ffmpegVersion.status !== 0) throw new Error('ffmpeg is needed. Install it, for example with: brew install ffmpeg');

const stopDemo = await startDemo();
const videos = mkdtempSync(join(tmpdir(), 'web-call-button-demo-video-'));
try {
  // Chrome's fake microphone, so that the simulated calls really open a microphone track.
  const browser = await chromium.launch({ slowMo: 60, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const options = { baseURL: BASE_URL, viewport: PANE, permissions: ['microphone'], colorScheme: 'light' as const };
  const recorded = await browser.newContext({ ...options, recordVideo: { dir: join(videos, 'video'), size: PANE } });
  const background = await browser.newContext(options);
  // For the recording only: a solid header, so that text scrolled under it does not show through, and no footer note, which sits below the first screen.
  await recorded.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '.topbar { background: #fdfcfc !important; } .page-foot { display: none !important; }';
      document.head.append(style);
    });
  });
  const page = await recorded.newPage();
  // The second customer is signed in before the recording matters: it is not recorded.
  const caller = await background.newPage();
  await caller.goto('/sign-in');
  await caller.getByLabel('User', { exact: true }).fill('omar');
  await caller.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
  await caller.getByRole('button', { name: 'Sign in' }).click();
  await caller.getByRole('radio', { name: /^Support/ }).check();
  await walk(page, caller);
  await recorded.close();
  await background.close();
  await browser.close();
  const find = (dir: string) => {
    const name = readdirSync(join(videos, dir)).find((entry) => entry.endsWith('.webm'));
    if (!name) throw new Error('No video was recorded.');
    return join(videos, dir, name);
  };
  convert(find('video'));
  if (!existsSync(OUTPUT)) throw new Error('The GIF was not written.');
  const bytes = statSync(OUTPUT).size;
  console.log(`Wrote ${OUTPUT} (${(bytes / 1024 / 1024).toFixed(2)} MB)`);
  if (bytes > MAX_BYTES) throw new Error('The GIF is over 3 MB. Run again with DEMO_FPS=8 or DEMO_COLORS=64.');
} finally {
  rmSync(videos, { recursive: true, force: true });
  stopDemo();
}
