import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { describeError } from '../lib/client/messages';
import { DEFAULT_REGISTER_TIMEOUT_MS, RegisterTimeoutError, registerProgress, registerWithin, SLOW_AFTER_MS } from '../lib/client/register';

// A live run on 2026-12-22 needed 36 seconds to register a browser with the real SDK. The page must not hang on a silent "getting ready": it waits for a
// bounded time, says how long it has waited, and ends with an error that a person can read.
describe('registerWithin', () => {
  test('resolves when the registration finishes in time', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let finish: () => void = () => undefined;
    const done = registerWithin(() => new Promise<void>((resolve) => (finish = resolve)), 5000);
    t.mock.timers.tick(4000);
    finish();
    await done;
  });

  test('rejects with a RegisterTimeoutError that names the seconds, when the registration is still running at the limit', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const done = registerWithin(() => new Promise<void>(() => undefined), 8000);
    t.mock.timers.tick(8000);
    await assert.rejects(done, (error: unknown) => {
      assert.ok(error instanceof RegisterTimeoutError);
      assert.equal(error.code, 'REGISTER_TIMEOUT');
      assert.equal(error.seconds, 8);
      assert.equal(error.message, 'The call service did not answer within 8 seconds.');
      return true;
    });
  });

  test('passes the error of a registration that fails before the limit, and does not time out later', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const failure = Object.assign(new Error('Notifications are blocked.'), { code: 'UNKNOWN' });
    const done = registerWithin(() => Promise.reject(failure), 5000);
    await assert.rejects(done, (error: unknown) => error === failure);
    t.mock.timers.tick(10_000);
  });

  test('a registration that finishes after the timeout does not change the answer already given', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let finish: () => void = () => undefined;
    const done = registerWithin(() => new Promise<void>((resolve) => (finish = resolve)), 1000);
    t.mock.timers.tick(1000);
    await assert.rejects(done, RegisterTimeoutError);
    finish();
  });

  test('the default limit is 60 seconds, and the page says it is slow after 4', () => {
    assert.equal(DEFAULT_REGISTER_TIMEOUT_MS, 60_000);
    assert.equal(SLOW_AFTER_MS, 4000);
  });
});

describe('what the page says', () => {
  test('the progress sentence names the waiting and the seconds', () => {
    assert.equal(registerProgress(12, 'Connecting to the call service'), "Connecting to the call service. This is taking longer than usual, 12 seconds so far. Sent's call service can need half a minute the first time.");
  });

  test('a timeout reads as a sentence with the way forward', () => {
    assert.equal(describeError(new RegisterTimeoutError(60)), 'The call service did not answer in time. Check the connection and try again.');
  });
});
