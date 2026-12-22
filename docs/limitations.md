# Limitations

What this example does not include. It is written for someone deciding what to add before using it.

- Without `DATABASE_URL`, presence, the activity list and the rate limit counters are in the memory of one process, so run one instance. With `DATABASE_URL` they are in Postgres and any number of instances can run. There is no Redis store.
- One fallback phone per department.
- No call length limit. A call to the fallback phone runs until a side hangs up, until the balance is used up, or for at most four hours.
- No business hours. A department with an agent online or a fallback phone is always open.
- Sign in is a stand in. Users and passphrases come from the `APP_USERS` setting, and passphrases are compared as given. Replace `readSession` with your own session.
- One department per agent, one agent identity per user, and one call at a time per browser.
- No recording, no menus (a `call.input` question hangs up), and no inbound routing beyond ringing an agent or the fallback phone.
- No call history in the app. Sent keeps the records: `GET /v3/voice/calls`.
- Sent's call webhooks are not used. The app does not know when a call ended, so an agent's status is not set to busy during a call. Two customers can be sent to the same agent at the same time.
