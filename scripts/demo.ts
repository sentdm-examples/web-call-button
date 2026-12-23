// `npm run demo`: the whole app offline. It starts the mock of Sent and the app built for the mock, and prints the demo accounts.
// No account, no key, no .env, and no call: the browser SDK is swapped for a simulation that talks to the mock.
import { type ChildProcess, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { DEMO_DEPARTMENTS, DEMO_PASSPHRASE, DEMO_USERS, demoEnv } from './demo-data';
import { startMockSent } from './mock-sent';

const production = process.argv.includes('--production');

const freePort = (preferred: number) =>
  new Promise<number>((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(0));
    probe.listen(preferred, '127.0.0.1', () => probe.close(() => resolve(preferred)));
  });

async function main() {
  const appPort = (await freePort(Number(process.env.DEMO_APP_PORT) || 3000)) || 0;
  const mockPort = (await freePort(Number(process.env.DEMO_MOCK_PORT) || 4010)) || 0;
  if (!appPort || !mockPort) throw new Error('Port 3000 or 4010 is busy. Set DEMO_APP_PORT and DEMO_MOCK_PORT to free ports.');
  const { env, secrets } = demoEnv({ app: appPort, mock: mockPort });
  const mock = await startMockSent({
    port: mockPort,
    callbackUrl: `http://127.0.0.1:${appPort}/voice/callback`,
    numbers: DEMO_DEPARTMENTS.map((d) => ({ number: d.number, callbackSecret: secrets[d.number] as string })),
  });

  const run = (args: string[], extra: Record<string, string> = {}): ChildProcess => spawn('npx', ['next', ...args], { stdio: 'inherit', env: { ...process.env, ...env, ...extra, NEXT_TELEMETRY_DISABLED: '1' } });
  // DEMO_SKIP_BUILD=1 starts the build that is already in .next, for a repeated run of the end to end tests.
  if (production && !process.env.DEMO_SKIP_BUILD) {
    const build = run(['build']);
    const code = await new Promise<number | null>((resolve) => build.once('exit', resolve));
    if (code !== 0) throw new Error('The build failed.');
  }
  const app = run([production ? 'start' : 'dev', '-p', String(appPort)]);

  const stop = async () => {
    app.kill('SIGTERM');
    await mock.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  app.once('exit', () => void mock.close().then(() => process.exit(1)));

  // Wait until the app answers, so that a test runner or a person knows when to start.
  for (let attempt = 0; attempt < 240; attempt++) {
    if (await fetch(`http://127.0.0.1:${appPort}/healthz`).then((r) => r.ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  console.log(`\nWeb call button demo`);
  console.log(`  App         http://localhost:${appPort}`);
  console.log(`  Mock of Sent  ${mock.url}  (no network, no account, no real call)`);
  console.log(`\nSign in with the passphrase "${DEMO_PASSPHRASE}" as:`);
  for (const user of DEMO_USERS) console.log(`  ${user.id.padEnd(6)} ${user.role.padEnd(9)} ${'department' in user ? user.department : ''}`);
  console.log('\nOpen a second browser window as an agent, press Go online, then call that department as a customer.\nWith no agent online, the department fallback phone (simulated) rings. Ctrl+C stops everything.');
  console.log('The demo is running.\n');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
