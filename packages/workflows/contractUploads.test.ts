import test from 'node:test';
import assert from 'node:assert/strict';

import {
  statusOf,
  uploadTransition,
  partyCanSee,
  partyCanReturn,
  isExecuted,
  whatIsOutstanding,
  nextAction,
  daysWithParty,
  describeStatus,
  type UploadedDocument
} from './contractUploads.ts';

const doc = (over: Partial<UploadedDocument> = {}): UploadedDocument =>
  ({ audience: 'client', ...over } as UploadedDocument);

// ─── Working out where a document has got to ─────────────────────────────────

test('nothing attached is awaiting upload, whatever the column says', () => {
  assert.equal(statusOf(doc()), 'awaiting_upload');
  assert.equal(statusOf(doc({ status: 'ready_to_send' })), 'awaiting_upload',
    'a row marked ready with no file is one somebody cleared the file from');
});

test('attached but not sent is ready to send, and the party cannot see it', () => {
  const row = doc({ issuedFileUrl: 'storage://a.pdf' });
  assert.equal(statusOf(row), 'ready_to_send');
  assert.equal(partyCanSee(row), false);
});

test('sent is sent, and the party can download and return it', () => {
  const row = doc({ issuedFileUrl: 'storage://a.pdf', sentAt: '2026-12-01T09:00:00Z' });
  assert.equal(statusOf(row), 'sent');
  assert.equal(partyCanSee(row), true);
  assert.equal(partyCanReturn(row), true);
});

test('a signed copy makes it returned, even before anybody marks it', () => {
  const row = doc({
    issuedFileUrl: 'storage://a.pdf', sentAt: '2026-12-01T09:00:00Z',
    signedFileUrl: 'storage://a-signed.pdf'
  });
  assert.equal(statusOf(row), 'returned');
  assert.equal(partyCanReturn(row), false, 'they have returned it; a second upload needs a rejection first');
});

test('approved needs both the mark and the file', () => {
  assert.equal(statusOf(doc({
    issuedFileUrl: 'a', sentAt: 'x', signedFileUrl: 'b', status: 'approved'
  })), 'approved');

  assert.equal(statusOf(doc({ issuedFileUrl: 'a', sentAt: 'x', status: 'approved' })), 'sent',
    'approved with no signed copy is not approved');
});

test('a rejected copy goes back to the party, who can return another', () => {
  const row = doc({ issuedFileUrl: 'a', sentAt: 'x', signedFileUrl: 'b', status: 'rejected' });
  assert.equal(statusOf(row), 'rejected');
  assert.equal(partyCanSee(row), true);
  assert.equal(partyCanReturn(row), true);
});

// ─── Transitions ─────────────────────────────────────────────────────────────

test('a contract cannot be sent before it is attached, and says so plainly', () => {
  const result = uploadTransition('awaiting_upload', 'sent');
  assert.equal(result.ok, false);
  assert.match(String(result.error), /Attach the contract before sending/);
});

test('the file can be swapped right up until it is sent', () => {
  assert.equal(uploadTransition('ready_to_send', 'ready_to_send').ok, true);
});

test('a corrected contract can be re-issued after it has gone out', () => {
  assert.equal(uploadTransition('sent', 'ready_to_send').ok, true);
});

test('nothing can be approved without a signed copy', () => {
  const result = uploadTransition('sent', 'approved');
  assert.equal(result.ok, false);
  assert.match(String(result.error), /no signed copy to approve/);
});

test('an approved document is final', () => {
  const result = uploadTransition('approved', 'ready_to_send');
  assert.equal(result.ok, false);
  assert.match(String(result.error), /Issue a new contract/);
});

test('a withdrawn document stays withdrawn', () => {
  assert.equal(uploadTransition('void', 'sent').ok, false);
});

test('a state that does not exist is refused by name', () => {
  assert.match(String(uploadTransition('sent', 'countersigned').error), /not a state/);
});

// ─── Executed ────────────────────────────────────────────────────────────────

const approved = (audience: 'client' | 'talent'): UploadedDocument =>
  doc({ audience, issuedFileUrl: 'a', sentAt: 'x', signedFileUrl: 'b', status: 'approved' });

test('a contract is executed only when both parties are approved', () => {
  assert.equal(isExecuted([approved('client'), approved('talent')]), true);
  assert.equal(isExecuted([approved('client')]), false, 'one party is not a contract');
  assert.equal(isExecuted([
    approved('client'),
    doc({ audience: 'talent', issuedFileUrl: 'a', sentAt: 'x', signedFileUrl: 'b' })
  ]), false, 'a returned copy nobody has checked is not approved');
});

test('an empty set is not executed', () => {
  assert.equal(isExecuted([]), false);
});

// ─── Who is holding it up ────────────────────────────────────────────────────

test('both sides outstanding names both, and what each is waiting on', () => {
  const line = whatIsOutstanding([
    doc({ audience: 'client', issuedFileUrl: 'a', sentAt: 'x' }),
    doc({ audience: 'talent' })
  ]);
  assert.match(String(line), /the client has not returned a signed copy/);
  assert.match(String(line), /the candidate's contract has not been attached/);
});

test('a signed copy waiting to be checked says so, because that one is on us', () => {
  const line = whatIsOutstanding([
    approved('client'),
    doc({ audience: 'talent', issuedFileUrl: 'a', sentAt: 'x', signedFileUrl: 'b' })
  ]);
  assert.match(String(line), /waiting to be approved/);
});

test('nothing outstanding once both are approved', () => {
  assert.equal(whatIsOutstanding([approved('client'), approved('talent')]), null);
});

// ─── What to do next ─────────────────────────────────────────────────────────

test('the next action is named for the job, not for the state', () => {
  assert.equal(nextAction(doc())?.label, 'Attach the contract');
  assert.equal(nextAction(doc({ issuedFileUrl: 'a' }))?.label, 'Send it');
  assert.equal(nextAction(doc({ issuedFileUrl: 'a', sentAt: 'x' }))?.label, 'Chase it');
  assert.equal(nextAction(doc({ issuedFileUrl: 'a', sentAt: 'x', signedFileUrl: 'b' }))?.label,
    'Approve the signed copy');
});

test('an approved document needs nothing doing to it', () => {
  assert.equal(nextAction(approved('client')), null);
});

// ─── How long it has been sitting there ──────────────────────────────────────

test('days with the party counts only while they have it', () => {
  const sentAt = new Date('2026-11-20T00:00:00Z').toISOString();
  assert.equal(
    daysWithParty(doc({ issuedFileUrl: 'a', sentAt }), new Date('2026-12-01T00:00:00Z')), 11);
  assert.equal(daysWithParty(approved('client')), null);
  assert.equal(daysWithParty(doc()), null);
});

test('every state has words for it', () => {
  assert.equal(describeStatus('returned'), 'Signed copy received, waiting on you');
});
