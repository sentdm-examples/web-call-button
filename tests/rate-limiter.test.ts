import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RateLimiter } from '../src/rate-limit';

describe('RateLimiter', () => {
  test('allows the limit and refuses the next attempt', () => {
    const limiter = new RateLimiter(3, 1000);
    assert.deepEqual([0, 1, 2, 3, 4].map(() => limiter.take('k', 0)), [true, true, true, false, false]);
  });

  test('keeps a count per key', () => {
    const limiter = new RateLimiter(1, 1000);
    assert.equal(limiter.take('a', 0), true);
    assert.equal(limiter.take('b', 0), true);
    assert.equal(limiter.take('a', 1), false);
    assert.equal(limiter.take('b', 1), false);
  });

  test('starts a new window once the old one has lasted the full time', () => {
    const limiter = new RateLimiter(1, 1000);
    assert.equal(limiter.take('k', 0), true);
    assert.equal(limiter.take('k', 999), false);
    assert.equal(limiter.take('k', 1000), true);
    assert.equal(limiter.take('k', 1001), false);
  });

  test('a refused attempt does not extend the window', () => {
    const limiter = new RateLimiter(1, 1000);
    limiter.take('k', 0);
    for (let t = 100; t < 1000; t += 100) assert.equal(limiter.take('k', t), false);
    assert.equal(limiter.take('k', 1000), true);
  });

  test('a limit of one allows exactly one attempt per window', () => {
    const limiter = new RateLimiter(1, 50);
    assert.equal(limiter.take('k', 0), true);
    assert.equal(limiter.take('k', 10), false);
  });

  test('keeps working when many keys accumulate', () => {
    const limiter = new RateLimiter(1, 1000);
    for (let i = 0; i < 5001; i++) limiter.take(`old-${i}`, 0);
    assert.equal(limiter.take('live', 5000), true);
    assert.equal(limiter.take('live', 5001), false);
    // An old key starts a fresh window whether or not the sweep removed it.
    assert.equal(limiter.take('old-1', 5002), true);
  });

  test('a sweep keeps keys whose window is still open', () => {
    const limiter = new RateLimiter(1, 1000);
    for (let i = 0; i < 5001; i++) limiter.take(`k-${i}`, 100);
    assert.equal(limiter.take('trigger', 200), true);
    assert.equal(limiter.take('k-7', 300), false);
  });
});
