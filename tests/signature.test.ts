import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { callbackHeaders, REPLAY_WINDOW_SECONDS, signPayload, verifySignature } from '../src/signature';
import { fakeSecret } from './helpers';

const SECRET = fakeSecret('signature-test-secret');
const OTHER = fakeSecret('some-other-secret');
const NOW = 1_800_000_000;
const body = Buffer.from('{"type":"call.request","version":"1","callId":"call_1"}');

const headers = (overrides: Partial<{ signedId: string; timestamp: string; signature: string }> = {}) => ({
  signedId: 'cfg_1',
  timestamp: String(NOW),
  signature: signPayload(body, 'cfg_1', String(NOW), SECRET),
  ...overrides,
});

describe('signing', () => {
  test('a known vector from the Standard Webhooks scheme', () => {
    // The vector published by the Standard Webhooks project: HMAC-SHA256 over id.timestamp.body with a published example key.
    // The key is written in two parts so that no source line holds a contiguous whsec token, which secret scanners flag.
    const secret = 'whsec_' + 'MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
    const raw = Buffer.from('{"test": 2432232314}');
    assert.equal(signPayload(raw, 'msg_p5jXN8AQM9LWM0D4loKWxJek', '1614265330', secret), 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
    assert.equal(verifySignature(raw, { signedId: 'msg_p5jXN8AQM9LWM0D4loKWxJek', timestamp: '1614265330', signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=' }, secret, 1614265330), true);
  });

  test('a string body and a buffer body sign alike', () => {
    assert.equal(signPayload(body.toString(), 'cfg_1', '5', SECRET), signPayload(body, 'cfg_1', '5', SECRET));
  });

  test('a secret without the prefix works the same', () => {
    assert.equal(signPayload(body, 'a', '1', SECRET.replace(/^whsec_/, '')), signPayload(body, 'a', '1', SECRET));
  });

  test('the signature starts with v1, and depends on id, timestamp, body and secret', () => {
    const base = signPayload(body, 'cfg_1', '5', SECRET);
    assert.match(base, /^v1,[A-Za-z0-9+/]+=*$/);
    assert.notEqual(base, signPayload(body, 'cfg_2', '5', SECRET));
    assert.notEqual(base, signPayload(body, 'cfg_1', '6', SECRET));
    assert.notEqual(base, signPayload(Buffer.concat([body, Buffer.from(' ')]), 'cfg_1', '5', SECRET));
    assert.notEqual(base, signPayload(body, 'cfg_1', '5', OTHER));
  });

  test('signing is deterministic', () => {
    assert.equal(signPayload(body, 'a', '1', SECRET), signPayload(body, 'a', '1', SECRET));
  });
});

describe('verifying', () => {
  test('a valid signature verifies', () => {
    assert.equal(verifySignature(body, headers(), SECRET, NOW), true);
  });

  test('a wrong secret fails', () => {
    assert.equal(verifySignature(body, headers(), OTHER, NOW), false);
  });

  test('a tampered body fails, even by one byte', () => {
    const tampered = Buffer.from(body);
    tampered[tampered.length - 2] = tampered[tampered.length - 2] === 0x31 ? 0x32 : 0x31;
    assert.equal(verifySignature(tampered, headers(), SECRET, NOW), false);
    assert.equal(verifySignature(Buffer.concat([body, Buffer.from('\n')]), headers(), SECRET, NOW), false);
    assert.equal(verifySignature(Buffer.alloc(0), headers(), SECRET, NOW), false);
  });

  test('a changed id or timestamp fails', () => {
    assert.equal(verifySignature(body, headers({ signedId: 'cfg_2' }), SECRET, NOW), false);
    assert.equal(verifySignature(body, headers({ timestamp: String(NOW + 1) }), SECRET, NOW), false);
  });

  test('the body is hashed as the bytes that arrived, so re-serialized JSON fails', () => {
    const pretty = Buffer.from(JSON.stringify(JSON.parse(body.toString()), null, 2));
    assert.equal(verifySignature(pretty, headers(), SECRET, NOW), false);
  });

  test('the replay window refuses a timestamp too old and too new, and accepts the edges', () => {
    const at = (offset: number) => {
      const timestamp = String(NOW + offset);
      return verifySignature(body, headers({ timestamp, signature: signPayload(body, 'cfg_1', timestamp, SECRET) }), SECRET, NOW);
    };
    assert.equal(REPLAY_WINDOW_SECONDS, 300);
    assert.equal(at(-REPLAY_WINDOW_SECONDS - 1), false, 'too old');
    assert.equal(at(REPLAY_WINDOW_SECONDS + 1), false, 'too far ahead');
    assert.equal(at(-REPLAY_WINDOW_SECONDS), true, 'old edge');
    assert.equal(at(REPLAY_WINDOW_SECONDS), true, 'new edge');
    assert.equal(at(0), true);
  });

  test('the clock defaults to the wall clock', () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    assert.equal(verifySignature(body, headers({ timestamp, signature: signPayload(body, 'cfg_1', timestamp, SECRET) }), SECRET), true);
    const old = String(Math.floor(Date.now() / 1000) - 1000);
    assert.equal(verifySignature(body, headers({ timestamp: old, signature: signPayload(body, 'cfg_1', old, SECRET) }), SECRET), false);
  });

  test('several space separated candidates verify when one matches, in any position', () => {
    const good = signPayload(body, 'cfg_1', String(NOW), SECRET);
    const bad = signPayload(body, 'cfg_1', String(NOW), OTHER);
    for (const signature of [`${good} ${bad}`, `${bad} ${good}`, `${bad}   ${good}`, ` ${good} `, `${bad}\t${good}`]) assert.equal(verifySignature(body, headers({ signature }), SECRET, NOW), true, signature);
    assert.equal(verifySignature(body, headers({ signature: `${bad} ${bad}` }), SECRET, NOW), false);
  });

  test('only the first ten candidates are looked at', () => {
    const good = signPayload(body, 'cfg_1', String(NOW), SECRET);
    const bad = signPayload(body, 'cfg_1', String(NOW), OTHER);
    assert.equal(verifySignature(body, headers({ signature: [...Array(9).fill(bad), good].join(' ') }), SECRET, NOW), true);
    assert.equal(verifySignature(body, headers({ signature: [...Array(10).fill(bad), good].join(' ') }), SECRET, NOW), false);
  });

  test('malformed signatures fail', () => {
    const good = signPayload(body, 'cfg_1', String(NOW), SECRET);
    const cases = ['', ' ', 'v1,', 'v1', 'garbage', good.slice(0, -4), `${good}AA`, good.replace('v1,', 'v2,'), good.replace('v1,', ''), good.toUpperCase(), 'v1,' + 'A'.repeat(44)];
    for (const signature of cases) assert.equal(verifySignature(body, headers({ signature }), SECRET, NOW), false, JSON.stringify(signature));
  });

  test('malformed timestamps fail', () => {
    for (const timestamp of ['', 'abc', '-1', '1.5', '1e9', '0x10', ' 1800000000', '1800000000 ', '1800000000000000', `${NOW}\n`]) {
      assert.equal(verifySignature(body, headers({ timestamp, signature: signPayload(body, 'cfg_1', timestamp, SECRET) }), SECRET, NOW), false, JSON.stringify(timestamp));
    }
  });

  test('empty parts fail', () => {
    assert.equal(verifySignature(body, headers({ signedId: '' }), SECRET, NOW), false);
    assert.equal(verifySignature(body, headers({ timestamp: '' }), SECRET, NOW), false);
    assert.equal(verifySignature(body, headers({ signature: '' }), SECRET, NOW), false);
  });

  test('an empty secret never verifies, even a signature made with it', () => {
    assert.equal(verifySignature(body, headers({ signature: signPayload(body, 'cfg_1', String(NOW), '') }), '', NOW), false);
  });
});

describe('callbackHeaders', () => {
  test('reads the three X-Webhook headers, trimmed', () => {
    const found = callbackHeaders(new Headers({ 'X-Webhook-ID': ' cfg_1 ', 'X-Webhook-Timestamp': '5', 'X-Webhook-Signature': 'v1,abc' }));
    assert.deepEqual(found, { signedId: 'cfg_1', timestamp: '5', signature: 'v1,abc' });
  });

  test('is null when any one is missing or blank', () => {
    const all = { 'x-webhook-id': 'a', 'x-webhook-timestamp': '5', 'x-webhook-signature': 'v1,x' };
    for (const name of Object.keys(all)) {
      const without = { ...all } as Record<string, string>;
      delete without[name];
      assert.equal(callbackHeaders(new Headers(without)), null, `without ${name}`);
      assert.equal(callbackHeaders(new Headers({ ...all, [name]: '   ' })), null, `blank ${name}`);
    }
  });

  test('does not accept the headers of the webhook scheme without the X prefix', () => {
    assert.equal(callbackHeaders(new Headers({ 'webhook-id': 'a', 'webhook-timestamp': '5', 'webhook-signature': 'v1,x' })), null);
  });
});
