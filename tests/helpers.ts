import type { MockState } from '../scripts/mock-sent';
import { createServer, type Server } from 'node:http';
import { ActivityLog } from '../src/activity';
import { MemoryState, type State } from '../src/state';
import { type Config, loadConfig } from '../src/config';
import { type App, createApp } from '../src/handlers';
import { Presence } from '../src/presence';
import { type MintedToken, MintError, type TokenMinter } from '../src/sent';
import { SESSION_COOKIE } from '../src/sessions';
import { signPayload } from '../src/signature';
import { DEMO_DEPARTMENTS, DEMO_PASSPHRASE, DEMO_USERS } from '../scripts/demo-data';

export { DEMO_DEPARTMENTS, DEMO_PASSPHRASE, DEMO_USERS };

export const SESSION_SECRET = 'test-session-secret-0123456789-abcdefghijklmnop';
export const API_KEY = 'test-api-key-for-the-fake-minter';
export const ORIGIN = 'http://localhost:3000';
export const START = 1_800_000_000_000;

// A secret made at run time, so that no source line holds a literal that looks like a real signing secret.
export const fakeSecret = (name: string): string => `${'whsec'}_${Buffer.from(name.padEnd(24, '#')).toString('base64')}`;

export const SALES = { id: 'sales', number: '+12125550110', fallbackPhone: '+12125550111', secret: fakeSecret('sales-callback-secret') };
export const SUPPORT = { id: 'support', number: '+12125550120', fallbackPhone: '+12125550121', secret: fakeSecret('support-callback-secret') };
export const BILLING = { id: 'billing', number: '+12125550130', fallbackPhone: null, secret: fakeSecret('billing-callback-secret') };
export const SECRETS: Record<string, string> = { [SALES.number]: SALES.secret, [SUPPORT.number]: SUPPORT.secret, [BILLING.number]: BILLING.secret };

// A complete, valid environment for loadConfig, with the demo departments and users and a known secret for every number.
export function testEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = {
    VOICE_MODE: 'mock',
    SENT_DM_API_KEY: API_KEY,
    SESSION_SECRET,
    DEPARTMENTS: JSON.stringify(DEMO_DEPARTMENTS),
    APP_USERS: JSON.stringify(DEMO_USERS),
    CALLBACK_SECRET_SALES: SALES.secret,
    CALLBACK_SECRET_SUPPORT: SUPPORT.secret,
    CALLBACK_SECRET_BILLING: BILLING.secret,
    ...overrides,
  };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  return env as NodeJS.ProcessEnv;
}

export const testConfig = (overrides: Record<string, string | undefined> = {}): Config => loadConfig(testEnv(overrides));

export interface MintInput {
  identity: string;
  number: string;
  ttlSeconds: number;
}

// A token minter that records what it was asked for and can be told to fail.
export class FakeMinter implements TokenMinter {
  readonly calls: MintInput[] = [];
  failure: unknown = null;
  async mint(input: MintInput): Promise<MintedToken> {
    this.calls.push({ ...input });
    if (this.failure) throw this.failure;
    return { token: `fake-token-${this.calls.length}`, identity: input.identity, number: input.number, expiresAt: new Date(START + input.ttlSeconds * 1000).toISOString() };
  }
}

export const mintError = (status: number | undefined, code?: string, message = 'Sent refused.') => new MintError(message, status, code);

export interface TestApp {
  app: App;
  config: Config;
  presence: Presence;
  activity: ActivityLog;
  minter: FakeMinter;
  clock: { now: number };
}

// An app with a fake minter and a clock the test moves by hand. Pass `realClock` when a real network peer signs against the wall clock.
export function createTestApp(options: { env?: Record<string, string | undefined>; realClock?: boolean; state?: State } = {}): TestApp {
  const config = testConfig(options.env);
  const presence = new Presence(config.presenceTtlSeconds);
  const activity = new ActivityLog();
  const minter = new FakeMinter();
  const clock = { now: START };
  const now = options.realClock ? () => Date.now() : () => clock.now;
  const state = options.state ?? new MemoryState(presence, activity);
  const app = createApp({ config, minter, state, now });
  return { app, config, presence, activity, minter, clock };
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
  headers?: Record<string, string>;
  json?: boolean;
}

export function request(path: string, options: RequestOptions = {}): Request {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  const hasBody = options.body !== undefined;
  if (hasBody && options.json !== false) headers['content-type'] = 'application/json';
  return new Request(`${ORIGIN}${path}`, { method: options.method ?? (hasBody ? 'POST' : 'GET'), headers, ...(hasBody ? { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) } : {}) });
}

// The cookie a browser would send back after the response sets it.
export function cookieOf(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE}=([^;]*)`).exec(header);
  return match ? `${SESSION_COOKIE}=${match[1]}` : '';
}

export async function signInAs(t: TestApp, userId: string, passphrase = DEMO_PASSPHRASE): Promise<string> {
  const response = await t.app.signIn(request('/api/session', { body: { userId, passphrase }, headers: { 'x-forwarded-for': `203.0.113.${Math.floor(Math.random() * 200) + 1}` } }));
  if (response.status !== 200) throw new Error(`Sign in as ${userId} answered ${response.status}.`);
  return cookieOf(response);
}

export interface Signed {
  body: string;
  headers: Record<string, string>;
}

// A call question as Sent sends it, in camelCase.
export function question(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'call.request',
    version: '1',
    callId: 'call_test_0001',
    number: SALES.number,
    timestamp: '2026-12-22T10:00:00.000Z',
    direction: 'outbound',
    from: { kind: 'user', identity: 'c-maya-sales' },
    to: { kind: 'user', identity: 'team-sales' },
    ...overrides,
  };
}

export function sign(body: string, secret: string, options: { id?: string; timestampSeconds?: number; signature?: string } = {}): Signed {
  const id = options.id ?? 'cfg_0110';
  const timestamp = String(options.timestampSeconds ?? START / 1000);
  return { body, headers: { 'content-type': 'application/json', 'x-webhook-id': id, 'x-webhook-timestamp': timestamp, 'x-webhook-signature': options.signature ?? signPayload(body, id, timestamp, secret) } };
}

export function callbackRequest(signed: Signed): Request {
  return new Request(`${ORIGIN}/voice/callback`, { method: 'POST', headers: signed.headers, body: signed.body });
}

// Asks the callback the way Sent does: the question is signed with the secret of its own number unless told otherwise.
export function ask(t: TestApp, body: Record<string, unknown> | string = question(), options: { secret?: string; timestampSeconds?: number; signature?: string; id?: string } = {}): Promise<Response> {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const number = typeof body === 'string' ? SALES.number : String(body.number);
  const secret = options.secret ?? SECRETS[number] ?? SALES.secret;
  return t.app.callback(callbackRequest(sign(raw, secret, { ...options, timestampSeconds: options.timestampSeconds ?? t.clock.now / 1000 })));
}

export interface Listening {
  url: string;
  server: Server;
  close(): Promise<void>;
}

// Serves a Request handler on a local port, so the mock of Sent can call the real callback over HTTP.
export async function serve(handler: (req: Request) => Promise<Response> | Response, path = '/voice/callback'): Promise<Listening> {
  const server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
      const post = req.method === 'POST';
      const response = await handler(new Request(`http://127.0.0.1${req.url ?? '/'}`, { method: req.method ?? 'GET', headers, ...(post ? { body: Buffer.concat(chunks) } : {}) }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}${path}`,
    server,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export async function waitFor<T>(check: () => T | undefined | null | false | Promise<T | undefined | null | false>, label: string, timeoutMs = 6000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

export interface SseFrame {
  event: string;
  data: Record<string, unknown>;
}

// A reader of the server sent events of one registered instance of the mock.
export class EventFeed {
  readonly frames: SseFrame[] = [];
  private readonly controller = new AbortController();
  private constructor() {}

  static async open(url: string): Promise<EventFeed> {
    const feed = new EventFeed();
    const response = await fetch(url, { signal: feed.controller.signal });
    if (!response.ok || !response.body) throw new Error(`The event stream answered ${response.status}.`);
    void feed.pump(response.body.getReader());
    return feed;
  }

  private async pump(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let end = buffer.indexOf('\n\n');
        while (end >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (event && data) this.frames.push({ event, data: JSON.parse(data) as Record<string, unknown> });
          end = buffer.indexOf('\n\n');
        }
      }
    } catch {
      // The test closed the stream.
    }
  }

  find(event: string, match: (data: Record<string, unknown>) => boolean = () => true): SseFrame | undefined {
    return this.frames.find((frame) => frame.event === event && match(frame.data));
  }

  close(): void {
    this.controller.abort();
  }
}

export interface Browser {
  instance: string;
  identity: string;
  feed: EventFeed;
  call(to: string): Promise<string>;
  answer(callId: string): Promise<void>;
  reject(callId: string): Promise<void>;
  hangup(callId: string): Promise<void>;
}

interface Posted {
  status: number;
  body: { token?: string; data?: { token: string }; instance?: string; callId?: string };
}

async function post(url: string, body: unknown, headers: Record<string, string> = {}): Promise<Posted> {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as Posted['body'] };
}

// Mints a token with the API key, registers a simulated browser with it and opens its event stream.
export async function registerBrowser(mockUrl: string, identity: string, number: string, apiKey = API_KEY): Promise<Browser> {
  const minted = await post(`${mockUrl}/v3/voice/tokens`, { identity, number, ttl: 300 }, { 'x-api-key': apiKey });
  if (minted.status !== 200) throw new Error(`The mock refused a token: ${JSON.stringify(minted.body)}`);
  const registered = await post(`${mockUrl}/engine/register`, { token: minted.body.data?.token });
  if (registered.status !== 200) throw new Error(`The mock refused to register: ${JSON.stringify(registered.body)}`);
  const instance = registered.body.instance as string;
  const feed = await EventFeed.open(`${mockUrl}/engine/events/${instance}`);
  const act = (callId: string, verb: string) => post(`${mockUrl}/engine/calls/${callId}/${verb}`, { instance }).then(() => undefined);
  return {
    instance,
    identity,
    feed,
    call: async (to) => {
      const placed = await post(`${mockUrl}/engine/calls`, { instance, to });
      if (placed.status !== 200) throw new Error(`The mock refused the call: ${JSON.stringify(placed.body)}`);
      return placed.body.callId as string;
    },
    answer: (callId) => act(callId, 'answer'),
    reject: (callId) => act(callId, 'reject'),
    hangup: (callId) => act(callId, 'hangup'),
  };
}

export async function mockState(mockUrl: string): Promise<MockState> {
  return (await (await fetch(`${mockUrl}/mock/state`)).json()) as MockState;
}

export async function callState(mockUrl: string, callId: string) {
  return (await mockState(mockUrl)).calls.find((c) => c.id === callId);
}

export const waitForCall = (mockUrl: string, callId: string, states: string[], timeoutMs = 6000) => waitFor(async () => {
  const call = await callState(mockUrl, callId);
  return call && states.includes(call.state) ? call : undefined;
}, `call ${callId} to reach ${states.join(' or ')}`, timeoutMs);
