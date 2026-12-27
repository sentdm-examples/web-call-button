# AGENTS.md

This repository is an open source example: a web call button on Sent, in TypeScript with Next.js 16 (Node 22.13 or newer) and `@sentdm/voice-client` with its React bindings. The first screen of the README is the best summary.

## Run it

- `npm install`
- `npm run demo` runs everything offline against a stand in for Sent. It needs no account, no key and no `.env`, and it places no real call. Ctrl+C stops it. `npm run demo:production` builds first, which is what the browser tests use.
- `npm test` runs the unit and integration tests. `npx tsx --test tests/<file>.test.ts` runs one file.
- `npm run e2e` runs Playwright on Chrome against the production demo. `E2E_GROUP=engines npm run e2e` runs the Firefox and WebKit smoke subset. `E2E_GROUP=firefox npm run e2e` runs the whole suite on Firefox, and `E2E_GROUP=webkit` on WebKit, where a generated stream stands in for the microphone.
- `npm run typecheck`, `npm run lint`, `npm run lint:prose`, `npm run check` (all of them plus tests and `npm audit`).

## Rules a change must keep

- `src/sent.ts` is the only file that imports `@sentdm/sentdm`. The token route talks to a `TokenMinter`, the setup script to a `NumberAdmin`.
- The callback (`src/callback.ts`, `src/routing.ts`) makes no request to Sent and reads who is online through `State` only (`src/state.ts`: memory, or `src/postgres-state.ts` when `DATABASE_URL` is set). Sent waits 2.5 seconds per attempt, so it must stay a few queries at most. Both stores are tested by the same suite in `tests/state.test.ts`: change one, change both.
- `render.yaml`, `vercel.json`, the two buttons of the README and `.env.example` are pinned together by `tests/deploy.test.ts`. Change them together.
- A callback question is verified over the raw bytes with the secret of the number it names. An unknown number and a bad signature get the same 401 body.
- An outbound call is admitted only when `from` is a customer identity of the department that owns the number and `to` is that department's team address or an agent identity. Everything else is declined. Sent rings the user the browser dialed, so a callback must never answer `connectToUser` for another identity than the dialed one (the call rings nobody): the page asks `POST /api/route` and dials the agent, and the team address only ever leads to the fallback phone or busy. A test per case pins this.
- The page offers no number field. The browser says which department it wants, and the callback chooses the phone.
- Identities are built and parsed in `src/identity.ts` only.
- `VOICE_MODE=mock` at build time swaps the SDK for `lib/sim/voice-client.ts`. It is only for the demo and the tests. A production build never sets it, and the Dockerfile does not.
- `public/sw.js` must stay a copy of the file in `@sentdm/voice-client`. A test checks it.
- Field names come from Sent's docs and OpenAPI document, never from memory.
- Docs and UI text are plain sentences. `npm run lint:prose` rejects dashes, stock phrases, placeholder names and bold label bullets. A page in `docs/` may be titled with a question on its first line.
- Use fictional people and `+1 212 555 01xx` numbers in code, tests, docs and screenshots. Never commit a real phone number, an id from a live run, or a secret. Tests build secrets at run time, because a contiguous `whsec_` literal trips secret scanners. Check with `git grep -n -E 'whsec_[A-Za-z0-9+/=]{8,}'`, which must print nothing.
- Say what is simulated. The demo, the unit tests and the browser tests use a simulated SDK and a mock of Sent. Do not describe them as a test against real Sent.

- The README section "Add it to your app" is followed by `scripts/check-install.ts` in a clean Next.js app, and `tests/readme-install.test.ts` keeps the two in step. Change both together. The files a host app copies import each other by relative paths, so that they work wherever they are copied.

## Where things are

`README.md` has the layout. `docs/architecture.md` says which file decides what. `scripts/mock-sent.ts` is the offline stand in for Sent and for the calling network. `docs/testing-record.md` is the dated record of what ran.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
