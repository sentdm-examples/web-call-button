import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { AGENT_PAGE, COPY, DEV_PACKAGES, PACKAGES, PAGE, TURBOPACK_ALIAS, ROUTE_API, ROUTE_CALLBACK, readme, SETUP_SCRIPT, STYLES } from '../scripts/check-install';

// scripts/check-install.ts follows the README section "Add it to your app" in a clean Next.js app. These tests keep the two in step: what the script copies and
// writes is what the README says, word for word.
const text = readme();
const lines = text.split('\n');

const blocks = (): string[] => [...text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((m) => m[1] as string);

describe('the README steps and the install check', () => {
  test('the README is a page a person can read: at most 330 lines', () => {
    const count = text.trimEnd().split('\n').length;
    assert.ok(count <= 330, `${count} lines`);
  });

  test('the sections come in the order of the plan, with the steps of adding it near the top, and no section about the tests', () => {
    const headings = lines.filter((line) => line.startsWith('## '));
    assert.deepEqual(headings, ['## What you get', '## Key Sent integration files', '## Add it to your app', '## How it works', '## Try it without an account', '## Screenshots', '## Configuration', '## Questions the docs answer', '## FAQ', '## Project layout', '## Deploy', '## Security', '## Contributing', '## License']);
  });

  test('the README holds no test count, no CI job name of a test run and no link to the testing record', () => {
    assert.doesNotMatch(text, /\b\d+ (unit|integration|Playwright|tests?)\b/i);
    assert.doesNotMatch(text, /e2e \(|integration \(fresh/);
    assert.doesNotMatch(text, /testing-record/);
  });

  test('step 1 installs the packages the check installs', () => {
    assert.ok(text.includes(`npm install ${PACKAGES.join(' ')}`));
    assert.ok(text.includes(`npm install --save-dev ${DEV_PACKAGES.join(' ')}`));
  });

  test('step 1 copies the files the check copies, and no others', () => {
    const loop = /for f in ([^;]*); do/.exec(text)?.[1]?.replace(/ \\\n\s+/g, ' ');
    assert.ok(loop, 'the copy loop is in the README');
    assert.deepEqual(loop.split(' '), COPY);
    assert.ok(text.includes(`cp ../web-call-button/${STYLES.from} ${STYLES.to}`));
  });

  test('step 1 gives the Turbopack alias for the SDK dependency that the install check builds with, and that the demo config has', () => {
    assert.ok(text.includes(`\`${TURBOPACK_ALIAS}\``));
    assert.ok(readFileSync(new URL('../next.config.ts', import.meta.url), 'utf8').includes("pubnub: 'pubnub/dist/web/pubnub.min.js'"));
  });

  test('step 3 adds the script the check adds', () => {
    assert.ok(text.includes(`npm pkg set scripts.${SETUP_SCRIPT.name}="${SETUP_SCRIPT.command}"`));
  });

  test('steps 4, 5 and 6 show the code the check writes', () => {
    const all = blocks();
    for (const code of [ROUTE_API, ROUTE_CALLBACK, PAGE]) assert.ok(all.includes(code), `the README has the block:\n${code}`);
    // The agent page is a server component in the README, because AgentDesk is a client component already.
    assert.ok(all.includes(AGENT_PAGE.replace("'use client';\n\n", '')), 'the README has the agent page');
  });

  test('the route files the README names are the ones in the check', () => {
    for (const path of ['app/api/[...path]/route.ts', 'app/voice/callback/route.ts', 'app/agent/page.tsx']) assert.ok(text.includes(`\`${path}\``), path);
  });

  test('every file the README tells a person to copy exists', async () => {
    const { existsSync } = await import('node:fs');
    for (const path of COPY) assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), path);
    assert.ok(existsSync(new URL(`../${STYLES.from}`, import.meta.url)));
  });

  test('the environment table names every variable of step 2', () => {
    for (const name of ['SENT_DM_API_KEY', 'DEPARTMENTS', 'CALLBACK_SECRET_SALES', 'APP_USERS', 'SESSION_SECRET']) assert.match(text, new RegExp(`\\| \`${name}\``));
  });

  test('the README has one picture of the flow, a recording, a short grid, and no words that make the product look like a test', () => {
    assert.equal((text.match(/docs\/demo\.gif/g) ?? []).length, 1);
    assert.match(text, /^Looking for: /m);
    const faq = text.slice(text.indexOf('## FAQ'), text.indexOf('## Project layout'));
    const questions = faq.match(/^\*\*[^\n]*\?\*\*$/gm) ?? [];
    assert.ok(questions.length >= 10 && questions.length <= 14, `${questions.length} FAQ questions`);
    for (const page of ['how-do-i-add-a-call-button-to-my-web-app', 'why-does-my-web-call-fail-to-register', 'what-does-a-web-call-cost']) assert.ok(text.includes(`docs/${page}.md`), page);
    assert.equal((text.match(/docs\/cards\/[a-z-]+\.png/g) ?? []).length, 6);
    assert.ok(text.includes('docs/flow.svg') && text.includes('docs/flow-mobile.svg'));
    assert.doesNotMatch(text, /Known limits|Not tested|not tested/);
    // Every local image exists, and each pill says what its link says.
    for (const m of text.matchAll(/<img [^>]*src="(docs\/[^"]+)"/g)) assert.ok(existsSync(new URL(`../${m[1]}`, import.meta.url)), m[1]);
    const config = JSON.parse(readFileSync(new URL('../scripts/design.config.json', import.meta.url), 'utf8')) as { pills: { file: string; label: string }[] };
    for (const pill of config.pills) assert.ok(text.includes(`src="docs/assets/${pill.file}" alt="${pill.label}"`), pill.label);
  });

  test('the CI workflow runs the install check as its own job', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const path = new URL('../.github/workflows/ci.yml', import.meta.url);
    if (!existsSync(path)) return;
    const ci = readFileSync(path, 'utf8');
    assert.match(ci, /name: integration \(fresh Next app\)/);
    assert.match(ci, /npx tsx scripts\/check-install\.ts/);
  });
});
