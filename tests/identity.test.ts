import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { agentIdentity, customerIdentity, DEPARTMENT_ID, parseAgent, parseCustomer, parseTeam, teamAddress, USER_ID } from '../src/identity';

// Sent allows letters, digits, `-` and `_` in an identity, up to 200 characters.
const SENT_IDENTITY = /^[A-Za-z0-9_-]{1,200}$/;

describe('building identities', () => {
  test('the three forms', () => {
    assert.equal(customerIdentity('maya', 'sales'), 'c-maya-sales');
    assert.equal(agentIdentity('sam'), 'a-sam');
    assert.equal(teamAddress('support'), 'team-support');
  });

  test('every form is one Sent accepts, at the longest id sizes', () => {
    const user = 'u'.repeat(32);
    const department = 'd'.repeat(16);
    for (const identity of [customerIdentity(user, department), agentIdentity(user), teamAddress(department)]) assert.match(identity, SENT_IDENTITY);
  });

  test('the forms never collide', () => {
    const all = [customerIdentity('team', 'sales'), agentIdentity('team'), teamAddress('sales'), customerIdentity('a', 'b'), agentIdentity('a')];
    assert.equal(new Set(all).size, all.length);
  });
});

describe('parsing', () => {
  test('a customer round trips', () => {
    assert.deepEqual(parseCustomer(customerIdentity('maya', 'sales')), { userId: 'maya', department: 'sales' });
    assert.deepEqual(parseCustomer(customerIdentity('o_m_4', 'billing2')), { userId: 'o_m_4', department: 'billing2' });
  });

  test('an agent round trips', () => {
    assert.deepEqual(parseAgent(agentIdentity('sam')), { userId: 'sam' });
    assert.deepEqual(parseAgent(agentIdentity('a_1')), { userId: 'a_1' });
  });

  test('a team address round trips', () => {
    assert.deepEqual(parseTeam(teamAddress('sales')), { department: 'sales' });
  });

  test('a form does not parse as another form', () => {
    assert.equal(parseCustomer('a-sam'), null);
    assert.equal(parseCustomer('team-sales'), null);
    assert.equal(parseAgent('c-maya-sales'), null);
    assert.equal(parseAgent('team-sales'), null);
    assert.equal(parseTeam('c-maya-sales'), null);
    assert.equal(parseTeam('a-sam'), null);
  });

  test('a user id with a dash cannot smuggle a department', () => {
    assert.equal(parseCustomer('c-maya-x-sales'), null);
    assert.equal(parseAgent('a-sam-sales'), null);
  });

  test('hostile input parses as nothing', () => {
    const hostile = [
      '', ' ', 'c-', 'a-', 'team-', 'c--sales', 'c-maya-', 'C-maya-sales', 'c-Maya-sales', 'c-maya-Sales', 'c-maya-1sales', 'c-maya-sales ', ' c-maya-sales',
      'c-maya-sales\n', 'c-maya-sales\nc-omar-sales', 'c-maya-sales; drop', '../c-maya-sales', 'c-ma\u0000ya-sales', 'c-m\u00e4ya-sales', 'c-maya-sal\u00e9s',
      `c-${'u'.repeat(33)}-sales`, `c-maya-${'d'.repeat(17)}`, `a-${'u'.repeat(33)}`, `team-${'d'.repeat(17)}`, 'team-sales-eu', 'team-Sales', 'team-sales\n', 'team-1', 'team-',
      'c-maya-sales%0a', '<script>', "' or 1=1 --", '+12125550110', 'team_sales',
    ];
    for (const value of hostile) {
      assert.equal(parseCustomer(value), null, JSON.stringify(value));
      if (!/^a-[a-z0-9_]{1,32}$/.test(value)) assert.equal(parseAgent(value), null, JSON.stringify(value));
      assert.equal(parseTeam(value), null, JSON.stringify(value));
    }
  });

  test('the newline at the end is not swallowed by the end anchor', () => {
    assert.equal(parseAgent('a-sam\n'), null);
    assert.equal(parseTeam('team-sales\n'), null);
    assert.equal(parseCustomer('c-maya-sales\n'), null);
  });
});

describe('the id patterns', () => {
  test('USER_ID', () => {
    for (const ok of ['maya', 'a', 'a_b', '0', 'x'.repeat(32)]) assert.match(ok, USER_ID);
    for (const bad of ['', 'A', 'a-b', 'a b', 'x'.repeat(33), 'a.b']) assert.doesNotMatch(bad, USER_ID);
  });

  test('DEPARTMENT_ID', () => {
    for (const ok of ['sales', 'a', 'a1', 'x'.repeat(16)]) assert.match(ok, DEPARTMENT_ID);
    for (const bad of ['', '1a', 'A', 'a_b', 'a-b', 'x'.repeat(17)]) assert.doesNotMatch(bad, DEPARTMENT_ID);
  });
});
