import { MOCK_URL } from './env';

// The control surface of the mock of Sent (scripts/mock-sent.ts): what it saw, and the simulated phones. Nothing here talks to the real Sent.
export type PhoneBehavior = 'answer' | 'busy' | 'noanswer';

export interface MockQuestion {
  at: number;
  callId: string;
  status: number;
  question: { type: string; number: string; direction: 'inbound' | 'outbound'; from: { kind: string; identity?: string; number?: string }; to: { kind: string; identity?: string; number?: string } };
  answer: { action: { action: string; reason?: string; number?: string; callerId?: string; identity?: string } } | null;
}

export interface MockCall {
  id: string;
  number: string;
  state: string;
  failureReason: string | null;
  dialed: string | null;
  durationSeconds: number | null;
  price: number | null;
}

export interface MockState {
  tokens: number;
  instances: { identity: string; number: string; online: boolean }[];
  questions: MockQuestion[];
  dialed: { at: number; callId: string; number: string; callerId: string | null; behavior: PhoneBehavior }[];
  redirected: { at: number; callId: string; dialed: string; answered: string }[];
  calls: MockCall[];
}

async function send<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${MOCK_URL}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return (await response.json()) as T;
}

export const mock = {
  state: () => send<MockState>('/mock/state'),
  // Clears the calls, the questions, the numbers dialed, the token count and the phone behaviors. The registered instances stay.
  reset: () => send('/mock/reset', {}),
  phone: (number: string, behavior: PhoneBehavior) => send('/mock/phones', { number, behavior }),
  // How long registering a browser takes at the mock, in milliseconds. A real registration took 36 seconds in an automated Chrome window. Reset to 0 by reset().
  registerLatency: (registerMs: number) => send('/mock/latency', { registerMs }),

  // The calling network, as the browser SDK uses it. The API tests register a token and place a call without a browser.
  async register(token: string): Promise<{ status: number; instance: string | null; identity: string | null; number: string | null }> {
    const response = await fetch(`${MOCK_URL}/engine/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    const body = (await response.json()) as { instance?: string; identity?: string; number?: string };
    return { status: response.status, instance: body.instance ?? null, identity: body.identity ?? null, number: body.number ?? null };
  },
  async place(instance: string, to: string): Promise<string> {
    const body = await send<{ callId?: string }>('/engine/calls', { instance, to });
    if (!body.callId) throw new Error('The mock did not place the call.');
    return body.callId;
  },
  hangup: (instance: string, callId: string) => send(`/engine/calls/${callId}/hangup`, { instance }),
  unregister: (instance: string) => send('/engine/unregister', { instance }),
};
