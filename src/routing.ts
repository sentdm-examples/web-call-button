import type { Department } from './config';
import { agentIdentity, parseAgent, parseCustomer, parseTeam } from './identity';
import type { Presence } from './presence';

// The question Sent posts to the callback, reduced to what the routing reads. Questions use camelCase.
export type Address = { kind?: unknown; identity?: unknown; number?: unknown; name?: unknown };

export interface Question {
  type: string;
  version: string;
  callId: string;
  number: string;
  direction: 'inbound' | 'outbound' | null;
  from: Address | undefined;
  to: Address | undefined;
  test: boolean;
}

export type Answer = { action: Record<string, unknown> };

export type Outcome = 'agent' | 'fallback' | 'rejected';

export interface Decision {
  outcome: Outcome;
  department: string | null;
  // Why a call was turned away, or which agent was rung.
  detail: string;
  answer: Answer;
}

const reject = (department: string | null, reason: 'busy' | 'declined', detail: string): Decision => ({ outcome: 'rejected', department, detail, answer: { action: { action: 'reject', reason } } });

export const FALLBACK_RING_SECONDS = 25;

// Decides where a call goes. It reads memory only: Sent waits 2.5 seconds per attempt, so nothing here makes a network request.
//
// An outbound call is a customer's browser. It must come from a customer identity of this department. It must ask for this department's
// team address, or for one agent identity (see `routeAgent`). A call to a phone number, to another user or to a room is declined, so
// the button cannot be used to dial anything the app did not choose.
//
// Why the page dials the agent and not only the team: Sent rings the user the browser dialed. A live run on 2026-12-22 and a probe with
// a throwaway callback showed that answering `connectToUser` for a different user than the one dialed rings nobody: the call ends as
// no answer after 10 seconds. So the page asks the app which agent is up (POST /api/route) and dials that agent. The team address stays
// for the case where nobody is up: the callback answers with the fallback phone, or busy.
//
// An inbound call is somebody dialing the department's number. There is no user the caller dialed, so the callback chooses: the agent
// who has waited longest, else the fallback phone, else busy.
export function routeCall(question: Question, department: Department, presence: Presence, now: number): Decision {
  if (question.direction === 'outbound') {
    const from = question.from;
    const caller = from?.kind === 'user' && typeof from.identity === 'string' ? parseCustomer(from.identity) : null;
    if (!caller || caller.department !== department.id) return reject(department.id, 'declined', 'The caller is not a customer of this department.');
    const to = question.to;
    const dialed = to?.kind === 'user' && typeof to.identity === 'string' ? to.identity : '';
    const team = parseTeam(dialed);
    const agent = parseAgent(dialed);
    if (agent) {
      const online = presence.online(department.id, now).find((a) => a.userId === agent.userId);
      if (online) {
        return { outcome: 'agent', department: department.id, detail: `Rings ${agentIdentity(agent.userId)}.`, answer: { action: { action: 'connectToUser', identity: agentIdentity(agent.userId), record: false } } };
      }
      return withoutAgent(department, 'The agent that was asked for is no longer online.');
    }
    if (!team || team.department !== department.id) return reject(department.id, 'declined', 'The button only calls its own department.');
    return withoutAgent(department, 'No agent was chosen for this call.');
  }
  if (question.direction !== 'inbound') return reject(department.id, 'declined', 'The call has no direction.');
  if (question.from?.kind !== 'number') return reject(department.id, 'declined', 'An inbound call has to come from a phone number.');

  // A test question is decided without ringing anybody, so it does not move the queue.
  const next = question.test ? presence.online(department.id, now)[0] : presence.pick(department.id, now);
  if (next) {
    return { outcome: 'agent', department: department.id, detail: `Rings ${agentIdentity(next.userId)}.`, answer: { action: { action: 'connectToUser', identity: agentIdentity(next.userId), record: false } } };
  }
  return withoutAgent(department, 'No agent is online.');
}

function withoutAgent(department: Department, why: string): Decision {
  if (department.fallbackPhone) {
    return {
      outcome: 'fallback',
      department: department.id,
      detail: `${why} The fallback phone rings.`,
      answer: { action: { action: 'connectToNumber', number: department.fallbackPhone, callerId: department.number, dialTimeoutSeconds: FALLBACK_RING_SECONDS, record: false } },
    };
  }
  return reject(department.id, 'busy', `${why} The department has no fallback phone.`);
}
