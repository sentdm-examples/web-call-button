# Going live

The offline demo needs nothing. A real deployment needs a Sent account with phone calls turned on, a public https address and a few settings.

## What you need from Sent

1. Phone calls enabled for the account. Sent turns this on: write to support@sent.dm.
2. A voice number for each department. A number you already hold can be turned on for calls with `POST /v3/channels/voice`. A number costs money, so this repository never buys one: its setup script always passes a `number`.
3. If the numbers belong to a sender profile, its id for `SENT_PROFILE_ID`. Every token request then carries `x-profile-id`.

## Settings

Run `npm run init` to create `.env` with a generated session secret, then fill in `SENT_DM_API_KEY`, the `DEPARTMENTS` list, one `CALLBACK_SECRET_<DEPARTMENT>` per number, and the `APP_USERS`. [`.env.example`](../.env.example) explains each one. A route answers 500 with a sentence that names the missing or wrong setting.

## Point the numbers at the app

Sent only calls public hosts, so a laptop needs a tunnel. With the public address of the app:

```bash
npm run setup:number -- status                       # what each number is and where calls are answered
npm run setup:number -- enable https://calls.example.com   # turn calls on, prints each callback secret once
npm run setup:number -- callback https://calls.example.com # or replace the URL of numbers that are already on
npm run setup:number -- test                         # Sent sends a signed test question to each callback
```

`enable` prints the callback secret of each number once. Put it in `.env`. A number that was turned on earlier keeps its secret when its URL is replaced, and the secret can be shown again only by rotating it, which stops the old one from signing.

## Run it

```bash
npm run build
npm start
```

Or build the Docker image (`docker build -t web-call-button .`). The container listens on port 3000 and reports `/healthz`. Serve it over https, because the browser hides the microphone otherwise. To deploy to a host, see the next section.

## Deploy to a host

Whatever the host, the order is the same: deploy, set up the numbers for the address the host gave you, put each callback secret into the host, and deploy again. The buttons of the [README](../README.md) start the first step.

### Render

[`render.yaml`](../render.yaml) is a Blueprint for one Docker web service with the health check `/healthz`. Render asks for the values marked `sync: false` (`SENT_DM_API_KEY`, `DEPARTMENTS`, `CALLBACK_SECRET_SALES` and `APP_USERS`), generates `SESSION_SECRET`, and starts with `SENT_SANDBOX=true`, which makes Sent mint tokens that cannot place calls. Enter any placeholder for the callback secret now. Add a `CALLBACK_SECRET_<ID>` for each further department.

Who is online lives in the memory of the service, so keep the service at one instance. To run more, add a Postgres database to the Blueprint and set `DATABASE_URL` from it.

### Vercel

The app runs on Vercel as functions that share no memory, so a request that records an agent as online and the request that asks who is online can run on different instances. The app therefore needs Postgres there, and refuses to start on Vercel without `DATABASE_URL` or `POSTGRES_URL`. The button in the README adds a Neon database through the Vercel integration, which sets `POSTGRES_URL`, and asks for the variables of the table above and for `SENT_SANDBOX`. [`vercel.json`](../vercel.json) sets the region `iad1` and declares the one Next.js service that Vercel detects from `render.yaml`. Without that declaration a new project gets the preset `services` and its build stops with `MISSING_SERVICES`. Put the database in the same region, because the callback makes one short transaction and Sent waits 2.5 seconds for each attempt. [`.vercelignore`](../.vercelignore) keeps `.env` out of an upload.

Use the production address of the project, not the address of one deployment. Vercel can put its own sign in page in front of a deployment address, and Sent cannot pass a sign in page.

### Docker

`docker build -t web-call-button .`, then `docker run -p 3000:3000 --env-file .env web-call-button`. With several containers, set `DATABASE_URL`.

### The callback secret comes second

Sent returns the secret that signs a number's callback when the callback is set up, and the callback needs the public address of the deployed app. So:

1. Deploy with a placeholder for each `CALLBACK_SECRET_<ID>`. The pages load and the callback answers 401 to every question.
2. Run `npm run setup:number -- enable https://your-address` from a machine that has the key. It prints each secret once. Put them into the host and deploy again.
3. Run `npm run setup:number -- test`. Every number should answer `ok`.

## Before the first real call

- `setup:number -- test` answers `ok` for every number.
- Sign in as an agent and press Go online. The Support card of a customer's page shows one agent online.
- Place a call as a customer. Read the record with `GET /v3/voice/calls` and note the price.
- Run one instance without `DATABASE_URL`. On Vercel, or with more than one instance, set `DATABASE_URL` ([where the state lives](architecture.md#state)).
- Decide what happens to a long call to the fallback phone: the app sets no length limit.

## Trying it with a real phone

The harness the maintainers use is described in the [testing record](testing-record.md). It rings one handset only, behind a guard that turns every other number away.
