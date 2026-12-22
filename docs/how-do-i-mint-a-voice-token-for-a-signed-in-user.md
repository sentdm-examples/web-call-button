# How do I mint a voice token for a signed in user?

Your server calls `POST /v3/voice/tokens` with the user's identity and a voice number of your account, and returns the token to the browser as text. The browser never holds the Sent API key, and the token stops working on its own.

## The request

```bash
curl -X POST "https://api.sent.dm/v3/voice/tokens" \
  -H "x-api-key: $SENT_DM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "identity": "c-maya-sales", "number": "+12125550110", "ttl": 300 }'
```

`identity` holds letters, digits, `-` and `_`, up to 200 characters. `number` is one of your voice numbers, and every call the identity places goes out from it. Minting again for the same identity binds it to the number of that request. `ttl` is 1 to 3600 seconds and defaults to 600. This app uses 300.

## What this app does

`voiceToken` in [`src/handlers.ts`](../src/handlers.ts) does these steps, in order:

1. Refuses a request that does not come from this site (an `Origin` header that names another host).
2. Reads the session and answers 401 when nobody is signed in.
3. Allows 30 token requests per user in ten minutes (`TOKEN_RATE_LIMIT`).
4. For a customer, takes the department from the request body. For an agent, takes the department of the agent's own profile and ignores the body.
5. Builds the identity with [`src/identity.ts`](../src/identity.ts): `c-<user>-<department>` for a customer, `a-<user>` for an agent.
6. Mints through [`src/sent.ts`](../src/sent.ts), the only file that imports the Sent SDK, with the department's number and the optional `x-profile-id`.
7. Returns the token as `text/plain` with `Cache-Control: no-store`.

A Sent error becomes 429 when Sent rate limited the request and 502 otherwise, with Sent's error code in the body and nothing else.

## Why the identity carries the department

The callback sees the identity of the caller in every question. Because the identity names the user and the department, the callback can check that the caller belongs to the department of the number it is asked about, without storing anything. A customer token for the sales line cannot place a call that is decided on the support line, because the identity and the number are bound together when the token is minted.

## The browser side

`SentVoiceProvider` takes a `tokenProvider` function. The SDK calls it at `register()` and again before each token expires, at 80% of its lifetime or 30 seconds before it ends, whichever is earlier. The function has to return the token exactly as Sent minted it:

```ts
const response = await fetch('/api/voice-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ department }) });
if (!response.ok) throw new Error(await errorText(response));
return response.text();
```

See [`lib/client/api.ts`](../lib/client/api.ts).
