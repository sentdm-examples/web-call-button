# How do I verify a Sent voice callback signature?

Compute an HMAC-SHA256 over the string `{id}.{timestamp}.{raw body}` with the number's callback secret, and compare it in constant time with the `v1,` value in `X-Webhook-Signature`. This is the scheme Sent uses for webhooks, and [`src/signature.ts`](../src/signature.ts) implements it in 40 lines.

## The headers

| Header | Content |
| --- | --- |
| `X-Webhook-ID` | The id of the number's callback configuration |
| `X-Webhook-Timestamp` | Unix seconds when this attempt was signed |
| `X-Webhook-Signature` | `v1,` followed by the Base64 HMAC. More than one value can follow, separated by spaces |

## The steps

1. Read the body as bytes, before any parsing. Re-serializing the JSON changes the bytes and the check fails.
2. Find the number's secret. The question's `number` names the voice number, and each number has its own secret.
3. Reject a timestamp more than five minutes from your clock.
4. Strip the `whsec_` prefix of the secret and Base64 decode the rest to get the key bytes.
5. Sign `{id}.{timestamp}.{body}` and compare with each `v1,` candidate using `timingSafeEqual`.
6. Answer `401` when nothing matches. Sent treats a 4xx as your refusal of the call and does not retry.

## What this app does with it

`createCallback` in [`src/callback.ts`](../src/callback.ts) reads the body once as a buffer, finds the department by the question's `number`, and verifies with that department's secret. An unknown number and a bad signature get the same 401 body, so nobody can learn which numbers the app serves. A body over 64 KiB is refused with 413, which is also Sent's own limit for an answer.

## Timing

Sent waits 2.5 seconds for each attempt and asks at most twice. The handler therefore never calls Sent from inside the callback. It reads memory, or with `DATABASE_URL` set makes one short transaction on a database in the region of the app. Keep that database in the region of the app, because every round trip counts against the 2.5 seconds.

## Testing a signature without Sent

The offline mock signs every question it sends with the department's secret, so the real verification code runs in `npm test` and in the browser suite. [`tests/signature.test.ts`](../tests/signature.test.ts) holds a published test vector, a tampered body, a wrong secret and both sides of the replay window. Secrets in tests are built at run time, because a secret that looks like a Sent secret would trip secret scanners.

To check a real number, `npm run setup:number -- test` asks Sent to send a signed test question to each callback and prints what the app answered.
