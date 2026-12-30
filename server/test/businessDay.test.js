import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { auditDue, parseAuditTime, dueDates } from '../utils/businessDay.js';

describe('parseAuditTime', () => {
  test('reads HH:MM and refuses anything else', () => {
    assert.deepEqual(parseAuditTime('03:00'), { hour: 3, minute: 0 });
    assert.deepEqual(parseAuditTime('23:45'), { hour: 23, minute: 45 });
    for (const bad of ['3', '24:00', '03:60', 'late', '']) assert.throws(() => parseAuditTime(bad), /HH:MM/);
  });
});

describe('auditDue', () => {
  const cutoff = { hour: 3, minute: 0 };
  test('a business date that has not ended is never due', () => {
    assert.equal(auditDue('2026-12-29', { date: '2026-12-29', time: '23:59' }, cutoff), false);
    assert.equal(auditDue('2026-12-30', { date: '2026-12-29', time: '12:00' }, cutoff), false);
  });
  test('yesterday is due once the cut-off has passed, not before', () => {
    assert.equal(auditDue('2026-12-28', { date: '2026-12-29', time: '02:59' }, cutoff), false);
    assert.equal(auditDue('2026-12-28', { date: '2026-12-29', time: '03:00' }, cutoff), true);
    assert.equal(auditDue('2026-12-28', { date: '2026-12-29', time: '15:00' }, cutoff), true);
  });
  test('anything older than yesterday is due at once', () => {
    assert.equal(auditDue('2026-12-27', { date: '2026-12-29', time: '00:30' }, cutoff), true);
  });
});

describe('dueDates', () => {
  const cutoff = { hour: 3, minute: 0 };
  test('lists every missed date in order', () => {
    assert.deepEqual(dueDates('2026-12-26', { date: '2026-12-29', time: '04:00' }, cutoff), ['2026-12-26', '2026-12-27', '2026-12-28']);
  });
  test('stops before the day whose cut-off has not come', () => {
    assert.deepEqual(dueDates('2026-12-27', { date: '2026-12-29', time: '01:00' }, cutoff), ['2026-12-27']);
  });
  test('is empty when the business date is today', () => {
    assert.deepEqual(dueDates('2026-12-29', { date: '2026-12-29', time: '04:00' }, cutoff), []);
  });
  test('never returns more than a month, so a long outage cannot run away', () => {
    assert.equal(dueDates('2025-01-01', { date: '2026-12-29', time: '04:00' }, cutoff).length, 31);
  });
});
