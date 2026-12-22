// An offline stand in for Sent, for `npm run demo`, the unit tests and the browser tests. It needs no account and places no call.
//
// It plays three roles:
//   1. The Sent API: POST /v3/voice/tokens (the token endpoint of the app talks to it), GET /v3/voice/calls, and the voice numbers of
//      /v3/channels/voice (read, enable, change the callback URL, send a test question) that `npm run setup:number` talks to.
//   2. The calling network for the simulated browser SDK (lib/sim/voice-client.ts): registration, signalling and call state, over
//      /engine/* with server sent events.
//   3. The phones: a call answered with connectToNumber rings a simulated phone that answers, is busy or never picks up.
//
// For every call it asks the app's callback what to do, the way Sent does: a signed question, a 2.5 second deadline, one retry.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { signPayload } from '../src/signature';

export type PhoneBehavior = 'answer' | 'busy' | 'noanswer';
type CallState = 'ringing' | 'answered' | 'connected' | 'completed' | 'failed' | 'busy' | 'noAnswer';
type Address = { kind: 'user'; identity: string } | { kind: 'number'; number: string };

export interface MockNumber {
  number: string;
  callbackSecret: string;
  // False starts the number without voice turned on, so that POST /v3/channels/voice has something to enable. The default is true.
  enabled?: boolean;
}

export interface MockOptions {
  port?: number;
  host?: string;
  apiKey?: string;
  callbackUrl: string;
  numbers: MockNumber[];
  // How long a simulated phone rings before it answers, in milliseconds.
  phoneRingMs?: number;
  // How long a call rings before it ends as noAnswer, in milliseconds. Sent waits longer.
  noAnswerMs?: number;
  // The deadline of a callback test question in milliseconds. Sent waits 2.5 seconds.
  testDeadlineMs?: number;
  // How long registering a browser takes, in milliseconds. A real registration took 36 seconds in an automated Chrome window. Tests change it at run time with POST /mock/latency.
  registerMs?: number;
}

interface Instance {
  id: string;
  identity: string;
  number: string;
  expiresAt: number;
  stream: ServerResponse | null;
  queue: string[];
}

interface CallRecord {
  id: string;
  number: string;
  direction: 'inbound' | 'outbound';
  from: Address;
  to: Address;
  caller: string | null;
  callee: string | null;
  dialed: string | null;
  state: CallState | 'initiated';
  createdAt: number;
  connectedAt: number | null;
  endedAt: number | null;
  failureReason: string | null;
  timers: ReturnType<typeof setTimeout>[];
  // The other half of a call that leaves through the phone network and comes back to one of the account's own numbers: the outbound call of the
  // browser and the inbound call that Sent asks the callback about. They end together and connect together.
  peer: CallRecord | null;
}

export interface MockState {
  tokens: number;
  instances: { identity: string; number: string; online: boolean }[];
  questions: { at: number; callId: string; status: number; question: Record<string, unknown>; answer: unknown }[];
  dialed: { at: number; callId: string; number: string; callerId: string | null; behavior: PhoneBehavior }[];
  // Calls whose callback answered connectToUser for another user than the one the browser dialed. Sent rings nobody for these.
  redirected: { at: number; callId: string; dialed: string; answered: string }[];
  calls: { id: string; number: string; state: string; failureReason: string | null; dialed: string | null; durationSeconds: number | null; price: number | null }[];
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, x-api-key, x-profile-id', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const PER_MINUTE = 0.018;

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        resolve(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...CORS, ...headers });
  res.end(JSON.stringify(body));
};

const envelope = (data: unknown) => ({ success: true, data, error: null, meta: { request_id: `req_${randomBytes(6).toString('hex')}`, timestamp: new Date().toISOString(), version: 'v3' } });
const problem = (status: number, code: string, message: string) => ({ success: false, status, data: null, error: { code, message }, meta: { request_id: `req_${randomBytes(6).toString('hex')}`, timestamp: new Date().toISOString(), version: 'v3' } });

export interface MockSent {
  server: Server;
  url: string;
  state(): MockState;
  setPhone(number: string, behavior: PhoneBehavior): void;
  reset(): void;
  close(): Promise<void>;
}

export async function startMockSent(options: MockOptions): Promise<MockSent> {
  const phoneRingMs = options.phoneRingMs ?? 1200;
  const noAnswerMs = options.noAnswerMs ?? 4000;
  const secrets = new Map(options.numbers.map((n) => [n.number, n.callbackSecret]));
  // The voice numbers: what GET /v3/channels/voice/{number} reads. A number that is enabled answers its calls through its callback URL.
  interface VoiceNumber {
    enabled: boolean;
    callbackUrl: string | null;
    secretShown: boolean;
    createdAt: string;
    updatedAt: string;
  }
  const initialVoice = (): Map<string, VoiceNumber> => {
    const now = new Date().toISOString();
    return new Map(options.numbers.map((n) => [n.number, { enabled: n.enabled !== false, callbackUrl: n.enabled === false ? null : options.callbackUrl, secretShown: false, createdAt: now, updatedAt: now }]));
  };
  let voice = initialVoice();
  const voiceView = (number: string, v: VoiceNumber) => ({
    number,
    status: 'ACTIVE',
    routes_to: v.callbackUrl ? 'callback' : 'none',
    callback_url: v.callbackUrl,
    agent_id: null,
    default_for_app_calls: number === options.numbers.find((n) => n.enabled !== false)?.number,
    created_at: v.createdAt,
    updated_at: v.updatedAt,
  });
  const tokens = new Map<string, { identity: string; number: string; expiresAt: number }>();
  const instances = new Map<string, Instance>();
  const calls = new Map<string, CallRecord>();
  const phones = new Map<string, PhoneBehavior>();
  let questions: MockState['questions'] = [];
  let dialed: MockState['dialed'] = [];
  let mintCount = 0;
  const redirected: { at: number; callId: string; dialed: string; answered: string }[] = [];
  let registerMs = options.registerMs ?? 0;

  const emit = (instanceId: string | null, event: string, data: unknown) => {
    const instance = instanceId ? instances.get(instanceId) : undefined;
    if (!instance) return;
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    if (instance.stream) instance.stream.write(frame);
    else instance.queue.push(frame);
  };

  const isEnded = (c: CallRecord) => ['completed', 'failed', 'busy', 'noAnswer'].includes(c.state);

  const setState = (call: CallRecord, state: CallState, error?: string) => {
    if (isEnded(call)) return;
    call.state = state;
    if (state === 'connected') call.connectedAt = Date.now();
    if (['completed', 'failed', 'busy', 'noAnswer'].includes(state)) {
      call.endedAt = Date.now();
      for (const timer of call.timers) clearTimeout(timer);
      call.timers = [];
      if (state === 'failed') call.failureReason = error ?? 'failed';
    }
    const payload = { callId: call.id, state, ...(error ? { error } : {}) };
    emit(call.caller, 'state', payload);
    // The agent's side of a call ends as completed when the caller gave up before the answer.
    emit(call.callee, 'state', payload);
    const peer = call.peer;
    if (peer && !isEnded(peer)) {
      if (state === 'ringing' && peer.state !== 'ringing') setState(peer, 'ringing');
      else if (state === 'connected' && peer.state !== 'connected') {
        setState(peer, 'answered');
        setState(peer, 'connected');
      } else if (isEnded(call)) setState(peer, state as CallState, error);
    }
  };

  const later = (call: CallRecord, ms: number, fn: () => void) => call.timers.push(setTimeout(fn, ms));

  // Sent asks once, waits 2.5 seconds, and asks once more unless the answer was a 4xx.
  async function ask(call: CallRecord): Promise<{ status: number; answer: Record<string, unknown> | null }> {
    const secret = secrets.get(call.number);
    const question = { type: 'call.request', version: '1', callId: call.id, number: call.number, timestamp: new Date().toISOString(), direction: call.direction, from: call.from, to: call.to };
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = JSON.stringify(question);
      const id = `cfg_${call.number.slice(-4)}`;
      const timestamp = String(Math.floor(Date.now() / 1000));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const callbackUrl = voice.get(call.number)?.callbackUrl;
        if (!callbackUrl) {
          questions = [{ at: Date.now(), callId: call.id, status: 403, question, answer: null }, ...questions].slice(0, 100);
          return { status: 403, answer: null };
        }
        const response = await fetch(callbackUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'SentDM-Voice/1.0', 'X-Webhook-ID': id, 'X-Webhook-Timestamp': timestamp, 'X-Webhook-Signature': secret ? signPayload(raw, id, timestamp, secret) : 'v1,none', ...(attempt > 0 ? { 'X-Sent-Retry': '1' } : {}) },
          body: raw,
          signal: controller.signal,
          redirect: 'manual',
        });
        const answer = response.ok ? ((await response.json().catch(() => null)) as Record<string, unknown> | null) : null;
        questions = [{ at: Date.now(), callId: call.id, status: response.status, question, answer }, ...questions].slice(0, 100);
        if (response.status >= 400 && response.status < 500) return { status: response.status, answer: null };
        if (answer) return { status: response.status, answer };
      } catch {
        questions = [{ at: Date.now(), callId: call.id, status: 0, question, answer: null }, ...questions].slice(0, 100);
      } finally {
        clearTimeout(timer);
      }
    }
    return { status: 0, answer: null };
  }

  async function run(call: CallRecord) {
    const { status, answer } = await ask(call);
    if (isEnded(call)) return;
    const action = (answer?.action ?? null) as Record<string, unknown> | null;
    if (!action) return setState(call, 'failed', status >= 400 ? 'rejected' : 'callback_timeout');
    switch (action.action) {
      case 'reject':
        return setState(call, action.reason === 'busy' ? 'busy' : 'failed', 'rejected');
      case 'hangup':
        return setState(call, 'completed');
      case 'connectToUser': {
        // Sent rings the user the browser dialed. A live run on 2026-12-22 and a probe showed that an answer naming another user rings nobody: the call
        // ended as no answer after 10 seconds, with no leg. The mock does the same, so a callback that redirects a call to another user fails here too.
        if (call.direction === 'outbound' && call.to.kind === 'user' && call.to.identity !== action.identity) {
          redirected.push({ at: Date.now(), callId: call.id, dialed: call.to.identity, answered: String(action.identity) });
          setState(call, 'ringing');
          later(call, Math.min(noAnswerMs, 10_000), () => setState(call, 'noAnswer'));
          return;
        }
        // A browser that reloaded or closed leaves its old instance behind with no open stream, and nobody is there to ring. The newest instance with an
        // open stream is rung, and when there is none the agent is unreachable.
        const target = [...instances.values()].reverse().find((i) => i.identity === action.identity && i.number === call.number && i.stream !== null && Date.now() < i.expiresAt + 60_000);
        if (!target) return setState(call, 'failed', 'agent_unreachable');
        call.callee = target.id;
        call.to = { kind: 'user', identity: String(action.identity) };
        setState(call, 'ringing');
        emit(target.id, 'invite', { callId: call.id, from: call.from, to: call.to });
        later(call, 30_000, () => setState(call, 'noAnswer'));
        return;
      }
      case 'connectToNumber': {
        const number = String(action.number);
        // A number of the account itself: the call leaves through the phone network and comes back in as an inbound call to that number, with the
        // caller id as the caller. A browser that calls its own department number does this (a live run of the 9th repo observed it).
        if (secrets.has(number)) {
          const inbound: CallRecord = {
            id: `call_${randomUUID()}`,
            number,
            direction: 'inbound',
            from: { kind: 'number', number: typeof action.callerId === 'string' ? action.callerId : call.number },
            to: { kind: 'number', number },
            caller: null,
            callee: null,
            dialed: null,
            state: 'initiated',
            createdAt: Date.now(),
            connectedAt: null,
            endedAt: null,
            failureReason: null,
            timers: [],
            peer: call,
          };
          call.peer = inbound;
          calls.set(inbound.id, inbound);
          setState(call, 'ringing');
          void run(inbound);
          return;
        }
        const behavior = phones.get(number) ?? 'answer';
        call.dialed = number;
        dialed = [{ at: Date.now(), callId: call.id, number, callerId: typeof action.callerId === 'string' ? action.callerId : null, behavior }, ...dialed].slice(0, 100);
        setState(call, 'ringing');
        if (behavior === 'answer') later(call, phoneRingMs, () => {
          setState(call, 'answered');
          setState(call, 'connected');
        });
        else if (behavior === 'busy') later(call, phoneRingMs, () => setState(call, 'busy'));
        else later(call, noAnswerMs, () => setState(call, 'noAnswer'));
        return;
      }
      default:
        return setState(call, 'failed', 'invalid_answer');
    }
  }

  // The test question of POST /v3/channels/voice/{number}/test: one attempt, no retry, signed with the number's secret, flagged test.
  async function testQuestion(number: string, callbackUrl: string | null) {
    const callId = `call_test_${randomBytes(6).toString('hex')}`;
    if (!callbackUrl) return { outcome: 'connection_failed', call_id: callId, error: { reason: 'no_callback_url', message: 'The number has no callback URL.', path: null } };
    const raw = JSON.stringify({ type: 'call.request', version: '1', callId, number, timestamp: new Date().toISOString(), direction: 'inbound', from: { kind: 'number', number: '+12125550199' }, to: { kind: 'number', number }, test: true });
    const id = `cfg_${number.slice(-4)}`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const headers = { 'Content-Type': 'application/json', 'User-Agent': 'SentDM-Voice/1.0', 'X-Webhook-ID': id, 'X-Webhook-Timestamp': timestamp, 'X-Webhook-Signature': signPayload(raw, id, timestamp, secrets.get(number) ?? '') };
    const request = { url: callbackUrl, headers, body: raw };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.testDeadlineMs ?? 2500);
    try {
      const response = await fetch(callbackUrl, { method: 'POST', headers, body: raw, signal: controller.signal, redirect: 'manual' });
      const text = (await response.text()).slice(0, 2048);
      const seen = { status_code: response.status, body: text };
      if (!response.ok) return { outcome: 'http_error', call_id: callId, request, response: seen, error: { reason: 'http_error', message: `The callback answered ${response.status}.`, path: null } };
      let answer: unknown = null;
      try {
        answer = JSON.parse(text);
      } catch {
        return { outcome: 'invalid_answer', call_id: callId, request, response: seen, error: { reason: 'malformed_json', message: 'The answer is not JSON.', path: null } };
      }
      const action = (answer as { action?: { action?: unknown } } | null)?.action?.action;
      if (typeof action !== 'string') return { outcome: 'invalid_answer', call_id: callId, request, response: seen, error: { reason: 'missing_action', message: 'The answer has no action.', path: 'action.action' } };
      if (!['connectToUser', 'connectToNumber', 'reject', 'hangup'].includes(action)) return { outcome: 'invalid_answer', call_id: callId, request, response: seen, error: { reason: 'unknown_action', message: `The action ${action} is not one Sent knows.`, path: 'action.action' } };
      return { outcome: 'ok', call_id: callId, request, response: seen, answer };
    } catch (err) {
      const timedOut = err instanceof Error && err.name === 'AbortError';
      return { outcome: timedOut ? 'timeout' : 'connection_failed', call_id: callId, request, error: { reason: timedOut ? 'timeout' : 'connection_failed', message: timedOut ? 'The callback did not answer in time.' : 'The callback could not be reached.', path: null } };
    } finally {
      clearTimeout(timer);
    }
  }

  const priceOf = (c: CallRecord) => (c.dialed && c.connectedAt && c.endedAt ? Math.ceil((c.endedAt - c.connectedAt) / 60_000 || 1) * PER_MINUTE : null);

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://mock');
    const path = url.pathname;
    if (req.method === 'OPTIONS') return send(res, 204, {});
    if (path === '/healthz') return send(res, 200, { ok: true });

    // The Sent API.
    if (path.startsWith('/v3/')) {
      const key = req.headers['x-api-key'];
      if (typeof key !== 'string' || key === '' || (options.apiKey && key !== options.apiKey)) return send(res, 401, problem(401, 'AUTH_001', 'The API key is missing or not valid.'));
      if (req.method === 'POST' && path === '/v3/voice/tokens') {
        const body = await readBody(req);
        const identity = typeof body.identity === 'string' ? body.identity : '';
        if (!/^[A-Za-z0-9_-]{1,200}$/.test(identity)) return send(res, 400, problem(400, 'VALIDATION_011', 'identity is missing or has characters outside letters, digits, - and _.'));
        const ttl = body.ttl === undefined ? 600 : Number(body.ttl);
        if (!Number.isInteger(ttl) || ttl < 1 || ttl > 3600) return send(res, 400, problem(400, 'VALIDATION_001', 'ttl is outside 1 to 3600.'));
        const number = typeof body.number === 'string' ? body.number : '';
        if (!secrets.has(number) || !voice.get(number)?.enabled) return send(res, 400, problem(400, 'BUSINESS_024', 'number is not one of your voice-enabled numbers.'));
        const token = `vt_mock_${randomBytes(18).toString('base64url')}`;
        const expiresAt = Date.now() + ttl * 1000;
        tokens.set(token, { identity, number, expiresAt });
        mintCount++;
        return send(res, 200, envelope({ token, identity, number, expires_at: new Date(expiresAt).toISOString() }));
      }
      if (req.method === 'GET' && path === '/v3/voice/calls') {
        const list = [...calls.values()].map((c) => ({ id: c.id, number: c.number, direction: c.direction, status: c.state.toUpperCase(), failure_reason: c.failureReason, duration_seconds: c.connectedAt && c.endedAt ? Math.round((c.endedAt - c.connectedAt) / 1000) : null, price: priceOf(c) }));
        return send(res, 200, envelope({ calls: list, pagination: { page: 1, page_size: list.length, total_count: list.length, has_more: false } }));
      }
      const numberPath = /^\/v3\/channels\/voice\/([^/]+)(\/test)?$/.exec(path);
      if (req.method === 'GET' && path === '/v3/channels/voice') {
        return send(res, 200, envelope([...voice].filter(([, v]) => v.enabled).map(([number, v]) => voiceView(number, v))));
      }
      if (req.method === 'POST' && path === '/v3/channels/voice') {
        const body = await readBody(req);
        if (typeof body.number !== 'string' || body.number === '') return send(res, 400, problem(400, 'VALIDATION_001', 'number is required: this account never buys a number, so a request without one is refused.'));
        const callbackUrl = typeof body.callback_url === 'string' ? body.callback_url : '';
        if (!/^https?:\/\/[^\s/]+/i.test(callbackUrl)) return send(res, 400, problem(400, 'VALIDATION_001', 'callback_url must be an absolute http or https URL.'));
        const entry = voice.get(body.number);
        if (!entry) return send(res, 400, problem(400, 'BUSINESS_024', 'number is not one of your numbers.'));
        // Turning a number on again with another URL replaces the URL and keeps the secret, which is shown the first time only.
        const first = !entry.secretShown;
        entry.enabled = true;
        entry.callbackUrl = callbackUrl;
        entry.secretShown = true;
        entry.updatedAt = new Date().toISOString();
        return send(res, 200, envelope({ ...voiceView(body.number, entry), ...(first ? { callback_secret: secrets.get(body.number) } : {}) }));
      }
      if (numberPath && req.method === 'GET' && !numberPath[2]) {
        const number = decodeURIComponent(numberPath[1] as string);
        const entry = voice.get(number);
        if (!entry?.enabled) return send(res, 404, problem(404, 'RESOURCE_013', 'This number does not carry voice.'));
        return send(res, 200, envelope(voiceView(number, entry)));
      }
      if (numberPath && req.method === 'PATCH' && !numberPath[2]) {
        const number = decodeURIComponent(numberPath[1] as string);
        const entry = voice.get(number);
        if (!entry?.enabled) return send(res, 404, problem(404, 'RESOURCE_013', 'This number does not carry voice.'));
        const body = await readBody(req);
        if (body.callback_url === undefined) return send(res, 400, problem(400, 'VALIDATION_001', 'The body names nothing to change.'));
        if (typeof body.callback_url !== 'string' || !/^https?:\/\/[^\s/]+/i.test(body.callback_url)) return send(res, 400, problem(400, 'VALIDATION_001', 'callback_url must be an absolute http or https URL.'));
        entry.callbackUrl = body.callback_url;
        entry.updatedAt = new Date().toISOString();
        return send(res, 200, envelope(voiceView(number, entry)));
      }
      if (numberPath && req.method === 'POST' && numberPath[2]) {
        const number = decodeURIComponent(numberPath[1] as string);
        const entry = voice.get(number);
        if (!entry?.enabled) return send(res, 404, problem(404, 'RESOURCE_013', 'This number does not carry voice.'));
        return send(res, 200, envelope(await testQuestion(number, entry.callbackUrl)));
      }
      return send(res, 404, problem(404, 'NOT_FOUND', 'The mock does not implement this endpoint.'));
    }

    // Control, for tests and the demo.
    if (path === '/mock/state') return send(res, 200, snapshot());
    if (req.method === 'POST' && path === '/mock/phones') {
      const body = await readBody(req);
      if (typeof body.number === 'string' && (body.behavior === 'answer' || body.behavior === 'busy' || body.behavior === 'noanswer')) phones.set(body.number, body.behavior);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && path === '/mock/latency') {
      const body = await readBody(req);
      if (typeof body.registerMs === 'number' && body.registerMs >= 0 && body.registerMs <= 120_000) registerMs = body.registerMs;
      return send(res, 200, { registerMs });
    }
    if (req.method === 'POST' && path === '/mock/reset') {
      api.reset();
      registerMs = options.registerMs ?? 0;
      return send(res, 200, { ok: true });
    }

    // The calling network.
    if (req.method === 'POST' && path === '/engine/register') {
      const body = await readBody(req);
      if (registerMs > 0) await new Promise((resolve) => setTimeout(resolve, registerMs));
      const token = typeof body.token === 'string' ? body.token : '';
      const minted = tokens.get(token);
      if (!minted || minted.expiresAt < Date.now()) return send(res, 401, { error: 'token_invalid' });
      const existing = typeof body.instance === 'string' ? instances.get(body.instance) : undefined;
      const instance = existing ?? { id: randomUUID(), identity: minted.identity, number: minted.number, expiresAt: minted.expiresAt, stream: null, queue: [] };
      instance.identity = minted.identity;
      instance.number = minted.number;
      instance.expiresAt = minted.expiresAt;
      instances.set(instance.id, instance);
      return send(res, 200, { instance: instance.id, identity: instance.identity, number: instance.number, expiresAt: new Date(instance.expiresAt).toISOString() });
    }
    const events = /^\/engine\/events\/([\w-]+)$/.exec(path);
    if (req.method === 'GET' && events) {
      const instance = instances.get(events[1] as string);
      if (!instance) return send(res, 404, { error: 'unknown_instance' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', ...CORS });
      res.write(': open\n\n');
      for (const frame of instance.queue.splice(0)) res.write(frame);
      instance.stream = res;
      req.on('close', () => {
        if (instance.stream === res) instance.stream = null;
      });
      return;
    }
    if (req.method === 'POST' && path === '/engine/unregister') {
      const body = await readBody(req);
      const instance = typeof body.instance === 'string' ? instances.get(body.instance) : undefined;
      if (instance) {
        instance.stream?.end();
        instances.delete(instance.id);
      }
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && path === '/engine/calls') {
      const body = await readBody(req);
      const instance = typeof body.instance === 'string' ? instances.get(body.instance) : undefined;
      const to = typeof body.to === 'string' ? body.to : '';
      if (!instance || to === '') return send(res, 400, { error: 'bad_request' });
      const call: CallRecord = {
        id: `call_${randomUUID()}`,
        number: instance.number,
        direction: 'outbound',
        from: { kind: 'user', identity: instance.identity },
        to: to.startsWith('+') ? { kind: 'number', number: to } : { kind: 'user', identity: to },
        caller: instance.id,
        callee: null,
        dialed: null,
        state: 'initiated',
        createdAt: Date.now(),
        connectedAt: null,
        endedAt: null,
        failureReason: null,
        timers: [],
        peer: null,
      };
      calls.set(call.id, call);
      void run(call);
      return send(res, 200, { callId: call.id });
    }
    const act = /^\/engine\/calls\/([\w-]+)\/(hangup|answer|reject)$/.exec(path);
    if (req.method === 'POST' && act) {
      const call = calls.get(act[1] as string);
      const body = await readBody(req);
      const instanceId = typeof body.instance === 'string' ? body.instance : '';
      if (!call || (instanceId !== call.caller && instanceId !== call.callee)) return send(res, 404, { error: 'unknown_call' });
      if (act[2] === 'answer' && instanceId === call.callee) {
        setState(call, 'answered');
        setState(call, 'connected');
      } else if (act[2] === 'reject' && instanceId === call.callee) setState(call, 'busy');
      else if (act[2] === 'hangup') setState(call, 'completed');
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not_found' });
  };

  function snapshot(): MockState {
    return {
      tokens: mintCount,
      instances: [...instances.values()].map((i) => ({ identity: i.identity, number: i.number, online: i.stream !== null })),
      questions,
      dialed,
      redirected: [...redirected],
      calls: [...calls.values()].map((c) => ({ id: c.id, number: c.number, state: c.state, failureReason: c.failureReason, dialed: c.dialed, durationSeconds: c.connectedAt && c.endedAt ? Math.round((c.endedAt - c.connectedAt) / 1000) : null, price: priceOf(c) })),
    };
  }

  const server = createServer((req, res) => {
    handler(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, { error: 'mock_failed' });
      else res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, options.host ?? '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : options.port;

  const api: MockSent = {
    server,
    url: `http://${options.host ?? '127.0.0.1'}:${port}`,
    state: snapshot,
    setPhone: (number, behavior) => void phones.set(number, behavior),
    reset() {
      for (const call of calls.values()) for (const timer of call.timers) clearTimeout(timer);
      calls.clear();
      phones.clear();
      questions = [];
      dialed = [];
      redirected.length = 0;
      mintCount = 0;
      voice = initialVoice();
    },
    close: () =>
      new Promise((resolve) => {
        for (const instance of instances.values()) instance.stream?.end();
        for (const call of calls.values()) for (const timer of call.timers) clearTimeout(timer);
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return api;
}
