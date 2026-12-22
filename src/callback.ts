import type { Config } from './config';
import { callbackHeaders, verifySignature } from './signature';
import { type Question, routeCall } from './routing';
import type { State } from './state';

// The voice callback. Sent POSTs a signed question here when a customer's browser places a call or somebody dials a department's
// number, and follows the answer. Sent waits 2.5 seconds per attempt, so nothing in this file makes a network request.

const MAX_BODY = 64 * 1024;
const UNAUTHORIZED = { error: 'Invalid signature' };

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export function readQuestion(raw: Buffer): Question | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    return null;
  }
  const q = asRecord(parsed);
  if (typeof q.number !== 'string' || typeof q.callId !== 'string' || typeof q.type !== 'string') return null;
  return {
    type: q.type,
    version: String(q.version ?? ''),
    callId: q.callId,
    number: q.number,
    direction: q.direction === 'inbound' || q.direction === 'outbound' ? q.direction : null,
    from: q.from === undefined ? undefined : asRecord(q.from),
    to: q.to === undefined ? undefined : asRecord(q.to),
    test: q.test === true,
  };
}

export interface CallbackDeps {
  config: Pick<Config, 'departments'>;
  state: State;
  now: () => number;
}

export function createCallback(deps: CallbackDeps): (req: Request) => Promise<Response> {
  const { config, state, now } = deps;

  return async (req) => {
    const raw = Buffer.from(await req.arrayBuffer());
    if (raw.length > MAX_BODY) return reply({ error: 'The body is too large.' }, 413);
    const question = readQuestion(raw);
    if (!question) return reply({ error: 'The body is not a call question.' }, 400);

    // The number names the department, and that department's own secret has to sign the question. An unknown number and a wrong
    // signature get the same answer, so nobody can find out which numbers are served here.
    const department = config.departments.find((d) => d.number === question.number);
    const headers = callbackHeaders(req.headers);
    if (!department || !headers || !verifySignature(raw, headers, department.callbackSecret, now() / 1000)) return reply(UNAUTHORIZED, 401);

    if (question.version !== '1') return reply({ error: 'This app answers contract version 1 only.' }, 400);
    // The app plays no menus, so a keypress question ends the call.
    if (question.type === 'call.input') return reply({ action: { action: 'hangup' } });
    if (question.type !== 'call.request') return reply({ error: 'Unknown question.' }, 400);

    const decision = await state.withPresence(now(), (presence) => routeCall(question, department, presence, now()));
    if (!question.test) await state.recordActivity({ at: now(), callId: question.callId, department: department.id, direction: question.direction ?? 'outbound', outcome: decision.outcome, detail: decision.detail });
    return reply(decision.answer);
  };
}
