import { DEPARTMENT_ID, USER_ID } from './identity';

export type VoiceMode = 'live' | 'mock';

export interface Department {
  id: string;
  label: string;
  // The voice number of the department, E.164. Customers and agents of the department get tokens bound to it.
  number: string;
  // Rung when no agent of the department is online. It must be a different phone, not this department's voice number. null means the callback answers busy instead.
  fallbackPhone: string | null;
  callbackSecret: string;
}

export interface AppUser {
  id: string;
  name: string;
  role: 'customer' | 'agent';
  // Agents only: the department they answer for.
  department: string | null;
  passphrase: string;
}

export interface Config {
  mode: VoiceMode;
  apiKey: string;
  profileId: string | null;
  sandbox: boolean;
  sessionSecret: string;
  users: AppUser[];
  departments: Department[];
  businessName: string;
  tokenTtlSeconds: number;
  presenceTtlSeconds: number;
  // How long the page waits for the browser to register with Sent before it shows an error and offers to try again.
  registerTimeoutSeconds: number;
  // Voice tokens one user can ask for in ten minutes.
  tokenRateLimit: number;
  // The Sent API origin the browser SDK exchanges tokens with. Only set for the offline mock: the real SDK uses its default.
  voiceBaseUrl: string | null;
  // A Postgres address that holds who is online, the routing activity and the rate limits. Empty means they live in the memory of one process.
  databaseUrl: string;
  databasePoolMax: number;
  // Whether to believe the X-Forwarded-Host header of a request when checking its Origin. True only behind a proxy that sets it (Vercel always does).
  trustProxy: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const E164 = /^\+[1-9]\d{7,14}$/;

const text = (env: NodeJS.ProcessEnv, name: string): string => (env[name] ?? '').trim();

function json(env: NodeJS.ProcessEnv, name: string): unknown {
  const raw = text(env, name);
  if (raw === '') throw new ConfigError(`${name} is not set.`);
  try {
    return JSON.parse(raw);
  } catch {
    throw new ConfigError(`${name} is not valid JSON.`);
  }
}

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export function parseDepartments(env: NodeJS.ProcessEnv): Department[] {
  const raw = json(env, 'DEPARTMENTS');
  if (!Array.isArray(raw) || raw.length === 0) throw new ConfigError('DEPARTMENTS must be a JSON list with at least one department.');
  const seenIds = new Set<string>();
  const seenNumbers = new Set<string>();
  return raw.map((entry, index) => {
    const item = record(entry);
    const id = typeof item.id === 'string' ? item.id : '';
    if (!DEPARTMENT_ID.test(id)) throw new ConfigError(`Department ${index + 1} needs an id of lower case letters and digits, starting with a letter, up to 16 characters.`);
    if (seenIds.has(id)) throw new ConfigError(`The department id "${id}" appears twice.`);
    seenIds.add(id);
    const number = typeof item.number === 'string' ? item.number : '';
    if (!E164.test(number)) throw new ConfigError(`The department "${id}" needs a voice number in E.164 form, such as +12125550110.`);
    if (seenNumbers.has(number)) throw new ConfigError(`Two departments use the same voice number.`);
    seenNumbers.add(number);
    const fallback = item.fallbackPhone ?? null;
    if (fallback !== null && (typeof fallback !== 'string' || !E164.test(fallback))) throw new ConfigError(`The fallback phone of "${id}" must be an E.164 number, or left out.`);
    if (fallback === number) throw new ConfigError(`The fallback phone of "${id}" is its own voice number. It has to be a phone that people answer.`);
    const secret = text(env, `CALLBACK_SECRET_${id.toUpperCase()}`);
    if (secret === '') throw new ConfigError(`CALLBACK_SECRET_${id.toUpperCase()} is not set. It is the callback secret of the number of "${id}".`);
    return {
      id,
      label: typeof item.label === 'string' && item.label.trim() !== '' ? item.label.trim() : id,
      number,
      fallbackPhone: fallback,
      callbackSecret: secret,
    };
  });
}

export function parseUsers(env: NodeJS.ProcessEnv, departments: Department[]): AppUser[] {
  const raw = json(env, 'APP_USERS');
  if (!Array.isArray(raw) || raw.length === 0) throw new ConfigError('APP_USERS must be a JSON list with at least one user.');
  const seen = new Set<string>();
  return raw.map((entry, index) => {
    const item = record(entry);
    const id = typeof item.id === 'string' ? item.id : '';
    if (!USER_ID.test(id)) throw new ConfigError(`User ${index + 1} needs an id of lower case letters, digits and underscores, up to 32 characters.`);
    if (seen.has(id)) throw new ConfigError(`The user id "${id}" appears twice.`);
    seen.add(id);
    const role = item.role === 'agent' ? 'agent' : item.role === 'customer' ? 'customer' : null;
    if (!role) throw new ConfigError(`The user "${id}" needs the role customer or agent.`);
    const department = typeof item.department === 'string' ? item.department : null;
    if (role === 'agent' && !departments.some((d) => d.id === department)) throw new ConfigError(`The agent "${id}" needs the id of one of the departments.`);
    const passphrase = typeof item.passphrase === 'string' ? item.passphrase : '';
    if (passphrase.length < 8) throw new ConfigError(`The passphrase of "${id}" needs at least 8 characters.`);
    return { id, name: typeof item.name === 'string' && item.name.trim() !== '' ? item.name.trim() : id, role, department: role === 'agent' ? department : null, passphrase };
  });
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = text(env, name);
  if (raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new ConfigError(`${name} must be a whole number from ${min} to ${max}.`);
  return value;
}

// TRUST_PROXY is true or false. Left out, it is true on Vercel, which always sits behind its own proxy, and false everywhere else.
function trustProxy(env: NodeJS.ProcessEnv): boolean {
  const raw = text(env, 'TRUST_PROXY').toLowerCase();
  if (raw === '') return text(env, 'VERCEL') !== '';
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new ConfigError('TRUST_PROXY must be true or false.');
}

export const VERCEL_DATABASE_MESSAGE =
  'Cannot start: Vercel runs the app as functions that share no memory, so set DATABASE_URL to a Postgres database, for example one from the Vercel Storage tab.';

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const mode: VoiceMode = text(env, 'VOICE_MODE') === 'mock' ? 'mock' : 'live';
  const sessionSecret = text(env, 'SESSION_SECRET');
  if (sessionSecret.length < 32) throw new ConfigError('SESSION_SECRET needs at least 32 characters. Generate one with: openssl rand -base64 48');
  const apiKey = text(env, 'SENT_DM_API_KEY');
  if (apiKey === '') throw new ConfigError('SENT_DM_API_KEY is not set. To try the app without an account, run npm run demo.');
  const departments = parseDepartments(env);
  const profileId = text(env, 'SENT_PROFILE_ID');
  const voiceBaseUrl = mode === 'mock' ? text(env, 'MOCK_VOICE_URL') || 'http://127.0.0.1:4010' : null;
  // Vercel's Neon integration sets POSTGRES_URL. DATABASE_URL wins when both are set.
  const databaseUrl = text(env, 'DATABASE_URL') || text(env, 'POSTGRES_URL');
  if (databaseUrl !== '' && !/^postgres(ql)?:\/\//.test(databaseUrl)) throw new ConfigError('DATABASE_URL must be a Postgres connection string that starts with postgres:// or postgresql://');
  if (text(env, 'VERCEL') !== '' && databaseUrl === '') throw new ConfigError(VERCEL_DATABASE_MESSAGE);
  return {
    mode,
    apiKey,
    profileId: profileId === '' ? null : profileId,
    sandbox: text(env, 'SENT_SANDBOX') === 'true',
    sessionSecret,
    users: parseUsers(env, departments),
    departments,
    businessName: text(env, 'BUSINESS_NAME') || 'Juniper Home Services',
    tokenTtlSeconds: integer(env, 'TOKEN_TTL_SECONDS', 300, 60, 3600),
    presenceTtlSeconds: integer(env, 'PRESENCE_TTL_SECONDS', 25, 5, 300),
    registerTimeoutSeconds: integer(env, 'REGISTER_TIMEOUT_SECONDS', 60, 5, 300),
    tokenRateLimit: integer(env, 'TOKEN_RATE_LIMIT', 30, 1, 1000),
    voiceBaseUrl,
    databaseUrl,
    databasePoolMax: integer(env, 'DATABASE_POOL_MAX', text(env, 'VERCEL') !== '' ? 3 : 5, 1, 50),
    trustProxy: trustProxy(env),
  };
}
