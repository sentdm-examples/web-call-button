# Why does my web call fail to register?

`register()` rejects with a `SentVoiceError`. The `code` says more than the sentence, so read it first. These are the causes this repository handles or documents.

| Code | Usual cause | What to do |
| --- | --- | --- |
| `UNKNOWN` | Notifications are blocked for the site, or the browser has no Push API (a private window in Chrome) | Allow notifications in the address bar, or use a normal window |
| `TOKEN_INVALID` | The token provider returned something that is not a token, or Sent refused it | Check that `/api/voice-token` returns the token text unchanged, with no JSON around it |
| `NETWORK` | The token route failed or Sent could not be reached, after the SDK's retries | Look at the response of `/api/voice-token` in the network tab |
| `NOT_REGISTERED` | `connect()` ran before registration finished | Await `register()` in the click handler, as `CallButton` does |
| `MEDIA_PERMISSION_DENIED` | The microphone was refused | Allow it in the address bar and press the button again |

## Registering can be slow

With the real SDK, `register()` took 36 seconds in an automated Chrome window on 2026-12-22 (a read only probe that minted a token and registered, and dialed nothing). The network log of that run: the token exchange at Sent started at 0.2 seconds, the first requests to Sent's call network ran until about 3 seconds, and the last request of the registration went out 33 seconds later, after the SDK's push subscription for incoming calls. The same page had said "Getting ready to call." for the whole time.

The page now handles it:

- It starts registering at the first touch of the department choice, which is a user gesture, so the registration is usually done when the button is pressed. A line under the button reads "Ready to call." when it is.
- After 4 seconds it says that connecting is taking longer than usual and counts the seconds.
- After `REGISTER_TIMEOUT_SECONDS` (60 by default) it shows "The call service did not answer in time" and a Try again button. The registration is not cancelled, so a late finish still counts and Try again joins it.
- The agent desk shows the same progress after Go online.

The mock of Sent can be made slow with `POST /mock/latency` and `{ "registerMs": 6000 }`, so the browser tests cover this.

## Reading the token route

The app answers its own errors in words. A 401 means the session is gone. A 429 means the user asked for too many tokens or Sent rate limited the request. A 502 carries Sent's error code: `BUSINESS_024` means the number is not one of your voice numbers, `BUSINESS_023` means the account has no active voice number, and `VALIDATION_011` means the identity has a character Sent does not allow.

## Instance creation is limited

Sent counts how many new browser instances register from one browser profile. The multi-tenant voice starter observed a `429` after the fifth new instance within an hour, which the SDK reports as the same `UNKNOWN` error. A browser profile that is kept registers again without creating one, while a private window creates a new one every time, so repeated tests in private windows hit the limit.

## Secure context

Over plain http the browser hides the microphone and the service worker. `localhost` counts as secure. Any other address needs https. [`components/CallButton.tsx`](../components/CallButton.tsx) shows a notice when `window.isSecureContext` is false.

## The service worker

`public/sw.js` must be served from the same origin, as `/sw.js`, unless you pass `serviceWorker: { url, scope }` to the client. If your app already has a service worker, give the SDK's its own scope.
