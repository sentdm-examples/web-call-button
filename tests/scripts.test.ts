import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { demoEnv } from '../scripts/demo-data';
import { type MockSent, startMockSent } from '../scripts/mock-sent';
import { loadConfig } from '../src/config';
import { createApp } from '../src/handlers';
import { ActivityLog } from '../src/activity';
import { MemoryState } from '../src/state';
import { Presence } from '../src/presence';
import { FakeMinter, type Listening, serve } from './helpers';

const ROOT = new URL('..', import.meta.url).pathname;
const TSX = `${ROOT}node_modules/.bin/tsx`;

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
}

// Runs a script in a child process with exactly the environment given, so nothing of the developer's own .env reaches it.
function run(script: string, args: string[], env: Record<string, string>, cwd = ROOT): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, [script, ...args], { cwd, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

describe('scripts/setup.ts against the mock', () => {
  let mock: MockSent;
  let callback: Listening;
  let env: Record<string, string>;
  let secrets: Record<string, string>;

  async function boot(options: { billingOff?: boolean; mockSecrets?: Record<string, string> } = {}) {
    const demo = demoEnv({ app: 0, mock: 0 });
    secrets = demo.secrets;
    const config = loadConfig(demo.env);
    const app = createApp({ config, minter: new FakeMinter(), state: new MemoryState(new Presence(25), new ActivityLog()), now: () => Date.now() });
    callback = await serve((req) => app.callback(req));
    mock = await startMockSent({
      callbackUrl: callback.url,
      apiKey: demo.env.SENT_DM_API_KEY as string,
      numbers: Object.entries(options.mockSecrets ?? secrets).map(([number, callbackSecret]) => ({ number, callbackSecret, ...(options.billingOff && number === '+12125550130' ? { enabled: false } : {}) })),
      testDeadlineMs: 500,
    });
    env = { ...demo.env, SENT_BASE_URL: mock.url };
  }

  afterEach(async () => {
    await mock?.close();
    await callback?.close();
  });

  const lines = (text: string) => text.split('\n').filter((line) => line !== '');

  describe('with every number enabled', () => {
    beforeEach(() => boot());

    test('status prints one line per department with the status, who answers and the callback URL', async () => {
      const ran = await run('scripts/setup.ts', ['status'], env);
      assert.equal(ran.code, 0, ran.stderr);
      assert.deepEqual(lines(ran.stdout), [
        `Sales      +12125550110  ACTIVE, answered by callback, callback ${callback.url}`,
        `Support    +12125550120  ACTIVE, answered by callback, callback ${callback.url}`,
        `Billing    +12125550130  ACTIVE, answered by callback, callback ${callback.url}`,
      ]);
      assert.equal(ran.stderr, '');
    });

    test('callback changes the URL of every number to <address>/voice/callback and status shows it', async () => {
      const address = `http://localhost:${new URL(callback.url).port}`;
      const changed = await run('scripts/setup.ts', ['callback', address], env);
      assert.equal(changed.code, 0, changed.stderr);
      assert.deepEqual(lines(changed.stdout), ['Sales      +12125550110  callback now ' + `${address}/voice/callback`, 'Support    +12125550120  callback now ' + `${address}/voice/callback`, 'Billing    +12125550130  callback now ' + `${address}/voice/callback`]);
      const status = await run('scripts/setup.ts', ['status'], env);
      assert.equal(lines(status.stdout).every((line) => line.endsWith(`callback ${address}/voice/callback`)), true, status.stdout);
    });

    test('test asks Sent to test each callback, and each answers ok', async () => {
      const ran = await run('scripts/setup.ts', ['test'], env);
      assert.equal(ran.code, 0, ran.stderr);
      assert.deepEqual(lines(ran.stdout), ['Sales      +12125550110  ok', 'Support    +12125550120  ok', 'Billing    +12125550130  ok']);
    });

    test('enable prints each callback secret once, and it is the secret the callback verifies', async () => {
      const address = `http://localhost:${new URL(callback.url).port}`;
      const first = await run('scripts/setup.ts', ['enable', address], env);
      assert.equal(first.code, 0, first.stderr);
      const printed = Object.fromEntries([...first.stdout.matchAll(/CALLBACK_SECRET_([A-Z]+)=(\S+)\s+\(shown once, put it in \.env\)/g)].map((m) => [m[1], m[2]]));
      assert.deepEqual(printed, { SALES: secrets['+12125550110'], SUPPORT: secrets['+12125550120'], BILLING: secrets['+12125550130'] });
      assert.match(first.stdout, /Sales {6}\+12125550110 {2}ACTIVE, callback http:\/\/localhost:\d+\/voice\/callback/);
      const again = await run('scripts/setup.ts', ['enable', address], env);
      assert.equal(again.code, 0, again.stderr);
      assert.doesNotMatch(again.stdout, /CALLBACK_SECRET/, 'the secret is not shown a second time');
      const tested = await run('scripts/setup.ts', ['test'], env);
      assert.equal(lines(tested.stdout).filter((line) => line.endsWith('  ok')).length, 3);
    });

    test('the first run works before any callback secret is in the environment, as the README orders the steps', async () => {
      const { CALLBACK_SECRET_SALES: _s, CALLBACK_SECRET_SUPPORT: _p, CALLBACK_SECRET_BILLING: _b, ...first } = env;
      const address = `http://localhost:${new URL(callback.url).port}`;
      const ran = await run('scripts/setup.ts', ['enable', address], first);
      assert.equal(ran.code, 0, ran.stderr);
      assert.match(ran.stdout, new RegExp(`CALLBACK_SECRET_SALES=${(secrets['+12125550110'] as string).replace(/\+/g, '\\+')}`));
      for (const command of ['status', 'test']) assert.equal((await run('scripts/setup.ts', [command], first)).code, 0, command);
      const unreadable = await run('scripts/setup.ts', ['status'], { ...first, DEPARTMENTS: '{not json' });
      assert.equal(unreadable.code, 1);
      assert.match(unreadable.stderr, /DEPARTMENTS is not valid JSON/);
      assert.doesNotMatch(unreadable.stderr, /\n\s+at /, 'a sentence, not a stack trace');
    });

    test('a bad command exits 2 with the list of commands', async () => {
      for (const args of [['nonsense'], [], ['STATUS'], ['--help']]) {
        const ran = await run('scripts/setup.ts', args, env);
        assert.equal(ran.code, 2, JSON.stringify(args));
        assert.equal(ran.stdout.trim(), 'Use one of: status, enable <url>, callback <url>, test');
      }
    });

    test('an address is needed for enable and callback, and it has to be https unless it is localhost', async () => {
      for (const command of ['enable', 'callback']) {
        const missing = await run('scripts/setup.ts', [command], env);
        assert.equal(missing.code, 1);
        assert.match(missing.stderr, /Give the public address of the app/);
        const insecure = await run('scripts/setup.ts', [command, 'http://calls.example.com'], env);
        assert.equal(insecure.code, 1);
        assert.match(insecure.stderr, /Use an https address\. Sent only calls public hosts\./);
      }
      const status = await run('scripts/setup.ts', ['status'], env);
      assert.ok(lines(status.stdout).every((line) => line.endsWith(`callback ${callback.url}`)), 'nothing was changed by the refused commands');
    });

    test('a wrong API key exits 1 with the message of Sent', async () => {
      const ran = await run('scripts/setup.ts', ['status'], { ...env, SENT_DM_API_KEY: 'not-the-key' });
      assert.equal(ran.code, 1);
      assert.match(ran.stderr, /The API key is missing or not valid\./);
    });

    test('a missing setting exits 1 with the sentence that names it', async () => {
      const { SESSION_SECRET: _omitted, ...rest } = env;
      const ran = await run('scripts/setup.ts', ['status'], rest);
      assert.notEqual(ran.code, 0);
      assert.match(ran.stderr, /SESSION_SECRET needs at least 32 characters/);
    });

    test('nothing the script prints holds the API key', async () => {
      const ran = await run('scripts/setup.ts', ['status'], env);
      assert.ok(!(ran.stdout + ran.stderr).includes(env.SENT_DM_API_KEY as string));
    });
  });

  describe('with a number that is not enabled', () => {
    beforeEach(() => boot({ billingOff: true }));

    test('status stops at that number with its 404 and exit code 1', async () => {
      const ran = await run('scripts/setup.ts', ['status'], env);
      assert.equal(ran.code, 1);
      assert.equal(lines(ran.stdout).length, 3);
      assert.match(ran.stderr, /This number does not carry voice\./);
    });

    test('enable turns it on and prints its secret', async () => {
      const ran = await run('scripts/setup.ts', ['enable', `http://localhost:${new URL(callback.url).port}`], env);
      assert.equal(ran.code, 0, ran.stderr);
      assert.match(ran.stdout, new RegExp(`CALLBACK_SECRET_BILLING=${secrets['+12125550130']?.replace(/[+/]/g, '\\$&')}`));
      assert.equal((await run('scripts/setup.ts', ['status'], env)).code, 0);
    });
  });

  describe('with a callback secret that differs from the app', () => {
    beforeEach(async () => {
      const demo = demoEnv({ app: 0, mock: 0 });
      await boot({ mockSecrets: Object.fromEntries(Object.keys(demo.secrets).map((n) => [n, demo.secrets[n] as string])) });
    });

    test('test reports http_error for each number', async () => {
      const ran = await run('scripts/setup.ts', ['test'], env);
      assert.equal(ran.code, 0, ran.stderr);
      assert.deepEqual(lines(ran.stdout), ['Sales      +12125550110  http_error: The callback answered 401.', 'Support    +12125550120  http_error: The callback answered 401.', 'Billing    +12125550130  http_error: The callback answered 401.']);
    });
  });
});

describe('scripts/init-env.ts in a temporary copy', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wcb-init-'));
    mkdirSync(join(dir, 'scripts'));
    copyFileSync(`${ROOT}scripts/init-env.ts`, join(dir, 'scripts/init-env.ts'));
    copyFileSync(`${ROOT}.env.example`, join(dir, '.env.example'));
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const init = () => run(join(dir, 'scripts/init-env.ts'), [], {}, dir);
  const secretOf = (text: string) => /^SESSION_SECRET=(.*)$/m.exec(text)?.[1] ?? '';

  test('writes .env with a session secret of 36 random bytes and says what is left to fill in', async () => {
    const ran = await init();
    assert.equal(ran.code, 0, ran.stderr);
    assert.match(ran.stdout, /Wrote \.env with a generated SESSION_SECRET\./);
    assert.match(ran.stdout, /Still to fill in: SENT_DM_API_KEY, the numbers in DEPARTMENTS, the CALLBACK_SECRET_<DEPARTMENT> values, and the passphrases in APP_USERS\./);
    const secret = secretOf(readFileSync(join(dir, '.env'), 'utf8'));
    assert.match(secret, /^[A-Za-z0-9+/]{48}$/);
    assert.equal(Buffer.from(secret, 'base64').length, 36);
  });

  test('the file is readable by its owner only', async () => {
    await init();
    assert.equal(statSync(join(dir, '.env')).mode & 0o777, 0o600);
  });

  test('everything else in the file is the example, unchanged', async () => {
    await init();
    const written = readFileSync(join(dir, '.env'), 'utf8');
    const example = readFileSync(join(dir, '.env.example'), 'utf8');
    assert.equal(written.replace(/^SESSION_SECRET=.*$/m, 'SESSION_SECRET='), example);
  });

  test('refuses to overwrite an existing .env, exits 1 and leaves the file alone', async () => {
    writeFileSync(join(dir, '.env'), 'SENT_DM_API_KEY=kept\n');
    const ran = await init();
    assert.equal(ran.code, 1);
    assert.match(ran.stderr, /\.env exists already\. Delete it first if you want a new one\./);
    assert.equal(readFileSync(join(dir, '.env'), 'utf8'), 'SENT_DM_API_KEY=kept\n');
  });

  test('a second run after the first refuses too, and the secret stays', async () => {
    await init();
    const before = readFileSync(join(dir, '.env'), 'utf8');
    const ran = await init();
    assert.equal(ran.code, 1);
    assert.equal(readFileSync(join(dir, '.env'), 'utf8'), before);
  });

  test('every run makes a different secret', async () => {
    await init();
    const first = secretOf(readFileSync(join(dir, '.env'), 'utf8'));
    rmSync(join(dir, '.env'));
    await init();
    assert.notEqual(secretOf(readFileSync(join(dir, '.env'), 'utf8')), first);
  });

  test('the file loads once the rest is filled in, and does not before', async () => {
    await init();
    const env: Record<string, string> = {};
    for (const line of readFileSync(join(dir, '.env'), 'utf8').split('\n')) if (!/^\s*(#|$)/.test(line)) env[line.slice(0, line.indexOf('='))] = line.slice(line.indexOf('=') + 1);
    assert.throws(() => loadConfig(env), /SENT_DM_API_KEY is not set/);
    const config = loadConfig({ ...env, SENT_DM_API_KEY: 'a-key-for-the-test', CALLBACK_SECRET_SALES: `${'whsec'}_${Buffer.from('example-secret-0123456789').toString('base64')}` });
    assert.equal(config.sessionSecret, env.SESSION_SECRET);
  });

  test('the repository itself has no .env after these tests', () => {
    assert.equal(existsSync(`${ROOT}.env`), false);
  });
});
