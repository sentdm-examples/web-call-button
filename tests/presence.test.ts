import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Presence } from '../src/presence';

const ids = (list: { userId: string }[]) => list.map((a) => a.userId);

describe('Presence', () => {
  test('an agent is online after a heartbeat, in their own department only', () => {
    const presence = new Presence(25);
    presence.heartbeat('sam', 'sales', 0);
    presence.heartbeat('dana', 'support', 0);
    assert.deepEqual(ids(presence.online('sales', 0)), ['sam']);
    assert.deepEqual(ids(presence.online('support', 0)), ['dana']);
    assert.deepEqual(presence.online('billing', 0), []);
  });

  test('an agent without a recent heartbeat is offline, and the edge of the time to live still counts', () => {
    const presence = new Presence(25);
    presence.heartbeat('sam', 'sales', 0);
    assert.equal(presence.online('sales', 25_000).length, 1);
    assert.equal(presence.online('sales', 25_001).length, 0);
  });

  test('a new heartbeat renews the time to live', () => {
    const presence = new Presence(10);
    presence.heartbeat('sam', 'sales', 0);
    presence.heartbeat('sam', 'sales', 9_000);
    assert.equal(presence.online('sales', 18_000).length, 1);
    assert.equal(presence.online('sales', 19_001).length, 0);
  });

  test('an expired agent is dropped and comes back with a fresh queue position', () => {
    const presence = new Presence(10);
    presence.heartbeat('sam', 'sales', 0);
    presence.pick('sales', 1000);
    assert.equal(presence.online('sales', 20_000).length, 0);
    presence.heartbeat('sam', 'sales', 20_000);
    assert.equal(presence.online('sales', 20_000)[0]?.lastRung, 0);
  });

  test('remove takes an agent offline at once', () => {
    const presence = new Presence(25);
    presence.heartbeat('sam', 'sales', 0);
    presence.remove('sam');
    assert.deepEqual(presence.online('sales', 0), []);
    presence.remove('nobody');
  });

  test('an agent who moves department is listed only in the new one', () => {
    const presence = new Presence(25);
    presence.heartbeat('sam', 'sales', 0);
    presence.heartbeat('sam', 'support', 1);
    assert.deepEqual(presence.online('sales', 1), []);
    assert.deepEqual(ids(presence.online('support', 1)), ['sam']);
  });

  test('pick returns null when nobody is online', () => {
    assert.equal(new Presence(25).pick('sales', 0), null);
  });

  test('pick gives the agent who has waited longest, so calls go round', () => {
    const presence = new Presence(100);
    for (const id of ['sam', 'ada', 'lee']) presence.heartbeat(id, 'sales', 0);
    const order = [1000, 2000, 3000, 4000, 5000, 6000].map((t) => presence.pick('sales', t)?.userId);
    assert.deepEqual(order, ['ada', 'lee', 'sam', 'ada', 'lee', 'sam']);
  });

  test('agents who were never rung are taken in the order they came online, and by id only when they came online together', () => {
    const presence = new Presence(100);
    presence.heartbeat('zed', 'sales', 0);
    presence.heartbeat('amy', 'sales', 5);
    presence.heartbeat('bob', 'sales', 5);
    presence.heartbeat('zed', 'sales', 20);
    presence.heartbeat('amy', 'sales', 20);
    assert.deepEqual(ids(presence.online('sales', 20)), ['zed', 'amy', 'bob'], 'later heartbeats do not move anyone');
    assert.equal(presence.pick('sales', 21)?.userId, 'zed');
    assert.equal(presence.pick('sales', 22)?.userId, 'amy');
    assert.equal(presence.pick('sales', 23)?.userId, 'bob');
    assert.equal(presence.pick('sales', 24)?.userId, 'zed');
  });

  test('an agent who left and came back, or moved to another department, counts as online from then on', () => {
    const presence = new Presence(100);
    presence.heartbeat('zed', 'sales', 0);
    presence.heartbeat('amy', 'sales', 1);
    presence.remove('zed');
    presence.heartbeat('zed', 'sales', 2);
    assert.deepEqual(ids(presence.online('sales', 2)), ['amy', 'zed']);
    presence.heartbeat('amy', 'support', 3);
    presence.heartbeat('amy', 'sales', 4);
    assert.deepEqual(ids(presence.online('sales', 4)), ['zed', 'amy']);
  });

  test('agents who were never rung are taken in id order when they came online together', () => {
    const presence = new Presence(100);
    presence.heartbeat('zed', 'sales', 0);
    presence.heartbeat('amy', 'sales', 0);
    assert.deepEqual(ids(presence.online('sales', 0)), ['amy', 'zed']);
  });

  test('a heartbeat keeps the time of the last ring', () => {
    const presence = new Presence(100);
    presence.heartbeat('sam', 'sales', 0);
    presence.heartbeat('ada', 'sales', 0);
    assert.equal(presence.pick('sales', 1000)?.userId, 'ada');
    presence.heartbeat('ada', 'sales', 2000);
    assert.equal(presence.pick('sales', 3000)?.userId, 'sam', 'the heartbeat of the agent just rung does not reset the queue');
    assert.equal(presence.pick('sales', 4000)?.userId, 'ada');
  });

  test('a newly online agent goes before agents who were rung', () => {
    const presence = new Presence(100);
    presence.heartbeat('sam', 'sales', 0);
    presence.pick('sales', 1000);
    presence.heartbeat('new', 'sales', 1500);
    assert.equal(presence.pick('sales', 2000)?.userId, 'new');
  });

  test('the queue is kept per department', () => {
    const presence = new Presence(100);
    presence.heartbeat('sam', 'sales', 0);
    presence.heartbeat('ada', 'sales', 0);
    presence.heartbeat('dana', 'support', 0);
    presence.pick('support', 10);
    assert.equal(presence.pick('sales', 20)?.userId, 'ada');
    assert.equal(presence.pick('sales', 30)?.userId, 'sam');
  });

  test('picking records when the agent was rung', () => {
    const presence = new Presence(100);
    presence.heartbeat('sam', 'sales', 0);
    assert.equal(presence.pick('sales', 1234)?.lastRung, 1234);
    assert.equal(presence.online('sales', 1234)[0]?.lastRung, 1234);
  });

  test('reading the online list does not move the queue', () => {
    const presence = new Presence(100);
    presence.heartbeat('sam', 'sales', 0);
    presence.heartbeat('ada', 'sales', 0);
    for (let i = 0; i < 5; i++) presence.online('sales', i);
    assert.equal(presence.pick('sales', 10)?.userId, 'ada');
  });
});
