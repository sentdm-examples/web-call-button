import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { parse } from 'yaml';

// The deploy files cannot be run in a test, so these pin what the hosts read: the Render Blueprint, the Dockerfile that Render builds,
// vercel.json, .env.example and the two buttons of the README. The Blueprint is validated against the JSON schema that Render
// publishes (tests/fixtures/render-blueprint.schema.json, fetched from https://render.com/schema/render.yaml.json).

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const REPOSITORY = 'https://github.com/sentdm-examples/web-call-button';

interface EnvVar {
  key: string;
  value?: string;
  sync?: boolean;
  generateValue?: boolean;
}
interface Blueprint {
  services: { type: string; name: string; runtime: string; plan: string; healthCheckPath: string; envVars: EnvVar[] }[];
  databases?: unknown;
}

const blueprint = parse(read('render.yaml')) as Blueprint;
const service = blueprint.services[0]!;
const env = (key: string) => service.envVars.find((entry) => entry.key === key);
const example = read('.env.example');
const readme = read('README.md');
const hrefs = [...readme.matchAll(/<a href="(https:\/\/(?:render\.com|vercel\.com)[^"]+)"/g)].map((match) => match[1] as string);
const vercelButton = () => new URL(hrefs.find((href) => href.startsWith('https://vercel.com/new/clone')) as string);

test('the Blueprint passes the JSON schema that Render publishes', () => {
  const schema = JSON.parse(read('tests/fixtures/render-blueprint.schema.json')) as object;
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const validate = ajv.compile(schema);
  const valid = validate(blueprint);
  assert.deepEqual(valid ? [] : validate.errors, []);
});

test('the Blueprint is one Docker web service with the health check the app serves', () => {
  assert.equal(blueprint.services.length, 1);
  assert.equal(service.type, 'web');
  assert.equal(service.runtime, 'docker');
  assert.equal(service.healthCheckPath, '/healthz');
  assert.match(read('app/healthz/route.ts'), /GET/);
  assert.match(read('Dockerfile'), /HEALTHCHECK[^\n]*\/healthz/);
});

test('the plan is a paid web plan, because a free service sleeps and would miss the callback of a call', () => {
  assert.notEqual(service.plan, 'free');
  assert.match(service.plan, /^\d+(\.\d+)?c-\d+(mb|g)$/);
});

test('the Blueprint holds no database, because who is online lives in the memory of the one service', () => {
  assert.equal(blueprint.databases, undefined);
  assert.equal(env('DATABASE_URL'), undefined);
  assert.match(read('render.yaml'), /one instance/);
});

test('the secrets are asked for or generated and never written into the file', () => {
  for (const key of ['SENT_DM_API_KEY', 'DEPARTMENTS', 'CALLBACK_SECRET_SALES', 'APP_USERS']) {
    assert.equal(env(key)?.sync, false, key);
    assert.equal(env(key)?.value, undefined, key);
  }
  assert.equal(env('SESSION_SECRET')?.generateValue, true);
  assert.equal(env('SESSION_SECRET')?.value, undefined);
});

test('a first deploy is sandbox, on the port the image listens on', () => {
  assert.equal(env('SENT_SANDBOX')?.value, 'true');
  const imagePort = /^\s+PORT=(\d+)/m.exec(read('Dockerfile'))?.[1];
  assert.ok(imagePort);
  assert.equal(env('PORT')?.value, imagePort);
  assert.match(read('Dockerfile'), new RegExp(`EXPOSE ${imagePort}`));
});

test('every variable of the Blueprint is one the app reads and .env.example lists', () => {
  const source = read('src/config.ts');
  for (const { key } of service.envVars) {
    if (key === 'PORT') continue;
    const name = key.startsWith('CALLBACK_SECRET_') ? 'CALLBACK_SECRET_' : key;
    assert.ok(source.includes(name), `${key} is not read`);
    assert.match(example, new RegExp(`^#? ?${name}`, 'm'), `${key} is not in .env.example`);
  }
});

test('.env.example names the database settings the app reads, and the Vercel integration variable is read as a fallback', () => {
  const source = read('src/config.ts');
  for (const name of ['DATABASE_URL', 'DATABASE_POOL_MAX', 'POSTGRES_URL']) assert.ok(source.includes(`'${name}'`), name);
  assert.match(example, /^# DATABASE_URL=$/m);
  assert.match(example, /POSTGRES_URL/);
});

test('the README has one Render button and one Vercel button, both for this repository', () => {
  assert.equal(hrefs.length, 2);
  assert.equal(hrefs.find((href) => href.startsWith('https://render.com/deploy')), `https://render.com/deploy?repo=${REPOSITORY}`);
  assert.match(readme, /<img src="https:\/\/render\.com\/images\/deploy-to-render-button\.svg" alt="Deploy to Render" height="32">/);
  assert.match(readme, /<img src="https:\/\/vercel\.com\/button" alt="Deploy with Vercel" height="32">/);
  const vercel = vercelButton();
  assert.equal(vercel.searchParams.get('repository-url'), REPOSITORY);
  assert.equal(vercel.searchParams.get('project-name'), 'web-call-button');
  assert.equal(vercel.searchParams.get('repository-name'), 'web-call-button');
});

test('the Vercel button asks for the settings the Blueprint asks for, and gets Postgres from the Neon integration', () => {
  const url = vercelButton();
  const asked = (url.searchParams.get('env') ?? '').split(',');
  assert.deepEqual(asked, ['SENT_DM_API_KEY', 'DEPARTMENTS', 'CALLBACK_SECRET_SALES', 'APP_USERS', 'SESSION_SECRET', 'SENT_SANDBOX']);
  const blueprintKeys = service.envVars.map((entry) => entry.key).filter((key) => key !== 'PORT');
  assert.deepEqual([...asked].sort(), [...blueprintKeys].sort());
  assert.ok(!asked.includes('DATABASE_URL'), 'the Neon integration provides the database address');
  assert.deepEqual(JSON.parse(url.searchParams.get('stores') ?? '[]'), [{ type: 'integration', integrationSlug: 'neon', productSlug: 'neon' }]);
  assert.ok((url.searchParams.get('envDescription') ?? '').length > 40);
  for (const name of asked) assert.match(example, new RegExp(`^#? ?${name.startsWith('CALLBACK_SECRET_') ? 'CALLBACK_SECRET_' : name}`, 'm'), name);
});

test('the env link of the Vercel button points at a heading that exists', () => {
  const link = new URL(vercelButton().searchParams.get('envLink') as string);
  assert.equal(link.origin + link.pathname, `${REPOSITORY}/blob/main/docs/going-live.md`);
  assert.match(read('docs/going-live.md'), new RegExp(`^### ${link.hash.slice(1)}$`, 'im'));
});

test('vercel.json declares the one Next.js service that render.yaml makes the Vercel CLI detect, and the region', () => {
  // With render.yaml in the repository the Vercel CLI (59.5) gives a new project the preset "services". A vercel.json with no services then
  // fails the build with MISSING_SERVICES, and a top level "framework" is refused when the project is created. The file below is what the CLI
  // wrote itself, and a new project and an existing one both built with it.
  const vercel = JSON.parse(read('vercel.json')) as Record<string, unknown>;
  assert.deepEqual(vercel.regions, ['iad1']);
  assert.equal('framework' in vercel, false);
  assert.equal('functions' in vercel, false);
  assert.deepEqual(vercel.services, { 'web-call-button': { root: '.', framework: 'nextjs' } });
  assert.deepEqual(vercel.rewrites, [{ source: '/(.*)', destination: { type: 'service', service: 'web-call-button' } }]);
  assert.equal(Object.keys(vercel.services as object)[0], service.name, 'the service has the name of the Blueprint service');
});

test('.vercelignore keeps .env and the build output out of an upload', () => {
  const lines = read('.vercelignore').split('\n');
  for (const line of ['.env', '.env.*', '!.env.example', '.next', 'node_modules']) assert.ok(lines.includes(line), line);
});

test('the app refuses to start on Vercel without a database, and says what to set', () => {
  assert.match(read('src/config.ts'), /Vercel runs the app as functions that share no memory, so set DATABASE_URL/);
});
