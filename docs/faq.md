# FAQ

## Does the button need a phone number for the customer?

No. The customer's browser is one end of the call, and the department's number is the other side's caller id. Only the fallback phone is a number.

## Who decides where a call goes?

The callback of the app. Sent asks it for every call and follows the answer. The browser only says which department it wants.

## Can a customer use the button to call any phone number?

No. The page offers a department choice and no number field, and the callback declines every call that is not addressed to the team of the caller's own department. A test places such calls straight at the callback to check it.

## What if an agent's browser is closed?

The agent drops out of the online list after 25 seconds without a heartbeat. The next call goes to another agent, else the fallback phone, else it ends as busy.

## Does it work without an agent desk?

Yes. Leave every department without agents and set a `fallbackPhone`: every call rings that phone.

## Why does the demo say simulated?

Because it is. `npm run demo` swaps the browser SDK for a simulation that talks to an offline mock of Sent. The app, the signed callback and the routing are real code. No audio crosses a network and no phone rings. The [testing record](testing-record.md) says what ran against real Sent.

## Which browsers does it support?

The full suite runs on Chrome. Firefox and WebKit run a smoke subset. The real SDK needs a secure context, a microphone, and the notification permission for incoming calls.

## Is the sign in meant for production?

No. It stands in for the sign in of the app that hosts the button. Replace `readSession` in `src/handlers.ts`.

## Can I run more than one instance?

Yes, with a Postgres database. Set `DATABASE_URL` and the app keeps who is online, the routing activity and the rate limits there, so every instance sees the same agents. Without it they live in the memory of one process, so run one instance. See [going live](going-live.md).

## What does a call cost?

Sent bills by the minute and reports the price on the call record. See [what a web call costs](what-does-a-web-call-cost.md).

## How do I add a department?

Add an entry to `DEPARTMENTS`, a `CALLBACK_SECRET_<ID>` for its number, and point the number's callback at the app with `npm run setup:number`.

## How does the callback know a question really came from Sent?

Each question is signed with an HMAC over `{id}.{timestamp}.{raw body}`, with the callback secret of the voice number it names. The handler checks it over the raw bytes, in constant time, within a five minute window. See [how to verify a Sent voice callback signature](how-do-i-verify-a-sent-voice-callback-signature.md).

## How do I stop strangers from running up call costs through a public button?

A visitor needs a session to get a token, each user gets at most 30 tokens in ten minutes, and the callback declines every call that is not a customer of the department calling that department's team address or one of its agents. A call that reaches the fallback phone is billed by the minute, and the app sets no length limit, so decide on one before going live. See [How do I stop strangers from running up call costs on a click to call button?](how-do-i-stop-strangers-from-running-up-call-costs-on-a-click-to-call-button.md), [security](security.md) and [limitations](limitations.md).

## Can I use the handlers without Next.js?

The routing, the callback, the token route and presence are functions that take a `Request` and return a `Response`, in `src/`. Only `app/`, `src/next-handler.ts` and `src/page-session.ts` know about Next.js. The pages are React components that use `next/navigation`.

## Can a visitor who is not signed in start a call?

No. The token route answers 401 without a session, and the browser cannot register without a token.

## How does an agent answer a call in the browser?

The agent signs in on `/agent`, presses Go online, and gets an Answer and Decline alert when the callback rings that agent. See [how an agent answers a web call](how-do-i-let-an-agent-answer-a-web-call-in-the-browser.md).
