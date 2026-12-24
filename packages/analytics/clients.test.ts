/**
 * Run with:  pnpm test
 *
 * clients.ts imports nothing, so this runs under node --test.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clientStanding,
  STANDINGS,
  clientMetrics,
  matchesClientFilters,
  sortClients,
  distinctValues,
  clientsToCsv,
  csvFileName,
  hasClientFilters,
  EMPTY_CLIENT_FILTERS
} from './clients.ts';

const base = {
  id: 'c1', name: 'Acme', accountManagerId: 'm1', accountManagerName: 'Ada',
  requestCount: 2, openRequestCount: 0, activeContractCount: 0,
  monthlyRevenue: 0, outstandingInvoiceTotal: 0, hasOverdueInvoice: false,
  status: 'active'
};

// ─── Standing ───────────────────────────────────────────────────────────────

test('money owed outranks everything, because it is the one that costs', () => {
  const standing = clientStanding({
    ...base, hasOverdueInvoice: true, outstandingInvoiceTotal: 4500,
    activeContractCount: 3
  });
  assert.equal(standing.key, 'attention');
  assert.equal(standing.rank, 0);
  assert.equal(standing.actionable, true);
  assert.match(standing.reasons.join(' '), /4,500/);
});

test('a company nobody owns is flagged even when everything else is fine', () => {
  const standing = clientStanding({ ...base, accountManagerId: '', activeContractCount: 2 });
  assert.equal(standing.key, 'unowned');
  assert.ok(standing.reasons.includes('No account manager'));
});

test('live contracts make a company active, and the reason says how many', () => {
  const standing = clientStanding({ ...base, activeContractCount: 3 });
  assert.equal(standing.key, 'active');
  assert.equal(standing.actionable, false);
  assert.match(standing.reasons.join(' '), /3 live contracts/);
});

test('one contract is a contract, not contracts', () => {
  assert.match(clientStanding({ ...base, activeContractCount: 1 }).reasons.join(' '), /1 live contract\b/);
});

test('open requests with no contracts yet is in pipeline, not dormant', () => {
  const standing = clientStanding({ ...base, openRequestCount: 2 });
  assert.equal(standing.key, 'engaged');
});

test('a company with nothing open and nothing live is dormant, and says which kind', () => {
  assert.match(clientStanding({ ...base, requestCount: 5 }).reasons.join(' '), /No open requests/);
  assert.match(clientStanding({ ...base, requestCount: 0 }).reasons.join(' '), /never raised a request/);
});

test('a company switched off is not a pipeline problem', () => {
  // Chasing an archived organisation is work that should not exist.
  const standing = clientStanding({ ...base, status: 'inactive', accountManagerId: '' });
  assert.equal(standing.key, 'inactive');
  assert.equal(standing.actionable, false);
});

test('every standing a filter offers is one the model can produce', () => {
  const produced = new Set([
    clientStanding({ ...base, hasOverdueInvoice: true }).key,
    clientStanding({ ...base, accountManagerId: '' }).key,
    clientStanding({ ...base, openRequestCount: 1 }).key,
    clientStanding({ ...base, activeContractCount: 1 }).key,
    clientStanding(base).key,
    clientStanding({ ...base, status: 'inactive' }).key
  ]);
  for (const entry of STANDINGS) {
    assert.ok(produced.has(entry.key), `nothing ever produces ${entry.key}`);
  }
});

test('a standing always explains itself', () => {
  // The point of not inventing a score is that the reading is inspectable.
  for (const client of [
    base,
    { ...base, hasOverdueInvoice: true },
    { ...base, accountManagerId: '' },
    { ...base, activeContractCount: 1 },
    { ...base, openRequestCount: 1 },
    { ...base, status: 'inactive' }
  ]) {
    assert.ok(clientStanding(client).reasons.length > 0);
  }
});

// ─── Metrics ────────────────────────────────────────────────────────────────

test('the totals are summed from the rows, and money is real money', () => {
  // monthlyRevenue used to render org.monthlyRevenue || 0 against a column
  // that does not exist, so every company showed zero.
  const metrics = clientMetrics([
    { ...base, activeContractCount: 2, monthlyRevenue: 5000 },
    { ...base, id: 'c2', openRequestCount: 1 },
    { ...base, id: 'c3', accountManagerId: '' },
    { ...base, id: 'c4', hasOverdueInvoice: true, outstandingInvoiceTotal: 1200 }
  ]);

  assert.equal(metrics.total, 4);
  assert.equal(metrics.active, 1);
  assert.equal(metrics.inPipeline, 1);
  assert.equal(metrics.unowned, 1);
  assert.equal(metrics.overdue, 1);
  assert.equal(metrics.monthlyRevenue, 5000);
  assert.equal(metrics.outstanding, 1200);
});

test('an empty platform totals zero rather than failing', () => {
  const metrics = clientMetrics([]);
  assert.equal(metrics.total, 0);
  assert.equal(metrics.monthlyRevenue, 0);
});

test('a value that will not parse counts as nothing, not as NaN', () => {
  const metrics = clientMetrics([{ ...base, monthlyRevenue: 'lots' as any }]);
  assert.equal(metrics.monthlyRevenue, 0);
});

// ─── Filtering ──────────────────────────────────────────────────────────────

const roster = [
  { ...base, id: 'a', name: 'Acme', industry: 'Fintech', country: 'Nigeria',
    primaryContactName: 'Dayo Adeyemi', primaryContactEmail: 'dayo@acme.test', activeContractCount: 2, monthlyRevenue: 9000 },
  { ...base, id: 'b', name: 'Globex', industry: 'Logistics', country: 'Kenya',
    accountManagerId: '', primaryContactName: 'Amina Yusuf' },
  { ...base, id: 'c', name: 'Initech', industry: 'Fintech', country: 'Nigeria',
    hasOverdueInvoice: true, outstandingInvoiceTotal: 800 }
];

const keep = (filters: any) =>
  roster.filter(client => matchesClientFilters(client, { ...EMPTY_CLIENT_FILTERS, ...filters }));

test('search finds a contact, not only a company name', () => {
  // The old box matched the company name and nothing else, so searching for
  // the person you deal with found nothing.
  assert.deepEqual(keep({ search: 'amina' }).map(c => c.name), ['Globex']);
  assert.deepEqual(keep({ search: 'dayo@acme' }).map(c => c.name), ['Acme']);
  assert.deepEqual(keep({ search: 'fintech' }).map(c => c.name), ['Acme', 'Initech']);
});

test('the standing filter actually filters', () => {
  // Both status filters above the old table had no value and no onChange.
  assert.deepEqual(keep({ standing: 'unowned' }).map(c => c.name), ['Globex']);
  assert.deepEqual(keep({ standing: 'attention' }).map(c => c.name), ['Initech']);
});

test('unassigned is its own choice, not a search for an empty string', () => {
  assert.deepEqual(keep({ managerId: 'unassigned' }).map(c => c.name), ['Globex']);
  assert.equal(keep({ managerId: 'm1' }).length, 2);
});

test('filters stack', () => {
  assert.deepEqual(keep({ country: 'Nigeria', industry: 'Fintech' }).map(c => c.name), ['Acme', 'Initech']);
  assert.deepEqual(keep({ country: 'Kenya', industry: 'Fintech' }), []);
});

test('an untouched filter set counts as none, so Reset can hide', () => {
  assert.equal(hasClientFilters(EMPTY_CLIENT_FILTERS), false);
  assert.equal(hasClientFilters({ ...EMPTY_CLIENT_FILTERS, standing: 'unowned' }), true);
});

test('a filter only ever offers values that exist in the data', () => {
  assert.deepEqual(distinctValues(roster, 'industry'), ['Fintech', 'Logistics']);
  assert.deepEqual(distinctValues(roster, 'nothing'), []);
});

// ─── Sorting ────────────────────────────────────────────────────────────────

test('the default order is what needs doing first', () => {
  const sorted = sortClients(roster, 'standing');
  assert.deepEqual(sorted.map(c => c.name), ['Initech', 'Globex', 'Acme']);
});

test('sorting by money puts the biggest account first', () => {
  assert.equal(sortClients(roster, 'revenue')[0].name, 'Acme');
  assert.equal(sortClients(roster, 'outstanding')[0].name, 'Initech');
});

test('sorting leaves the original list alone', () => {
  const before = roster.map(c => c.name);
  sortClients(roster, 'name');
  assert.deepEqual(roster.map(c => c.name), before);
});

// ─── Export ─────────────────────────────────────────────────────────────────

test('the export has a header and one row per company', () => {
  // The button had no onClick at all.
  const csv = clientsToCsv(roster);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, roster.length + 1);
  assert.match(lines[0], /Organisation/);
  assert.match(lines[0], /Monthly revenue/);
});

test('a comma in a company name does not become two columns', () => {
  const csv = clientsToCsv([{ ...base, name: 'Smith, Jones & Co' }]);
  assert.match(csv, /"Smith, Jones & Co"/);
  assert.equal(csv.split('\r\n').length, 2);
});

test('a quote inside a value is doubled rather than ending the field', () => {
  const csv = clientsToCsv([{ ...base, name: 'The "Big" Firm' }]);
  assert.match(csv, /"The ""Big"" Firm"/);
});

test('a value starting with = is not handed to a spreadsheet as a formula', () => {
  const csv = clientsToCsv([{ ...base, name: '=1+1' }]);
  assert.match(csv, /"'=1\+1"/);
});

test('the export carries the standing and why it reads that way', () => {
  const csv = clientsToCsv([{ ...base, hasOverdueInvoice: true, outstandingInvoiceTotal: 300 }]);
  assert.match(csv, /Needs attention/);
  assert.match(csv, /Overdue invoices/);
});

test('the file is named for the day it was taken', () => {
  assert.equal(csvFileName(new Date('2026-12-22T09:00:00Z')), 'kongila-clients-2026-12-22.csv');
});

// ─── Added in step 5, when both pipelines moved to one "unset" value ─────────

test('an unset filter is the empty string, matching the talent pipeline', () => {
  assert.equal(EMPTY_CLIENT_FILTERS.standing, '');
  assert.equal(EMPTY_CLIENT_FILTERS.managerId, '');
  assert.equal(hasClientFilters(EMPTY_CLIENT_FILTERS), false);
});

test('the literal "all" is no longer a magic unset value', () => {
  // It used to be. A standing filter set to 'all' now filters for a
  // standing called 'all', which no company has — so the shared filter
  // control cannot accidentally pass it and silently empty the table.
  const filters = { ...EMPTY_CLIENT_FILTERS, standing: 'all' };
  assert.equal(hasClientFilters(filters), true);
});

test('setting any one filter is reported as filtered', () => {
  for (const key of ['search', 'standing', 'managerId', 'industry', 'country']) {
    assert.equal(hasClientFilters({ ...EMPTY_CLIENT_FILTERS, [key]: 'x' } as any), true, key);
  }
});
