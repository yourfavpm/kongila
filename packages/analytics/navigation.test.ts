/**
 * Does every link the dashboard offers actually land somewhere that acts
 * on it?
 *
 * This is the join that step 6 repaired, and it is the kind that breaks
 * silently. The dashboard builds `{ tab, query }` pairs; the target screen
 * reads only the keys its own filter object declares. Rename a filter key,
 * or add an attention item that carries a parameter nobody reads, and the
 * link still navigates, still looks right, and quietly shows an unfiltered
 * list — which is the failure the operator cannot see.
 *
 * So this walks every item the dashboard can produce from a populated
 * platform and checks its query against the screen it points at. It is an
 * integration test by design: it reaches across packages on purpose,
 * because the bug lives between them and neither package's own tests can
 * see it.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attentionItems, kpiGroups, hiringFunnel, talentFunnel } from './dashboard.ts';
import { EMPTY_CLIENT_FILTERS } from './clients.ts';
import { EMPTY_TALENT_FILTERS } from './talent.ts';
import { readFilters } from './queryFilters.ts';
import { EMPTY_FILTERS as EMPTY_REQUEST_FILTERS } from '../workflows/hiringRequests.ts';

/** The screens that read a filter out of the URL. */
const WIRED: Record<string, Record<string, string>> = {
  'hiring-requests': EMPTY_REQUEST_FILTERS as any,
  'client-pipeline': EMPTY_CLIENT_FILTERS as any,
  'talent-pipeline': EMPTY_TALENT_FILTERS as any
};

const day = (offset: number) =>
  new Date(Date.now() - offset * 86400000).toISOString();

/** Enough of a platform for every item and tile to have something to count. */
const platform = () => ({
  requests: [
    { id: 'r1', status: 'New Request', createdAt: day(9), clientId: 'c1' },
    { id: 'r2', status: 'Sourcing Talent', createdAt: day(3), assigneeId: 'u1', clientId: 'c1' },
    { id: 'r3', status: 'Candidates Ready', createdAt: day(1), clientId: 'c2' },
    { id: 'r4', status: 'Client Interview', createdAt: day(14), clientId: 'c2' },
    { id: 'r5', status: 'Offer', createdAt: day(2), clientId: 'c1' },
    { id: 'r6', status: 'Onboarding', createdAt: day(30), clientId: 'c3' },
    { id: 'r7', status: 'Closed', createdAt: day(60), clientId: 'c3' }
  ],
  talents: [
    { id: 't1', vettingStatus: 'Applied', vettingStage: 'Application Screening', createdAt: day(20) },
    { id: 't2', vettingStatus: 'Review', vettingStage: 'Skill Assessment', createdAt: day(8), talentManagerId: 'u1' },
    { id: 't3', vettingStatus: 'Vetted', vettingStage: 'Final Review', createdAt: day(5) },
    { id: 't4', vettingStatus: 'Matched', createdAt: day(2), talentManagerId: 'u1' },
    { id: 't5', vettingStatus: 'Deployed', createdAt: day(1), talentManagerId: 'u1' }
  ],
  organizations: [
    { id: 'c1', name: 'One', createdAt: day(40) },
    { id: 'c2', name: 'Two', createdAt: day(12), accountManagerId: 'u1' },
    { id: 'c3', name: 'Three', createdAt: day(2) }
  ],
  offers: [
    { id: 'o1', status: 'pending_admin_review', createdAt: day(4) },
    { id: 'o2', status: 'admin_approved', createdAt: day(2) },
    { id: 'o3', status: 'sent_to_talent', createdAt: day(1) }
  ],
  interviews: [
    { id: 'i1', status: 'Scheduled', rescheduleRequested: true, createdAt: day(3) },
    { id: 'i2', status: 'Completed', createdAt: day(6) }
  ],
  contracts: [
    { id: 'k1', status: 'pending_signatures', createdAt: day(7) },
    { id: 'k2', status: 'Active', createdAt: day(20) }
  ],
  supportTickets: [
    { id: 's1', status: 'Open', createdAt: day(11) },
    { id: 's2', status: 'Resolved', createdAt: day(1) }
  ],
  matches: [{ id: 'm1', requestId: 'r3', talentId: 't3', status: 'Matched' }],
  assessmentResults: [{ id: 'a1', talentId: 't2', passed: null }],
  invoices: [{ id: 'v1', status: 'overdue', amount: 1000, organizationId: 'c1' }]
});

/** Every { tab, query } the dashboard can hand an operator. */
function everyLink() {
  const data = platform();
  const links: Array<{ where: string; tab?: string; query?: Record<string, string> }> = [];

  for (const item of attentionItems(data as any) || []) {
    links.push({ where: `attention:${(item as any).key || (item as any).label}`,
      tab: (item as any).tab, query: (item as any).query });
  }
  for (const group of kpiGroups(data as any, 'all') || []) {
    for (const kpi of (group as any).kpis || []) {
      links.push({ where: `kpi:${kpi.key || kpi.label}`, tab: kpi.tab, query: kpi.query });
    }
  }
  for (const stage of hiringFunnel(data.requests, data.offers, data.contracts) || []) {
    links.push({ where: `hiringFunnel:${(stage as any).key}`,
      tab: (stage as any).tab, query: (stage as any).query });
  }
  for (const stage of talentFunnel(data.talents) || []) {
    links.push({ where: `talentFunnel:${(stage as any).key}`,
      tab: (stage as any).tab, query: (stage as any).query });
  }
  return links;
}

test('the fixture produces links at all, or this file proves nothing', () => {
  const links = everyLink();
  assert.ok(links.length > 5, `expected several links, got ${links.length}`);
  assert.ok(links.some(link => link.query && Object.keys(link.query).length > 0),
    'no link carried a filter — the fixture is not exercising the join');
});

test('every filter the dashboard sends is one its target screen reads', () => {
  const broken: string[] = [];
  for (const link of everyLink()) {
    if (!link.tab || !link.query) continue;
    const screen = WIRED[link.tab];
    // A tab that does not read filters is not a failure; sending one a
    // filter it cannot use is, so only wired screens are checked.
    if (!screen) continue;
    for (const key of Object.keys(link.query)) {
      if (!(key in screen)) {
        broken.push(`${link.where} → ${link.tab}?${key}= (that screen has no "${key}" filter)`);
      }
    }
  }
  assert.deepEqual(broken, [], `\n  ${broken.join('\n  ')}\n`);
});

test('and the value survives the trip, rather than being read as unset', () => {
  const landed: string[] = [];
  for (const link of everyLink()) {
    if (!link.tab || !link.query) continue;
    const screen = WIRED[link.tab];
    if (!screen) continue;
    const seeded = readFilters(screen, link.query);
    for (const [key, value] of Object.entries(link.query)) {
      if (!(key in screen)) continue;
      if (seeded[key] !== String(value)) {
        landed.push(`${link.where}: sent ${key}="${value}", screen read "${seeded[key]}"`);
      }
    }
  }
  assert.deepEqual(landed, [], `\n  ${landed.join('\n  ')}\n`);
});

test('no link points at a tab that does not exist', () => {
  // Every tab the dashboard names must be a real admin destination, or the
  // number is a dead end.
  const KNOWN = new Set([
    'dashboard', 'talent-pipeline', 'vetting', 'assessments', 'client-pipeline',
    'hiring-requests', 'matching', 'interviews', 'offers', 'engagements',
    'contracts', 'compliance', 'finance', 'payroll', 'messages', 'support',
    'team', 'audit-logs', 'settings', 'notifications', 'templates',
    'billing-terms', 'remotan-overview', 'remotan-tasks'
  ]);
  const unknown = everyLink()
    .filter(link => link.tab && !KNOWN.has(link.tab))
    .map(link => `${link.where} → ${link.tab}`);
  assert.deepEqual(unknown, [], `\n  ${unknown.join('\n  ')}\n`);
});
