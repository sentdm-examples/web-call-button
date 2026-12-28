<p align="center"><img src="docs/banner.svg" alt="Web call button: a signed in user calls a department from the browser, with agent routing and a phone fallback, on Sent" width="100%"></p>

# Web Call Button for React and Next.js: click to call a department on Sent

**An open source click to call button for a React web app on [Sent](https://sent.dm): a signed in customer calls a department and an agent or a fallback phone answers.** The customer picks a department and calls from the browser, with no phone number to dial. The call rings an agent who is online in the browser, and when nobody is online it rings the department's fallback phone. The Sent key stays on your server, and your callback decides every call.

<p>
  <a href="https://github.com/sentdm-examples/web-call-button/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/sentdm-examples/web-call-button/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-green.svg">
</p>

**Who it is for.** You have a web app with signed in users, a Sent account with phone calls turned on, and you want a "Call sales" or "Call support" button that reaches a person: an agent answering in the browser, or a team phone when nobody is online. You do not want to build the token endpoint, the signed callback and the routing from the documents.

Looking for: a click to call button for a React app, a web call widget with department routing, a voice token endpoint for `@sentdm/voice-client`, the React hooks of `@sentdm/voice-client-react`, a call from the browser to a phone, falling back to a phone when no agent is online, an agent desk that answers calls in the browser, verifying the signature of a Sent voice callback, a `connectToUser` and `connectToNumber` callback, an inbound call routed to the right department, and testing a browser call with a fake microphone.

## What you get

- A call button for a department: the customer presses it and the call starts in the browser, with no phone number to dial.
- Routing in your callback: an agent who is online answers in the browser, and when nobody is online the department's fallback phone rings.
- A token route and a signed callback, already written, so the Sent key stays on your server.
- An agent desk page where an agent goes online, answers, and sees how the last calls were routed.

## Key Sent integration files

- [`src/sent.ts`](src/sent.ts) is the only code that calls the Sent SDK. It mints voice tokens with `POST /v3/voice/tokens` (with `x-profile-id` and sandbox when set), and reads and sets voice numbers for the setup script.
- [`src/handlers.ts`](src/handlers.ts) holds the token route and the route that says whom to dial: it checks the session, picks the department's number and builds the identity.
- [`src/callback.ts`](src/callback.ts) verifies the signed question of a call over the raw bytes, and [`src/routing.ts`](src/routing.ts) decides the answer: `connectToUser`, `connectToNumber` or `reject`.
- [`src/signature.ts`](src/signature.ts) is the HMAC check of the callback, and [`src/presence.ts`](src/presence.ts) knows which agents are online.
- [`components/CallButton.tsx`](components/CallButton.tsx) and [`components/AgentDesk.tsx`](components/AgentDesk.tsx) use `SentVoiceProvider` and the hooks of `@sentdm/voice-client-react`.
- [`scripts/setup.ts`](scripts/setup.ts) reads each number, turns calls on, points the callback at your address and asks Sent to test it.

## Add it to your app

You need a Next.js app with the App Router (the steps use a fresh one), a Sent account with phone calls turned on, and one voice number for each department. [Going live](docs/going-live.md) says what to ask Sent for.

**1. Install and copy.** The packages, then the files of this repository that the button needs:

```bash
npm install @sentdm/voice-client@0.3.0 @sentdm/voice-client-react@0.3.0 @sentdm/sentdm pg
npm install --save-dev tsx @types/pg
git clone --depth 1 https://github.com/sentdm-examples/web-call-button.git ../web-call-button
for f in src lib/client components/CallButton.tsx components/AgentDesk.tsx components/Layout.tsx components/Pill.tsx components/Roll.tsx public/sw.js public/fonts scripts/setup.ts; do
  mkdir -p "$(dirname "$f")" && cp -R "../web-call-button/$f" "$f"
done
cp ../web-call-button/app/globals.css app/web-call-button.css
```

`src/` is the server side. `public/sw.js` is the service worker that delivers calls to an agent's browser. `app/web-call-button.css` styles the pages shown here: replace it with your own. The app needs the `@/*` import alias that `create-next-app` sets. Next.js 16 builds with Turbopack, which cannot bundle the Node entry of a package that the SDK depends on, so add `turbopack: { resolveAlias: { pubnub: 'pubnub/dist/web/pubnub.min.js' } }` to the config object in `next.config.ts`.

**2. Set the environment** in `.env.local`:

| Name | What it is, and where to find it |
| --- | --- |
| `SENT_DM_API_KEY` | Your API key, from the API keys page of the Sent dashboard. It stays on the server. |
| `DEPARTMENTS` | A JSON list of `{ "id", "label", "number", "fallbackPhone" }`. `number` is a voice number of your account, `fallbackPhone` is optional. |
| `CALLBACK_SECRET_SALES` | The callback secret of the Sales number. Leave it out for now: step 3 prints it once, and you add it then. Use `CALLBACK_SECRET_<ID>` for each department. |
| `APP_USERS` | A JSON list of `{ "id", "name", "role", "department", "passphrase" }` for the sign in that comes with the code. To use your own sign in, replace `readSession` in `src/handlers.ts`. |
| `SESSION_SECRET` | At least 32 characters, from `openssl rand -base64 48`. |

**3. Turn calls on for a number** and point its callback at your address, which must be public and https. `enable` prints the callback secret of each number once: put it in `.env.local`. Run `test` once the app answers at that address with the routes of step 4: it asks Sent to send each callback a signed test question.

```bash
npm pkg set scripts.setup:number="tsx --env-file=.env.local scripts/setup.ts"
npm run setup:number -- enable https://your-app.example.com
npm run setup:number -- test
```

**4. Add the two route files.** The first serves the token, route, sign in, presence and activity routes. The second is the callback that Sent asks about every call.

`app/api/[...path]/route.ts`
```ts
import { apiRoute } from '@/src/next-handler';

export const { GET, POST, DELETE } = apiRoute();
```

`app/voice/callback/route.ts`
```ts
import { callbackRoute } from '@/src/next-handler';

export const { POST } = callbackRoute();
```

**5. Put the button in a page.**

```tsx
'use client';

import { SentVoiceProvider } from '@sentdm/voice-client-react';
import { CallButton } from '@/components/CallButton';
import { fetchVoiceToken } from '@/lib/client/api';
import './web-call-button.css';

export default function Page() {
  return (
    <SentVoiceProvider tokenProvider={() => fetchVoiceToken('sales')} autoRegister={false}>
      <CallButton department="sales" label="Sales" />
    </SentVoiceProvider>
  );
}
```

**6. Optional: the agent desk.** An agent signs in, opens this page and presses Go online.

```tsx
import { AgentDesk } from '@/components/AgentDesk';
import '../web-call-button.css';

export default function Page() {
  return <AgentDesk department="sales" label="Sales" />;
}
```

Save it as `app/agent/page.tsx`.

**Check it works.** Run `npm run dev`, sign in (through `POST /api/session`, or your own sign in), open the page on `localhost` or over https and press Call Sales. With nobody online the fallback phone rings. With an agent online on the desk page, the desk shows Incoming call. `scripts/check-install.ts` follows these steps in a clean Next.js app, and CI runs it as `integration (fresh Next app)`.

## How it works

<p align="center"><picture><source media="(max-width: 600px)" srcset="docs/flow-mobile.svg"><img src="docs/flow.svg" alt="The browser asks your server for a token, Sent places the call and asks your callback, and the callback sends it to an agent's browser or to the fallback phone" width="100%"></picture></p>

1. The page asks `POST /api/voice-token`, and the route mints a token for the department's number with `POST /v3/voice/tokens`.
2. `SentVoiceProvider` registers the browser, and the page asks `POST /api/route` whom to dial: the agent who has waited longest, or the team address.
3. Sent POSTs a signed `call.request` to `/voice/callback`, and the callback verifies it with the number's secret.
4. `routeCall` answers `connectToUser` for the agent that was dialed, `connectToNumber` for the fallback phone, or `reject` when nobody can take the call.
5. A call that is not from a customer of the department to its team address or an agent is declined, so the button cannot dial a number.

## Try it without an account

```bash
git clone https://github.com/sentdm-examples/web-call-button.git && cd web-call-button
npm install
npm run demo     # sign in as maya (customer), or sam, dana or theo (agents); the passphrase is printed
```

Needs Node.js 22.13 or later. `npm run demo` needs no account, no key and no `.env`. It runs against an offline stand in for Sent with a simulated SDK and simulated phones, so no real call is placed. The token route, the signed callback and the routing are the real code.

<p align="center"><img src="docs/demo.gif" alt="A customer signs in, calls Support and is connected with the timer running, then an agent goes online, a call arrives and the agent answers" width="800"></p>

## Screenshots

<table width="100%">
  <tr><td width="50%"><img src="docs/screenshots/sign-in.png" alt="The sign in page with a user field, a passphrase field with a Show button and a Sign in button" width="100%"><br><sub>The sign in page. The button is for signed in users only, so the first thing a customer sees is your own sign in.</sub></td><td width="50%"><img src="docs/screenshots/customer-idle.png" alt="The call page for Maya with three departments: Sales and Support show a Phone tag and Billing shows Closed" width="100%"><br><sub>The call page. Each department says how it will answer: a Phone tag rings the team phone, a Closed tag means nobody can take the call.</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/customer-connected.png" alt="A call to Support is connected, with a running timer, a Mute button and a red Hang up button" width="100%"><br><sub>The customer picks Support. The button shows ringing, then connected with a timer, mute and hang up.</sub></td><td width="50%"><img src="docs/screenshots/agent-incoming.png" alt="The Support agent desk, online, with an Incoming call alert and Answer and Decline buttons" width="100%"><br><sub>The agent desk with an agent online. A call for Support rings here first, with Answer and Decline.</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/agent-routing.png" alt="The list of how the last calls were routed: one to an agent and one to the fallback phone" width="100%"><br><sub>How the last calls were routed. Each line says whether an agent or the fallback phone was chosen, and holds no name and no phone number.</sub></td><td width="50%"><img src="docs/screenshots/department-closed.png" alt="The call page after a call to Billing, with the message that nobody is free to take the call right now" width="100%"><br><sub>A department with nobody online and no fallback phone. The page says so in plain words and no call is placed.</sub></td></tr>
</table>

The screenshots come from `npm run demo`, so they show the local stand in for Sent and fictional people, not a real account. Each is a 1280 by 800 view.

## Configuration

Besides step 2 (all settings are in [`.env.example`](.env.example)):
| Name | What it is |
| --- | --- |
| `SENT_PROFILE_ID` | Optional. Sends `x-profile-id` when the numbers belong to a sender profile. |
| `DATABASE_URL` | Optional. A Postgres address. Who is online, the routing activity and the rate limits then live in the database, so several instances and Vercel work. Left empty they live in the memory of one process. Vercel's Neon integration sets `POSTGRES_URL`, which is read when this is empty. `DATABASE_POOL_MAX` sets the pool size (3 on Vercel, otherwise 5). |
| `TOKEN_TTL_SECONDS`, `PRESENCE_TTL_SECONDS`, `REGISTER_TIMEOUT_SECONDS`, `TOKEN_RATE_LIMIT` | Token lifetime (300 s), how long an agent counts as online after a heartbeat (25 s), how long the page waits for the browser to register (60 s), and tokens per user in ten minutes (30). |

## Questions the docs answer

- [How do I add a call button to my web app?](docs/how-do-i-add-a-call-button-to-my-web-app.md)
- [How do I mint a voice token for a signed in user?](docs/how-do-i-mint-a-voice-token-for-a-signed-in-user.md)
- [How do I route a web call to the right department?](docs/how-do-i-route-a-web-call-to-the-right-department.md)
- [How do I fall back to a phone when no agent is online?](docs/how-do-i-fall-back-to-a-phone-when-no-agent-is-online.md)
- [How do I verify a Sent voice callback signature?](docs/how-do-i-verify-a-sent-voice-callback-signature.md)
- [How do I let an agent answer a web call in the browser?](docs/how-do-i-let-an-agent-answer-a-web-call-in-the-browser.md)
- [How do I test a web call without a phone?](docs/how-do-i-test-a-web-call-without-a-phone.md)
- [Why does my web call fail to register?](docs/why-does-my-web-call-fail-to-register.md)
- [What does a web call cost?](docs/what-does-a-web-call-cost.md)

More: [architecture](docs/architecture.md), [security](docs/security.md), [going live](docs/going-live.md), [FAQ](docs/faq.md), [limitations](docs/limitations.md), [manual test plan](docs/manual-test-plan.md) and the [documentation index](docs/README.md).

## FAQ

**What is the web call button?**

A call button for a React app on Sent. A signed in customer picks a department and calls from the browser. The call rings an agent who is online in the browser, or the department's fallback phone. It comes with the token route, the signed callback, the routing and an agent desk.

**Does it work without a Sent account?**

Yes, to try it. `npm run demo` runs the app against an offline stand in for Sent with a simulated SDK and simulated phones. To place real calls you need an account with phone calls turned on and a voice number for each department.

**Does the browser need my Sent API key?**

No. The key stays on your server. The browser gets a short lived voice token from `/api/voice-token`, bound to one identity and one number.

**What happens when no agent is online?**

The callback answers with the department's fallback phone, or with busy when the department has none.

**How are calls billed?**

Sent bills by the minute and reports the price on the call record, `GET /v3/voice/calls`. A leg to a phone is billed at the destination's rate. The app sets no call length limit. [What a web call costs](docs/what-does-a-web-call-cost.md) has the details.

**How do I secure it?**

The token route needs a session, a same site request and a JSON body, and limits each user's tokens. The callback verifies each question over the raw bytes with the number's own secret, and declines any call that is not a customer of the department calling its team address or an agent. [Security](docs/security.md) has the list.

**How do I use my own sign in?**

Replace `readSession` in `src/handlers.ts` with a function that returns your signed in user, or null. Keep the rest.

**How do I deploy it?**

Build the Docker image or run `npm run build` and `npm start`, and serve it over https. Sent only calls public addresses, so point each number's callback at the public address with `npm run setup:number`. See [Deploy](#deploy) and [going live](docs/going-live.md).

**How do I test it?**

`npm test` runs the unit and integration tests, `npm run e2e` drives the offline demo in Chrome with a fake microphone, and `npx tsx scripts/check-install.ts` follows the steps above in a clean Next.js app. The [manual test plan](docs/manual-test-plan.md) has the steps for a person with a real phone.

**How do I change how it looks?**

The call button and the agent desk are React components with plain class names. Replace `app/web-call-button.css` with your own styles, or restyle the components in `components/`.

**What runs where?**

The browser holds the button, the SDK and a short lived token. Your server holds the Sent key, the token route, the callback and the list of who is online. Sent places the calls, rings the agent or the phone, and keeps the call records.

## Project layout

```text
web-call-button/
├── .github/                                    CI, CodeQL, dependency review, Dependabot
│   └── workflows/                              ci, codeql and dependency review
├── app/                                        Next.js routes and pages
│   ├── api/                                    The JSON routes: session, voice-token, departments, route, presence, activity
│   ├── voice/callback/route.ts                 The signed callback Sent asks for each call
│   ├── healthz/route.ts                        Health check
│   ├── agent/page.tsx                          The agent desk page
│   ├── sign-in/page.tsx                        The sign in page
│   ├── page.tsx, layout.tsx                    The call page and the root layout
│   └── not-found.tsx, globals.css              The 404 page and the styles
├── components/                                 React components
│   ├── CallButton.tsx                          The call button: register, ask whom to dial, ring, connect, hang up
│   ├── CallCard.tsx                            The call page card: department choice and a call button
│   ├── AgentDesk.tsx                           Go online, incoming call, call controls, routing list
│   ├── Shell.tsx, Layout.tsx, MockNote.tsx     Header, page sections, the footer note of the offline build
│   ├── SignInForm.tsx, TextField.tsx           The sign in form
│   └── Pill.tsx, Roll.tsx                      Status chips and the rolling button
├── docs/                                       Guides, reference and the testing record
│   ├── how-*.md, why-*.md, what-*.md           Pages that answer one question each
│   ├── architecture.md, security.md            Which file decides what, and what the code checks
│   ├── going-live.md, faq.md                   Real numbers and deploying, and common questions
│   ├── limitations.md, manual-test-plan.md     What the example does not do, steps for a person
│   ├── testing-record.md                       What ran, when, with what result
│   ├── banner.svg, flow.svg, flow-mobile.svg   README images
│   ├── social-preview.svg, social-preview.png  Social preview
│   ├── demo.gif                                Recording of the offline demo
│   └── screenshots/                            Screenshots of the offline demo
├── e2e/                                        Playwright suite and the GIF recorder
│   ├── tests/                                  Specs
│   └── support/                                Mock client, axe helper, fixtures
├── lib/                                        Browser side code
│   ├── client/                                 Fetch helpers, the messages shown to people, the registration wait
│   └── sim/voice-client.ts                     The simulated SDK used only by the offline demo and tests
├── public/                                     sw.js (a copy of the SDK worker) and the Inter font
├── scripts/                                    Offline demo and tools
│   ├── mock-sent.ts                            Offline stand in for Sent, the calling network and the phones
│   ├── demo.ts, demo-data.ts                   npm run demo and its fictional data
│   ├── setup.ts                                Read, enable and test the voice numbers at Sent
│   ├── check-install.ts, check-deploy.ts      Follows the README steps in a clean app, drives a deployed address
│   └── init-env.ts, lint-prose.ts              Writes .env, prose lint
├── src/                                        Server logic as functions of a Request
│   ├── sent.ts                                 The only file that imports the Sent SDK
│   ├── handlers.ts                             Session, token, presence and activity routes
│   ├── callback.ts                             Verifies the signature and reads the question
│   ├── routing.ts                              The routing decision
│   ├── presence.ts, activity.ts                Which agents are online, the list of routing decisions
│   ├── state.ts, postgres-state.ts             Where those and the rate limits live: memory, or Postgres
│   ├── signature.ts, identity.ts               HMAC check, and the voice identities
│   ├── config.ts, runtime.ts                   Settings and the running app
│   ├── next-handler.ts, page-session.ts        The Next.js adapters
│   └── sessions.ts, rate-limit.ts              Cookie and counters
├── tests/                                      Unit and integration tests
├── AGENTS.md, CONTRIBUTING.md                  For people and tools that change the code
├── SECURITY.md, LICENSE                        Reporting a problem, MIT license
├── Dockerfile, next.config.ts                  The image and the Next.js settings
├── render.yaml, vercel.json, .vercelignore     What the Deploy buttons read
├── package.json, .env.example                  Scripts and settings
└── README.md                                   This file
```

## Deploy

<p>
  <a href="https://render.com/deploy?repo=https://github.com/sentdm-examples/web-call-button"><img src="https://render.com/images/deploy-to-render-button.svg" alt="Deploy to Render"></a>
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2Fweb-call-button&env=SENT_DM_API_KEY%2CDEPARTMENTS%2CCALLBACK_SECRET_SALES%2CAPP_USERS%2CSESSION_SECRET%2CSENT_SANDBOX&envDescription=The%20Sent%20API%20key%2C%20the%20departments%20as%20JSON%2C%20a%20placeholder%20for%20the%20callback%20secret%20of%20the%20sales%20number%20%28the%20real%20one%20exists%20only%20after%20the%20first%20deploy%29%2C%20the%20signed%20in%20users%20as%20JSON%2C%20a%20random%20secret%20of%2032%20or%20more%20characters%20%28openssl%20rand%20-base64%2048%29%20and%20true%20or%20false%20for%20sandbox%20mode.&envLink=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2Fweb-call-button%2Fblob%2Fmain%2Fdocs%2Fgoing-live.md%23vercel&project-name=web-call-button&repository-name=web-call-button&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%7D%5D"><img src="https://vercel.com/button" alt="Deploy with Vercel"></a>
</p>

- Render creates one Docker web service with a health check at `/healthz`, and asks for `SENT_DM_API_KEY`, `DEPARTMENTS`, `CALLBACK_SECRET_SALES` and `APP_USERS`. It generates `SESSION_SECRET` and starts with the sandbox on. Who is online lives in the memory of that one service, so keep it at one instance, or add a Postgres database and set `DATABASE_URL`.
- Vercel runs the app as functions that share no memory, so the button adds a Neon Postgres database through the Vercel integration (it sets `POSTGRES_URL`, which the app reads) and asks for the same variables and for the sandbox choice.
- Docker runs anywhere ([`render.yaml`](render.yaml) and [`vercel.json`](vercel.json) are what the buttons read): `docker build -t web-call-button .`, then `docker run -p 3000:3000 --env-file .env web-call-button`. The image listens on port 3000.

### The callback secret comes second

Sent returns the secret that signs a number's callback when the callback is set up, and the callback needs the public address that a host gives you after the first deploy. So every host takes two steps:

1. Deploy with a placeholder for `CALLBACK_SECRET_SALES`. The pages load, and the callback answers 401 to every question.
2. Run `npm run setup:number -- enable https://your-address` from a machine that has the key. Put the secret it prints into the host and redeploy.

[Going live](docs/going-live.md) has the rest, including the checks before the first real call.

## Testing

- `npm test`: 570 unit and integration tests pass. The state of the app (who is online, the routing list, the rate limits) runs the same tests against memory and against Postgres, and against two app instances that share one database. They include the real callback served over http and called by the mock of Sent with signed questions, every routing case, the signature check with a published vector, and guards that fail on a real phone number, a key or a secret in the tree.
- Playwright on Chrome: 180 tests pass in CI, none retried, at desktop width and at 390 by 844 with touch. A fake microphone places simulated calls, and every page and state gets an axe scan (no rule switched off), keyboard checks and accessibility tree checks. The demo and these suites use a simulated SDK and a mock of Sent.
- Firefox runs the whole browser suite in CI as `e2e (firefox)` (171 tests) and WebKit as `e2e (webkit)` (164 tests, with the phone specs on an iPhone 13 profile), both with no retries. WebKit has no fake microphone, so a generated audio stream stands in for it, and the tests that move focus with the Tab key are skipped there because Safari does not Tab to links by default. A 5 test smoke subset also runs on Firefox, WebKit and the iPhone profile.
- A copy deployed to Vercel with a Postgres database, driven with Playwright at its public address: an agent online on one request is seen by the next ones, and the callback refuses a question that is not signed.
- Real calls through Sent with the real `@sentdm/voice-client` and one handset: a call from the page to a phone through the fallback, an agent answering in a browser, a closed department answering busy, a call to another number declined, an inbound call to the department number reaching the agent, and forged callback requests refused.
- CI: `build`, `integration (fresh Next app)` (a clean `create-next-app` app follows the steps above and places a call against the mock), `e2e (chrome)`, `e2e (firefox)`, `e2e (webkit)`, `e2e (firefox and webkit smoke)`, `docker (amd64)`, `CodeQL` and `Dependency review` pass, and code scanning has 0 open alerts.

Every run, date, count, price and duration is in [docs/testing-record.md](docs/testing-record.md). [AGENTS.md](AGENTS.md) says how to add a test, and the [manual test plan](docs/manual-test-plan.md) has the steps for a person.

## Security

[SECURITY.md](SECURITY.md) says how to report a problem, and [docs/security.md](docs/security.md) lists what the code checks.

- The Sent key stays on the server. The browser holds a voice token, bound to one identity and one number.
- The callback verifies each question over the raw bytes with the number's own secret and a five minute window. An unknown number and a bad signature get the same answer.
- A call that is not from a customer of the department to its team address or an agent is declined, so the button cannot dial a number.
- Sessions are HMAC signed cookies (`HttpOnly`, `SameSite=Lax`, `Secure` on https), and sign in is limited per address and user.

## Contributing

Run `npm run check` before a pull request: typecheck, lint, prose lint, tests and the dependency audit. [CONTRIBUTING.md](CONTRIBUTING.md) has the rules, and [AGENTS.md](AGENTS.md) says which files decide what. Open a pull request with one change and the reason for it.

## License

MIT, held by Sent. See [LICENSE](LICENSE).
