# How do I fall back to a phone when no agent is online?

Answer the callback question with `connectToNumber` and the phone to ring. Sent dials the number, bridges the browser's call to it, and bills the phone leg by the minute.

## The answer

```json
{
  "action": {
    "action": "connectToNumber",
    "number": "+12125550111",
    "callerId": "+12125550110",
    "dialTimeoutSeconds": 25,
    "record": false
  }
}
```

`callerId` has to be a number you hold through Sent. This app uses the department's own number. `dialTimeoutSeconds` is how long the phone rings before the call ends as unanswered. The app uses 25 seconds (`FALLBACK_RING_SECONDS` in [`src/routing.ts`](../src/routing.ts)).

## When it applies

`routeCall` answers with the fallback only when no agent of the department is online, which means no agent's desk has sent a heartbeat in the last 25 seconds (`PRESENCE_TTL_SECONDS`). Sent does not store presence, so the app keeps its own. See [`src/presence.ts`](../src/presence.ts).

The fallback phone is a setting of the department, never a value from the browser. The browser dials a team address, or an agent who has gone offline, and the callback chooses the number. A call to any phone number is declined, so the button cannot be used to dial something the app did not choose.

## A department without a fallback

When `fallbackPhone` is left out and nobody is online, the answer is `reject` with `busy`. The customer sees that nobody is free. The Billing department in the offline demo is set up this way.

## What it costs

A leg to a phone number is billed by the minute at the destination's rate, and runs for at most what the account's balance affords, capped at four hours. See [what a web call costs](what-does-a-web-call-cost.md). This app adds no length limit of its own, because the callback contract has none for `connectToNumber`. Decide whether you need one before you go live ([limitations](limitations.md)).

## Trying it

`npm run demo` simulates the fallback phone. In the mock, `POST /mock/phones` with `{ "number": "+12125550111", "behavior": "busy" }` makes it busy, and `noanswer` makes it ring until the call ends as unanswered. See [how to test a web call without a phone](how-do-i-test-a-web-call-without-a-phone.md).
