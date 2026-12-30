# Security

[SECURITY.md](../SECURITY.md) says how to report a problem. This page says what the code does.

## The key stays on the server

`SENT_DM_API_KEY` is read only by `src/runtime.ts` and used only by `src/sent.ts` to mint tokens. No route returns it, and a test sends every route a request and checks that the key appears in no body and no header. The browser holds a voice token, which is bound to one identity and expires after `TOKEN_TTL_SECONDS` (300 by default).

## Who can get a token

- A signed in user. The route answers 401 otherwise.
- A customer can ask for any department of the list, and only a department of the list. An agent gets a token for the agent's own department, and the request body is ignored.
- A request with an `Origin` header that names another host is refused, and the body has to be JSON. The host is read from `X-Forwarded-Host` only when `TRUST_PROXY` is `true` (the default on Vercel), because a client that reaches the app directly could write that header itself.
- Each user can ask for 30 tokens in ten minutes by default (`TOKEN_RATE_LIMIT`).

## What a token can do

A token is bound to an identity and a department's number. The callback decides every call that identity places, and it answers `reject` for anything that is not a call to the team address or an agent identity of the same department. A customer cannot dial a phone number, another user, a room or another department through the button, and a test places such calls straight at the mock to check that.

## The callback

A question is verified over its raw bytes with the number's own secret, a constant time comparison and a five minute window. An unknown number and a bad signature get the same answer. The handler makes no network request and logs no phone number. The activity list that agents see holds the department, the outcome and a sentence.

## Sessions

A session is an HMAC signed cookie (`HttpOnly`, `SameSite=Lax`, `Secure` on https, eight hours). Sign in is limited to ten attempts a minute per address and user, and to thirty attempts in ten minutes per user whatever the address, because the address comes from a header that a client can set. An unknown user and a wrong passphrase get the same message. A cookie that is not valid percent encoding is no session.

## Headers

Every page carries `X-Content-Type-Options`, `X-Frame-Options: DENY`, a referrer policy, and `Permissions-Policy: microphone=(self)`, which allows the microphone for this site only. Camera and location stay off.

## Not covered

A Content Security Policy, two factor sign in and an audit trail. The rate limits and the list of who is online live in the memory of one process unless `DATABASE_URL` is set, which shares them between instances. The sign in is a stand in for the host app's own.
