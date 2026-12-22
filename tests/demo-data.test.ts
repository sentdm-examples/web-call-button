import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEMO_DEPARTMENTS, DEMO_PASSPHRASE, DEMO_USERS, demoEnv, demoSecret } from '../scripts/demo-data';
import { loadConfig } from '../src/config';

describe('the data of the demo', () => {
  test('the departments and users load as a configuration', () => {
    const { env, secrets } = demoEnv({ app: 3000, mock: 4010 });
    const config = loadConfig(env);
    assert.equal(config.mode, 'mock');
    assert.deepEqual(config.departments.map((d) => d.id), ['sales', 'support', 'billing']);
    assert.deepEqual(config.users.map((u) => u.id), ['maya', 'omar', 'sam', 'dana', 'theo']);
    for (const department of config.departments) assert.equal(secrets[department.number], department.callbackSecret);
  });

  test('every number is a fictional 555 number and the fallbacks differ from the voice numbers', () => {
    const numbers = DEMO_DEPARTMENTS.flatMap((d) => [d.number, d.fallbackPhone]).filter((n): n is string => n !== null);
    for (const number of numbers) assert.match(number, /^\+1212555\d{4}$/);
    assert.equal(new Set(numbers).size, numbers.length);
  });

  test('billing has no fallback phone and the others do', () => {
    assert.deepEqual(DEMO_DEPARTMENTS.map((d) => d.fallbackPhone !== null), [true, true, false]);
  });

  test('every user has the demo passphrase, and each agent belongs to one department', () => {
    for (const user of DEMO_USERS) assert.equal(user.passphrase, DEMO_PASSPHRASE);
    const agents = DEMO_USERS.filter((u) => u.role === 'agent');
    assert.deepEqual(agents.map((a) => (a as { department?: string }).department), ['sales', 'support', 'billing']);
    assert.equal(DEMO_USERS.filter((u) => u.role === 'customer').length, 2);
  });

  test('the ports decide the mock addresses', () => {
    const { env } = demoEnv({ app: 3100, mock: 4110 });
    assert.equal(env.SENT_BASE_URL, 'http://127.0.0.1:4110');
    assert.equal(env.MOCK_VOICE_URL, 'http://127.0.0.1:4110');
    assert.equal(loadConfig(env).voiceBaseUrl, 'http://127.0.0.1:4110');
  });

  test('the secrets are new on every run, and the session secret too', () => {
    const a = demoEnv({ app: 1, mock: 2 });
    const b = demoEnv({ app: 1, mock: 2 });
    assert.notEqual(a.env.SESSION_SECRET, b.env.SESSION_SECRET);
    assert.notEqual(a.env.CALLBACK_SECRET_SALES, b.env.CALLBACK_SECRET_SALES);
    assert.equal(new Set(Object.values(a.secrets)).size, 3);
  });

  test('a secret has the Sent shape: a prefix and at least 24 bytes of base64', () => {
    const secret = demoSecret();
    assert.match(secret, /^whsec_[A-Za-z0-9+/]+=*$/);
    assert.ok(Buffer.from(secret.slice(6), 'base64').length >= 24);
  });

  test('the key of the demo is not a real key', () => {
    assert.equal(demoEnv({ app: 1, mock: 2 }).env.SENT_DM_API_KEY, 'demo-key-for-the-mock');
  });
});
