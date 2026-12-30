import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ConfigError, loadConfig, parseDepartments, parseUsers } from '../src/config';
import { BILLING, DEMO_DEPARTMENTS, DEMO_USERS, fakeSecret, SALES, SESSION_SECRET, SUPPORT, testConfig, testEnv } from './helpers';

const rejectsWith = (fn: () => unknown, message: string | RegExp) =>
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof ConfigError, 'expected a ConfigError');
    if (typeof message === 'string') assert.equal(err.message, message);
    else assert.match(err.message, message);
    return true;
  });

const departmentsEnv = (list: unknown, extra: Record<string, string> = {}) => testEnv({ DEPARTMENTS: typeof list === 'string' ? list : JSON.stringify(list), ...extra });
const usersEnv = (list: unknown) => testEnv({ APP_USERS: typeof list === 'string' ? list : JSON.stringify(list) });

describe('a complete environment', () => {
  test('loads the demo departments with their numbers, fallbacks and secrets', () => {
    const config = testConfig();
    assert.deepEqual(
      config.departments.map((d) => [d.id, d.label, d.number, d.fallbackPhone, d.callbackSecret]),
      [
        ['sales', 'Sales', SALES.number, SALES.fallbackPhone, SALES.secret],
        ['support', 'Support', SUPPORT.number, SUPPORT.fallbackPhone, SUPPORT.secret],
        ['billing', 'Billing', BILLING.number, null, BILLING.secret],
      ],
    );
  });

  test('loads the demo users, with the department only on agents', () => {
    const config = testConfig();
    assert.deepEqual(
      config.users.map((u) => [u.id, u.role, u.department]),
      [['maya', 'customer', null], ['omar', 'customer', null], ['sam', 'agent', 'sales'], ['dana', 'agent', 'support'], ['theo', 'agent', 'billing']],
    );
  });

  test('applies the defaults', () => {
    const config = testConfig();
    assert.equal(config.tokenTtlSeconds, 300);
    assert.equal(config.presenceTtlSeconds, 25);
    assert.equal(config.businessName, 'Juniper Home Services');
    assert.equal(config.sandbox, false);
    assert.equal(config.profileId, null);
  });

  test('reads the optional settings', () => {
    const config = testConfig({ SENT_PROFILE_ID: ' profile-one ', SENT_SANDBOX: 'true', BUSINESS_NAME: ' Harbor Plumbing ', TOKEN_TTL_SECONDS: '120', PRESENCE_TTL_SECONDS: '40' });
    assert.equal(config.profileId, 'profile-one');
    assert.equal(config.sandbox, true);
    assert.equal(config.businessName, 'Harbor Plumbing');
    assert.equal(config.tokenTtlSeconds, 120);
    assert.equal(config.presenceTtlSeconds, 40);
  });

  test('only the text true turns the sandbox on', () => {
    for (const value of ['1', 'yes', 'TRUE', 'false', '']) assert.equal(testConfig({ SENT_SANDBOX: value }).sandbox, false, value);
  });

  test('trims the API key and the session secret', () => {
    const config = testConfig({ SENT_DM_API_KEY: '  key-with-spaces  ', SESSION_SECRET: ` ${SESSION_SECRET} ` });
    assert.equal(config.apiKey, 'key-with-spaces');
    assert.equal(config.sessionSecret, SESSION_SECRET);
  });

  test('does not read process.env on its own', () => {
    assert.throws(() => loadConfig({}), ConfigError);
  });
});

describe('mock and live mode', () => {
  test('mock mode takes the voice base URL from MOCK_VOICE_URL, or the default mock port', () => {
    assert.equal(testConfig({ MOCK_VOICE_URL: 'http://127.0.0.1:4999' }).voiceBaseUrl, 'http://127.0.0.1:4999');
    assert.equal(testConfig({ MOCK_VOICE_URL: undefined }).voiceBaseUrl, 'http://127.0.0.1:4010');
    assert.equal(testConfig().mode, 'mock');
  });

  test('live mode is the default and never sets a voice base URL', () => {
    const live = testConfig({ VOICE_MODE: undefined, MOCK_VOICE_URL: 'http://127.0.0.1:4999' });
    assert.equal(live.mode, 'live');
    assert.equal(live.voiceBaseUrl, null);
  });

  test('any value of VOICE_MODE other than mock means live', () => {
    for (const value of ['live', 'Mock', 'demo', '']) assert.equal(testConfig({ VOICE_MODE: value }).mode, 'live', value);
  });
});

describe('SESSION_SECRET and SENT_DM_API_KEY', () => {
  test('a missing or short session secret names the length and how to make one', () => {
    for (const value of [undefined, '', 'short', 'x'.repeat(31)]) rejectsWith(() => testConfig({ SESSION_SECRET: value }), 'SESSION_SECRET needs at least 32 characters. Generate one with: openssl rand -base64 48');
    assert.equal(testConfig({ SESSION_SECRET: 'x'.repeat(32) }).sessionSecret.length, 32);
  });

  test('a missing API key points at the demo', () => {
    for (const value of [undefined, '', '   ']) rejectsWith(() => testConfig({ SENT_DM_API_KEY: value }), 'SENT_DM_API_KEY is not set. To try the app without an account, run npm run demo.');
  });

  test('the session secret is checked before the API key', () => {
    rejectsWith(() => loadConfig({}), /^SESSION_SECRET/);
  });
});

describe('DEPARTMENTS', () => {
  test('missing, empty and not JSON each have their own message', () => {
    rejectsWith(() => testConfig({ DEPARTMENTS: undefined }), 'DEPARTMENTS is not set.');
    rejectsWith(() => testConfig({ DEPARTMENTS: '   ' }), 'DEPARTMENTS is not set.');
    rejectsWith(() => testConfig({ DEPARTMENTS: '[{' }), 'DEPARTMENTS is not valid JSON.');
  });

  test('anything but a non empty list is refused', () => {
    for (const value of ['[]', '{}', '"sales"', '7', 'null']) rejectsWith(() => testConfig({ DEPARTMENTS: value }), 'DEPARTMENTS must be a JSON list with at least one department.');
  });

  test('an id has to be lower case letters and digits, starting with a letter, up to 16 characters', () => {
    const message = (n: number) => `Department ${n} needs an id of lower case letters and digits, starting with a letter, up to 16 characters.`;
    for (const id of ['', 'Sales', '1sales', 'sales-eu', 'sales_eu', 'a'.repeat(17), 'sa les', 7, null]) {
      rejectsWith(() => parseDepartments(departmentsEnv([{ id, number: SALES.number }])), message(1));
    }
    rejectsWith(() => parseDepartments(departmentsEnv([{ id: 'sales', number: SALES.number }, { number: SUPPORT.number }])), message(2));
    rejectsWith(() => parseDepartments(departmentsEnv([null])), message(1));
    assert.equal(parseDepartments(departmentsEnv([{ id: 'a'.repeat(16), number: SALES.number }], { CALLBACK_SECRET_AAAAAAAAAAAAAAAA: SALES.secret }))[0]?.id, 'a'.repeat(16));
  });

  test('an id used twice is named', () => {
    rejectsWith(() => parseDepartments(departmentsEnv([{ id: 'sales', number: SALES.number }, { id: 'sales', number: SUPPORT.number }])), 'The department id "sales" appears twice.');
  });

  test('a number has to be E.164', () => {
    const message = 'The department "sales" needs a voice number in E.164 form, such as +12125550110.';
    for (const number of ['', '2125550110', `+0${'212555011'}`, '+1 212 555 0110', '+1212555', '+1212555011012345', '12125550110', 12125550110, undefined]) {
      rejectsWith(() => parseDepartments(departmentsEnv([{ id: 'sales', number }])), message);
    }
  });

  test('two departments cannot share a number', () => {
    rejectsWith(() => parseDepartments(departmentsEnv([{ id: 'sales', number: SALES.number }, { id: 'support', number: SALES.number }])), 'Two departments use the same voice number.');
  });

  test('a fallback phone has to be E.164 or left out', () => {
    const message = 'The fallback phone of "sales" must be an E.164 number, or left out.';
    for (const fallbackPhone of ['', '2125550111', 'call me', 5, true, {}]) {
      rejectsWith(() => parseDepartments(departmentsEnv([{ id: 'sales', number: SALES.number, fallbackPhone }])), message);
    }
    for (const fallbackPhone of [undefined, null]) assert.equal(parseDepartments(departmentsEnv([{ id: 'sales', number: SALES.number, fallbackPhone }]))[0]?.fallbackPhone, null);
  });

  test('a fallback phone cannot be the voice number of its own department', () => {
    rejectsWith(() => parseDepartments(departmentsEnv([{ id: 'sales', number: SALES.number, fallbackPhone: SALES.number }])), 'The fallback phone of "sales" is its own voice number. It has to be a phone that people answer.');
    assert.equal(parseDepartments(departmentsEnv([{ id: 'sales', number: SALES.number, fallbackPhone: SUPPORT.number }]))[0]?.fallbackPhone, SUPPORT.number);
  });

  test('every department needs the callback secret of its own number', () => {
    rejectsWith(() => testConfig({ CALLBACK_SECRET_SUPPORT: undefined }), 'CALLBACK_SECRET_SUPPORT is not set. It is the callback secret of the number of "support".');
    rejectsWith(() => testConfig({ CALLBACK_SECRET_SALES: '  ' }), /^CALLBACK_SECRET_SALES is not set/);
  });

  test('the secrets are kept apart per department and trimmed', () => {
    const config = testConfig({ CALLBACK_SECRET_SALES: ` ${fakeSecret('one')} `, CALLBACK_SECRET_BILLING: fakeSecret('two') });
    assert.equal(config.departments[0]?.callbackSecret, fakeSecret('one'));
    assert.equal(config.departments[1]?.callbackSecret, SUPPORT.secret);
    assert.equal(config.departments[2]?.callbackSecret, fakeSecret('two'));
  });

  test('the label falls back to the id when it is blank or not text', () => {
    const list = parseDepartments(departmentsEnv([{ id: 'sales', number: SALES.number, label: '   ' }, { id: 'support', number: SUPPORT.number, label: 9 }, { id: 'billing', number: BILLING.number, label: ' Billing desk ' }]));
    assert.deepEqual(list.map((d) => d.label), ['sales', 'support', 'Billing desk']);
  });

  test('a single department is enough', () => {
    const config = testConfig({ DEPARTMENTS: JSON.stringify([DEMO_DEPARTMENTS[0]]), APP_USERS: JSON.stringify([DEMO_USERS[0], DEMO_USERS[2]]) });
    assert.equal(config.departments.length, 1);
  });
});

describe('APP_USERS', () => {
  const departments = parseDepartments(testEnv());
  const user = (over: Record<string, unknown> = {}) => ({ id: 'maya', role: 'customer', passphrase: 'long-enough-passphrase', ...over });

  test('missing, empty and not JSON each have their own message', () => {
    rejectsWith(() => testConfig({ APP_USERS: undefined }), 'APP_USERS is not set.');
    rejectsWith(() => testConfig({ APP_USERS: 'nope' }), 'APP_USERS is not valid JSON.');
    for (const value of ['[]', '{}', '"maya"']) rejectsWith(() => testConfig({ APP_USERS: value }), 'APP_USERS must be a JSON list with at least one user.');
  });

  test('an id is lower case letters, digits and underscores, up to 32 characters', () => {
    const message = 'User 1 needs an id of lower case letters, digits and underscores, up to 32 characters.';
    for (const id of ['', 'Maya', 'ma-ya', 'ma ya', 'a'.repeat(33), 5, undefined]) rejectsWith(() => parseUsers(usersEnv([user({ id })]), departments), message);
    assert.equal(parseUsers(usersEnv([user({ id: 'a_1'.repeat(10) })]), departments)[0]?.id, 'a_1'.repeat(10));
  });

  test('an id used twice is named', () => {
    rejectsWith(() => parseUsers(usersEnv([user(), user({ name: 'Other' })]), departments), 'The user id "maya" appears twice.');
  });

  test('the role is customer or agent', () => {
    for (const role of ['admin', '', 'Agent', 4, undefined]) rejectsWith(() => parseUsers(usersEnv([user({ role })]), departments), 'The user "maya" needs the role customer or agent.');
  });

  test('an agent needs one of the departments, a customer needs none', () => {
    for (const department of ['nope', '', 3, undefined]) rejectsWith(() => parseUsers(usersEnv([user({ id: 'sam', role: 'agent', department })]), departments), 'The agent "sam" needs the id of one of the departments.');
    assert.equal(parseUsers(usersEnv([user({ department: 'sales' })]), departments)[0]?.department, null, 'a customer never keeps a department');
    assert.equal(parseUsers(usersEnv([user({ id: 'sam', role: 'agent', department: 'sales' })]), departments)[0]?.department, 'sales');
  });

  test('a passphrase needs at least 8 characters', () => {
    for (const passphrase of ['', 'short', '1234567', 12345678, undefined]) rejectsWith(() => parseUsers(usersEnv([user({ passphrase })]), departments), 'The passphrase of "maya" needs at least 8 characters.');
    assert.equal(parseUsers(usersEnv([user({ passphrase: '12345678' })]), departments)[0]?.passphrase, '12345678');
  });

  test('the name falls back to the id', () => {
    assert.equal(parseUsers(usersEnv([user()]), departments)[0]?.name, 'maya');
    assert.equal(parseUsers(usersEnv([user({ name: '  ' })]), departments)[0]?.name, 'maya');
    assert.equal(parseUsers(usersEnv([user({ name: ' Maya L. ' })]), departments)[0]?.name, 'Maya L.');
  });

  test('departments are checked before users', () => {
    rejectsWith(() => testConfig({ DEPARTMENTS: undefined, APP_USERS: undefined }), 'DEPARTMENTS is not set.');
  });
});

describe('the token and presence lifetimes', () => {
  const message = (name: string, min: number, max: number) => `${name} must be a whole number from ${min} to ${max}.`;

  test('TOKEN_TTL_SECONDS accepts 60 to 3600 and refuses the rest', () => {
    for (const ok of ['60', '3600', '61', '1800']) assert.equal(testConfig({ TOKEN_TTL_SECONDS: ok }).tokenTtlSeconds, Number(ok));
    for (const bad of ['59', '3601', '0', '-60', '90.5', 'soon', '1e3x', 'NaN']) rejectsWith(() => testConfig({ TOKEN_TTL_SECONDS: bad }), message('TOKEN_TTL_SECONDS', 60, 3600));
  });

  test('PRESENCE_TTL_SECONDS accepts 5 to 300 and refuses the rest', () => {
    for (const ok of ['5', '300', '25']) assert.equal(testConfig({ PRESENCE_TTL_SECONDS: ok }).presenceTtlSeconds, Number(ok));
    for (const bad of ['4', '301', '0', 'x', '5.5']) rejectsWith(() => testConfig({ PRESENCE_TTL_SECONDS: bad }), message('PRESENCE_TTL_SECONDS', 5, 300));
  });

  test('TOKEN_RATE_LIMIT accepts 1 to 1000 and defaults to 30', () => {
    assert.equal(testConfig({}).tokenRateLimit, 30);
    for (const ok of ['1', '1000', '300']) assert.equal(testConfig({ TOKEN_RATE_LIMIT: ok }).tokenRateLimit, Number(ok));
    for (const bad of ['0', '1001', 'x', '2.5']) rejectsWith(() => testConfig({ TOKEN_RATE_LIMIT: bad }), message('TOKEN_RATE_LIMIT', 1, 1000));
  });

  test('REGISTER_TIMEOUT_SECONDS accepts 5 to 300 and defaults to 60', () => {
    assert.equal(testConfig({}).registerTimeoutSeconds, 60);
    for (const ok of ['5', '300', '90']) assert.equal(testConfig({ REGISTER_TIMEOUT_SECONDS: ok }).registerTimeoutSeconds, Number(ok));
    for (const bad of ['4', '301', '0', 'x', '5.5']) rejectsWith(() => testConfig({ REGISTER_TIMEOUT_SECONDS: bad }), message('REGISTER_TIMEOUT_SECONDS', 5, 300));
  });

  test('a blank value means the default', () => {
    assert.equal(testConfig({ TOKEN_TTL_SECONDS: '  ' }).tokenTtlSeconds, 300);
    assert.equal(testConfig({ PRESENCE_TTL_SECONDS: '' }).presenceTtlSeconds, 25);
  });
});

describe('error messages', () => {
  test('ConfigError is an Error with its own name', () => {
    const err = new ConfigError('x');
    assert.ok(err instanceof Error);
    assert.equal(err.name, 'ConfigError');
  });

  test('no message holds a secret value', () => {
    for (const env of [testEnv({ DEPARTMENTS: '[{', CALLBACK_SECRET_SALES: SALES.secret }), testEnv({ TOKEN_TTL_SECONDS: 'x' }), testEnv({ APP_USERS: JSON.stringify([{ id: 'maya', role: 'customer', passphrase: 'short' }]) })]) {
      try {
        loadConfig(env);
        assert.fail('expected an error');
      } catch (err) {
        const text = (err as Error).message;
        assert.ok(!text.includes(SALES.secret) && !text.includes(SESSION_SECRET) && !text.includes('short'), text);
      }
    }
  });
});

describe('the database', () => {
  test('there is none by default, and the pool is 5', () => {
    const config = testConfig();
    assert.equal(config.databaseUrl, '');
    assert.equal(config.databasePoolMax, 5);
  });

  test('DATABASE_URL is read, and wins over the POSTGRES_URL that the Vercel integration sets', () => {
    assert.equal(testConfig({ DATABASE_URL: 'postgresql://u@db.example.com/one' }).databaseUrl, 'postgresql://u@db.example.com/one');
    assert.equal(testConfig({ POSTGRES_URL: 'postgres://u@db.example.com/two' }).databaseUrl, 'postgres://u@db.example.com/two');
    assert.equal(testConfig({ DATABASE_URL: 'postgres://u@db.example.com/one', POSTGRES_URL: 'postgres://u@db.example.com/two' }).databaseUrl, 'postgres://u@db.example.com/one');
  });

  test('an address that is not Postgres is refused', () => {
    assert.throws(() => testConfig({ DATABASE_URL: 'mysql://u@db.example.com/one' }), /must be a Postgres connection string/);
  });

  test('on Vercel the app refuses to start without a database, and the pool is 3', () => {
    assert.throws(() => testConfig({ VERCEL: '1' }), /set DATABASE_URL to a Postgres database/);
    const config = testConfig({ VERCEL: '1', POSTGRES_URL: 'postgres://u@db.example.com/one' });
    assert.equal(config.databasePoolMax, 3);
  });

  test('the pool size is checked', () => {
    assert.equal(testConfig({ DATABASE_POOL_MAX: '8' }).databasePoolMax, 8);
    assert.throws(() => testConfig({ DATABASE_POOL_MAX: '0' }), /DATABASE_POOL_MAX/);
  });
});

describe('the proxy', () => {
  test('a forwarded host is not trusted by default, and is trusted on Vercel', () => {
    assert.equal(testConfig().trustProxy, false);
    assert.equal(testConfig({ VERCEL: '1', POSTGRES_URL: 'postgres://u@db.example.com/one' }).trustProxy, true);
  });

  test('TRUST_PROXY says true or false, and nothing else', () => {
    assert.equal(testConfig({ TRUST_PROXY: 'true' }).trustProxy, true);
    assert.equal(testConfig({ TRUST_PROXY: 'FALSE', VERCEL: '1', POSTGRES_URL: 'postgres://u@db.example.com/one' }).trustProxy, false);
    assert.throws(() => testConfig({ TRUST_PROXY: 'yes' }), /TRUST_PROXY must be true or false/);
  });
});
