/**
 * Run with:  pnpm test
 *
 * dashboard.ts imports nothing, so this runs under node --test.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PERIODS,
  periodStart,
  hoursSince,
  ageLabel,
  isAwaitingVetting,
  isVettedTalent,
  kpiGroups,
  attentionItems,
  attentionCounts,
  hiringFunnel,
  talentFunnel,
  trendSeries
} from './dashboard.ts';

const now = new Date('2026-12-22T12:00:00Z');
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
const daysAgo = (days: number) => hoursAgo(days * 24);

const empty = {
  talents: [], requests: [], matches: [], contracts: [],
  interviews: [], offers: [], supportTickets: [], documents: [], organizations: []
};

// ─── Periods ────────────────────────────────────────────────────────────────

test('all time has no start, which is what makes it all time', () => {
  assert.equal(periodStart('all', now), null);
  assert.equal(periodStart('30d', now)?.toISOString(), new Date('2026-11-22T12:00:00Z').toISOString());
});

test('every period offered has a definition', () => {
  for (const period of PERIODS) {
    assert.ok(period.label);
    assert.ok(period.days === null || period.days > 0);
  }
});

test('an age with no date is nothing, not zero', () => {
  // Zero reads as "just happened", which is the opposite of unknown.
  assert.equal(hoursSince(null, now), null);
  assert.equal(hoursSince('not a date', now), null);
  assert.equal(ageLabel(null), '');
  assert.equal(Math.round(hoursSince(hoursAgo(5), now) as number), 5);
});

test('ages read the way people say them', () => {
  assert.equal(ageLabel(0.5), '30m');
  assert.equal(ageLabel(20), '20h');
  assert.equal(ageLabel(70), '2d');
});

// ─── Reading rows ───────────────────────────────────────────────────────────

test('a candidate waiting on a decision is recognised however it is spelled', () => {
  assert.equal(isAwaitingVetting({ vettingStage: 'Application Under Review' }), true);
  assert.equal(isAwaitingVetting({ vettingStatus: 'Review' }), true);
  assert.equal(isAwaitingVetting({ vettingStatus: 'Applied' }), true);
  assert.equal(isAwaitingVetting({ vettingStatus: 'Vetted' }), false);
});

test('vetted covers the three ways the data says vetted', () => {
  assert.equal(isVettedTalent({ vettingStatus: 'Vetted' }), true);
  assert.equal(isVettedTalent({ vettingStage: 'Vetted & Available' }), true);
  assert.equal(isVettedTalent({ vettingStatus: 'Applied' }), false);
});

// ─── KPIs ───────────────────────────────────────────────────────────────────

test('an empty platform reports zeros, not blanks', () => {
  const groups = kpiGroups(empty, '30d', now);
  assert.ok(groups.length > 0);
  for (const group of groups) {
    for (const kpi of group.kpis) assert.equal(kpi.value, 0, `${kpi.key}`);
  }
});

test('the numbers are counted from the rows, never constants', () => {
  const groups = kpiGroups({
    ...empty,
    talents: [
      { id: 't1', vettingStatus: 'Vetted', dateJoined: daysAgo(2) },
      { id: 't2', vettingStatus: 'Review', dateJoined: daysAgo(80) },
      { id: 't3', vettingStatus: 'Vetted', talentManagerId: 'm1', dateJoined: daysAgo(1) }
    ],
    requests: [
      { id: 'r1', status: 'New Request' },
      { id: 'r2', status: 'Sourcing Talent' },
      { id: 'r3', status: 'Closed' }
    ],
    offers: [{ id: 'o1', status: 'submitted' }, { id: 'o2', status: 'admin_approved' }]
  }, '30d', now);

  const find = (key: string) =>
    groups.flatMap(group => group.kpis).find(kpi => kpi.key === key)?.value;

  assert.equal(find('talent-total'), 3);
  // Two joined inside thirty days; the 80-day-old one is outside it.
  assert.equal(find('talent-new'), 2);
  assert.equal(find('talent-vetting'), 1);
  // One vetted candidate has no manager.
  assert.equal(find('talent-unowned'), 1);
  // Closed is not open.
  assert.equal(find('requests-open'), 2);
  assert.equal(find('offers-review'), 1);
  assert.equal(find('offers-send'), 1);
});

test('the period actually changes the period-scoped numbers', () => {
  const talents = [
    { id: 'a', dateJoined: daysAgo(3) },
    { id: 'b', dateJoined: daysAgo(20) },
    { id: 'c', dateJoined: daysAgo(200) }
  ];
  const newIn = (period: any) => kpiGroups({ ...empty, talents }, period, now)
    .flatMap(group => group.kpis).find(kpi => kpi.key === 'talent-new')?.value;

  assert.equal(newIn('7d'), 1);
  assert.equal(newIn('30d'), 2);
  assert.equal(newIn('all'), 3);
});

test('an actionable number carries the way to act on it', () => {
  const groups = kpiGroups({ ...empty, requests: [{ id: 'r', status: 'New Request' }] }, '30d', now);
  const kpi = groups.flatMap(group => group.kpis).find(entry => entry.key === 'requests-new')!;
  assert.equal(kpi.tab, 'hiring-requests');
  assert.equal(kpi.query?.status, 'New Request');
  assert.equal(kpi.tone, 'warn');
});

test('a number nobody has to act on is not dressed up as urgent', () => {
  const groups = kpiGroups(empty, '30d', now);
  const kpi = groups.flatMap(group => group.kpis).find(entry => entry.key === 'requests-new')!;
  assert.notEqual(kpi.tone, 'warn');
});

// ─── Attention ──────────────────────────────────────────────────────────────

test('nothing wrong means nothing listed', () => {
  assert.deepEqual(attentionItems(empty, {}, now), []);
});

test('a request nobody answered inside the target is the most urgent thing there is', () => {
  const items = attentionItems({
    ...empty,
    requests: [
      { id: 'late', status: 'New Request', title: 'Backend Engineer', createdAt: hoursAgo(60) },
      { id: 'fresh', status: 'New Request', title: 'Designer', createdAt: hoursAgo(4) }
    ]
  }, {}, now);

  assert.equal(items.length, 1);
  assert.equal(items[0].severity, 0);
  assert.equal(items[0].subject, 'Backend Engineer');
  assert.match(items[0].title, /first response/i);
});

test('the oldest of equally urgent things comes first', () => {
  const items = attentionItems({
    ...empty,
    requests: [
      { id: 'a', status: 'New Request', title: 'A', createdAt: hoursAgo(60) },
      { id: 'b', status: 'New Request', title: 'B', createdAt: hoursAgo(300) }
    ]
  }, {}, now);
  assert.deepEqual(items.map(item => item.subject), ['B', 'A']);
});

test('an item with no date sorts last in its rank rather than first', () => {
  // An unknown age is not an emergency.
  const items = attentionItems({
    ...empty,
    requests: [
      { id: 'dated', status: 'Reviewing', title: 'Dated', createdAt: hoursAgo(50) },
      { id: 'undated', status: 'Reviewing', title: 'Undated' }
    ]
  }, {}, now);
  assert.deepEqual(items.map(item => item.subject), ['Dated', 'Undated']);
});

test('a closed request is never somebody\'s problem', () => {
  const items = attentionItems({
    ...empty,
    requests: [{ id: 'c', status: 'Closed', title: 'Done', createdAt: hoursAgo(900) }]
  }, {}, now);
  assert.deepEqual(items, []);
});

test('every kind of item carries a way to reach it', () => {
  const items = attentionItems({
    ...empty,
    requests: [{ id: 'r', status: 'Reviewing', title: 'R' }],
    offers: [{ id: 'o', status: 'submitted', role_title: 'O', created_at: hoursAgo(10) }],
    talents: [
      { id: 't', name: 'T', vettingStatus: 'Review', dateJoined: hoursAgo(10) },
      { id: 'v', name: 'V', vettingStatus: 'Vetted', dateJoined: hoursAgo(10) }
    ],
    interviews: [{ id: 'i', rescheduleRequested: true, talentName: 'I' }],
    contracts: [{ id: 'k', status: 'pending_signatures', roleTitle: 'K' }],
    supportTickets: [{ id: 's', status: 'Open', subject: 'S', createdAt: hoursAgo(100) }]
  }, {}, now);

  assert.ok(items.length >= 6);
  for (const item of items) {
    assert.ok(item.tab, `${item.id} has nowhere to go`);
    assert.ok(item.title && item.subject, `${item.id} is unreadable`);
  }
});

test('a fresh ticket is not nagged about', () => {
  const items = attentionItems({
    ...empty,
    supportTickets: [{ id: 's', status: 'Open', subject: 'New', createdAt: hoursAgo(2) }]
  }, {}, now);
  assert.deepEqual(items, []);
});

test('a high-priority ticket outranks an ordinary one', () => {
  const items = attentionItems({
    ...empty,
    supportTickets: [
      { id: 'low', status: 'Open', subject: 'Low', priority: 'Low', createdAt: hoursAgo(300) },
      { id: 'high', status: 'Open', subject: 'High', priority: 'High', createdAt: hoursAgo(60) }
    ]
  }, {}, now);
  assert.equal(items[0].subject, 'High');
});

test('the list is capped, so a bad week does not render two thousand rows', () => {
  const requests = Array.from({ length: 200 }, (_, index) => ({
    id: `r${index}`, status: 'New Request', title: `R${index}`, createdAt: hoursAgo(100)
  }));
  assert.ok(attentionItems({ ...empty, requests }, { limit: 25 }, now).length <= 25);
});

test('counts by kind are counts of what is listed', () => {
  const items = attentionItems({
    ...empty,
    requests: [{ id: 'r', status: 'Reviewing', title: 'R' }],
    talents: [{ id: 'v', name: 'V', vettingStatus: 'Vetted', dateJoined: hoursAgo(5) }]
  }, {}, now);
  const counts = attentionCounts(items);
  assert.equal(counts.request, 1);
  assert.equal(counts.talent, 1);
});

// ─── Funnels ────────────────────────────────────────────────────────────────

test('the funnel counts where things are, and every stage can be opened', () => {
  const stages = hiringFunnel(
    [{ status: 'New Request' }, { status: 'Sourcing Talent' }, { status: 'Sourcing Talent' }],
    [{ status: 'sent_to_talent' }],
    [{ status: 'Active' }]
  );
  assert.equal(stages.find(stage => stage.key === 'sourcing')?.count, 2);
  assert.equal(stages.find(stage => stage.key === 'offer')?.count, 1);
  assert.equal(stages.find(stage => stage.key === 'contract')?.count, 1);
  for (const stage of stages) assert.ok(stage.tab);
});

test('the talent funnel uses the statuses the database holds', () => {
  const stages = talentFunnel([
    { vettingStatus: 'Applied' }, { vettingStatus: 'Review' },
    { vettingStatus: 'Vetted' }, { vettingStatus: 'Deployed' }
  ]);
  assert.equal(stages.find(stage => stage.key === 'applied')?.count, 1);
  assert.equal(stages.find(stage => stage.key === 'vetted')?.count, 1);
  assert.equal(stages.find(stage => stage.key === 'deployed')?.count, 1);
});

// ─── Trends ─────────────────────────────────────────────────────────────────

test('a trend counts real rows into real buckets', () => {
  const rows = [
    { createdAt: daysAgo(1) }, { createdAt: daysAgo(1) }, { createdAt: daysAgo(3) }
  ];
  const series = trendSeries(rows, 'createdAt', '7d', now);
  assert.equal(series.reduce((total, point) => total + point.count, 0), 3);
  assert.equal(series.length, 7);
});

test('no data is a flat line of zeros, not an invented shape', () => {
  const series = trendSeries([], 'createdAt', '30d', now);
  assert.ok(series.length > 0);
  assert.ok(series.every(point => point.count === 0));
});

test('a row with no usable date is left out, not piled into the first bucket', () => {
  // Otherwise a seeded import appears as a spike on whichever day it loaded.
  const series = trendSeries(
    [{ createdAt: null }, { createdAt: 'nonsense' }, { createdAt: daysAgo(2) }],
    'createdAt', '7d', now
  );
  assert.equal(series.reduce((total, point) => total + point.count, 0), 1);
});

test('a row outside the window is not dragged into it', () => {
  const series = trendSeries([{ createdAt: daysAgo(400) }], 'createdAt', '30d', now);
  assert.equal(series.reduce((total, point) => total + point.count, 0), 0);
});

test('a long window buckets into weeks rather than ninety columns', () => {
  const series = trendSeries([], 'createdAt', '90d', now);
  assert.ok(series.length <= 14, `${series.length} buckets is unreadable`);
});

test('a reader function works as well as a field name', () => {
  const series = trendSeries(
    [{ nested: { at: daysAgo(1) } }],
    (row: any) => row.nested.at,
    '7d', now
  );
  assert.equal(series.reduce((total, point) => total + point.count, 0), 1);
});

// ─── The headline band, and the activity feed ───────────────────────────────

import {
  HEADLINE_KEYS, headlineKpis, secondaryGroups,
  activityKind, ACTIVITY_KINDS, filterActivity, activityCounts
} from './dashboard.ts';

const populated = () => ({
  talents: [
    { id: 't1', vettingStatus: 'Applied', createdAt: '2026-12-20T10:00:00Z' },
    { id: 't2', vettingStatus: 'Vetted', createdAt: '2026-12-18T10:00:00Z' }
  ],
  organizations: [{ id: 'c1', name: 'One', createdAt: '2026-12-01T10:00:00Z' }],
  requests: [{ id: 'r1', status: 'New Request', createdAt: '2026-12-19T10:00:00Z' }],
  interviews: [{ id: 'i1', status: 'confirmed', scheduledTime: '2027-01-05T10:00:00Z' }],
  offers: [{ id: 'o1', status: 'pending_admin_review', createdAt: '2026-12-20T10:00:00Z' }],
  contracts: [{ id: 'k1', status: 'Active', createdAt: '2026-12-10T10:00:00Z' }],
  supportTickets: [], matches: [], assessmentResults: [], invoices: []
});

test('every headline key is one kpiGroups actually produces', () => {
  // The band is picked by key. A renamed key would empty it silently, and
  // an empty headline looks like a platform with nothing in it.
  const groups = kpiGroups(populated() as any, 'all');
  const produced = new Set(groups.flatMap(g => g.kpis.map(k => k.key)));
  const missing = HEADLINE_KEYS.filter(key => !produced.has(key));
  assert.deepEqual(missing, [], `headline keys with no KPI behind them: ${missing.join(', ')}`);
});

test('the headline reads its figures from the groups, so the two cannot disagree', () => {
  const groups = kpiGroups(populated() as any, 'all');
  const headline = headlineKpis(groups);
  assert.equal(headline.length, HEADLINE_KEYS.length);
  for (const kpi of headline) {
    const original = groups.flatMap(g => g.kpis).find(k => k.key === kpi.key);
    assert.equal(kpi.value, original?.value, `${kpi.key} differs from its group`);
  }
});

test('a figure in the headline is not repeated in the sections below it', () => {
  const groups = kpiGroups(populated() as any, 'all');
  const below = secondaryGroups(groups).flatMap(g => g.kpis.map(k => k.key));
  for (const key of HEADLINE_KEYS) assert.ok(!below.includes(key), `${key} shown twice`);
});

test('a group emptied by the headline disappears rather than leaving a heading', () => {
  const groups = [{ id: 'g', label: 'G', kpis: [{ key: 'requests-open', label: 'x', value: 1 }] }];
  assert.deepEqual(secondaryGroups(groups as any), []);
});

test('activity is classified from entityType first', () => {
  assert.equal(activityKind({ entityType: 'interview', action: 'Anything' }), 'interview');
  assert.equal(activityKind({ entity_type: 'offer' }), 'offer');
  assert.equal(activityKind({ entityType: 'organization' }), 'client');
});

test('entries written before entityType existed fall back to their words', () => {
  assert.equal(activityKind({ action: 'Stage Decision: Application Screening' }), 'talent');
  assert.equal(activityKind({ action: 'Submit Candidates' }), 'hiring');
  assert.equal(activityKind({ action: 'Raise Support Ticket' }), 'other');
});

test('an entry nothing recognises is Other, not quietly filed under the first kind', () => {
  assert.equal(activityKind({ action: 'Something nobody wrote a rule for' }), 'other');
  assert.equal(activityKind({}), 'other');
});

test('every kind the classifier can return has a chip to filter by', () => {
  // Otherwise entries exist that no filter can reach.
  const chips = new Set(ACTIVITY_KINDS.map(k => k.key));
  const samples = [
    { entityType: 'talent' }, { entityType: 'organization' }, { entityType: 'request' },
    { entityType: 'interview' }, { entityType: 'offer' }, { entityType: 'contract' },
    { entityType: 'invoice' }, { entityType: 'user' }, { action: 'unknown' }
  ];
  for (const sample of samples) {
    assert.ok(chips.has(activityKind(sample)), `${activityKind(sample)} has no chip`);
  }
});

test('the feed comes back newest first', () => {
  const rows = [
    { id: 'a', timestamp: '2026-08-08T10:00:00Z' },
    { id: 'b', timestamp: '2026-11-11T10:00:00Z' },
    { id: 'c', timestamp: '2026-11-03T10:00:00Z' }
  ];
  assert.deepEqual(filterActivity(rows).map(r => r.id), ['b', 'c', 'a']);
});

test('an entry with no usable time sorts last, and is dropped by a period filter', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const rows = [{ id: 'dated', timestamp: '2026-12-21T10:00:00Z' }, { id: 'undated' }];
  assert.deepEqual(filterActivity(rows, {}, now).map(r => r.id), ['dated', 'undated']);
  // An entry that cannot be placed in time does not belong in a view
  // defined by time.
  assert.deepEqual(filterActivity(rows, { period: '7d' }, now).map(r => r.id), ['dated']);
});

test('the kind filter keeps only that kind', () => {
  const rows = [{ entityType: 'interview', timestamp: '2026-12-21T10:00:00Z' },
                { entityType: 'offer', timestamp: '2026-12-21T11:00:00Z' }];
  assert.equal(filterActivity(rows, { kind: 'offer' }).length, 1);
  assert.equal(filterActivity(rows, { kind: '' }).length, 2);
});

test('counts add up to the entries they came from', () => {
  const rows = [{ entityType: 'interview' }, { entityType: 'interview' }, { entityType: 'offer' }];
  const counts = activityCounts(rows);
  assert.equal(counts.interview, 2);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), rows.length);
});

test('an empty or missing feed is handled rather than thrown on', () => {
  assert.deepEqual(filterActivity([]), []);
  assert.deepEqual(filterActivity(undefined as any), []);
  assert.deepEqual(activityCounts(undefined as any), {});
});
