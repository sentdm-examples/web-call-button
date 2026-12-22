import type { APIRequestContext } from '@playwright/test';
import { DEPARTMENTS, type DepartmentId, within } from '../support/env';
import { expect, test } from '../support/exclusive';
import { mock } from '../support/mock';

// The rules of the callback, tested through the API and not the page: a browser is only the first caller. These tests take a voice token from the app the way
// the page does, register it at the mock of Sent, and place calls straight to the mock's engine, which asks the app's real callback with a signed question.
// The point is that the page cannot be used to dial anything the app did not choose, and neither can a token held by somebody who skips the page.
//
// Sent rings the user the browser dialed, so the app tells the page whom to dial (POST /api/route) and the callback answers connectToUser only for that same
// user. These tests pin the callback side: a team address never gets an agent, an agent identity gets that agent only while the agent is online in the same
// department, and everything else is declined. The mock records an answer that names another user than the dialed one in `redirected`, as Sent rings nobody then.
const NUMBER_OF_NOBODY = '+12125550199';

async function register(request: APIRequestContext, department?: DepartmentId) {
  const answer = await request.post('/api/voice-token', { data: department ? { department } : {} });
  expect(answer.status(), `the voice token for ${department ?? 'the agent'}`).toBe(200);
  const registered = await mock.register(await answer.text());
  expect(registered.status).toBe(200);
  return { instance: registered.instance as string, identity: registered.identity as string, number: registered.number as string };
}

async function callAndWait(instance: string, to: string, ends: string[]) {
  const callId = await mock.place(instance, to);
  await expect.poll(async () => (await mock.state()).calls.find((call) => call.id === callId)?.state, within(10_000)).toMatch(new RegExp(`^(${ends.join('|')})$`));
  const state = await mock.state();
  return { callId, state, call: state.calls.find((call) => call.id === callId), question: state.questions.find((entry) => entry.callId === callId) };
}

test.describe('what a token is bound to', () => {
  test('a customer token registers as the customer of the department it was asked for, bound to that department\'s number', async ({ as }) => {
    const { request } = await as('omar');
    for (const id of ['support', 'billing'] as const) {
      const registered = await register(request, id);
      expect(registered).toMatchObject({ identity: `c-omar-${id}`, number: DEPARTMENTS[id].number });
    }
    expect((await mock.state()).tokens).toBe(2);
  });

  test('an agent token is bound to the agent\'s own department whatever the request asks for', async ({ as }) => {
    const { request } = await as('sam');
    const asked = await request.post('/api/voice-token', { data: { department: 'billing' } });
    expect(asked.status()).toBe(200);
    const registered = await mock.register(await asked.text());
    expect(registered).toMatchObject({ status: 200, identity: 'a-sam', number: DEPARTMENTS.sales.number });
    const plain = await register(request);
    expect(plain).toMatchObject({ identity: 'a-sam', number: DEPARTMENTS.sales.number });
  });

  test('the mock refuses a token that was not minted by the app\'s key', async () => {
    const refused = await mock.register(`${'vt'}_mock_made_up_by_somebody_else`);
    expect(refused).toMatchObject({ status: 401, instance: null });
  });
});

test.describe('the callback answers a call from a token that skips the page', () => {
  test('a customer token calling its own team address is allowed: the fallback phone rings', async ({ as }) => {
    const { request } = await as('omar');
    const { instance } = await register(request, 'sales');
    const { call, question, state } = await callAndWait(instance, 'team-sales', ['connected']);
    expect(question?.status).toBe(200);
    expect(question?.question).toMatchObject({ to: { kind: 'user', identity: 'team-sales' } });
    expect(question?.answer?.action).toMatchObject({ action: 'connectToNumber', number: DEPARTMENTS.sales.fallbackPhone });
    expect(call).toMatchObject({ state: 'connected', dialed: DEPARTMENTS.sales.fallbackPhone });
    expect(state.dialed).toHaveLength(1);
    await mock.hangup(instance, call?.id as string);
  });

  test('a call to a phone number is declined: the question was asked, nothing was dialed, and the call ended as failed', async ({ as }) => {
    const { request } = await as('maya');
    const { instance } = await register(request, 'sales');
    const { call, question, state } = await callAndWait(instance, NUMBER_OF_NOBODY, ['failed', 'busy']);
    expect(question, 'the app was asked').toBeDefined();
    expect(question?.status).toBe(200);
    expect(question?.question).toMatchObject({ type: 'call.request', direction: 'outbound', number: DEPARTMENTS.sales.number, from: { kind: 'user', identity: 'c-maya-sales' }, to: { kind: 'number', number: NUMBER_OF_NOBODY } });
    expect(question?.answer).toEqual({ action: { action: 'reject', reason: 'declined' } });
    expect(state.dialed, 'no number was dialed').toEqual([]);
    expect(call).toMatchObject({ state: 'failed', failureReason: 'rejected', dialed: null });
    expect(call?.price).toBeNull();
  });

  test('a call to the fallback phone of the department by its number is declined too', async ({ as }) => {
    const { request } = await as('omar');
    const { instance } = await register(request, 'sales');
    const { call, question, state } = await callAndWait(instance, DEPARTMENTS.sales.fallbackPhone as string, ['failed', 'busy']);
    expect(question?.answer).toEqual({ action: { action: 'reject', reason: 'declined' } });
    expect(state.dialed).toEqual([]);
    expect(call?.state).toBe('failed');
  });

  test('a call to the team address of another department is declined', async ({ as }) => {
    const { request } = await as('omar');
    const { instance } = await register(request, 'sales');
    const { call, question, state } = await callAndWait(instance, 'team-support', ['failed', 'busy']);
    expect(question?.question).toMatchObject({ number: DEPARTMENTS.sales.number, to: { identity: 'team-support' } });
    expect(question?.answer).toEqual({ action: { action: 'reject', reason: 'declined' } });
    expect(state.dialed).toEqual([]);
    expect(call).toMatchObject({ state: 'failed', failureReason: 'rejected' });
  });

  test('a call to another customer or to a made up address is declined', async ({ as }) => {
    const { request } = await as('maya');
    const { instance } = await register(request, 'support');
    for (const to of ['c-omar-support', 'team-support-extra', 'somebody']) {
      const { call, question } = await callAndWait(instance, to, ['failed', 'busy']);
      expect(question?.answer, to).toEqual({ action: { action: 'reject', reason: 'declined' } });
      expect(call?.state, to).toBe('failed');
    }
    expect((await mock.state()).dialed).toEqual([]);
  });

  test('a call to the team address never rings an agent, even with one online: the answer is the fallback phone', async ({ as }) => {
    const dana = await as('dana');
    expect((await dana.request.post('/api/presence', { data: {} })).status()).toBe(200);
    const { request } = await as('omar');
    const { instance } = await register(request, 'support');
    const { call, question, state } = await callAndWait(instance, 'team-support', ['connected']);
    expect(question?.question).toMatchObject({ to: { kind: 'user', identity: 'team-support' } });
    expect(question?.answer?.action).toMatchObject({ action: 'connectToNumber', number: DEPARTMENTS.support.fallbackPhone });
    expect(call).toMatchObject({ dialed: DEPARTMENTS.support.fallbackPhone });
    expect(state.redirected).toEqual([]);
  });

  test('a call to an agent who is online in the department is answered with connectToUser for that same agent', async ({ as }) => {
    const dana = await as('dana');
    expect((await dana.request.post('/api/presence', { data: {} })).status()).toBe(200);
    const { request } = await as('maya');
    const { instance } = await register(request, 'support');
    // No browser of Dana is registered at the mock, so the call cannot ring her. The answer of the app is what this test is about.
    const { call, question, state } = await callAndWait(instance, 'a-dana', ['failed']);
    expect(question?.question).toMatchObject({ to: { kind: 'user', identity: 'a-dana' } });
    expect(question?.answer).toEqual({ action: { action: 'connectToUser', identity: 'a-dana', record: false } });
    expect(state.redirected, 'the answer names the user that was dialed, so nobody is redirected').toEqual([]);
    expect(state.dialed).toEqual([]);
    expect(call).toMatchObject({ state: 'failed', failureReason: 'agent_unreachable' });
  });

  test('a call to an agent who is not online gets the fallback phone, and so does a call to an agent of another department', async ({ as }) => {
    const sam = await as('sam');
    expect((await sam.request.post('/api/presence', { data: {} })).status()).toBe(200);
    const { request } = await as('maya');
    const { instance } = await register(request, 'support');
    for (const to of ['a-dana', 'a-sam']) {
      const { call, question, state } = await callAndWait(instance, to, ['connected']);
      expect(question?.question, to).toMatchObject({ to: { identity: to } });
      expect(question?.answer?.action, to).toMatchObject({ action: 'connectToNumber', number: DEPARTMENTS.support.fallbackPhone });
      expect(call?.dialed, to).toBe(DEPARTMENTS.support.fallbackPhone);
      expect(state.redirected, to).toEqual([]);
      await mock.hangup(instance, call?.id as string);
    }
  });

  test('a department with no fallback phone turns a call to an agent who is not online away as busy', async ({ as }) => {
    const { request } = await as('omar');
    const { instance } = await register(request, 'billing');
    const { call, question } = await callAndWait(instance, 'a-theo', ['busy']);
    expect(question?.answer).toEqual({ action: { action: 'reject', reason: 'busy' } });
    expect(call).toMatchObject({ state: 'busy', dialed: null });
  });

  test('an agent identity placing a call is declined, to the team address and to a phone number alike', async ({ as }) => {
    const { request } = await as('dana');
    const { instance, identity } = await register(request);
    expect(identity).toBe('a-dana');
    for (const to of ['team-support', NUMBER_OF_NOBODY]) {
      const { call, question } = await callAndWait(instance, to, ['failed', 'busy']);
      expect(question?.question).toMatchObject({ from: { kind: 'user', identity: 'a-dana' } });
      expect(question?.answer, to).toEqual({ action: { action: 'reject', reason: 'declined' } });
      expect(call?.state, to).toBe('failed');
    }
    expect((await mock.state()).dialed).toEqual([]);
  });

  test('every declined call is listed on the desk of its department as turned away', async ({ as }) => {
    const maya = await as('maya');
    const { instance } = await register(maya.request, 'support');
    await callAndWait(instance, NUMBER_OF_NOBODY, ['failed']);
    const dana = await as('dana');
    const { entries } = (await (await dana.request.get('/api/activity')).json()) as { entries: { outcome: string; department: string; detail: string }[] };
    expect(entries[0]).toMatchObject({ outcome: 'rejected', department: 'support', detail: 'The button only calls its own department.' });
    // The other department's desk does not hear of it.
    const sam = await as('sam');
    const sales = (await (await sam.request.get('/api/activity')).json()) as { entries: { department: string }[] };
    expect(sales.entries.every((entry) => entry.department === 'sales')).toBe(true);
  });
});
