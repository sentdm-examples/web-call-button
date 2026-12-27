import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { PostgresState } from '../src/postgres-state';
import { Presence } from '../src/presence';
import { MemoryState, type State } from '../src/state';
import { ask, createTestApp, question, request, signInAs } from './helpers';

// The state of the app runs the same tests against both stores: the memory of one process, and Postgres. The Postgres half runs when
// TEST_DATABASE_URL is set (CI sets it with a service container) and is skipped with a stated reason otherwise.
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
const TTL = 25;
const ids = (agents: { userId: string }[]) => agents.map((agent) => agent.userId);
const entry = (n: number, department = 'sales') => ({ at: n, callId: `call_${n}`, department, direction: 'outbound' as const, outcome: 'agent' as const, detail: `Rings a-sam. ${n}` });

interface Store {
  name: string;
  skip: string | false;
  open: () => Promise<State>;
}

const stores: Store[] = [
  { name: 'memory', skip: false, open: async () => new MemoryState(new Presence(TTL)) },
  {
    name: 'postgres',
    skip: DATABASE_URL === '' ? 'set TEST_DATABASE_URL to run the Postgres half' : false,
    open: async () => {
      const state = PostgresState.connect(DATABASE_URL, TTL, 3);
      await state.activity();
      const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
      await pool.query('TRUNCATE web_call_presence, web_call_activity, web_call_limits');
      await pool.end();
      return state;
    },
  },
];

for (const store of stores) {
  describe(`the ${store.name} state`, { skip: store.skip }, () => {
    let state: State;
    before(async () => {
      state = await store.open();
    });
    after(async () => {
      await state.close();
    });

    const online = (department: string, now: number) => state.withPresence(now, (presence) => presence.online(department, now));
    const beat = (userId: string, department: string, now: number) => state.withPresence(now, (presence) => presence.heartbeat(userId, department, now));
    const pick = (department: string, now: number) => state.withPresence(now, (presence) => presence.pick(department, now));
    const clear = async () => {
      for (const department of ['sales', 'support']) for (const agent of await online(department, 0)) await state.withPresence(0, (presence) => presence.remove(agent.userId));
    };

    test('an agent is online for the department of the heartbeat and no other', async () => {
      await clear();
      await beat('sam', 'sales', 1000);
      await beat('dana', 'support', 1000);
      assert.deepEqual(ids(await online('sales', 1000)), ['sam']);
      assert.deepEqual(ids(await online('support', 1000)), ['dana']);
      assert.deepEqual(await online('billing', 1000), []);
    });

    test('an agent counts as online for the time to live after the last heartbeat, and not a moment longer', async () => {
      await clear();
      await beat('sam', 'sales', 100_000);
      assert.equal((await online('sales', 125_000)).length, 1);
      assert.equal((await online('sales', 125_001)).length, 0);
    });

    test('a later heartbeat extends the time online, and removing an agent takes the agent offline at once', async () => {
      await clear();
      await beat('sam', 'sales', 200_000);
      await beat('sam', 'sales', 209_000);
      assert.equal((await online('sales', 230_000)).length, 1);
      await state.withPresence(230_000, (presence) => presence.remove('sam'));
      assert.deepEqual(await online('sales', 230_000), []);
      await state.withPresence(230_000, (presence) => presence.remove('nobody'));
    });

    test('an agent who moves to another department leaves the first', async () => {
      await clear();
      await beat('sam', 'sales', 300_000);
      await beat('sam', 'support', 300_001);
      assert.deepEqual(await online('sales', 300_001), []);
      assert.deepEqual(ids(await online('support', 300_001)), ['sam']);
    });

    test('pick is null with nobody online and takes the agent who waited longest', async () => {
      await clear();
      assert.equal(await pick('sales', 400_000), null);
      for (const id of ['sam', 'ada', 'lee']) await beat(id, 'sales', 400_000);
      const order = [];
      for (const t of [401_000, 402_000, 403_000, 404_000, 405_000, 406_000]) order.push((await pick('sales', t))?.userId);
      assert.deepEqual(order, ['ada', 'lee', 'sam', 'ada', 'lee', 'sam']);
    });

    test('a heartbeat of the agent just rung does not reset the queue, and a new agent goes first', async () => {
      await clear();
      await beat('sam', 'sales', 500_000);
      await beat('ada', 'sales', 500_000);
      assert.equal((await pick('sales', 501_000))?.userId, 'ada');
      await beat('ada', 'sales', 502_000);
      assert.equal((await pick('sales', 503_000))?.userId, 'sam');
      await beat('new', 'sales', 504_000);
      assert.equal((await pick('sales', 505_000))?.userId, 'new');
    });

    test('an agent who went offline and came back starts the queue again', async () => {
      await clear();
      await beat('sam', 'sales', 600_000);
      await pick('sales', 601_000);
      assert.equal((await online('sales', 640_000)).length, 0);
      await beat('sam', 'sales', 640_000);
      assert.equal((await online('sales', 640_000))[0]?.lastRung, 0);
    });

    test('agents who were never rung are taken in the order they came online, not by id, and a later heartbeat does not change that', async () => {
      await clear();
      await beat('sam', 'sales', 800_000);
      await beat('ada', 'sales', 800_005);
      await beat('sam', 'sales', 810_000);
      await beat('ada', 'sales', 810_000);
      assert.deepEqual(ids(await online('sales', 810_000)), ['sam', 'ada']);
      assert.equal((await pick('sales', 811_000))?.userId, 'sam');
      assert.equal((await pick('sales', 812_000))?.userId, 'ada');
    });

    test('two picks at the same time never choose the same agent', async () => {
      await clear();
      await beat('sam', 'sales', 700_000);
      await beat('ada', 'sales', 700_000);
      const picked = await Promise.all([pick('sales', 701_000), pick('sales', 701_000)]);
      assert.deepEqual(ids(picked.filter((agent) => agent !== null)).sort(), ['ada', 'sam']);
    });

    test('the activity list is newest first, holds the last 50, and one department sees its own entries only', async () => {
      assert.deepEqual(await state.activity(), []);
      for (let n = 1; n <= 55; n++) await state.recordActivity(entry(n, n % 2 === 0 ? 'sales' : 'support'));
      const all = await state.activity();
      assert.equal(all.length, 50);
      assert.equal(all[0]?.callId, 'call_55');
      assert.equal(all.at(-1)?.callId, 'call_6');
      const sales = await state.activity('sales');
      assert.ok(sales.length > 0 && sales.every((e) => e.department === 'sales'));
      assert.deepEqual(sales[0], { ...entry(54), department: 'sales' });
      assert.deepEqual(await state.activity('billing'), []);
    });

    test('a call id asked about twice keeps one entry, the newest decision, at the top', async () => {
      const asked = (callId: string, at: number) => ({ ...entry(at), callId });
      await state.recordActivity(asked('call_twice', 1_000));
      await state.recordActivity(asked('call_once', 1_001));
      await state.recordActivity({ ...asked('call_twice', 1_002), outcome: 'fallback', detail: 'The fallback phone rings.' });
      const list = await state.activity();
      assert.deepEqual(
        list.slice(0, 2).map((e) => e.callId),
        ['call_twice', 'call_once'],
      );
      assert.equal(list.filter((e) => e.callId === 'call_twice').length, 1);
      assert.equal(list[0]?.outcome, 'fallback');
      assert.equal(list[0]?.at, 1_002);
    });

    test('an attempt is allowed up to the limit in a window, per key and per bucket, and the window starts again', async () => {
      const first = [];
      for (let i = 0; i < 5; i++) first.push(await state.allow('b1', 'k', 3, 1000, 10_000 + i));
      assert.deepEqual(first, [true, true, true, false, false]);
      assert.equal(await state.allow('b1', 'other', 3, 1000, 10_010), true, 'another key has its own count');
      assert.equal(await state.allow('b2', 'k', 3, 1000, 10_010), true, 'another bucket has its own count');
      assert.equal(await state.allow('b1', 'k', 3, 1000, 10_999), false);
      assert.equal(await state.allow('b1', 'k', 3, 1000, 11_000), true, 'a new window');
      assert.equal(await state.allow('b1', 'k', 3, 1000, 11_001), true);
    });

    test('a request made on one instance is seen by the next request on another instance', async () => {
      await clear();
      const a = createTestApp({ state });
      const b = createTestApp({ state });
      const sam = await signInAs(a, 'sam');
      const heartbeat = await a.app.heartbeat(request('/api/presence', { method: 'POST', cookie: sam, body: {} }));
      assert.deepEqual(await heartbeat.json(), { online: true });
      const maya = await signInAs(b, 'maya');
      const departments = (await (await b.app.departments(request('/api/departments', { cookie: maya }))).json()) as { departments: { id: string; online: number }[] };
      assert.equal(departments.departments.find((d) => d.id === 'sales')?.online, 1);
      const route = await b.app.route(request('/api/route', { cookie: maya, body: { department: 'sales' } }));
      assert.deepEqual(await route.json(), { to: 'a-sam', agent: true });
      await b.app.heartbeat(request('/api/presence', { method: 'DELETE', cookie: await signInAs(b, 'sam') }));
      const after = await a.app.route(request('/api/route', { cookie: await signInAs(a, 'maya'), body: { department: 'sales' } }));
      assert.deepEqual(await after.json(), { to: 'team-sales', agent: false });
    });

    test('the callback of one instance rings the agent who is online on another, and logs the decision where both read it', async () => {
      await clear();
      const a = createTestApp({ state });
      const b = createTestApp({ state });
      await a.app.heartbeat(request('/api/presence', { method: 'POST', cookie: await signInAs(a, 'sam'), body: {} }));
      const answer = (await (await ask(b, question({ to: { kind: 'user', identity: 'a-sam' } }))).json()) as { action: { action: string; identity?: string } };
      assert.deepEqual(answer.action, { action: 'connectToUser', identity: 'a-sam', record: false });
      const entries = await state.activity('sales');
      assert.equal(entries[0]?.outcome, 'agent');
      assert.equal((await ask(a, question({ number: '+12125550199' }))).status, 401);
    });

    test('the token limit is counted across instances', async () => {
      const a = createTestApp({ state, env: { TOKEN_RATE_LIMIT: '3' } });
      const b = createTestApp({ state, env: { TOKEN_RATE_LIMIT: '3' } });
      const codes: number[] = [];
      for (const t of [a, b, a, b, a]) {
        const cookie = await signInAs(t, 'omar');
        const response = await t.app.voiceToken(request('/api/voice-token', { cookie, body: { department: 'sales' } }));
        codes.push(response.status);
      }
      assert.deepEqual(codes.slice(0, 3), [200, 200, 200]);
      assert.deepEqual(codes.slice(3), [429, 429]);
    });
  });
}
