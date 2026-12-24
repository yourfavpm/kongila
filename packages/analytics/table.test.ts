import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paginate, pageSummary } from './table.ts';

const rows = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

test('a full list is cut into pages of the size asked for', () => {
  const page = paginate(rows(55), 0, 25);
  assert.equal(page.pageCount, 3);
  assert.equal(page.rows.length, 25);
  assert.deepEqual([page.from, page.to, page.total], [1, 25, 55]);
});

test('the last page holds the remainder, not a padded full page', () => {
  const page = paginate(rows(55), 2, 25);
  assert.equal(page.rows.length, 5);
  assert.deepEqual([page.from, page.to], [51, 55]);
});

test('a page past the end resolves to the last real page, never to nothing', () => {
  // The bug this exists for: filtering while on page 5 used to paint an
  // empty table for one render before an effect reset the page.
  const page = paginate(rows(30), 9, 25);
  assert.equal(page.page, 1);
  assert.equal(page.rows.length, 5);
});

test('a negative page resolves to the first page', () => {
  assert.equal(paginate(rows(30), -4, 25).page, 0);
});

test('an empty list is one page, not zero pages', () => {
  const page = paginate([], 0, 25);
  assert.equal(page.pageCount, 1);
  assert.deepEqual([page.from, page.to, page.total], [0, 0, 0]);
});

test('a missing or nonsense list is handled rather than thrown on', () => {
  assert.equal(paginate(undefined as any, 0, 25).total, 0);
  assert.equal(paginate(null as any, 0, 25).pageCount, 1);
});

test('a nonsense page size falls back rather than dividing by zero', () => {
  assert.equal(paginate(rows(10), 0, 0).pageCount, 1);
  assert.equal(paginate(rows(10), 0, Number.NaN).rows.length, 10);
});

test('one page of results is counted, not described as a range', () => {
  assert.equal(pageSummary(paginate(rows(12), 0, 25)), '12 results');
  assert.equal(pageSummary(paginate(rows(1), 0, 25)), '1 result');
});

test('several pages are described as a range', () => {
  assert.equal(pageSummary(paginate(rows(55), 1, 25)), 'Showing 26–50 of 55');
});

test('a filtered list says so, so twelve of four hundred does not read as four hundred', () => {
  assert.equal(pageSummary(paginate(rows(12), 0, 25), 400), '12 results, filtered from 400');
});

test('an unfiltered list is not labelled as filtered', () => {
  assert.equal(pageSummary(paginate(rows(12), 0, 25), 12), '12 results');
});

test('an empty result says so plainly', () => {
  assert.equal(pageSummary(paginate([], 0, 25)), 'Nothing to show');
});
