import { randomBytes } from 'node:crypto';

// Fictional data for the offline demo and the tests: a home services company with three departments, and 555 numbers.
export const DEMO_PASSPHRASE = 'demo-passphrase';

export const DEMO_DEPARTMENTS = [
  { id: 'sales', label: 'Sales', number: '+12125550110', fallbackPhone: '+12125550111' },
  { id: 'support', label: 'Support', number: '+12125550120', fallbackPhone: '+12125550121' },
  // No fallback phone: with nobody online the callback answers busy.
  { id: 'billing', label: 'Billing', number: '+12125550130', fallbackPhone: null },
];

export const DEMO_USERS = [
  { id: 'maya', name: 'Maya Lindqvist', role: 'customer', passphrase: DEMO_PASSPHRASE },
  { id: 'omar', name: 'Omar Haddad', role: 'customer', passphrase: DEMO_PASSPHRASE },
  { id: 'sam', name: 'Sam Whitaker', role: 'agent', department: 'sales', passphrase: DEMO_PASSPHRASE },
  { id: 'dana', name: 'Dana Okafor', role: 'agent', department: 'support', passphrase: DEMO_PASSPHRASE },
  { id: 'theo', name: 'Theo Brandt', role: 'agent', department: 'billing', passphrase: DEMO_PASSPHRASE },
];

// A callback secret for a demo run. Sent's secrets look like a prefix and base64, and the key bytes are the decoded part.
export const demoSecret = (): string => `${'whsec'}_${randomBytes(24).toString('base64')}`;

export interface DemoPorts {
  app: number;
  mock: number;
}

// The environment of the app for a demo or a test run, and the secrets the mock needs to sign questions.
export function demoEnv(ports: DemoPorts): { env: Record<string, string>; secrets: Record<string, string> } {
  const secrets: Record<string, string> = {};
  const env: Record<string, string> = {
    VOICE_MODE: 'mock',
    SENT_DM_API_KEY: 'demo-key-for-the-mock',
    SENT_BASE_URL: `http://127.0.0.1:${ports.mock}`,
    MOCK_VOICE_URL: `http://127.0.0.1:${ports.mock}`,
    SESSION_SECRET: randomBytes(36).toString('base64'),
    DEPARTMENTS: JSON.stringify(DEMO_DEPARTMENTS),
    APP_USERS: JSON.stringify(DEMO_USERS),
    BUSINESS_NAME: 'Juniper Home Services',
    TOKEN_TTL_SECONDS: '300',
    // Short, so that a test can show the timeout message in seconds. The default is 60.
    REGISTER_TIMEOUT_SECONDS: '8',
    // The browser suite asks for many tokens for the same two customers within ten minutes. The default is 30.
    TOKEN_RATE_LIMIT: '300',
  };
  for (const d of DEMO_DEPARTMENTS) {
    secrets[d.number] = demoSecret();
    env[`CALLBACK_SECRET_${d.id.toUpperCase()}`] = secrets[d.number] as string;
  }
  return { env, secrets };
}
