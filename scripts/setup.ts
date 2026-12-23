// Checks and sets up the voice numbers of the departments against the real Sent API (run with `npm run setup:number -- <command>`):
//
//   status              read each department's number: status, where calls are answered, the callback URL
//   enable <url>        turn voice on for each department's number, with <url>/voice/callback as callback. Prints each callback secret once.
//   callback <url>      replace the callback URL of each number. The secret is kept.
//   test                ask Sent to send a signed test question to each callback and report what it answered
//
// <url> is the public https address of the app. It never buys a number: every department's number must already be yours.
import { loadConfig } from '../src/config';
import { createNumberAdmin } from '../src/sent';

const [command, address] = process.argv.slice(2);
const config = loadConfig({ ...process.env, VOICE_MODE: process.env.VOICE_MODE ?? 'live' });
const admin = createNumberAdmin({ apiKey: config.apiKey, profileId: config.profileId, ...(process.env.SENT_BASE_URL ? { baseURL: process.env.SENT_BASE_URL } : {}) });

const callbackFor = (base: string | undefined): string => {
  if (!base) throw new Error('Give the public address of the app, for example https://calls.example.com');
  const url = new URL(base);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') throw new Error('Use an https address. Sent only calls public hosts.');
  return new URL('/voice/callback', url).toString();
};

async function main() {
  if (!['status', 'enable', 'callback', 'test'].includes(command ?? '')) {
    console.log('Use one of: status, enable <url>, callback <url>, test');
    process.exit(2);
  }
  for (const d of config.departments) {
    process.stdout.write(`${d.label.padEnd(10)} ${d.number}  `);
    if (command === 'status') {
      const n = await admin.read(d.number);
      console.log(`${n.status}, answered by ${n.routesTo}, callback ${n.callbackUrl ?? 'none'}`);
    } else if (command === 'enable') {
      const n = await admin.enable(d.number, callbackFor(address));
      console.log(`${n.status}, callback ${n.callbackUrl}`);
      if (n.callbackSecret) console.log(`  CALLBACK_SECRET_${d.id.toUpperCase()}=${n.callbackSecret}   (shown once, put it in .env)`);
    } else if (command === 'callback') {
      const n = await admin.setCallback(d.number, callbackFor(address));
      console.log(`callback now ${n.callbackUrl}`);
    } else {
      const result = await admin.test(d.number);
      console.log(`${result.outcome}${result.detail ? `: ${result.detail}` : ''}`);
    }
  }
}

main().catch((err) => {
  console.error(`\n${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
