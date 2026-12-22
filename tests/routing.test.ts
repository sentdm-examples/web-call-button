import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Department } from '../src/config';
import { Presence } from '../src/presence';
import { FALLBACK_RING_SECONDS, type Question, routeCall } from '../src/routing';
import { BILLING, SALES, SUPPORT, testConfig } from './helpers';

const config = testConfig();
const [sales, support, billing] = config.departments as [Department, Department, Department];

// A customer of sales who dials the agent sam, as the page does after asking POST /api/route.
const outbound = (over: Partial<Question> = {}): Question => ({
  type: 'call.request',
  version: '1',
  callId: 'call_1',
  number: SALES.number,
  direction: 'outbound',
  from: { kind: 'user', identity: 'c-maya-sales' },
  to: { kind: 'user', identity: 'a-sam' },
  test: false,
  ...over,
});

const toTeam = (department = 'sales', over: Partial<Question> = {}): Question => outbound({ to: { kind: 'user', identity: `team-${department}` }, ...over });

const inbound = (over: Partial<Question> = {}): Question => ({ ...outbound(), direction: 'inbound', from: { kind: 'number', number: '+12125550150' }, to: { kind: 'number', number: SALES.number }, ...over });

const presenceWith = (...agents: [string, string][]) => {
  const presence = new Presence(25);
  for (const [id, department] of agents) presence.heartbeat(id, department, 0);
  return presence;
};

const rejected = (decision: ReturnType<typeof routeCall>, reason: string) => {
  assert.equal(decision.outcome, 'rejected');
  assert.deepEqual(decision.answer, { action: { action: 'reject', reason } });
};

const identityOf = (decision: ReturnType<typeof routeCall>) => (decision.answer.action as { identity: string }).identity;
const fallbackAnswer = (department: { fallbackPhone: string | null; number: string }) => ({ action: { action: 'connectToNumber', number: department.fallbackPhone, callerId: department.number, dialTimeoutSeconds: FALLBACK_RING_SECONDS, record: false } });

describe('who may place a call', () => {
  test('a customer of this department dialing an agent who is online is routed to that agent', () => {
    const decision = routeCall(outbound(), sales, presenceWith(['sam', 'sales']), 1);
    assert.equal(decision.outcome, 'agent');
    assert.equal(decision.department, 'sales');
  });

  test('a customer of this department dialing the team address is routed too, to the fallback', () => {
    assert.equal(routeCall(toTeam(), sales, presenceWith(), 1).outcome, 'fallback');
  });

  test('a customer bound to another department is declined', () => {
    for (const to of ['a-sam', 'team-sales']) {
      rejected(routeCall(outbound({ from: { kind: 'user', identity: 'c-maya-support' }, to: { kind: 'user', identity: to } }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
    }
  });

  test('a team address of another department is declined', () => {
    rejected(routeCall(toTeam('support'), sales, presenceWith(['sam', 'sales']), 1), 'declined');
  });

  test('an agent identity placing a call is declined', () => {
    for (const to of ['a-sam', 'team-sales']) {
      rejected(routeCall(outbound({ from: { kind: 'user', identity: 'a-sam' }, to: { kind: 'user', identity: to } }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
    }
  });

  test('a call to a phone number is declined, whatever the number', () => {
    for (const number of ['+12125550111', '+12125550199', SALES.number]) rejected(routeCall(outbound({ to: { kind: 'number', number } }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
  });

  test('a call to another customer, to a room, or to a malformed identity is declined', () => {
    for (const to of [{ kind: 'user', identity: 'c-omar-sales' }, { kind: 'conference', name: 'team-sales' }, { kind: 'conference', name: 'a-sam' }, { kind: 'user', identity: 'team-sales-extra' }, { kind: 'user', identity: 'a-sam-extra' }, { kind: 'user', identity: 'somebody' }, { kind: 'user', identity: 5 }, { kind: 'user' }]) {
      rejected(routeCall(outbound({ to }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
    }
  });

  test('a caller that is a number or a room instead of a user is declined', () => {
    for (const from of [{ kind: 'number', number: '+12125550150' }, { kind: 'conference', name: 'c-maya-sales' }, { kind: 'user' }, { kind: 'user', identity: 5 }, {}]) {
      rejected(routeCall(outbound({ from }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
    }
  });

  test('a call with no from or no to is declined', () => {
    rejected(routeCall(outbound({ from: undefined }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
    rejected(routeCall(outbound({ to: undefined }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
  });

  test('an identity with hostile content is declined', () => {
    for (const identity of ['c-maya-sales\n', 'c-maya-sales; x', 'c-MAYA-sales', '', 'c-maya-sales-', 'C-maya-sales']) {
      rejected(routeCall(outbound({ from: { kind: 'user', identity } }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
    }
    for (const identity of ['a-sam\n', 'a-SAM', 'a-', 'a-sam;x', 'team-sales\n']) {
      const decision = routeCall(outbound({ to: { kind: 'user', identity } }), sales, presenceWith(['sam', 'sales']), 1);
      assert.notEqual(decision.outcome, 'agent', JSON.stringify(identity));
    }
  });

  test('an inbound call from a phone number is routed', () => {
    assert.equal(routeCall(inbound(), sales, presenceWith(['sam', 'sales']), 1).outcome, 'agent');
  });

  test('an inbound call from a user is declined', () => {
    rejected(routeCall(inbound({ from: { kind: 'user', identity: 'c-maya-sales' } }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
  });

  test('a call without a direction is declined', () => {
    rejected(routeCall(outbound({ direction: null }), sales, presenceWith(['sam', 'sales']), 1), 'declined');
  });

  test('the declined detail says why in a sentence', () => {
    const presence = presenceWith();
    assert.equal(routeCall(outbound({ to: { kind: 'number', number: '+12125550111' } }), sales, presence, 1).detail, 'The button only calls its own department.');
    assert.equal(routeCall(toTeam('support'), sales, presence, 1).detail, 'The button only calls its own department.');
    assert.equal(routeCall(outbound({ direction: null }), sales, presence, 1).detail, 'The call has no direction.');
    assert.equal(routeCall(outbound({ from: { kind: 'user', identity: 'a-sam' } }), sales, presence, 1).detail, 'The caller is not a customer of this department.');
    assert.equal(routeCall(inbound({ from: { kind: 'user', identity: 'x' } }), sales, presence, 1).detail, 'An inbound call has to come from a phone number.');
  });
});

describe('an outbound call to an agent', () => {
  test('rings exactly the identity that was dialed when that agent is online', () => {
    const decision = routeCall(outbound(), sales, presenceWith(['sam', 'sales'], ['ada', 'sales']), 1);
    assert.equal(decision.outcome, 'agent');
    assert.deepEqual(decision.answer, { action: { action: 'connectToUser', identity: 'a-sam', record: false } });
    assert.equal(decision.detail, 'Rings a-sam.');
  });

  test('rings the agent that was dialed even when another agent has waited longer', () => {
    const presence = presenceWith(['sam', 'sales'], ['ada', 'sales']);
    presence.pick('sales', 1000);
    assert.equal(identityOf(routeCall(outbound({ to: { kind: 'user', identity: 'a-ada' } }), sales, presence, 2000)), 'a-ada');
    assert.equal(identityOf(routeCall(outbound({ to: { kind: 'user', identity: 'a-sam' } }), sales, presence, 2000)), 'a-sam');
  });

  test('does not move the queue: the choice was made by the route endpoint', () => {
    const presence = presenceWith(['sam', 'sales'], ['ada', 'sales']);
    for (let i = 0; i < 4; i++) routeCall(outbound(), sales, presence, 10 + i);
    assert.equal(presence.online('sales', 20).every((a) => a.lastRung === 0), true);
    assert.equal(presence.pick('sales', 30)?.userId, 'ada');
  });

  test('an agent who is no longer online gets the fallback phone, shown as the department number', () => {
    const decision = routeCall(outbound(), sales, presenceWith(), 1);
    assert.equal(decision.outcome, 'fallback');
    assert.deepEqual(decision.answer, fallbackAnswer(SALES));
    assert.equal(decision.detail, 'The agent that was asked for is no longer online. The fallback phone rings.');
  });

  test('an agent whose heartbeat has expired is no longer online', () => {
    assert.equal(routeCall(outbound(), sales, presenceWith(['sam', 'sales']), 30_000).outcome, 'fallback');
  });

  test('an agent who is online in another department cannot be rung from this one', () => {
    const decision = routeCall(outbound(), sales, presenceWith(['sam', 'support']), 1);
    assert.equal(decision.outcome, 'fallback');
    assert.notEqual(decision.answer.action.action, 'connectToUser');
  });

  test('an identity nobody has gets the fallback phone and never a connectToUser', () => {
    const decision = routeCall(outbound({ to: { kind: 'user', identity: 'a-zzz' } }), sales, presenceWith(['sam', 'sales']), 1);
    assert.equal(decision.outcome, 'fallback');
    assert.equal(decision.answer.action.action, 'connectToNumber');
  });

  test('with no fallback phone the answer is busy', () => {
    const decision = routeCall(outbound({ number: BILLING.number, from: { kind: 'user', identity: 'c-maya-billing' }, to: { kind: 'user', identity: 'a-theo' } }), billing, presenceWith(), 1);
    rejected(decision, 'busy');
    assert.equal(decision.detail, 'The agent that was asked for is no longer online. The department has no fallback phone.');
  });

  test('an agent online at the department with no fallback is rung', () => {
    const decision = routeCall(outbound({ from: { kind: 'user', identity: 'c-maya-billing' }, to: { kind: 'user', identity: 'a-theo' } }), billing, presenceWith(['theo', 'billing']), 1);
    assert.equal(decision.outcome, 'agent');
    assert.equal(identityOf(decision), 'a-theo');
  });

  test('each department decides on its own agents and its own fallback', () => {
    const presence = presenceWith(['dana', 'support'], ['theo', 'billing']);
    assert.equal(routeCall(outbound(), sales, presence, 1).outcome, 'fallback');
    const decision = routeCall(outbound({ number: SUPPORT.number, from: { kind: 'user', identity: 'c-maya-support' }, to: { kind: 'user', identity: 'a-dana' } }), support, presence, 1);
    assert.equal(identityOf(decision), 'a-dana');
  });

  test('a test question about an agent who is online names that agent', () => {
    const presence = presenceWith(['sam', 'sales'], ['ada', 'sales']);
    assert.equal(identityOf(routeCall(outbound({ test: true }), sales, presence, 10)), 'a-sam');
    assert.equal(presence.online('sales', 11).every((a) => a.lastRung === 0), true);
  });

  test('a decision with an agent never carries a phone number', () => {
    const decision = routeCall(outbound(), sales, presenceWith(['sam', 'sales']), 1);
    assert.doesNotMatch(JSON.stringify(decision), /\+\d{8,}/);
  });
});

describe('an outbound call to the team address', () => {
  test('never rings an agent, even when agents are online: the page asks for one by dialing it', () => {
    const presence = presenceWith(['sam', 'sales'], ['ada', 'sales']);
    const decision = routeCall(toTeam(), sales, presence, 1);
    assert.equal(decision.outcome, 'fallback');
    assert.deepEqual(decision.answer, fallbackAnswer(SALES));
    assert.equal(decision.detail, 'No agent was chosen for this call. The fallback phone rings.');
  });

  test('is busy when the department has no fallback phone', () => {
    const decision = routeCall(toTeam('billing', { number: BILLING.number, from: { kind: 'user', identity: 'c-maya-billing' } }), billing, presenceWith(['theo', 'billing']), 1);
    rejected(decision, 'busy');
    assert.equal(decision.detail, 'No agent was chosen for this call. The department has no fallback phone.');
  });

  test('does not move the queue', () => {
    const presence = presenceWith(['sam', 'sales'], ['ada', 'sales']);
    routeCall(toTeam(), sales, presence, 10);
    assert.equal(presence.pick('sales', 11)?.userId, 'ada');
  });

  test('a test question about the team address gives the same answer', () => {
    assert.equal(routeCall(toTeam('sales', { test: true }), sales, presenceWith(['sam', 'sales']), 1).outcome, 'fallback');
  });
});

describe('where an accepted call goes', () => {
  test('a rejected call does not move the queue', () => {
    const presence = presenceWith(['sam', 'sales'], ['ada', 'sales']);
    routeCall(outbound({ direction: null }), sales, presence, 10);
    routeCall(outbound({ to: { kind: 'number', number: '+12125550111' } }), sales, presence, 11);
    assert.equal(presence.pick('sales', 12)?.userId, 'ada');
  });

  test('a property: for an outbound call a connectToUser answer always names exactly the dialed identity', () => {
    const dialed = ['a-sam', 'a-ada', 'a-theo', 'a-dana', 'a-zzz', 'a-', 'a-SAM', 'a-sam-x', 'team-sales', 'team-support', 'team-billing', 'team-', 'c-maya-sales', 'c-omar-sales', 'somebody', '', 'a-sam\n', 'team-sales\n'];
    const targets = [...dialed.map((identity) => ({ kind: 'user', identity })), { kind: 'number', number: '+12125550111' }, { kind: 'conference', name: 'a-sam' }, {}, undefined];
    const callers = ['c-maya-sales', 'c-maya-support', 'c-maya-billing', 'a-sam', 'x', ''];
    const presences: Presence[] = [presenceWith(), presenceWith(['sam', 'sales']), presenceWith(['sam', 'sales'], ['ada', 'sales']), presenceWith(['sam', 'support'], ['dana', 'support'], ['theo', 'billing']), presenceWith(['zzz', 'sales'], ['ada', 'sales'], ['sam', 'sales'])];
    let rings = 0;
    for (const department of [sales, support, billing]) {
      for (const to of targets) {
        for (const identity of callers) {
          for (const presence of presences) {
            for (const test of [false, true]) {
              const decision = routeCall(outbound({ number: department.number, from: { kind: 'user', identity }, to: to as Question['to'], test }), department, presence, 1);
              if (decision.answer.action.action !== 'connectToUser') continue;
              rings++;
              assert.equal(decision.answer.action.identity, (to as { identity: string }).identity, `${department.id} ${identity} -> ${JSON.stringify(to)}`);
              assert.equal(decision.answer.action.identity.startsWith('a-'), true);
            }
          }
        }
      }
    }
    assert.ok(rings > 10, 'the property was exercised');
  });
});

describe('an inbound call', () => {
  test('rings the agent who has waited longest, and calls go round', () => {
    const presence = presenceWith(['sam', 'sales'], ['ada', 'sales']);
    const who = [10, 20, 30].map((t) => identityOf(routeCall(inbound(), sales, presence, t)));
    assert.deepEqual(who, ['a-ada', 'a-sam', 'a-ada']);
  });

  test('is answered with the fallback phone when nobody is online, or busy with no fallback', () => {
    const none = routeCall(inbound(), sales, presenceWith(), 1);
    assert.equal(none.outcome, 'fallback');
    assert.deepEqual(none.answer, fallbackAnswer(SALES));
    assert.equal(none.detail, 'No agent is online. The fallback phone rings.');
    const busy = routeCall(inbound({ number: BILLING.number }), billing, presenceWith(), 1);
    rejected(busy, 'busy');
    assert.equal(busy.detail, 'No agent is online. The department has no fallback phone.');
  });

  test('an agent who is online beats the fallback phone', () => {
    const decision = routeCall(inbound(), sales, presenceWith(['sam', 'sales']), 1);
    assert.deepEqual(decision.answer, { action: { action: 'connectToUser', identity: 'a-sam', record: false } });
    assert.equal(decision.detail, 'Rings a-sam.');
  });

  test('only agents of the department are rung, and an expired heartbeat does not count', () => {
    const presence = presenceWith(['dana', 'support'], ['theo', 'billing']);
    assert.equal(routeCall(inbound(), sales, presence, 1).outcome, 'fallback');
    assert.equal(identityOf(routeCall(inbound({ number: SUPPORT.number }), support, presence, 1)), 'a-dana');
    assert.equal(routeCall(inbound(), sales, presenceWith(['sam', 'sales']), 30_000).outcome, 'fallback');
  });

  test('a test question names the agent but does not move the queue', () => {
    const presence = presenceWith(['sam', 'sales'], ['ada', 'sales']);
    const first = routeCall(inbound({ test: true }), sales, presence, 10);
    const second = routeCall(inbound({ test: true }), sales, presence, 11);
    assert.equal(first.outcome, 'agent');
    assert.deepEqual(first.answer, second.answer);
    assert.equal(identityOf(first), 'a-ada', 'the agent who has waited longest, by id when nobody was rung');
    assert.equal(identityOf(routeCall(inbound(), sales, presence, 12)), 'a-ada', 'the test questions did not move the queue');
  });

  test('a test question with nobody online answers the fallback or busy', () => {
    assert.equal(routeCall(inbound({ test: true }), sales, presenceWith(), 1).outcome, 'fallback');
    rejected(routeCall(inbound({ test: true, number: BILLING.number }), billing, presenceWith(), 1), 'busy');
  });

  test('the department comes from the department given, not from the question text', () => {
    assert.equal(routeCall(inbound({ number: SUPPORT.number }), sales, presenceWith(), 1).department, 'sales');
  });
});
