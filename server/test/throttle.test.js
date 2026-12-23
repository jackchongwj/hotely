import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThrottle } from '../utils/throttle.js';

const clock = () => { let t = 1_000; return { now: () => t, advance: (ms) => { t += ms; } }; };

test('lets through up to the limit inside the window, then refuses with a wait time', () => {
  const c = clock();
  const throttle = createThrottle({ limit: 3, windowMs: 10_000, now: c.now });
  assert.equal(throttle.take('a').ok, true);
  assert.equal(throttle.take('a').ok, true);
  assert.equal(throttle.take('a').ok, true);
  const refused = throttle.take('a');
  assert.equal(refused.ok, false);
  assert.equal(refused.retryAfterMs, 10_000);
});

test('keys are counted separately', () => {
  const throttle = createThrottle({ limit: 1, windowMs: 1_000 });
  assert.equal(throttle.take('jack').ok, true);
  assert.equal(throttle.take('maya').ok, true);
  assert.equal(throttle.take('jack').ok, false);
});

test('older hits expire so the window slides', () => {
  const c = clock();
  const throttle = createThrottle({ limit: 2, windowMs: 10_000, now: c.now });
  throttle.take('a'); c.advance(6_000); throttle.take('a');
  assert.equal(throttle.take('a').ok, false);
  c.advance(4_001); // the first hit is now older than the window
  assert.equal(throttle.take('a').ok, true);
  const refused = throttle.take('a');
  assert.equal(refused.ok, false);
  assert.ok(refused.retryAfterMs <= 6_000, 'the wait is until the next hit expires');
});

test('refused attempts do not extend the lockout', () => {
  const c = clock();
  const throttle = createThrottle({ limit: 1, windowMs: 1_000, now: c.now });
  throttle.take('a');
  for (let i = 0; i < 20; i++) { c.advance(40); throttle.take('a'); }
  c.advance(300);
  assert.equal(throttle.take('a').ok, true);
});
