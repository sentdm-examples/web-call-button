# Security policy

## Reporting a vulnerability

Report security problems privately through the repository's Security tab, using "Report a vulnerability". Do not open a public issue. The maintainers answer within a few days.

## What is checked automatically

- Dependabot opens pull requests for outdated and vulnerable npm packages, GitHub Actions and the Docker base image every week.
- `npm audit` runs in CI and fails the build on a high or critical advisory.
- A dependency review runs on every pull request and fails it when a new package carries a high severity advisory.
- CodeQL scans the TypeScript and JavaScript code on every push and every week. The `tests/` folder is excluded.
- GitHub secret scanning and push protection block commits that contain API keys or signing secrets.
- Biome lints for common bugs and unsafe patterns. The prose check rejects dashes, stock phrases and placeholder names.

## Secrets

The app reads every secret from environment variables: `SENT_DM_API_KEY`, the `CALLBACK_SECRET_<DEPARTMENT>` of each number, `SESSION_SECRET` and the passphrases in `APP_USERS`. Never commit `.env`. If a key is exposed, rotate it in the Sent dashboard first and then update the environment. Changing `SESSION_SECRET` signs everybody out. Rotating a number's callback secret at Sent stops the old secret from signing at once, so update `.env` and restart before the next call.

The Sent API key stays on the server. It is never sent to the browser and never logged. The browser holds only a voice token, which is bound to one identity and expires on its own.

## Call isolation

A callback question is verified with the secret of the number it names. A call that does not come from a customer identity of that number's department, addressed to that department's team address, is declined. Reports about a gap in this are in scope for this policy.
