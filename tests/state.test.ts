import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDay, parseState } from '../src/state.ts';

test('accepts only real calendar days', () => {
  for (const day of ['2026-01-01', '2024-02-29', '2026-12-31']) assert.equal(isDay(day), true, day);
  for (const day of ['2026-13-45', '2026-02-30', '2025-02-29', '2026-00-10', '2026-04-31', '2026-1-1', '0050-06-01', '9999-12-31', 'x'])
    assert.equal(isDay(day), false, day);
});

test('drops malformed dates and months from the URL', () => {
  const state = parseState('?from=2026-13-45&to=2026-02-30&view=calendar&month=2026-13&day=2026-04-31');
  assert.equal(state.filters.from, '');
  assert.equal(state.filters.to, '');
  assert.equal(state.month, '');
  assert.equal(state.day, '');
});

test('drops out-of-range years from the URL', () => {
  assert.equal(parseState('?view=calendar&month=9999-12').month, '');
  assert.equal(parseState('?view=calendar&month=0050-06').month, '');
  assert.equal(parseState('?view=calendar&month=1899-12').month, '');
});

test('keeps valid dates and months from the URL', () => {
  const state = parseState('?from=2026-01-05&to=2026-02-28&view=calendar&month=2026-02&day=2026-02-28');
  assert.equal(state.filters.from, '2026-01-05');
  assert.equal(state.filters.to, '2026-02-28');
  assert.equal(state.month, '2026-02');
  assert.equal(state.day, '2026-02-28');
});
