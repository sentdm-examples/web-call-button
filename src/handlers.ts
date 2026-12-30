import { timingSafeEqual } from 'node:crypto';
import { createCallback } from './callback';
import type { AppUser, Config } from './config';
import { agentIdentity, customerIdentity, teamAddress } from './identity';
import { MintError, type TokenMinter } from './sent';
import type { State } from './state';
import { clearedSessionCookie, readCookie, SESSION_COOKIE, sessionCookie, signSession, verifySession } from './sessions';

export interface AppDeps {
  config: Config;
  minter: TokenMinter;
  state: State;
  now: () => number;
}

export interface PublicUser {
  id: string;
  name: string;
  role: 'customer' | 'agent';
  department: string | null;
}

const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
const fail = (status: number, error: string, code?: string) => json(code ? { error, code } : { error }, status);

export const publicUser = (user: AppUser): PublicUser => ({ id: user.id, name: user.name, role: user.role, department: user.department });

function equalText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const isSecure = (req: Request) => new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';

// A request that changes something has to come from this site: the Origin header, when the browser sends one, names this host. The forwarded
// host counts only behind a proxy that sets it (TRUST_PROXY), because a client that reaches the app directly can write that header itself.
function sameOrigin(req: Request, trustProxy: boolean): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const forwarded = trustProxy ? req.headers.get('x-forwarded-host') : null;
    const host = forwarded ?? req.headers.get('host') ?? new URL(req.url).host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return null;
  try {
    const body: unknown = await req.json();
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function createApp(deps: AppDeps) {
  const { config, minter, state, now } = deps;

  // The one place that says who is signed in. An app that already has sessions replaces the body of this function.
  const readSession = (req: Request): AppUser | null => {
    const id = verifySession(readCookie(req.headers.get('cookie'), SESSION_COOKIE), config.sessionSecret, now());
    return config.users.find((u) => u.id === id) ?? null;
  };

  return {
    readSession,

    async signIn(req: Request): Promise<Response> {
      if (!sameOrigin(req, config.trustProxy)) return fail(403, 'This request did not come from this site.');
      const body = await readJson(req);
      const userId = typeof body?.userId === 'string' ? body.userId.trim().toLowerCase() : '';
      const passphrase = typeof body?.passphrase === 'string' ? body.passphrase : '';
      const address = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
      // Two counters: one per address and user, and one per user alone. The address is read from a header that a client can set, so the first alone
      // would let a script guess a passphrase from a new "address" each time. The keys are cut so that a huge body cannot make a huge key.
      const attempt = userId.slice(0, 64);
      if (!(await state.allow('signin', `${address.slice(0, 64)}:${attempt}`, 10, 60_000, now()))) return fail(429, 'Too many attempts. Wait a minute and try again.');
      if (!(await state.allow('signin-user', attempt, 30, 600_000, now()))) return fail(429, 'Too many attempts. Wait a few minutes and try again.');
      const user = config.users.find((u) => u.id === userId);
      // The same answer for an unknown user and a wrong passphrase.
      const ok = user ? equalText(user.passphrase, passphrase) : equalText('x'.repeat(12), passphrase);
      if (!user || !ok) return fail(401, 'The user or the passphrase is not right.');
      return json({ user: publicUser(user) }, 200, { 'Set-Cookie': sessionCookie(signSession(user.id, config.sessionSecret, now()), isSecure(req)) });
    },

    async signOut(req: Request): Promise<Response> {
      if (!sameOrigin(req, config.trustProxy)) return fail(403, 'This request did not come from this site.');
      const user = readSession(req);
      if (user?.role === 'agent') await state.withPresence(now(), (presence) => presence.remove(user.id));
      return json({ ok: true }, 200, { 'Set-Cookie': clearedSessionCookie(isSecure(req)) });
    },

    me(req: Request): Response {
      const user = readSession(req);
      return json({ user: user ? publicUser(user) : null });
    },

    // The departments a signed in user can call, with how many agents are online. No number is returned.
    departmentList: () =>
      state.withPresence(now(), (presence) => config.departments.map((d) => ({ id: d.id, label: d.label, online: presence.online(d.id, now()).length, fallback: d.fallbackPhone !== null }))),

    async departments(req: Request): Promise<Response> {
      if (!readSession(req)) return fail(401, 'Sign in first.');
      return json({ departments: await this.departmentList() });
    },

    // The token endpoint. The Sent key stays here. A customer gets a token for the department they ask for, an agent for their own.
    // Minting binds the identity to the department's number, so every call the browser places is asked about on that number's callback.
    async voiceToken(req: Request): Promise<Response> {
      if (!sameOrigin(req, config.trustProxy)) return fail(403, 'This request did not come from this site.');
      const user = readSession(req);
      if (!user) return fail(401, 'Sign in first.');
      if (!(await state.allow('token', user.id, config.tokenRateLimit, 600_000, now()))) return fail(429, 'Too many token requests. Wait a few minutes and try again.');
      const body = await readJson(req);
      const wanted = user.role === 'agent' ? user.department : typeof body?.department === 'string' ? body.department : null;
      const department = config.departments.find((d) => d.id === wanted);
      if (!department) return fail(400, 'Choose one of the departments.');
      const identity = user.role === 'agent' ? agentIdentity(user.id) : customerIdentity(user.id, department.id);
      try {
        const minted = await minter.mint({ identity, number: department.number, ttlSeconds: config.tokenTtlSeconds });
        return new Response(minted.token, { status: 200, headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' } });
      } catch (err) {
        if (err instanceof MintError) {
          const status = err.status === 429 ? 429 : 502;
          return fail(status, `Sent did not give out a voice token${err.code ? ` (${err.code})` : ''}.`, err.code);
        }
        throw err;
      }
    },

    // Who the customer's browser dials. Sent rings the user the browser dials, so the page asks here which agent of the department is up and dials that
    // agent. The agent who has waited longest is chosen, and the choice counts as a ring. With nobody up the answer is the team address, which the callback
    // turns into the fallback phone, or busy.
    async route(req: Request): Promise<Response> {
      if (!sameOrigin(req, config.trustProxy)) return fail(403, 'This request did not come from this site.');
      const user = readSession(req);
      if (!user) return fail(401, 'Sign in first.');
      if (user.role !== 'customer') return fail(403, 'Only a customer places calls.');
      if (!(await state.allow('route', user.id, config.tokenRateLimit * 2, 600_000, now()))) return fail(429, 'Too many calls. Wait a few minutes and try again.');
      const body = await readJson(req);
      const department = config.departments.find((d) => d.id === (typeof body?.department === 'string' ? body.department : ''));
      if (!department) return fail(400, 'Choose one of the departments.');
      const agent = await state.withPresence(now(), (presence) => presence.pick(department.id, now()));
      return json({ to: agent ? agentIdentity(agent.userId) : teamAddress(department.id), agent: agent !== null });
    },

    // An agent's desk page calls this every few seconds while its browser is registered, and once with DELETE when the agent goes offline.
    async heartbeat(req: Request): Promise<Response> {
      if (!sameOrigin(req, config.trustProxy)) return fail(403, 'This request did not come from this site.');
      const user = readSession(req);
      if (!user) return fail(401, 'Sign in first.');
      if (user.role !== 'agent' || !user.department) return fail(403, 'Only an agent can go online.');
      const department = user.department;
      const isOnline = await state.withPresence(now(), (presence) => {
        if (req.method === 'DELETE') presence.remove(user.id);
        else presence.heartbeat(user.id, department, now());
        return presence.online(department, now()).some((a) => a.userId === user.id);
      });
      return json({ online: isOnline });
    },

    async activity(req: Request): Promise<Response> {
      const user = readSession(req);
      if (!user) return fail(401, 'Sign in first.');
      if (user.role !== 'agent' || !user.department) return fail(403, 'Only an agent can read the routing activity.');
      return json({ entries: await state.activity(user.department) });
    },

    callback: createCallback({ config, state, now }),

    health: () => json({ ok: true, mode: config.mode }),
  };
}

export type App = ReturnType<typeof createApp>;
