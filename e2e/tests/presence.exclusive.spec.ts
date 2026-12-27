import { AppApi } from '../support/api';
import { DEPARTMENTS, within } from '../support/env';
import { expect, test } from '../support/exclusive';
import { mock } from '../support/mock';
import { callButton, callStatus, hangUpButton, openCustomerHome } from '../support/ui';

// How long an agent counts as online. The demo keeps the default of 25 seconds, so these tests take about half a minute each.
const online = async (api: AppApi, department: string) => {
  const answer = await api.get<{ departments: { id: string; online: number }[] }>('/api/departments');
  return answer.body.departments.find((d) => d.id === department)?.online;
};

test.describe('an agent whose heartbeat stops', () => {
  test('leaves the list after the time to live, the next call rings the fallback phone, and a new heartbeat brings the agent back', async ({ as, playwright }) => {
    test.setTimeout(120_000);
    const sam = await AppApi.fromFile(playwright, 'sam');
    const maya = await AppApi.fromFile(playwright, 'maya');
    expect((await sam.post('/api/presence', {})).body).toEqual({ online: true });
    expect(await online(maya, 'sales')).toBe(1);

    // No more heartbeats. The wait ends as soon as the list changes, whatever the speed of the machine.
    await expect.poll(() => online(maya, 'sales'), { timeout: 60_000, intervals: [1_000] }).toBe(0);

    const { page } = await as('maya');
    await openCustomerHome(page);
    await callButton(page, 'sales').click();
    await expect(callStatus(page)).toHaveText(/^Connected to Sales/, within(15_000));
    const state = await mock.state();
    expect(state.questions[0]?.answer).toMatchObject({ action: { action: 'connectToNumber', number: DEPARTMENTS.sales.fallbackPhone } });
    expect(state.dialed).toHaveLength(1);
    await hangUpButton(page).click();

    expect((await sam.post('/api/presence', {})).body).toEqual({ online: true });
    expect(await online(maya, 'sales')).toBe(1);
    await sam.delete('/api/presence');
    await sam.dispose();
    await maya.dispose();
  });
});
