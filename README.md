<p align="center"><picture><source media="(max-width: 600px)" srcset="docs/banner-mobile.svg"><img src="docs/banner.svg" alt="Web call button: a signed in user calls a department from the browser, with agent routing and a phone fallback, on Sent" width="100%"></picture></p>

<h1 align="center">Web Call Button for React and Next.js</h1>

<p align="center"><b>An open source click to call button for a React web app on <a href="https://sent.dm">Sent</a>: a signed in customer calls a department and an agent or a fallback phone answers.</b></p>

<p align="center"><a href="#try-it-without-an-account"><img src="docs/assets/pill-demo.svg" alt="Run the demo" width="138" height="40"></a>&nbsp;<a href="#add-it-to-your-app"><img src="docs/assets/pill-add.svg" alt="Add it to your app" width="166" height="40"></a>&nbsp;<a href="docs/README.md"><img src="docs/assets/pill-docs.svg" alt="Docs" width="76" height="40"></a>&nbsp;<a href="#deploy"><img src="docs/assets/pill-deploy.svg" alt="Deploy" width="90" height="40"></a></p>

<p align="center"><a href="https://github.com/sentdm-examples/web-call-button/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/sentdm-examples/web-call-button/ci.yml?style=flat-square&labelColor=130f0c&color=266df0&label=CI"></a> <img alt="Node.js 22.13 or later" src="https://img.shields.io/badge/Node-22.13%2B-266df0?style=flat-square&labelColor=130f0c"> <img alt="TypeScript strict mode" src="https://img.shields.io/badge/TypeScript-strict-266df0?style=flat-square&labelColor=130f0c"> <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-266df0?style=flat-square&labelColor=130f0c"> <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-266df0?style=flat-square&labelColor=130f0c"></p>

## What you get

- **Call** a department from the browser, with no phone number to dial.
- **Route** in your callback: an online agent answers, or the fallback phone rings.
- **Answer** on an agent desk page, while the Sent key stays on your server.

**Who it is for.** You have a web app with signed in users, a Sent account with phone calls turned on, and you want a "Call sales" or "Call support" button that reaches a person: an agent answering in the browser, or a team phone when nobody is online. You do not want to build the token endpoint, the signed callback and the routing from the documents.

<details><summary>What this covers, in the words people search with</summary>

Looking for: a click to call button for a React app, a web call widget with department routing, a voice token endpoint for `@sentdm/voice-client`, the React hooks of `@sentdm/voice-client-react`, a call from the browser to a phone, falling back to a phone when no agent is online, an agent desk that answers calls in the browser, verifying the signature of a Sent voice callback, a `connectToUser` and `connectToNumber` callback, an inbound call routed to the right department, and testing a browser call with a fake microphone.

</details>

## Key Sent integration files

Six places hold the code that makes a call work, and `src/sent.ts` is the only one that calls the Sent SDK.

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
git clone --depth 1 \
  https://github.com/sentdm-examples/web-call-button.git ../web-call-button
for f in src lib/client components/CallButton.tsx components/AgentDesk.tsx \
  components/Layout.tsx components/Pill.tsx components/Roll.tsx \
  public/sw.js public/fonts scripts/setup.ts; do
  mkdir -p "$(dirname "$f")" && cp -R "../web-call-button/$f" "$f"
done
cp ../web-call-button/app/globals.css app/web-call-button.css
```

`src/` is the server side. `public/sw.js` is the service worker that delivers calls to an agent's browser. `app/web-call-button.css` styles the pages shown here: replace it with your own. The app needs the `@/*` import alias that `create-next-app` sets. Next.js 16 builds with Turbopack, which cannot bundle the Node entry of a package that the SDK depends on, so add `turbopack: { resolveAlias: { pubnub: 'pubnub/dist/web/pubnub.min.js' } }` to the config object in `next.config.ts`.

**2. Set the environment** in `.env.local`:

| &numsp;&numsp;&numsp;&numsp;&numsp;&numsp;&numsp;&numsp;Name&numsp;&numsp;&numsp;&numsp;&numsp;&numsp;&numsp;&numsp; | What it is, and where to find it |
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
    <SentVoiceProvider
      tokenProvider={() => fetchVoiceToken('sales')}
      autoRegister={false}
    >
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

Your server mints the token, Sent places the call, and your callback decides who answers.

<p align="center"><picture><source media="(max-width: 600px)" srcset="docs/flow-mobile.svg"><img src="docs/flow.svg" alt="The browser asks your server for a token, Sent places the call and asks your callback, and the callback sends it to an agent's browser or to the fallback phone" width="100%"></picture></p>

1. The page asks `POST /api/voice-token`, and the route mints a token for the department's number with `POST /v3/voice/tokens`.
2. `SentVoiceProvider` registers the browser, and the page asks `POST /api/route` whom to dial: the agent who has waited longest, or the team address.
3. Sent POSTs a signed `call.request` to `/voice/callback`, and the callback verifies it with the number's secret.
4. `routeCall` answers `connectToUser` for the agent that was dialed, `connectToNumber` for the fallback phone, or `reject` when nobody can take the call.
5. A call that is not from a customer of the department to its team address or an agent is declined, so the button cannot dial a number.

## Try it without an account

Needs Node.js 22.13 or later, and no account, no key and no `.env`: `npm run demo` runs against an offline stand in for Sent with a simulated SDK and simulated phones, so no real call is placed. The token route, the signed callback and the routing are the real code.

```bash
git clone https://github.com/sentdm-examples/web-call-button.git && cd web-call-button
npm install
# Sign in as maya (customer), or sam, dana or theo (agents). The passphrase is printed.
npm run demo
```

<p align="center"><img src="docs/demo.gif" alt="A customer signs in, calls Support and is connected with the timer running, then an agent goes online, a call arrives and the agent answers" width="800"></p>

## Screenshots

Six views of the offline demo, with fictional people. `npm run cards` redraws them from `docs/screenshots/`.

<p align="center"><img src="docs/cards/sign-in.png" alt="The button is for signed in users only, so a customer first sees your own sign in." width="49%"> <img src="docs/cards/customer-idle.png" alt="Each department says how it answers: a Phone tag rings the team phone, Closed means nobody can take the call." width="49%"></p>
<p align="center"><img src="docs/cards/customer-connected.png" alt="The customer picks Support and the button moves from ringing to connected, with a timer, mute and hang up." width="49%"> <img src="docs/cards/agent-incoming.png" alt="A call for Support rings the agent desk first, with Answer and Decline." width="49%"></p>
<p align="center"><img src="docs/cards/agent-routing.png" alt="Each line says whether an agent or the fallback phone took the call, and holds no name and no phone number." width="49%"> <img src="docs/cards/department-closed.png" alt="With nobody online and no fallback phone, the page says so in plain words and no call is placed." width="49%"></p>

## Configuration

Step 2 sets the five values you need. These are optional, and all settings are in [`.env.example`](.env.example).

| &numsp;&numsp;&numsp;&numsp;&numsp;&numsp;&numsp;&numsp;Name&numsp;&numsp;&numsp;&numsp;&numsp;&numsp;&numsp;&numsp; | What it is |
| --- | --- |
| `SENT_PROFILE_ID` | Sends `x-profile-id` when the numbers belong to a sender profile. |
| `DATABASE_URL` | A Postgres address. Who is online, the routing activity and the rate limits then live in the database, so several instances and Vercel work. Left empty they live in the memory of one process. Vercel's Neon integration sets `POSTGRES_URL`, which is read when this is empty. `DATABASE_POOL_MAX` sets the pool size (3 on Vercel, otherwise 5). |
| `TOKEN_TTL_SECONDS` | Token lifetime (300 s). |
| `PRESENCE_TTL_SECONDS` | How long an agent counts as online after a heartbeat (25 s). |
| `REGISTER_TIMEOUT_SECONDS` | How long the page waits for the browser to register (60 s). |
| `TOKEN_RATE_LIMIT` | Tokens per user in ten minutes (30). |

## Questions the docs answer

Each page answers one question in a few paragraphs, with the code.

- [How do I add a call button to my web app?](docs/how-do-i-add-a-call-button-to-my-web-app.md)
- [How do I mint a voice token for a signed in user?](docs/how-do-i-mint-a-voice-token-for-a-signed-in-user.md)
- [How do I route a web call to the right department?](docs/how-do-i-route-a-web-call-to-the-right-department.md)
- [How do I fall back to a phone when no agent is online?](docs/how-do-i-fall-back-to-a-phone-when-no-agent-is-online.md)
- [How do I verify a Sent voice callback signature?](docs/how-do-i-verify-a-sent-voice-callback-signature.md)
- [How do I let an agent answer a web call in the browser?](docs/how-do-i-let-an-agent-answer-a-web-call-in-the-browser.md)
- [How do I test a web call without a phone?](docs/how-do-i-test-a-web-call-without-a-phone.md)
- [Why does my web call fail to register?](docs/why-does-my-web-call-fail-to-register.md)
- [What does a web call cost?](docs/what-does-a-web-call-cost.md)

More: [architecture](docs/architecture.md), [security](docs/security.md), [call cost abuse](docs/how-do-i-stop-strangers-from-running-up-call-costs-on-a-click-to-call-button.md), [going live](docs/going-live.md), [FAQ](docs/faq.md), [limitations](docs/limitations.md), [manual test plan](docs/manual-test-plan.md) and the [documentation index](docs/README.md).

## FAQ

Short answers to the questions people ask first.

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

## Project layout

Every folder, and the files that decide what the app does.

```text
web-call-button/
├── .github/                                                CI, CodeQL, Dependabot
├── app/                                                    Next.js routes and pages
│   ├── api/                                                JSON routes for the browser
│   ├── voice/callback/route.ts, healthz/route.ts           Signed callback, health check
│   ├── agent/page.tsx, sign-in/page.tsx                    Agent desk, sign in page
│   └── page.tsx, layout.tsx, globals.css, not-found.tsx    Call page, layout, styles
├── components/                                             React components
│   ├── CallButton.tsx, CallCard.tsx, AgentDesk.tsx         Call button, card, agent desk
│   ├── Shell.tsx, Layout.tsx, MockNote.tsx                 Header, sections, demo note
│   └── SignInForm.tsx, TextField.tsx, Pill.tsx, Roll.tsx   Sign in form, chips, button
├── docs/                                                   Guides and the testing record
│   ├── how-*.md, why-*.md, what-*.md                       One question per page
│   ├── architecture.md, security.md, going-live.md         Which file decides what
│   ├── faq.md, limitations.md, manual-test-plan.md         Questions, test steps
│   ├── testing-record.md, social-preview.*                 What ran, social card
│   ├── banner.svg, flow.svg, flow-mobile.svg, demo.gif     README images
│   └── assets/, cards/, src/, screenshots/                 Pills, cards, sources, shots
├── e2e/                                                    Playwright suite, GIF recorder
├── lib/                                                    Browser side code
├── public/                                                 sw.js and the Inter font
├── scripts/                                                Demo, tools, the design kit
│   ├── mock-sent.ts, demo.ts, demo-data.ts                 Offline Sent, phones, demo
│   ├── setup.ts, init-env.ts, lint-prose.ts                Number setup, .env, prose lint
│   ├── check-install.ts, check-deploy.ts                   README check, deploy check
│   ├── make-pills.mjs, make-cards.mjs, make-flow.mjs       npm run pills, cards, flow
│   ├── make-outline.mjs, make-banner.mjs, make-hero.mjs    npm run outline, banner
│   └── lib/, fonts/, design.config.json                    Helpers, fonts, config
├── src/                                                    Server side logic
│   ├── sent.ts, handlers.ts                                The one SDK file, the routes
│   ├── callback.ts, routing.ts, signature.ts               Question, decision, HMAC
│   ├── presence.ts, activity.ts, identity.ts               Presence, activity, identity
│   ├── state.ts, postgres-state.ts, rate-limit.ts          Memory or Postgres, counters
│   ├── config.ts, runtime.ts, sessions.ts                  Settings, runtime, cookie
│   └── next-handler.ts, page-session.ts                    The Next.js adapters
├── tests/                                                  Unit and integration tests
├── AGENTS.md, CONTRIBUTING.md, SECURITY.md, LICENSE        For contributors, license
├── Dockerfile, next.config.ts, package.json                Image, settings, scripts
├── render.yaml, vercel.json, .vercelignore                 What the Deploy buttons read
└── .env.example, README.md                                 Settings, this file
```

## Deploy

Both buttons copy this repository to the host and ask for the settings of step 2.

<p align="center">
  <a href="https://render.com/deploy?repo=https://github.com/sentdm-examples/web-call-button"><img src="https://render.com/images/deploy-to-render-button.svg" alt="Deploy to Render" height="32"></a>&nbsp;
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2Fweb-call-button&env=SENT_DM_API_KEY%2CDEPARTMENTS%2CCALLBACK_SECRET_SALES%2CAPP_USERS%2CSESSION_SECRET%2CSENT_SANDBOX&envDescription=The%20Sent%20API%20key%2C%20the%20departments%20as%20JSON%2C%20a%20placeholder%20for%20the%20callback%20secret%20of%20the%20sales%20number%20%28the%20real%20one%20exists%20only%20after%20the%20first%20deploy%29%2C%20the%20signed%20in%20users%20as%20JSON%2C%20a%20random%20secret%20of%2032%20or%20more%20characters%20%28openssl%20rand%20-base64%2048%29%20and%20true%20or%20false%20for%20sandbox%20mode.&envLink=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2Fweb-call-button%2Fblob%2Fmain%2Fdocs%2Fgoing-live.md%23vercel&project-name=web-call-button&repository-name=web-call-button&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%7D%5D"><img src="https://vercel.com/button" alt="Deploy with Vercel" height="32"></a>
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
<p align="center"><a href="docs/README.md">Docs</a> &nbsp;·&nbsp; <a href="https://github.com/sentdm-examples/web-call-button/issues">Issues</a> &nbsp;·&nbsp; <a href="https://sent.dm">Sent</a><br><sub>Released under the <a href="LICENSE">MIT license</a>.</sub></p>
