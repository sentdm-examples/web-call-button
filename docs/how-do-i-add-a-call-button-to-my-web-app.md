# How do I add a call button to my web app?

To add a click to call button to a React or Next.js web app, so that a customer can call your team from the browser, with a voice token endpoint on your server, follow the steps in the [README](../README.md) with the commands, and `scripts/check-install.ts` follows them in a clean Next.js app in CI. This page says what each piece does.

A call button needs four pieces: a server route that mints a voice token, a browser client that registers with that token, a button that places the call, and a callback that tells Sent what the call should do. This repository has all four, and each one is small enough to copy.

## The pieces

1. The token route, `voiceToken` in [`src/handlers.ts`](../src/handlers.ts). It checks the session, picks the department's number and calls `POST /v3/voice/tokens`. The Sent key never leaves the server. See [how to mint a voice token](how-do-i-mint-a-voice-token-for-a-signed-in-user.md).
2. The provider and the button, [`components/CallButton.tsx`](../components/CallButton.tsx). `SentVoiceProvider` from `@sentdm/voice-client-react` creates one client, the button registers it from a click, and `client.connect({ to })` places the call.
3. The service worker, [`public/sw.js`](../public/sw.js). It is a copy of the file the SDK ships, which is how an incoming call reaches an agent's browser. A test checks that the copy matches the package.
4. The callback, [`app/voice/callback/route.ts`](../app/voice/callback/route.ts), with the decision in [`src/routing.ts`](../src/routing.ts). See [how to route a web call to a department](how-do-i-route-a-web-call-to-the-right-department.md).

## The button

```tsx
<SentVoiceProvider tokenProvider={() => fetchVoiceToken('sales')} autoRegister={false}>
  <CallButton department="sales" label="Sales" />
</SentVoiceProvider>
```

Inside `CallButton`, the click handler registers and calls:

```tsx
if (client.state !== 'registered') await register();
const { to } = await fetchRoute(department); // an online agent, or the team address
const call = await client.connect({ to });
call.on('disconnected', ({ state }) => setNotice(describeEnd(state)));
```

Registering from the click matters. The first `register()` asks the browser for the notification permission, and Firefox and Safari show that prompt only after a user gesture.

## What the page needs

- A secure context. The browser hides the microphone and the service worker over plain http, except on `localhost`. The button shows a notice when the page is not secure.
- A microphone. A refused or missing microphone ends with the code `MEDIA_PERMISSION_DENIED` and no call is placed.
- `public/sw.js` served from the same origin.
- The `resolveAlias` entry in `next.config.ts` that step 1 of the README gives. Without it the Next.js 16 build stops on a Node only file of a dependency of the SDK, and the same error shows in `next dev`.

## What to change in your own app

The sign in in this repository is a stand in. The one function that says who is signed in is `readSession` in `createApp` ([`src/handlers.ts`](../src/handlers.ts)). Replace its body with your own session lookup and keep the rest. The department list comes from the `DEPARTMENTS` setting, so a department is a number and an optional fallback phone, and nothing else.
