/**
 * Run with:  pnpm test
 *
 * adminNav.ts imports nothing, so this runs under node --test.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ADMIN_NAV_GROUPS,
  allNavKeys,
  navLabel,
  navGroupFor,
  visibleGroups,
  firstAllowedTab,
  groupBadgeTotal,
  totalBadges,
  searchNav
} from './adminNav.ts';

/**
 * The keys the portal had before the regroup.
 *
 * Written out rather than imported, deliberately. This is the contract: the
 * regroup is allowed to change order and headings and nothing else. If a key
 * is dropped, a deep link and a `view:` permission break together, and this
 * is the test that says so.
 */
const EXISTING_KEYS = [
  'overview', 'talent-pipeline', 'vetting', 'client-pipeline', 'hiring-requests',
  'interviews', 'offers', 'contracts', 'engagements', 'compliance', 'assessments',
  'finance', 'support', 'payroll', 'messages', 'users', 'settings', 'notifications',
  'audit', 'matching',
  'remotan-overview', 'remotan-clients', 'remotan-talent', 'remotan-payroll'
];

test('the regroup loses no destination', () => {
  const keys = allNavKeys();
  for (const key of EXISTING_KEYS) {
    assert.ok(keys.includes(key), `${key} disappeared from the nav`);
  }
});

test('the regroup invents no destination', () => {
  // A key here that the tab switch does not handle renders nothing at all.
  for (const key of allNavKeys()) {
    assert.ok(EXISTING_KEYS.includes(key), `${key} is not an existing tab`);
  }
});

test('no tab appears in two groups', () => {
  const keys = allNavKeys();
  assert.equal(new Set(keys).size, keys.length);
});

test('every item has a label and every group has items', () => {
  for (const group of ADMIN_NAV_GROUPS) {
    assert.ok(group.items.length > 0, `${group.id} is empty`);
    for (const item of group.items) assert.ok(item.label.trim(), `${item.key} has no label`);
  }
});

test('a tab knows its own group, for the breadcrumb above it', () => {
  assert.equal(navGroupFor('contracts')?.label, 'Workforce Operations');
  assert.equal(navGroupFor('vetting')?.label, 'People & Talent');
  assert.equal(navLabel('hiring-requests'), 'Hiring Requests');
  assert.equal(navGroupFor('nonsense'), null);
  assert.equal(navLabel('nonsense'), '');
});

// ─── Permissions ────────────────────────────────────────────────────────────

test('the nav shows only what this operator may open', () => {
  const groups = visibleGroups(['view:overview', 'view:talent-pipeline', 'view:vetting']);
  assert.deepEqual(groups.map(group => group.id), ['overview', 'talent']);
  assert.deepEqual(groups[1].items.map(item => item.key), ['talent-pipeline', 'vetting']);
});

test('a group with nothing left in it disappears rather than leaving a heading', () => {
  const groups = visibleGroups(['view:overview']);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, 'overview');
});

test('no permissions means no nav, not the whole nav', () => {
  assert.deepEqual(visibleGroups([]), []);
  assert.equal(firstAllowedTab([]), null);
});

test('somebody who cannot see the dashboard lands somewhere they can', () => {
  // They used to land on the dashboard anyway and meet a refusal as the
  // first thing after signing in.
  assert.equal(firstAllowedTab(['view:payroll', 'view:finance']), 'payroll');
  assert.equal(firstAllowedTab(['view:overview', 'view:payroll']), 'overview');
});

// ─── Badges ─────────────────────────────────────────────────────────────────

test('a collapsed group still shows what is inside it', () => {
  // Collapsing a group must not hide work, or people stop trusting the nav.
  const hiring = ADMIN_NAV_GROUPS.find(group => group.id === 'hiring')!;
  assert.equal(groupBadgeTotal(hiring, { 'hiring-requests': 3, interviews: 2, offers: 0 }), 5);
  assert.equal(groupBadgeTotal(hiring, {}), 0);
});

test('a badge count that is not a number counts as none', () => {
  const hiring = ADMIN_NAV_GROUPS.find(group => group.id === 'hiring')!;
  assert.equal(groupBadgeTotal(hiring, { interviews: NaN as any, offers: undefined as any }), 0);
});

test('the collapsed rail carries one number for everything', () => {
  assert.equal(totalBadges({ a: 2, b: 3, c: 0 }), 5);
  assert.equal(totalBadges({}), 0);
});

// ─── Search ─────────────────────────────────────────────────────────────────

const ALL = EXISTING_KEYS.map(key => `view:${key}`);

test('typing a screen name finds it', () => {
  assert.equal(searchNav('contracts', ALL)[0].key, 'contracts');
  assert.equal(searchNav('payroll', ALL)[0].key, 'payroll');
});

test('a partial name finds the whole thing', () => {
  assert.ok(searchNav('vet', ALL).some(match => match.key === 'vetting'));
  assert.ok(searchNav('client', ALL).some(match => match.key === 'client-pipeline'));
  assert.ok(searchNav('client', ALL).some(match => match.key === 'remotan-clients'));
});

test('search never offers a screen the operator cannot open', () => {
  // A search that offers a tab and then refuses it is worse than one that
  // never offered it.
  const limited = searchNav('payroll', ['view:overview']);
  assert.deepEqual(limited, []);
});

test('an empty query offers nothing rather than everything', () => {
  assert.deepEqual(searchNav('', ALL), []);
  assert.deepEqual(searchNav('   ', ALL), []);
});

test('results are capped', () => {
  assert.ok(searchNav('e', ALL, 3).length <= 3);
});

test('a group name finds the screens inside it', () => {
  assert.ok(searchNav('workforce', ALL).some(match => match.key === 'contracts'));
});
