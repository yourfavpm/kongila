/**
 * Run with:  pnpm test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { candidateProgress, forPairing } from './candidateProgress.ts';

const MATCH = { id: 'm1', requestId: 'r1', talentId: 't1', status: 'shortlisted' };
const iv = (status: string) => ({ requestId: 'r1', talentId: 't1', status });
const offer = (status: string) => ({ requestId: 'r1', talentId: 't1', status });

test('an offer with the candidate closes the interview button', () => {
  // The reported problem: a client could open an interview request against
  // somebody who was deciding whether to accept a job.
  const progress = candidateProgress(MATCH, [iv('held')], [offer('sent_to_talent')]);
  assert.equal(progress.stage, 'offer_with_candidate');
  assert.equal(progress.canRequestInterview, false);
  assert.equal(progress.canMakeOffer, false);
  assert.equal(progress.waitingOn, 'The candidate');
  assert.match(String(progress.blockedReason), /with this candidate/);
});

test('an offer outranks whatever the interviews say', () => {
  // Offers are further along than interviews, so the stage shown is the offer
  // even where an interview is still sitting open.
  for (const stage of ['submitted', 'admin_approved', 'sent_to_talent', 'accepted']) {
    const progress = candidateProgress(MATCH, [iv('confirmed')], [offer(stage)]);
    assert.ok(progress.stage.startsWith('offer'), `${stage} read as ${progress.stage}`);
    assert.equal(progress.canRequestInterview, false, stage);
  }
});

test('each offer stage says whose move it is', () => {
  assert.equal(candidateProgress(MATCH, [], [offer('submitted')]).waitingOn, 'Kongila');
  assert.equal(candidateProgress(MATCH, [], [offer('sent_to_talent')]).waitingOn, 'The candidate');
  assert.equal(candidateProgress(MATCH, [], [offer('draft')]).waitingOn, 'You');
  // Accepted and declined are nobody's move.
  assert.equal(candidateProgress(MATCH, [], [offer('accepted')]).waitingOn, '');
  assert.equal(candidateProgress(MATCH, [], [offer('declined')]).waitingOn, '');
});

test('a draft offer can still be finished', () => {
  const progress = candidateProgress(MATCH, [], [offer('draft')]);
  assert.equal(progress.stage, 'offer_drafting');
  assert.equal(progress.canMakeOffer, true);
  assert.equal(progress.canRequestInterview, false);
});

test('a withdrawn or expired offer does not hold the candidate in place', () => {
  // Nothing came of it, so the candidate goes back to where they were.
  for (const dead of ['withdrawn', 'expired']) {
    const progress = candidateProgress(MATCH, [iv('held')], [offer(dead)]);
    assert.equal(progress.stage, 'interviewed', dead);
    assert.equal(progress.canRequestInterview, true, dead);
  }
});

test('a declined offer does hold them, because re-offering is a decision', () => {
  const progress = candidateProgress(MATCH, [iv('held')], [offer('declined')]);
  assert.equal(progress.stage, 'offer_declined');
  assert.equal(progress.canRequestInterview, false);
});

test('a second offer does not read as a step backwards', () => {
  // A redrafted offer alongside one already with the candidate shows the
  // furthest point reached, not whichever happens to be first in the array.
  const progress = candidateProgress(MATCH, [], [offer('draft'), offer('sent_to_talent')]);
  assert.equal(progress.stage, 'offer_with_candidate');
});

test('an interview already in progress closes the button too', () => {
  const requested = candidateProgress(MATCH, [iv('sent_to_talent')], []);
  assert.equal(requested.stage, 'interview_requested');
  assert.equal(requested.canRequestInterview, false);
  assert.match(String(requested.blockedReason), /already in progress/);

  const booked = candidateProgress(MATCH, [iv('confirmed')], []);
  assert.equal(booked.stage, 'interview_booked');
  assert.equal(booked.canRequestInterview, false);
  // An offer can be made off the back of a booked interview.
  assert.equal(booked.canMakeOffer, true);
});

test('a candidate who countered is waiting on the client', () => {
  assert.equal(candidateProgress(MATCH, [iv('talent_countered')], []).waitingOn, 'You');
  assert.equal(candidateProgress(MATCH, [iv('sent_to_talent')], []).waitingOn, 'Kongila');
});

test('once an interview has happened, both actions open up again', () => {
  const progress = candidateProgress(MATCH, [iv('held')], []);
  assert.equal(progress.stage, 'interviewed');
  assert.equal(progress.canRequestInterview, true);
  assert.equal(progress.canMakeOffer, true);
  assert.equal(progress.blockedReason, null);
});

test('a cancelled interview leaves the candidate where they started', () => {
  const progress = candidateProgress(MATCH, [iv('cancelled')], []);
  assert.equal(progress.stage, 'shortlisted');
  assert.equal(progress.canRequestInterview, true);
});

test('a rejected candidate offers nothing', () => {
  const progress = candidateProgress({ ...MATCH, status: 'rejected' }, [], []);
  assert.equal(progress.stage, 'not_selected');
  assert.equal(progress.canRequestInterview, false);
  assert.equal(progress.canShortlist, false);
  assert.equal(progress.canMakeOffer, false);
});

test('a proposed candidate is shortlisted first, and offered after', () => {
  const proposed = candidateProgress({ ...MATCH, status: 'proposed' }, [], []);
  assert.equal(proposed.stage, 'proposed');
  assert.equal(proposed.canShortlist, true);
  assert.equal(proposed.canRequestInterview, true);
  assert.equal(proposed.canMakeOffer, false);

  const shortlisted = candidateProgress(MATCH, [], []);
  assert.equal(shortlisted.canShortlist, false);
  assert.equal(shortlisted.canMakeOffer, true);
});

test('every stage has a label and a blocked reason wherever something is shut', () => {
  const cases = [
    candidateProgress(MATCH, [], []),
    candidateProgress(MATCH, [iv('confirmed')], []),
    candidateProgress(MATCH, [], [offer('sent_to_talent')]),
    candidateProgress({ ...MATCH, status: 'rejected' }, [], [])
  ];
  for (const progress of cases) {
    assert.ok(progress.label.length > 0, progress.stage);
    if (!progress.canRequestInterview) {
      assert.ok(progress.blockedReason, `${progress.stage} shuts the button and says nothing`);
    }
  }
});

test('rows are matched to one candidate on one request', () => {
  const rows = [
    { requestId: 'r1', talentId: 't1', status: 'a' },
    { request_id: 'r1', talent_id: 't1', status: 'b' },
    { requestId: 'r1', talentId: 't2', status: 'c' },
    { requestId: 'r2', talentId: 't1', status: 'd' }
  ];
  assert.deepEqual(forPairing(rows, 'r1', 't1').map(r => r.status), ['a', 'b']);
  assert.deepEqual(forPairing(rows, 'r9', 't9'), []);
  assert.deepEqual(forPairing([], 'r1', 't1'), []);
});

test('no data at all is a proposed candidate, not a crash', () => {
  const progress = candidateProgress({}, undefined as any, undefined as any);
  assert.equal(progress.stage, 'proposed');
  assert.equal(progress.canRequestInterview, true);
});
