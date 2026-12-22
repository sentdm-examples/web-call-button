// `npm run init`: writes .env from .env.example with a generated session secret, and leaves the Sent key, the numbers and the callback
// secrets for you to fill in. It refuses to overwrite an existing .env.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const target = new URL('../.env', import.meta.url);
if (existsSync(target)) {
  console.error('.env exists already. Delete it first if you want a new one.');
  process.exit(1);
}
const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const filled = example.replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${randomBytes(36).toString('base64')}`);
writeFileSync(target, filled, { mode: 0o600 });
console.log('Wrote .env with a generated SESSION_SECRET.');
console.log('Still to fill in: SENT_DM_API_KEY, the numbers in DEPARTMENTS, the CALLBACK_SECRET_<DEPARTMENT> values, and the passphrases in APP_USERS.');
