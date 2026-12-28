# How do I stop strangers from running up call costs on a click to call button?

Do not make the button public. This app gives a voice token only to a signed in user, from this site, a limited number of times, and the token can only place a call to the department's team address, which your callback then answers. A stranger has no token, and a signed in customer cannot dial a phone number, another user or a room.

## What the code does

1. The token route answers 401 when nobody is signed in, and refuses a request whose `Origin` names another host. The body has to be JSON.
2. Each user can ask for 30 tokens in ten minutes by default. Change it with `TOKEN_RATE_LIMIT`.
3. A customer can ask for any department of your list and no other. The identity in the token is built on the server, so the browser cannot choose it.
4. The callback answers `reject` for every call that is not to the team address or to an agent identity of the same department, and it verifies each question over the raw bytes with the number's own secret. See [How do I verify a Sent voice callback signature?](how-do-i-verify-a-sent-voice-callback-signature.md).
5. The Sent key never leaves the server: no route returns it, and a test checks every route for it.
6. Sign in is limited per address and per user, so guessing a password is slow.

## What it does not do

Sent bills a call by the minute, and the app sets no call length limit. A signed in user who stays on a call pays by the minute for as long as it lasts, and a fallback leg to a phone is billed too. If you need a cap, end the call from your callback or your own timer, and watch `GET /v3/voice/calls` for the duration and price of each call. [What does a web call cost?](what-does-a-web-call-cost.md) has the details, and [Limitations](limitations.md) lists what else is missing.

## Check it

```bash
npm install
npm test -- tests/handlers.test.ts tests/callback.test.ts
```

The tests cover a request without a session, a foreign origin, the token limit, a department that is not on the list, and a call that is not to the team. [Security](security.md) lists every check, and [Going live](going-live.md) has the steps before the first real call.
