import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REMOTE_READINESS_ITEM_KEYS,
  readRemoteReadiness,
  missingUploads,
  candidateMayUpload,
  submissionProblem,
  reviewProblem,
  applyReview,
  type RemoteReadinessRecord
} from './remoteReadiness.ts';

const UPLOAD = { url: 'https://x/storage/v1/object/sign/documents/t1/remote-readiness/a.jpg', uploadedAt: 'now' };

function withAllUploads(status: RemoteReadinessRecord['status']): RemoteReadinessRecord {
  const uploads: any = {};
  for (const key of REMOTE_READINESS_ITEM_KEYS) uploads[key] = UPLOAD;
  return { status, uploads };
}

function allAdequate() {
  const items: any = {};
  for (const key of REMOTE_READINESS_ITEM_KEYS) items[key] = { verdict: 'adequate' };
  return items;
}

test('a missing or malformed column reads as nothing requested', () => {
  assert.equal(readRemoteReadiness(null).status, 'not_requested');
  assert.equal(readRemoteReadiness('nonsense').status, 'not_requested');
  assert.equal(readRemoteReadiness({ status: 'made_up' }).status, 'not_requested');
});

test('a known status is kept', () => {
  assert.equal(readRemoteReadiness({ status: 'submitted' }).status, 'submitted');
});

test('the candidate cannot upload until asked', () => {
  assert.equal(candidateMayUpload({ status: 'not_requested' }), false);
  assert.equal(candidateMayUpload({ status: 'requested' }), true);
  assert.equal(candidateMayUpload({ status: 'changes_requested' }), true);
  assert.equal(candidateMayUpload({ status: 'submitted' }), false);
  assert.equal(candidateMayUpload({ status: 'approved' }), false);
});

test('missing uploads are named', () => {
  const record: RemoteReadinessRecord = { status: 'requested', uploads: { workspace: UPLOAD } };
  const missing = missingUploads(record);
  assert.equal(missing.length, REMOTE_READINESS_ITEM_KEYS.length - 1);
  assert.ok(!missing.includes('workspace'));
});

test('a part-finished submission says what is left', () => {
  const problem = submissionProblem({ status: 'requested', uploads: { workspace: UPLOAD } });
  assert.ok(problem && problem.includes('Still to upload'));
});

test('a complete submission has no problem', () => {
  assert.equal(submissionProblem(withAllUploads('requested')), null);
});

test('an approved candidate cannot upload again', () => {
  const problem = submissionProblem(withAllUploads('approved'));
  assert.ok(problem && problem.includes('already been accepted'));
});

test('a review needs something submitted', () => {
  const problem = reviewProblem({ status: 'requested' }, { decision: 'approve', items: allAdequate(), score: 80 });
  assert.ok(problem && problem.includes('nothing submitted'));
});

test('every item must be marked', () => {
  const items: any = allAdequate();
  delete items.power;
  const problem = reviewProblem(withAllUploads('submitted'), { decision: 'approve', items, score: 80 });
  assert.ok(problem && problem.includes('Power backup'));
});

test('an inadequate item needs a reason, because the candidate reads it', () => {
  const items: any = allAdequate();
  items.internet = { verdict: 'inadequate' };
  const problem = reviewProblem(withAllUploads('submitted'), { decision: 'request_changes', items });
  assert.ok(problem && problem.includes('what is wrong'));
});

test('approving without a score is refused, because stage 4 is scored', () => {
  const problem = reviewProblem(withAllUploads('submitted'), { decision: 'approve', items: allAdequate() });
  assert.ok(problem && problem.includes('score'));
});

test('a score outside 0 to 100 is refused', () => {
  const problem = reviewProblem(withAllUploads('submitted'), { decision: 'approve', items: allAdequate(), score: 140 });
  assert.ok(problem && problem.includes('between 0 and 100'));
});

test('a score of zero is a verdict, not an absence', () => {
  assert.equal(reviewProblem(withAllUploads('submitted'), { decision: 'approve', items: allAdequate(), score: 0 }), null);
});

test('asking for changes with nothing marked inadequate is refused', () => {
  const problem = reviewProblem(withAllUploads('submitted'), { decision: 'request_changes', items: allAdequate() });
  assert.ok(problem && problem.includes('at least one item inadequate'));
});

test('approving records the score and the reviewer', () => {
  const record = applyReview(withAllUploads('submitted'), { decision: 'approve', items: allAdequate(), score: 72 }, 'ops@kongila.com', 'T');
  assert.equal(record.status, 'approved');
  assert.equal(record.review?.score, 72);
  assert.equal(record.review?.reviewedBy, 'ops@kongila.com');
  assert.equal(record.history?.at(-1)?.event, 'approved');
});

test('asking for changes carries no score', () => {
  const items: any = allAdequate();
  items.power = { verdict: 'inadequate', note: 'The photo shows a socket, not a backup.' };
  const record = applyReview(withAllUploads('submitted'), { decision: 'request_changes', items }, 'ops@kongila.com', 'T');
  assert.equal(record.status, 'changes_requested');
  assert.equal(record.review?.score, undefined);
  assert.equal(record.history?.at(-1)?.event, 'changes_requested');
});

test('the uploads already accepted survive a round of changes', () => {
  const items: any = allAdequate();
  items.power = { verdict: 'inadequate', note: 'Not a backup.' };
  const record = applyReview(withAllUploads('submitted'), { decision: 'request_changes', items }, 'ops', 'T');
  assert.equal(Object.keys(record.uploads || {}).length, REMOTE_READINESS_ITEM_KEYS.length);
});
