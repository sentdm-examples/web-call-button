# Contributing

## Setup

Use Node 22.13 or later.

```bash
npm install
npm run check        # typecheck, lint, prose lint, unit tests, dependency audit
npm run demo         # the app and the offline mock of Sent
npm run e2e          # Playwright on Chrome against the offline demo
```

## Guidelines

- Only `src/sent.ts` imports the Sent SDK. Everything else uses the `TokenMinter` and `NumberAdmin` interfaces.
- The callback reads memory only. Sent waits 2.5 seconds per attempt, so it must make no network request.
- A callback question is verified over the raw bytes with the secret of the number it names. An unknown number and a bad signature get the same 401 body.
- `public/sw.js` stays a copy of the file in `@sentdm/voice-client`. A test checks it.
- Use fictional people and `+1 212 555 01xx` numbers in code, tests and docs. Never commit a real number, key or secret. Tests build secrets at run time, because a literal that looks like a Sent secret trips secret scanners.
- Docs and UI text are plain sentences. `npm run lint:prose` rejects dashes, stock phrases, placeholder names and bold label bullets. A page in `docs/` may be titled with a question on its first line.
- Keep what ran apart from what did not, in the README, the docs and the pull request.

## Pull requests

One change per pull request, with the reason for it. Add a test. Update the docs when behavior changes.

## Reporting a security problem

Use the repository's Security tab and "Report a vulnerability". See [SECURITY.md](SECURITY.md).
