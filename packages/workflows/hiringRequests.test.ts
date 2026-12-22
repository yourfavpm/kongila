/**
 * Run with:  pnpm test
 *
 * hiringRequests.ts imports nothing, so this runs under node --test.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  REQUEST_STATUSES,
  STAGES,
  normalizeStatus,
  stageFor,
  boardStages,
  stageIndex,
  requestTiming,
  durationLabel,
  priorityOf,
  needsAttention,
  matchesFilters,
  sortRequests,
  orderWithinStage,
  requestMetrics,
  filtersForMetric,
  requestReference,
  hasActiveFilters,
  EMPTY_FILTERS,
  FIRST_RESPONSE_TARGET_HOURS
} from './hiringRequests.ts';

const now = new Date('2026-12-22T12:00:00Z');
const hoursAgo = (hours: number) =>
  new Date(now.getTime() - hours * 3_600_000).toISOString();

// ─── Statuses ───────────────────────────────────────────────────────────────

test('the stages are the database statuses, one to one', () => {
  // The whole risk in a redesign like this is inventing a status the
  // transition table does not have, so a request lands somewhere the server
  // will not let it leave.
  assert.deepEqual(STAGES.map(stage => stage.key), [...REQUEST_STATUSES]);
});

test('a status arrives in any spelling and resolves to one of the eight', () => {
  assert.equal(normalizeStatus('sourcing_talent'), 'Sourcing Talent');
  assert.equal(normalizeStatus('CLIENT INTERVIEW'), 'Client Interview');
  assert.equal(normalizeStatus('new-request'), 'New Request');
  // Something nobody recognises is treated as new rather than hidden.
  assert.equal(normalizeStatus('wibble'), 'New Request');
  assert.equal(normalizeStatus(null), 'New Request');
});

test('closed is terminal and off the board unless asked for', () => {
  assert.equal(stageFor('Closed').terminal, true);
  assert.ok(!boardStages().some(stage => stage.terminal));
  assert.ok(boardStages(true).some(stage => stage.key === 'Closed'));
});

test('stages are ordered, so a request can be placed on a trail', () => {
  assert.ok(stageIndex('New Request') < stageIndex('Sourcing Talent'));
  assert.ok(stageIndex('Sourcing Talent') < stageIndex('Onboarding'));
});

// ─── Time ───────────────────────────────────────────────────────────────────

test('the first-response clock stops once somebody has looked', () => {
  // The board kept counting for ever, so a request in Onboarding showed as
  // four hundred hours breached and the breach count was meaningless.
  const old = { createdAt: hoursAgo(400), status: 'Onboarding' };
  assert.equal(requestTiming(old, now).sla, 'met');

  const ignored = { createdAt: hoursAgo(400), status: 'New Request' };
  assert.equal(requestTiming(ignored, now).sla, 'overdue');
});

test('the thresholds are the ones the board already used, not new ones', () => {
  assert.equal(FIRST_RESPONSE_TARGET_HOURS, 48);
  assert.equal(requestTiming({ createdAt: hoursAgo(10), status: 'New Request' }, now).sla, 'on_track');
  assert.equal(requestTiming({ createdAt: hoursAgo(40), status: 'New Request' }, now).sla, 'at_risk');
  assert.equal(requestTiming({ createdAt: hoursAgo(60), status: 'New Request' }, now).sla, 'overdue');
});

test('time in stage is reported, and never judged against an invented target', () => {
  const timing = requestTiming(
    { createdAt: hoursAgo(300), stageSince: hoursAgo(5), status: 'Sourcing Talent' },
    now
  );
  assert.equal(Math.round(timing.stageHours as number), 5);
  // No SLA exists for time in stage, so none is asserted.
  assert.equal(timing.sla, 'met');
  assert.equal(timing.hoursRemaining, null);
});

test('a request that never moved reports its age as its time in stage', () => {
  const timing = requestTiming({ createdAt: hoursAgo(9), status: 'New Request' }, now);
  assert.equal(Math.round(timing.stageHours as number), 9);
});

test('a request with no date is not tracked rather than instantly overdue', () => {
  const timing = requestTiming({ status: 'New Request' }, now);
  assert.equal(timing.sla, 'not_tracked');
  assert.equal(timing.ageHours, null);
});

test('durations read the way people say them', () => {
  assert.equal(durationLabel(0.5), '30m');
  assert.equal(durationLabel(19), '19h');
  assert.equal(durationLabel(76), '3d 4h');
  assert.equal(durationLabel(72), '3d');
  assert.equal(durationLabel(null), null);
});

// ─── Attention ──────────────────────────────────────────────────────────────

test('an unowned request waiting on Kongila needs attention', () => {
  assert.equal(needsAttention(
    { createdAt: hoursAgo(2), status: 'Sourcing Talent', assignedAccountManagerId: '' }, now
  ), true);
});

test('an unowned request waiting on the client is nobody\'s problem yet', () => {
  // Chasing an unassigned request that is sitting with the client is work
  // that cannot be done, and a list full of it is a list people stop reading.
  assert.equal(needsAttention(
    { createdAt: hoursAgo(2), status: 'Candidates Ready', assignedAccountManagerId: '' }, now
  ), false);
});

test('a closed request never needs attention', () => {
  assert.equal(needsAttention(
    { createdAt: hoursAgo(900), status: 'Closed', assignedAccountManagerId: '' }, now
  ), false);
});

test('an owned but overdue request still needs attention', () => {
  assert.equal(needsAttention(
    { createdAt: hoursAgo(60), status: 'New Request', assignedAccountManagerId: 'u1' }, now
  ), true);
});

// ─── Filtering ──────────────────────────────────────────────────────────────

const rows = [
  { id: 'a1b2c3d4', title: 'Backend Engineer', clientId: 'c1', clientName: 'Acme',
    status: 'New Request', urgency: 'ASAP', createdAt: hoursAgo(60), assignedAccountManagerId: '' },
  { id: 'e5f6a7b8', title: 'Designer', clientId: 'c2', clientName: 'Globex',
    status: 'Sourcing Talent', urgency: 'Normal', createdAt: hoursAgo(10), assignedAccountManagerId: 'u1' },
  { id: 'c9d0e1f2', title: 'Support Lead', clientId: 'c1', clientName: 'Acme',
    status: 'Candidates Ready', urgency: 'High', createdAt: hoursAgo(200), assignedAccountManagerId: 'u2' },
  { id: 'aaaabbbb', title: 'Old Role', clientId: 'c3', clientName: 'Initech',
    status: 'Closed', urgency: 'Normal', createdAt: hoursAgo(900), assignedAccountManagerId: 'u1' }
];

const keep = (filters: any) => rows.filter(row => matchesFilters(row, { ...EMPTY_FILTERS, ...filters }, now));

test('search covers role, client and reference', () => {
  assert.equal(keep({ search: 'backend' }).length, 1);
  assert.equal(keep({ search: 'acme' }).length, 2);
  assert.equal(keep({ search: 'a1b2c3' }).length, 1);
});

test('filters stack rather than replacing one another', () => {
  assert.equal(keep({ clientId: 'c1', priority: 'ASAP' }).length, 1);
  assert.equal(keep({ clientId: 'c1', priority: 'High' }).length, 1);
  assert.equal(keep({ clientId: 'c2', priority: 'ASAP' }).length, 0);
});

test('unassigned is its own filter, not a search for an empty string', () => {
  assert.equal(keep({ assigneeId: 'unassigned' }).length, 1);
  assert.equal(keep({ assigneeId: 'u1' }).length, 2);
});

test('the attention filter finds what somebody has to do today', () => {
  const found = keep({ condition: 'attention' });
  // Overdue and unowned.
  assert.deepEqual(found.map(row => row.title), ['Backend Engineer']);
});

test('overdue is only the ones past first response', () => {
  assert.deepEqual(keep({ condition: 'overdue' }).map(row => row.title), ['Backend Engineer']);
});

test('a date filter keeps what was raised on or after it', () => {
  const found = keep({ since: hoursAgo(50) });
  assert.deepEqual(found.map(row => row.title), ['Designer']);
});

test('an untouched filter set counts as no filters, so Reset can hide', () => {
  assert.equal(hasActiveFilters(EMPTY_FILTERS), false);
  assert.equal(hasActiveFilters({ ...EMPTY_FILTERS, search: 'x' }), true);
  assert.equal(hasActiveFilters({ ...EMPTY_FILTERS, condition: 'overdue' }), true);
});

// ─── Sorting ────────────────────────────────────────────────────────────────

test('priority sorting puts ASAP first and the longest wait inside it', () => {
  const sorted = sortRequests(rows, 'priority', now);
  assert.equal(priorityOf(sorted[0]), 'ASAP');
  assert.equal(priorityOf(sorted[1]), 'High');
});

test('New reads newest first; every other lane is a queue', () => {
  const newLane = [
    { id: '1', status: 'New Request', urgency: 'Normal', createdAt: hoursAgo(50) },
    { id: '2', status: 'New Request', urgency: 'Normal', createdAt: hoursAgo(2) }
  ];
  assert.deepEqual(orderWithinStage(newLane, 'New Request').map(r => r.id), ['2', '1']);

  const sourcing = [
    { id: '1', status: 'Sourcing Talent', urgency: 'Normal', createdAt: hoursAgo(50) },
    { id: '2', status: 'Sourcing Talent', urgency: 'Normal', createdAt: hoursAgo(2) }
  ];
  assert.deepEqual(orderWithinStage(sourcing, 'Sourcing Talent').map(r => r.id), ['1', '2']);
});

test('ASAP jumps the queue in either direction', () => {
  const lane = [
    { id: 'old', status: 'Sourcing Talent', urgency: 'Normal', createdAt: hoursAgo(100) },
    { id: 'urgent', status: 'Sourcing Talent', urgency: 'ASAP', createdAt: hoursAgo(1) }
  ];
  assert.equal(orderWithinStage(lane, 'Sourcing Talent')[0].id, 'urgent');
});

// ─── Metrics ────────────────────────────────────────────────────────────────

test('the numbers across the top come from the rows, not from a constant', () => {
  const metrics = requestMetrics(rows, now);
  assert.equal(metrics.open, 3);
  assert.equal(metrics.awaitingReview, 1);
  assert.equal(metrics.sourcing, 1);
  assert.equal(metrics.withClient, 1);
  assert.equal(metrics.overdue, 1);
  assert.equal(metrics.needsAttention, 1);
});

test('a metric becomes the filter it describes', () => {
  assert.equal(filtersForMetric('awaitingReview').status, 'New Request');
  assert.equal(filtersForMetric('overdue').condition, 'overdue');
  assert.equal(hasActiveFilters(filtersForMetric('open')), false);
});

// ─── References ─────────────────────────────────────────────────────────────

test('a request has something two people can say on a call', () => {
  assert.equal(requestReference('a1b2c3d4-0000-0000-0000-000000000000'), 'REQ-A1B2C3');
  assert.equal(requestReference('7b3f'), 'REQ-7B3F00');
  assert.equal(requestReference(null), 'REQ-------');
});

test('a reference is stable for the same id', () => {
  const id = 'e5f6a7b8-1111-2222-3333-444444444444';
  assert.equal(requestReference(id), requestReference(id));
});
