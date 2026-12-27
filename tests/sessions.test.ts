import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, test } from 'node:test';
import { clearedSessionCookie, readCookie, SESSION_COOKIE, SESSION_SECONDS, sessionCookie, signSession, verifySession } from '../src/sessions';
import { SESSION_SECRET } from './helpers';

const NOW = 1_800_000_000_000;
const OTHER = 'another-session-secret-0123456789-abcdefghi';

const forge = (payload: object, secret = SESSION_SECRET) => {
  const part = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${part}.${createHmac('sha256', secret).update(part).digest().toString('base64url')}`;
};

describe('session values', () => {
  test('a signed session verifies and names the user', () => {
    assert.equal(verifySession(signSession('maya', SESSION_SECRET, NOW), SESSION_SECRET, NOW), 'maya');
  });

  test('the value is safe in a cookie', () => {
    assert.match(signSession('maya', SESSION_SECRET, NOW), /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  test('a session lasts eight hours and then expires', () => {
    const value = signSession('maya', SESSION_SECRET, NOW);
    assert.equal(SESSION_SECONDS, 8 * 3600);
    assert.equal(verifySession(value, SESSION_SECRET, NOW + SESSION_SECONDS * 1000), 'maya');
    assert.equal(verifySession(value, SESSION_SECRET, NOW + SESSION_SECONDS * 1000 + 1000), null);
  });

  test('a wrong secret fails', () => {
    assert.equal(verifySession(signSession('maya', SESSION_SECRET, NOW), OTHER, NOW), null);
  });

  test('a changed payload fails: the user cannot be swapped', () => {
    const [, signature] = signSession('maya', SESSION_SECRET, NOW).split('.');
    const swapped = Buffer.from(JSON.stringify({ u: 'sam', exp: Math.floor(NOW / 1000) + 99999 })).toString('base64url');
    assert.equal(verifySession(`${swapped}.${signature}`, SESSION_SECRET, NOW), null);
  });

  test('a changed signature fails', () => {
    const [payload, signature] = signSession('maya', SESSION_SECRET, NOW).split('.') as [string, string];
    const flipped = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
    assert.equal(verifySession(`${payload}.${flipped}`, SESSION_SECRET, NOW), null);
    assert.equal(verifySession(`${payload}.${signature.slice(0, -2)}`, SESSION_SECRET, NOW), null);
    assert.equal(verifySession(`${payload}.`, SESSION_SECRET, NOW), null);
  });

  test('malformed values fail', () => {
    for (const value of [undefined, '', '.', 'abc', 'a.b.c', '.abc', 'abc.', '..', 'a b.c d', signSession('maya', SESSION_SECRET, NOW) + '.x']) assert.equal(verifySession(value, SESSION_SECRET, NOW), null, JSON.stringify(value));
  });

  test('a correctly signed payload of the wrong shape fails', () => {
    for (const payload of [{}, { u: 'maya' }, { exp: NOW }, { u: 5, exp: NOW }, { u: 'maya', exp: 'soon' }, { u: null, exp: NOW / 1000 + 100 }]) assert.equal(verifySession(forge(payload), SESSION_SECRET, NOW), null, JSON.stringify(payload));
    const notJson = Buffer.from('not json').toString('base64url');
    const signature = createHmac('sha256', SESSION_SECRET).update(notJson).digest().toString('base64url');
    assert.equal(verifySession(`${notJson}.${signature}`, SESSION_SECRET, NOW), null);
  });

  test('a correctly signed and fresh payload is accepted', () => {
    assert.equal(verifySession(forge({ u: 'maya', exp: NOW / 1000 + 5 }), SESSION_SECRET, NOW), 'maya');
    assert.equal(verifySession(forge({ u: 'maya', exp: NOW / 1000 - 1 }), SESSION_SECRET, NOW), null);
  });
});

describe('cookies', () => {
  test('the session cookie is HttpOnly, SameSite=Lax, scoped to the site and lasts as long as the session', () => {
    const cookie = sessionCookie('value', false);
    assert.equal(cookie, `${SESSION_COOKIE}=value; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
  });

  test('Secure is added only when asked for', () => {
    assert.doesNotMatch(sessionCookie('v', false), /Secure/);
    assert.match(sessionCookie('v', true), /; Secure$/);
    assert.match(clearedSessionCookie(true), /; Secure$/);
    assert.doesNotMatch(clearedSessionCookie(false), /Secure/);
  });

  test('the cleared cookie is empty and expires at once', () => {
    const cleared = clearedSessionCookie(false);
    assert.match(cleared, new RegExp(`^${SESSION_COOKIE}=;`));
    assert.match(cleared, /Max-Age=0/);
    assert.match(cleared, /HttpOnly/);
  });

  test('readCookie finds a cookie among others, with spaces', () => {
    const header = `a=1; ${SESSION_COOKIE}=abc.def ; b=2`;
    assert.equal(readCookie(header, SESSION_COOKIE), 'abc.def');
    assert.equal(readCookie(header, 'a'), '1');
    assert.equal(readCookie(header, 'b'), '2');
  });

  test('readCookie does not match a longer name or a value', () => {
    assert.equal(readCookie(`x${SESSION_COOKIE}=1`, SESSION_COOKIE), undefined);
    assert.equal(readCookie(`other=${SESSION_COOKIE}=1`, SESSION_COOKIE), undefined);
    assert.equal(readCookie(`${SESSION_COOKIE}x=1`, SESSION_COOKIE), undefined);
  });

  test('readCookie handles a missing header, an empty one and no name', () => {
    assert.equal(readCookie(null, 'a'), undefined);
    assert.equal(readCookie('', 'a'), undefined);
    assert.equal(readCookie('=1; ;;', 'a'), undefined);
  });

  test('readCookie decodes percent encoding and keeps an equals sign inside a value', () => {
    assert.equal(readCookie('a=x%20y', 'a'), 'x y');
    assert.equal(readCookie('a=b=c', 'a'), 'b=c');
  });

  test('readCookie takes the first of two cookies with one name', () => {
    assert.equal(readCookie('a=1; a=2', 'a'), '1');
  });

  test('readCookie treats a value that is not valid percent encoding as no cookie, and still reads the others', () => {
    assert.equal(readCookie(`${SESSION_COOKIE}=%E0%A4%A`, SESSION_COOKIE), undefined);
    assert.equal(readCookie(`${SESSION_COOKIE}=%; b=2`, 'b'), '2');
  });
});
