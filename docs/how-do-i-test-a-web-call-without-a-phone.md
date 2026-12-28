# How do I test a web call without a phone?

Run `npm run demo`. It starts the app and an offline stand in for Sent, and places simulated calls from the browser. It needs no account, no key and no `.env`. The browser suite (`npm run e2e`) runs the same flow in CI with a fake microphone.

## What is real and what is simulated

Real: the app, its token route and its callback, the HMAC signature on every question, the routing code, the `Call` and `CallInvite` classes of `@sentdm/voice-client` (the simulation reuses them), the error classes, and the microphone: the simulated client calls `getUserMedia`, so a refused microphone fails as it does in production.

Simulated: the registration, the signalling and the audio path. `next.config.ts` swaps the package for [`lib/sim/voice-client.ts`](../lib/sim/voice-client.ts) only when the app is built with `VOICE_MODE=mock`. No sound crosses a network and no phone rings. The mock of Sent is [`scripts/mock-sent.ts`](../scripts/mock-sent.ts).

## A walk through

1. `npm run demo` prints the address and the demo users. The passphrase is `demo-passphrase`.
2. Sign in as `maya` (a customer). Pick Support and press Call Support. No agent is online, so the callback answers `connectToNumber`, the simulated fallback phone rings and answers, and the call connects.
3. Hang up. Open a second window as `dana` (a Support agent) and press Go online. The Support card in Maya's window now says one agent is online.
4. Call Support again. Dana's window shows Incoming call. Press Answer.
5. Dana's desk lists how the last calls were routed: Agent for the second, Fallback phone for the first.

## What the mock lets a test change

| Endpoint | Use |
| --- | --- |
| `GET /mock/state` | Tokens minted, registered clients, every question with the app's answer, numbers dialed, calls with price |
| `POST /mock/phones` | `{ "number": "+12125550121", "behavior": "answer" }`, or `busy`, or `noanswer` |
| `POST /mock/reset` | Clears the state |

## Automated

`npm test` runs the callback, the routing and the mock together, with the real callback served over http. `npm run e2e` drives the demo with Chrome and a fake microphone: the call is really placed, the microphone track is really opened, and the mock reports the dialed number and the price. See the [testing record](testing-record.md) for the counts and the [manual test plan](manual-test-plan.md) for the steps a person runs.

## In your own app

To try your own app without an account, copy `lib/sim/voice-client.ts` and set `VOICE_MODE=mock` and `NEXT_PUBLIC_MOCK_VOICE_URL` (the address of `scripts/mock-sent.ts`) when you build, with this alias in `next.config.ts`:

```ts
turbopack: { resolveAlias: process.env.VOICE_MODE === 'mock' ? { '@sentdm/voice-client': './lib/sim/voice-client.ts' } : {} },
```

`scripts/check-install.ts` does this in a clean app.
