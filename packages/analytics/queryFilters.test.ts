import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFilters, queryHasFilters } from './queryFilters.ts';

const EMPTY_BLANK = { search: '', status: '', country: '' };
const EMPTY_ALL = { search: '', status: 'all', condition: 'all' };

test('a filter in the URL reaches the screen', () => {
  // The bug this exists for: the dashboard wrote ?status=New Request and
  // the board initialised itself empty, so the link silently did nothing.
  const seeded = readFilters(EMPTY_ALL, { tab: 'hiring-requests', status: 'New Request' });
  assert.equal(seeded.status, 'New Request');
});

test('keys the URL does not mention keep the screen\'s own unset value', () => {
  const seeded = readFilters(EMPTY_ALL, { status: 'New Request' });
  assert.equal(seeded.condition, 'all');
  assert.equal(seeded.search, '');
});

test('it works for a screen whose unset value is empty, and one whose unset value is "all"', () => {
  assert.deepEqual(readFilters(EMPTY_BLANK, {}), EMPTY_BLANK);
  assert.deepEqual(readFilters(EMPTY_ALL, {}), EMPTY_ALL);
});

test('a query parameter the screen does not declare cannot become a filter', () => {
  // Otherwise anything pasted into the address bar becomes a filter key
  // with no control that can clear it.
  const seeded = readFilters(EMPTY_BLANK, { status: 'Vetted', nonsense: 'x', tab: 'talent-pipeline' });
  assert.deepEqual(Object.keys(seeded).sort(), ['country', 'search', 'status']);
  assert.equal((seeded as any).nonsense, undefined);
});

test('a repeated parameter takes the first value rather than guessing at a merge', () => {
  assert.equal(readFilters(EMPTY_BLANK, { status: ['Vetted', 'Applied'] }).status, 'Vetted');
});

test('whitespace is trimmed, and a blank parameter does not count as set', () => {
  assert.equal(readFilters(EMPTY_BLANK, { status: '  Vetted  ' }).status, 'Vetted');
  assert.equal(readFilters(EMPTY_ALL, { status: '   ' }).status, 'all');
});

test('a non-string value is ignored rather than coerced', () => {
  const seeded = readFilters(EMPTY_BLANK, { status: 7 as any, country: null as any });
  assert.equal(seeded.status, '');
  assert.equal(seeded.country, '');
});

test('a missing or odd query is handled rather than thrown on', () => {
  assert.deepEqual(readFilters(EMPTY_BLANK, undefined as any), EMPTY_BLANK);
  assert.deepEqual(readFilters(EMPTY_BLANK, {} as any), EMPTY_BLANK);
});

test('the original empty object is never mutated', () => {
  readFilters(EMPTY_ALL, { status: 'New Request' });
  assert.equal(EMPTY_ALL.status, 'all');
});

test('queryHasFilters says whether the URL carried anything to act on', () => {
  assert.equal(queryHasFilters(EMPTY_ALL, { tab: 'hiring-requests' }), false);
  assert.equal(queryHasFilters(EMPTY_ALL, { tab: 'hiring-requests', status: 'New Request' }), true);
  // A parameter matching the unset value is not a filter.
  assert.equal(queryHasFilters(EMPTY_ALL, { status: 'all' }), false);
  assert.equal(queryHasFilters(EMPTY_BLANK, { nonsense: 'x' }), false);
});
