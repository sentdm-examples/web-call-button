# Architecture

The app is a Next.js 16 project. Everything that decides something is in `src/`, as functions that take a `Request` and return a `Response`, so the tests call them without a server.

## Files

| File | What it decides |
| --- | --- |
| [`src/config.ts`](../src/config.ts) | Reads and checks the environment: departments, users, secrets, token lifetime, presence time to live |
| [`src/identity.ts`](../src/identity.ts) | Builds and parses the three kinds of voice identity |
| [`src/handlers.ts`](../src/handlers.ts) | Sign in and out, the token route, the department list, presence and activity |
| [`src/sent.ts`](../src/sent.ts) | The only file that imports the Sent SDK: mints tokens, and reads and sets voice numbers for the setup script |
| [`src/callback.ts`](../src/callback.ts) | Verifies a question's signature and passes it to the routing |
| [`src/routing.ts`](../src/routing.ts) | The routing decision, as a pure function |
| [`src/presence.ts`](../src/presence.ts) | Which agents are online, and who has waited longest |
| [`src/signature.ts`](../src/signature.ts) | The HMAC over `{id}.{timestamp}.{body}` |
| [`src/sessions.ts`](../src/sessions.ts) | The signed session cookie |
| [`src/activity.ts`](../src/activity.ts) | The last routing decisions, with no phone number |
| [`src/rate-limit.ts`](../src/rate-limit.ts) | A fixed window counter for sign in and token requests |

## A call, step by step

1. The customer presses Call. The page asks `/api/voice-token` for a token for the chosen department.
2. The route mints it with `POST /v3/voice/tokens`: identity `c-<user>-<department>`, number of the department.
3. The SDK registers the browser. The page asks `POST /api/route` for the identity of the agent who has waited longest, or the team address `team-<department>` when nobody is up, and `connect({ to })` places the call.
4. Sent POSTs a signed `call.request` to `/voice/callback`. The number in it is the department's.
5. The callback verifies the signature, runs `routeCall`, and answers within a few milliseconds.
6. Sent follows the answer: it rings the agent's browser, dials the fallback phone, or turns the call away.

## State

There is no file on disk. What the app remembers between requests is who is online, the last routing decisions and the rate limit counters. [`src/state.ts`](../src/state.ts) puts them behind one interface with two stores:

- `MemoryState` keeps them in the memory of the process. It is the default, for `npm run dev`, the demo and one server instance.
- `PostgresState` ([`src/postgres-state.ts`](../src/postgres-state.ts)) keeps them in three small tables, created on first use, when `DATABASE_URL` is set. It is needed where requests run on several instances or in functions that share no memory, which is what Vercel does. A Neon database added through the Vercel integration sets `POSTGRES_URL`, which the app reads when `DATABASE_URL` is empty.

Both run the same logic. `withPresence` runs a function over the `Presence` class for the agents that are online and keeps what it changed. In Postgres that is one transaction under an advisory lock, so two calls at the same moment cannot ring the same agent. A rate limit is one `INSERT ... ON CONFLICT` statement, so two instances cannot both count an attempt as the first. The tables hold ids of users and departments, call ids and sentences, and no phone number and no name. [`tests/state.test.ts`](../tests/state.test.ts) runs one set of tests against both stores, and against two app instances that share one database.

## The offline demo

`VOICE_MODE=mock` at build time makes `next.config.ts` alias `@sentdm/voice-client` to [`lib/sim/voice-client.ts`](../lib/sim/voice-client.ts), a client built on the package's real `Call` and `CallInvite` classes that talks to [`scripts/mock-sent.ts`](../scripts/mock-sent.ts). The mock asks the real callback with signed questions and follows the answers, the way Sent does. The app code is the same in both builds.
