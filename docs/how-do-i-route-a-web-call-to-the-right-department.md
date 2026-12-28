# How do I route a web call to the right department?

In this open source Next.js click to call button, a call from a web page goes to the right department like this: give each department its own voice number, mint a customer's token with the number of the department they chose, and branch on the `number` of every callback question. This app does exactly that in `routeCall`, in [`src/routing.ts`](../src/routing.ts).

## The settings

`DEPARTMENTS` is a JSON list. Each entry has an `id` (lower case letters and digits), a `label`, the department's voice `number` and an optional `fallbackPhone`. The callback secret of each number is in `CALLBACK_SECRET_<ID>`. See [`.env.example`](../.env.example).

## What the callback checks

A question reaches `POST /voice/callback`. [`src/callback.ts`](../src/callback.ts) finds the department by the question's `number`, verifies the signature with that department's own secret, and passes the question to `routeCall`. For a call placed from a customer's browser (`direction: outbound`) the call must satisfy two rules:

- `from` is a user whose identity is a customer identity of the same department (`c-<user>-<department>`).
- `to` is the team address of the same department (`team-<department>`), or the identity of an agent (`a-<user>`).

A call that breaks either rule is answered `reject` with the reason `declined`. That covers a call to a phone number, to another user, to a room, to another department, or from an agent identity.

A call that dials the department's number from a phone (`direction: inbound`) is routed the same way.

## The decision

For a call that passes, the answer is the first of these that applies:

1. The call is to an agent who is still online in the department. The answer is `connectToUser` for that same identity. See [how an agent answers](how-do-i-let-an-agent-answer-a-web-call-in-the-browser.md).
2. The call is to the team address, or to an agent who has gone offline since the page asked, and the department has a fallback phone. The answer is `connectToNumber` to that phone, with the department's number as the caller id. See [the phone fallback](how-do-i-fall-back-to-a-phone-when-no-agent-is-online.md).
3. Neither applies. The answer is `reject` with the reason `busy`.

The callback never answers `connectToUser` for a different identity than the one the browser dialed. Sent rings the user that was dialed: a live run on 2026-12-22 and a probe with a throwaway callback showed that an answer naming another user rings nobody, and the call ends as no answer after 10 seconds.

## What the browser sends

Before it dials, the page asks `POST /api/route` with the department. The app answers with the identity of the agent who has waited longest (and counts it as a ring), or with `team-<department>` when nobody is up. The browser dials that. A team address is only a label for the fallback: nobody is registered under it. The page picks the department with a radio group, and a new SDK client is created when the department changes, so the token is bound to the right number.

## Rules that keep it safe

The callback makes no request to Sent, because Sent waits 2.5 seconds per attempt. Presence is read from the state of the app (memory, or Postgres when `DATABASE_URL` is set), and routing is a pure function of the question, the department list and who is online. The [tests](../tests) call `routeCall` for every combination above.
