# Manual test plan

Steps for a person. Part 1 needs nothing but `npm run demo`. Part 2 uses a real Sent account and rings a phone you hold, so it costs money and rings that phone.

## Part 1: the offline demo

Run `npm run demo` and open the address it prints. Use two browser windows, headphones in both, and allow the microphone when asked.

1. Sign in as `maya` with the passphrase `demo-passphrase`. Expect the page "How can we help, Maya?" and three departments.
2. Press Call Sales. Expect `Getting ready to call.`, then `Calling Sales.`, then `Connected to Sales.` with a running timer, once the simulated phone answers (about a second).
3. Press Mute. Expect the button to read Unmute. Press Hang up. Expect `The call ended.`
4. Pick Billing and press Call Billing. Expect `Nobody is free to take the call right now.` Billing has no fallback and no agent.
5. In window 2 sign in as `sam` (Sales agent). Expect the Agent desk, offline. Press Go online.
6. In window 1 the Sales card says `1 online now` within five seconds. Press Call Sales.
7. Window 2 shows Incoming call for Sales. Press Decline. Window 1 ends the call as busy.
8. Call again and press Answer in window 2. Both windows show a timer. Hang up from window 2.
9. In window 2 the list How the last calls were routed shows Agent entries and the earlier Fallback phone entry. Press Go offline.
10. In window 1 sign out, sign in as `omar` and call Support. No Support agent is online, so expect the simulated fallback phone to ring and answer.
11. Deny the microphone in the browser settings and press a Call button. Expect the sentence about the microphone, and no call.
12. Sign out. Expect the sign in page, and `/agent` to redirect there.

## Part 2: a real call

Do this once, on purpose.

1. Turn calls on for the account and a number, and run `npm run setup:number -- enable <public address>` as in [going live](going-live.md).
2. Put your own phone in `DEPARTMENTS` as the `fallbackPhone` of one department.
3. `npm run setup:number -- test` answers `ok`.
4. Open the app over https, sign in as a customer and call that department with no agent online. Expect your phone to ring with the department's number as caller id. Answer and speak.
5. Sign in as an agent in another browser profile, press Go online, and call again. Expect the call in the agent's browser and your phone not to ring.
6. Read the two records with `GET /v3/voice/calls` and note the status, duration and price.
7. Call a department that has no agent online and no fallback phone. Expect the busy message and no record of a connected call.
