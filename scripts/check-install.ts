// Follows the README section "Add it to your app" in a clean Next.js app and checks that it works. CI runs it as the job `integration (fresh Next app)`.
//
//   npx tsx scripts/check-install.ts [--keep] [--dir <folder>]
//
// It scaffolds an app with create-next-app (TypeScript, App Router, no src folder), installs the packages of step 1, copies the files of step 1, writes the
// route files of step 4 and the page of step 5, sets the environment of step 2 for the offline mock, builds the app, starts it, signs in, loads the page in
// Chrome, presses the call button and checks that Sent's mock saw the signed question and that the fallback phone was dialed. The files and the code it
// writes are the ones in the README: tests/readme-install.test.ts compares them.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium } from '@playwright/test';
import { demoEnv } from './demo-data';
import { startMockSent } from './mock-sent';

export const ROOT = new URL('..', import.meta.url).pathname;

// Step 1: the packages and the files to copy. Paths are relative to this repository and to the app.
export const PACKAGES = ['@sentdm/voice-client@0.3.0', '@sentdm/voice-client-react@0.3.0', '@sentdm/sentdm', 'pg'];
export const DEV_PACKAGES = ['tsx', '@types/pg'];
export const COPY = [
  'src',
  'lib/client',
  'components/CallButton.tsx',
  'components/AgentDesk.tsx',
  'components/Layout.tsx',
  'components/Pill.tsx',
  'components/Roll.tsx',
  'public/sw.js',
  'public/fonts',
  'scripts/setup.ts',
];
// The demo styles, for a button that looks like the screenshots. Replace them with your own.
export const STYLES = { from: 'app/globals.css', to: 'app/web-call-button.css' };

// Step 4: the route files.
export const ROUTE_API = `import { apiRoute } from '@/src/next-handler';

export const { GET, POST, DELETE } = apiRoute();
`;
export const ROUTE_CALLBACK = `import { callbackRoute } from '@/src/next-handler';

export const { POST } = callbackRoute();
`;

// Step 5: a page with the button.
export const PAGE = `'use client';

import { SentVoiceProvider } from '@sentdm/voice-client-react';
import { CallButton } from '@/components/CallButton';
import { fetchVoiceToken } from '@/lib/client/api';
import './web-call-button.css';

export default function Page() {
  return (
    <SentVoiceProvider
      tokenProvider={() => fetchVoiceToken('sales')}
      autoRegister={false}
    >
      <CallButton department="sales" label="Sales" />
    </SentVoiceProvider>
  );
}
`;

// Step 3: the script that turns calls on for a number and points its callback at your address.
export const SETUP_SCRIPT = { name: 'setup:number', command: 'tsx --env-file=.env.local scripts/setup.ts' };

// Step 6 (optional): the agent desk.
export const AGENT_PAGE = `'use client';

import { AgentDesk } from '@/components/AgentDesk';
import '../web-call-button.css';

export default function Page() {
  return <AgentDesk department="sales" label="Sales" />;
}
`;

// Step 1: the one setting Next.js 16 needs for the SDK. Turbopack cannot bundle the Node entry of pubnub, a dependency of the SDK, so the browser build is named.
export const PUBNUB_ALIAS = "turbopack: { resolveAlias: { pubnub: 'pubnub/dist/web/pubnub.min.js' } }";

// The config of a real app: what create-next-app wrote, plus the alias. The first build runs with it and the real SDK, so a missing alias fails here.
const REAL_CONFIG = `import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  ${PUBNUB_ALIAS},
};

export default nextConfig;
`;

// Only for the offline check: the simulated SDK and the alias that swaps it in. A real app has neither.
const MOCK_CONFIG = `import type { NextConfig } from 'next';

const mock = process.env.VOICE_MODE === 'mock';

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: { resolveAlias: { pubnub: 'pubnub/dist/web/pubnub.min.js', ...(mock ? { '@sentdm/voice-client': './lib/sim/voice-client.ts' } : {}) } },
};

export default nextConfig;
`;

const keep = process.argv.includes('--keep');
const dirFlag = process.argv.indexOf('--dir');

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed with ${result.status}`);
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

async function main() {
  const work = dirFlag > 0 ? (process.argv[dirFlag + 1] as string) : mkdtempSync(join(tmpdir(), 'wcb-fresh-'));
  mkdirSync(work, { recursive: true });
  const app = join(work, 'app');
  const step = (text: string) => console.log(`\n== ${text}`);
  let server: ChildProcess | undefined;
  let mock: Awaited<ReturnType<typeof startMockSent>> | undefined;
  try {
    step('Scaffold a clean Next.js app');
    run('npx', ['--yes', 'create-next-app@latest', 'app', '--ts', '--app', '--no-tailwind', '--no-eslint', '--no-src-dir', '--import-alias', '@/*', '--use-npm', '--skip-install', '--yes'], work);

    step('Step 1: install the packages and copy the files');
    run('npm', ['install', '--no-audit', '--no-fund'], app);
    run('npm', ['install', '--no-audit', '--no-fund', ...PACKAGES], app);
    run('npm', ['install', '--no-audit', '--no-fund', '--save-dev', ...DEV_PACKAGES], app);
    for (const path of COPY) {
      mkdirSync(dirname(join(app, path)), { recursive: true });
      cpSync(join(ROOT, path), join(app, path), { recursive: true });
    }
    cpSync(join(ROOT, STYLES.from), join(app, STYLES.to));
    const manifest = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    manifest.scripts[SETUP_SCRIPT.name] = SETUP_SCRIPT.command;
    writeFileSync(join(app, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

    step('Step 4: the route files');
    mkdirSync(join(app, 'app/api/[...path]'), { recursive: true });
    mkdirSync(join(app, 'app/voice/callback'), { recursive: true });
    writeFileSync(join(app, 'app/api/[...path]/route.ts'), ROUTE_API);
    writeFileSync(join(app, 'app/voice/callback/route.ts'), ROUTE_CALLBACK);

    step('Step 5 and 6: the page and the agent desk');
    writeFileSync(join(app, 'app/page.tsx'), PAGE);
    mkdirSync(join(app, 'app/agent'), { recursive: true });
    writeFileSync(join(app, 'app/agent/page.tsx'), AGENT_PAGE);

    step('Step 1: the real SDK builds with the alias of the README');
    writeFileSync(join(app, 'next.config.ts'), REAL_CONFIG);
    run('npm', ['run', 'build'], app, { NEXT_TELEMETRY_DISABLED: '1' });

    step('Offline only: the simulated SDK and the mock of Sent');
    mkdirSync(join(app, 'lib/sim'), { recursive: true });
    cpSync(join(ROOT, 'lib/sim/voice-client.ts'), join(app, 'lib/sim/voice-client.ts'));
    writeFileSync(join(app, 'next.config.ts'), MOCK_CONFIG);
    const appPort = await freePort();
    const mockPort = await freePort();
    const { env, secrets } = demoEnv({ app: appPort, mock: mockPort });
    const departments = JSON.parse(env.DEPARTMENTS as string) as { number: string }[];
    mock = await startMockSent({ port: mockPort, callbackUrl: `http://127.0.0.1:${appPort}/voice/callback`, numbers: departments.map((d) => ({ number: d.number, callbackSecret: secrets[d.number] as string })) });
    // Step 2: the environment, in .env.local.
    writeFileSync(join(app, '.env.local'), `${Object.entries({ ...env, NEXT_PUBLIC_MOCK_VOICE_URL: `http://127.0.0.1:${mockPort}` }).map(([key, value]) => `${key}=${value}`).join('\n')}\n`);

    step('Build');
    run('npm', ['run', 'build'], app, { NEXT_TELEMETRY_DISABLED: '1' });

    step('Start and load the page');
    server = spawn('npx', ['next', 'start', '-p', String(appPort), '-H', '127.0.0.1'], { cwd: app, stdio: 'inherit', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } });
    const base = `http://127.0.0.1:${appPort}`;
    for (let i = 0; i < 120; i++) {
      if (await fetch(`${base}/api/session`).then((r) => r.status === 200, () => false)) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
    try {
      const context = await browser.newContext({ baseURL: base, permissions: ['microphone'] });
      const page = await context.newPage();
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('console', (message) => message.type() === 'error' && !/favicon|Failed to load resource/.test(message.text()) && problems.push(`console error: ${message.text()}`));
      const signedIn = await page.request.post('/api/session', { data: { userId: 'maya', passphrase: 'demo-passphrase' }, headers: { origin: base } });
      if (signedIn.status() !== 200) throw new Error(`Sign in answered ${signedIn.status()}.`);
      await page.goto('/');
      const button = page.getByRole('button', { name: 'Call Sales' });
      await button.waitFor({ timeout: 30_000 });
      console.log('the page shows the button "Call Sales"');
      await button.hover();
      await page.locator('[data-voice-state="registered"]').waitFor({ timeout: 30_000 });
      console.log('the browser registered with the mock of Sent');
      await button.click();
      await page.getByTestId('call-status').getByText(/^Connected to Sales/).waitFor({ timeout: 30_000 });
      console.log('the call connected');
      await page.getByRole('button', { name: 'Hang up' }).click();
      await page.getByText('The call ended.').waitFor();

      const state = mock.state();
      const asked = state.questions[0]?.question as { from?: { identity?: string }; to?: { identity?: string } } | undefined;
      if (asked?.from?.identity !== 'c-maya-sales' || asked?.to?.identity !== 'team-sales') throw new Error(`The callback was asked about ${JSON.stringify(asked)}.`);
      if (state.dialed.length !== 1) throw new Error(`The mock expected one phone dialed, saw ${state.dialed.length}.`);
      if (problems.length > 0) throw new Error(problems.join('\n'));
      console.log('Sent asked the signed callback, the app answered with the fallback phone, and the page had no console errors');

      const agent = await (await browser.newContext({ baseURL: base, permissions: ['microphone'] })).newPage();
      const agentIn = await agent.request.post('/api/session', { data: { userId: 'sam', passphrase: 'demo-passphrase' }, headers: { origin: base } });
      if (agentIn.status() !== 200) throw new Error(`Agent sign in answered ${agentIn.status()}.`);
      await agent.goto('/agent');
      await agent.getByRole('button', { name: 'Go online' }).click();
      await agent.getByText(/^You are online/).waitFor({ timeout: 30_000 });
      console.log('the agent desk page goes online');
    } finally {
      await browser.close();
    }
    console.log('\nThe fresh app works.');
  } finally {
    server?.kill();
    await mock?.close();
    if (!keep && dirFlag < 0) rmSync(work, { recursive: true, force: true });
    else console.log(`kept ${work}`);
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export const readme = () => readFileSync(join(ROOT, 'README.md'), 'utf8');
