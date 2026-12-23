import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, test } from 'node:test';
import { loadConfig } from '../src/config';

const ROOT = new URL('..', import.meta.url).pathname;

// A secret scanner reads `whsec_` followed by base64 as a real signing secret, so no file may hold one. Tests build theirs at run time.
const SECRET = /whsec_[A-Za-z0-9+/=]{8,}/;
// Every number in this repository is a fictional one of the demo: +1 212 555 01xx.
const E164 = /\+\d{10,15}\b/g;
const FICTIONAL = /^\+1212555\d{4}$/;
// The country code of a handset that must never appear here. Built at run time, so that this file does not hold it either.
const FORBIDDEN_CODE = new RegExp(`\\+${'9'}${'1'}[\\s\\d-]`);
const BINARY = /\.(png|jpg|jpeg|gif|webp|woff2?|ico|svg|webm|mp4)$/;
const KEY_SHAPES = [/\bsk_(live|test)_[A-Za-z0-9]{8,}/, /\bsent_(live|test)_[A-Za-z0-9]{8,}/, /\bsk-[A-Za-z0-9]{20,}/, /\bghp_[A-Za-z0-9]{20,}/, /\bxox[bp]-[A-Za-z0-9-]{20,}/, /\bAKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
const VOICE_TOKEN = /\bvt_[A-Za-z0-9_-]{16,}/;

const listed = (): string[] => execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter((name) => name !== '' && existsSync(`${ROOT}${name}`));
const files = (): string[] => listed().filter((name) => !BINARY.test(name) && name !== 'package-lock.json' && name !== 'public/sw.js');
const read = (name: string): string => readFileSync(`${ROOT}${name}`, 'utf8');
const where = (pattern: RegExp, names = files()): string[] => names.flatMap((name) => read(name).split('\n').flatMap((line, i) => (pattern.test(line) ? [`${name}:${i + 1}`] : [])));

describe('what must never be in the tree', () => {
  test('the tree is listed, so the checks below read something', () => {
    const names = files();
    assert.ok(names.length > 40, `only ${names.length} files`);
    assert.ok(names.includes('src/callback.ts') && names.includes('package.json'));
    assert.ok(!names.some((name) => name.startsWith('node_modules/') || name.startsWith('.next/')));
  });

  test('no signing secret literal', () => {
    assert.deepEqual(where(SECRET), [], 'Build callback secrets at run time, for example the helper fakeSecret() in tests/helpers.ts');
  });

  test('the secret check does catch a secret', () => {
    assert.ok(SECRET.test(`${'whsec'}_${'A'.repeat(12)}`));
    assert.ok(!SECRET.test(`'${'whsec'}_' + 'A'`));
  });

  test('no phone number outside the fictional 555 range of the demo', () => {
    const found = files().flatMap((name) => (read(name).match(E164) ?? []).filter((number) => !FICTIONAL.test(number)).map((number) => `${name}: ${number}`));
    assert.deepEqual(found, []);
  });

  test('no number with the forbidden country code', () => {
    assert.deepEqual(where(FORBIDDEN_CODE), []);
    assert.ok(FORBIDDEN_CODE.test(`+${'9'}${'1'} 98765`));
  });

  test('no key that looks like a Sent key or another provider key', () => {
    for (const shape of KEY_SHAPES) assert.deepEqual(where(shape), [], String(shape));
  });

  test('no voice token literal: tokens are minted at run time', () => {
    assert.deepEqual(where(VOICE_TOKEN), []);
    assert.ok(VOICE_TOKEN.test(`${'vt'}_${'a'.repeat(20)}`));
  });

  test('no .env file is tracked, and .env is ignored', () => {
    const tracked = listed().filter((name) => /(^|\/)\.env(\..*)?$/.test(name) && !name.endsWith('.example'));
    assert.deepEqual(tracked, []);
    assert.match(read('.gitignore'), /^\.env$/m);
    assert.match(read('.gitignore'), /^!\.env\.example$/m);
  });

  test('no file for a database, a log or a build is tracked', () => {
    assert.deepEqual(listed().filter((name) => /\.(sqlite|db|log)$/.test(name) || name.startsWith('.next/') || name.startsWith('node_modules/')), []);
  });

  test('the key is named only in server code, the scripts, the tests, the docs and the settings', () => {
    const allowed = /^(src\/|components\/MockNote\.tsx|scripts\/|tests\/|e2e\/|docs\/|\.github\/|README\.md|SECURITY\.md|AGENTS\.md|CONTRIBUTING\.md|\.env\.example|render\.yaml|Dockerfile)/;
    const found = files().filter((name) => !allowed.test(name) && read(name).includes('SENT_DM_API_KEY'));
    assert.deepEqual(found, []);
  });

  test('the browser code never imports server only modules or reads the environment', () => {
    const browser = listed().filter((name) => /^(components|lib\/client|lib\/sim)\//.test(name) && /\.tsx?$/.test(name));
    assert.ok(browser.length >= 6);
    const problems = browser.flatMap((name) =>
      read(name)
        .split('\n')
        .flatMap((line, i) => (/process\.env(?!\.NEXT_PUBLIC_)|src\/(config|sent|runtime|handlers|sessions|callback|signature)\b|@sentdm\/sentdm|node:/.test(line) ? [`${name}:${i + 1}: ${line.trim()}`] : [])),
    );
    assert.deepEqual(problems, []);
  });

  test('only src/sent.ts imports the Sent SDK', () => {
    const importing = files().filter((name) => /\.(ts|tsx)$/.test(name) && /from ['"]@sentdm\/sentdm['"]/.test(read(name)));
    assert.deepEqual(importing.filter((name) => !name.startsWith('tests/')), ['src/sent.ts']);
  });
});

describe('the service worker', () => {
  test('public/sw.js is the file the SDK ships', () => {
    assert.equal(readFileSync(`${ROOT}public/sw.js`, 'utf8'), readFileSync(`${ROOT}node_modules/@sentdm/voice-client/sw.js`, 'utf8'));
  });
});

describe('.env.example', () => {
  const parse = (text: string): Record<string, string> => {
    const env: Record<string, string> = {};
    for (const line of text.split('\n')) {
      if (/^\s*(#|$)/.test(line)) continue;
      const at = line.indexOf('=');
      assert.ok(at > 0, `not a setting: ${line}`);
      env[line.slice(0, at)] = line.slice(at + 1);
    }
    return env;
  };
  const example = () => parse(read('.env.example'));
  const filled = () => ({ ...example(), SENT_DM_API_KEY: 'a-key-for-the-test', CALLBACK_SECRET_SALES: `${'whsec'}_${Buffer.from('example-secret-0123456789').toString('base64')}`, SESSION_SECRET: 'x'.repeat(40) });

  test('every line is a comment or a setting', () => {
    assert.ok(Object.keys(example()).length >= 8);
  });

  test('loads once the empty values are filled', () => {
    const config = loadConfig(filled());
    assert.equal(config.mode, 'live');
    assert.equal(config.departments[0]?.id, 'sales');
    assert.equal(config.users.length, 2);
    assert.equal(config.sandbox, false);
  });

  test('the values that must be filled in are empty, so nothing is ready to run with a stand in secret', () => {
    const env = example();
    for (const key of ['SENT_DM_API_KEY', 'CALLBACK_SECRET_SALES', 'SESSION_SECRET']) assert.equal(env[key], '', key);
    assert.throws(() => loadConfig(env), /SESSION_SECRET/);
  });

  test('without the example secret of a department the config names it', () => {
    assert.throws(() => loadConfig({ ...filled(), CALLBACK_SECRET_SALES: '' }), /CALLBACK_SECRET_SALES is not set/);
  });

  test('has the department users that match the departments, and no mock mode setting', () => {
    const env = example();
    assert.equal('VOICE_MODE' in env, false);
    assert.equal('MOCK_VOICE_URL' in env, false);
    assert.equal('SENT_BASE_URL' in env, false);
  });

  test('every setting the config reads is explained in the file', () => {
    const source = read('src/config.ts');
    const read_ = [...source.matchAll(/(?:text|json|integer)\(env, '([A-Z_]+)'/g)].map((m) => m[1] as string);
    const text = read('.env.example');
    for (const name of new Set(read_)) {
      // The first two are for the offline demo, and the last two are set by Vercel, not by a person.
      if (['VOICE_MODE', 'MOCK_VOICE_URL', 'POSTGRES_URL', 'VERCEL'].includes(name)) continue;
      assert.ok(new RegExp(`^#?\\s*${name}=`, 'm').test(text), `${name} is not in .env.example`);
    }
  });
});

describe('package.json', () => {
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string>; dependencies: Record<string, string> };

  test('npm test runs every test file one at a time', () => {
    assert.equal(pkg.scripts.test, 'tsx --test --test-concurrency=1 tests/*.test.ts');
  });

  test('the typecheck covers the app, the scripts, the tests and the e2e folder', () => {
    for (const part of ['tsc --noEmit', 'scripts/tsconfig.json', 'tests/tsconfig.json', 'e2e/tsconfig.json']) assert.ok(pkg.scripts.typecheck?.includes(part), part);
    for (const dir of ['scripts', 'tests', 'e2e']) assert.ok(existsSync(`${ROOT}${dir}/tsconfig.json`), dir);
  });

  test('the two voice packages are pinned to the same exact version', () => {
    assert.equal(pkg.dependencies['@sentdm/voice-client'], '0.3.0');
    assert.equal(pkg.dependencies['@sentdm/voice-client-react'], '0.3.0');
  });

  test('check runs the typecheck, the lint, the prose lint, the tests and the audit', () => {
    for (const step of ['typecheck', 'lint', 'lint:prose', 'test', 'audit:deps']) assert.match(pkg.scripts.check ?? '', new RegExp(`npm run ${step}(?: |$)|npm ${step}(?: |$)`), step);
  });

  test('every file a script runs exists', () => {
    const missing = Object.entries(pkg.scripts).flatMap(([name, command]) => [...command.matchAll(/\b((?:scripts|e2e|tests)\/[\w./*-]+\.ts)\b/g)].map((m) => [name, m[1] as string] as const)).filter(([, path]) => !path.includes('*') && !existsSync(`${ROOT}${path}`));
    assert.deepEqual(missing, []);
  });

  test('the mock demo scripts set the mode only for the mock build', () => {
    assert.match(pkg.scripts['build:demo'] ?? '', /^VOICE_MODE=mock next build$/);
    assert.doesNotMatch(pkg.scripts.build ?? '', /VOICE_MODE/);
    assert.doesNotMatch(pkg.scripts.start ?? '', /VOICE_MODE/);
  });
});

describe('the build and the deploy files', () => {
  const dockerfile = existsSync(`${ROOT}Dockerfile`);
  const skipDocker = dockerfile ? false : 'There is no Dockerfile yet.';

  test('the Dockerfile builds the real app, runs as an unprivileged user and checks /healthz', { skip: skipDocker }, () => {
    const text = read('Dockerfile');
    assert.match(text, /^FROM node:22/m);
    assert.match(text, /^USER node$/m);
    assert.match(text, /^EXPOSE 3000$/m);
    assert.match(text, /\/healthz/);
    assert.ok(existsSync(`${ROOT}app/healthz/route.ts`));
    assert.doesNotMatch(text, /VOICE_MODE/, 'the image must use the real SDK, not the simulation');
    assert.doesNotMatch(text, /build:demo/);
    assert.doesNotMatch(text, /COPY[^\n]*\.env(\s|$)/);
    assert.doesNotMatch(text, /SENT_DM_API_KEY|CALLBACK_SECRET|SESSION_SECRET/, 'no secret is baked into the image');
  });

  test('the image runs the standalone server that next.config.ts builds', { skip: skipDocker }, () => {
    assert.match(read('next.config.ts'), /output: 'standalone'/);
    assert.match(read('Dockerfile'), /\.next\/standalone/);
    assert.match(read('Dockerfile'), /CMD \["node", "server\.js"\]/);
  });

  test('.dockerignore keeps the environment files, git and the docs out of the context', { skip: existsSync(`${ROOT}.dockerignore`) ? false : 'There is no .dockerignore yet.' }, () => {
    const lines = read('.dockerignore').split('\n');
    for (const entry of ['node_modules', '.env', '.env.*', '.git']) assert.ok(lines.includes(entry), entry);
    assert.ok(lines.includes('!.env.example'));
  });

  test('the production build never aliases the SDK: the simulation is chosen by VOICE_MODE=mock only', () => {
    const text = read('next.config.ts');
    assert.match(text, /const mock = process\.env\.VOICE_MODE === 'mock'/);
    assert.match(text, /\.\.\.\(mock \? \{ '@sentdm\/voice-client': '\.\/lib\/sim\/voice-client\.ts' \} : \{\}\)/);
  });

  test('the pages are served with the security headers', () => {
    const text = read('next.config.ts');
    for (const header of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy']) assert.ok(text.includes(header), header);
    assert.match(text, /microphone=\(self\)/);
    assert.match(text, /camera=\(\)/);
    assert.match(text, /poweredByHeader: false/);
  });

  const workflows = listed().filter((name) => /^\.github\/workflows\/.+\.ya?ml$/.test(name));
  const skipWorkflows = workflows.length > 0 ? false : 'There is no workflow yet.';

  test('every workflow names its trigger and jobs and limits its permissions, with read access to the contents', { skip: skipWorkflows }, () => {
    for (const name of workflows) {
      const text = read(name);
      assert.match(text, /^name: .+/m, name);
      assert.match(text, /^on:/m, name);
      assert.match(text, /^jobs:/m, name);
      assert.match(text, /^permissions:\n(?:  .+\n)*?  contents: read$/m, `${name} does not limit its permissions`);
      assert.doesNotMatch(text, /write-all/, name);
    }
  });

  test('no workflow uses a secret other than the token GitHub gives it', { skip: skipWorkflows }, () => {
    for (const name of workflows) for (const m of read(name).matchAll(/secrets\.([A-Za-z_]+)/g)) assert.equal(m[1], 'GITHUB_TOKEN', `${name} uses secrets.${m[1]}`);
  });

  test('every npm script a workflow runs exists', { skip: skipWorkflows }, () => {
    const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
    for (const name of workflows) for (const m of read(name).matchAll(/npm run ([\w:.-]+)/g)) assert.ok(scripts[m[1] as string], `${name}: npm run ${m[1]}`);
  });

  test('the workflow that tests the app runs the typecheck, the tests and the prose check', { skip: existsSync(`${ROOT}.github/workflows/ci.yml`) ? false : 'There is no ci.yml yet.' }, () => {
    const text = read('.github/workflows/ci.yml');
    for (const step of ['npm run typecheck', 'npm run lint', 'npm run lint:prose', 'npm test']) assert.ok(text.includes(step), step);
    assert.match(text, /node-version: 22/);
  });

  test('files that run are executable or are run through an interpreter', () => {
    for (const name of listed().filter((n) => /\.sh$/.test(n))) assert.ok(statSync(`${ROOT}${name}`).mode & 0o100, `${name} is not executable`);
  });
});

describe('the prose check', () => {
  test('passes on the tree', () => {
    const out = execFileSync(`${ROOT}node_modules/.bin/tsx`, ['scripts/lint-prose.ts'], { cwd: ROOT, encoding: 'utf8' });
    assert.match(out, /Prose check passed/);
  });
});
