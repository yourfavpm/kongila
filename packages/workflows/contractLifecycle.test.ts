import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  contractState,
  describeContractState,
  nextStepFor,
  canGenerateInvoice,
  invoiceBlockedReason,
  lifecycleIndex,
  matchesFilter,
  stateCounts,
  CONTRACT_STATES,
  LIFECYCLE_STEPS
} from './contractLifecycle.ts';

/**
 * One word per contract, derived from the two documents and the row.
 *
 * The overview showed contracts.status, which is 'pending' for everything
 * from "nothing attached" to "waiting on one signature".
 */

/** A document in a given state, built from what statusOf actually reads. */
function doc(audience: 'client' | 'talent', state: string) {
  switch (state) {
    case 'awaiting_upload':
      return { audience };
    case 'ready_to_send':
      return { audience, issuedFileUrl: 'issued.pdf' };
    case 'sent':
      return { audience, issuedFileUrl: 'issued.pdf', sentAt: '2026-12-01T00:00:00Z' };
    case 'returned':
      return { audience, issuedFileUrl: 'issued.pdf', sentAt: '2026-12-01T00:00:00Z', signedFileUrl: 'signed.pdf' };
    case 'approved':
      return { audience, status: 'approved', issuedFileUrl: 'issued.pdf', signedFileUrl: 'signed.pdf' };
    case 'rejected':
      return { audience, status: 'rejected', issuedFileUrl: 'issued.pdf', sentAt: '2026-12-01T00:00:00Z' };
    case 'void':
      return { audience, status: 'void' };
    default:
      throw new Error(`no fixture for ${state}`);
  }
}

const pair = (client: string, talent: string) => [doc('client', client), doc('talent', talent)];

// ─── The table in the brief ──────────────────────────────────────────────────

test('nothing attached is preparation', () => {
  assert.equal(contractState({ documents: pair('awaiting_upload', 'awaiting_upload') }), 'preparation');
});

test('attached but not sent is still preparation', () => {
  assert.equal(contractState({ documents: pair('ready_to_send', 'ready_to_send') }), 'preparation');
});

test('one sent, one not, is awaiting signatures', () => {
  assert.equal(contractState({ documents: pair('sent', 'awaiting_upload') }), 'awaiting_signatures');
});

test('a returned copy outranks whatever the other side is doing', () => {
  assert.equal(contractState({ documents: pair('returned', 'sent') }), 'pending_review');
  assert.equal(contractState({ documents: pair('sent', 'returned') }), 'pending_review');
});

test('one approved and one still out is partially executed', () => {
  assert.equal(contractState({ documents: pair('approved', 'sent') }), 'partially_executed');
});

test('one approved and one returned is pending review, not partially executed', () => {
  // The next move belongs to an operator, and that is what the row should say.
  assert.equal(contractState({ documents: pair('approved', 'returned') }), 'pending_review');
});

test('both approved is ready for invoice', () => {
  assert.equal(contractState({ documents: pair('approved', 'approved') }), 'ready_for_invoice');
});

test('both approved with an invoice already raised is invoiced', () => {
  assert.equal(
    contractState({ documents: pair('approved', 'approved'), invoiced: true }),
    'invoiced'
  );
});

test('a rejected copy is waiting on the party, same as one just sent', () => {
  assert.equal(contractState({ documents: pair('rejected', 'sent') }), 'awaiting_signatures');
});

// ─── The row status wins where it is a fact about the engagement ─────────────

test('an active contract reads active whatever its documents say', () => {
  assert.equal(
    contractState({ rowStatus: 'active', documents: pair('awaiting_upload', 'awaiting_upload') }),
    'active'
  );
});

test('a terminated contract is not ready for invoice because both copies are approved', () => {
  assert.equal(
    contractState({ rowStatus: 'terminated', documents: pair('approved', 'approved') }),
    'terminated'
  );
});

test('ended and closed are the same thing to a reader', () => {
  for (const row of ['ended', 'closed']) {
    assert.equal(contractState({ rowStatus: row, documents: pair('approved', 'approved') }), 'ended');
  }
});

test('a row status nobody recognises does not override the documents', () => {
  assert.equal(
    contractState({ rowStatus: 'pending', documents: pair('approved', 'approved') }),
    'ready_for_invoice'
  );
});

test('no documents at all is preparation, not a crash', () => {
  assert.equal(contractState({}), 'preparation');
  assert.equal(contractState({ documents: [] }), 'preparation');
  assert.equal(contractState({ documents: null }), 'preparation');
});

// ─── Invoice gating ──────────────────────────────────────────────────────────

test('an invoice is only available when both sides are approved', () => {
  assert.equal(canGenerateInvoice({ documents: pair('approved', 'approved') }), true);
  assert.equal(canGenerateInvoice({ documents: pair('approved', 'returned') }), false);
  assert.equal(canGenerateInvoice({ documents: pair('approved', 'sent') }), false);
  assert.equal(canGenerateInvoice({ documents: pair('returned', 'returned') }), false);
});

test('the reason names the party still outstanding', () => {
  assert.match(
    invoiceBlockedReason({ documents: pair('approved', 'sent') }) || '',
    /candidate contract has been approved/
  );
  assert.match(
    invoiceBlockedReason({ documents: pair('sent', 'approved') }) || '',
    /client contract has been approved/
  );
  assert.match(
    invoiceBlockedReason({ documents: pair('sent', 'sent') }) || '',
    /both the client and candidate/
  );
});

test('no reason is given when there is nothing blocking it', () => {
  assert.equal(invoiceBlockedReason({ documents: pair('approved', 'approved') }), null);
});

test('an already invoiced contract says so rather than offering another', () => {
  assert.match(
    invoiceBlockedReason({ documents: pair('approved', 'approved'), invoiced: true }) || '',
    /already exists/
  );
});

// ─── The next step ───────────────────────────────────────────────────────────

test('the next step names what to do, not only who is being waited on', () => {
  assert.equal(nextStepFor({ documents: pair('awaiting_upload', 'awaiting_upload') }), 'Attach both contracts');
  assert.match(nextStepFor({ documents: pair('ready_to_send', 'awaiting_upload') }), /Attach the contract for the candidate/);
  assert.match(nextStepFor({ documents: pair('ready_to_send', 'sent') }), /Send the contract to the client/);
  assert.match(nextStepFor({ documents: pair('sent', 'sent') }), /Waiting on a signed copy from the client and the candidate/);
  assert.match(nextStepFor({ documents: pair('returned', 'approved') }), /Review the signed copy from the client/);
  assert.equal(nextStepFor({ documents: pair('approved', 'approved') }), 'Generate the invoice');
  assert.equal(nextStepFor({ documents: pair('approved', 'approved'), invoiced: true }), 'Activate the contract');
  assert.equal(nextStepFor({ rowStatus: 'active', documents: [] }), 'Nothing to do');
});

test('sending outranks waiting, because it is the thing an operator can do now', () => {
  // One ready to send and one already out: the actionable half wins.
  assert.match(nextStepFor({ documents: pair('ready_to_send', 'sent') }), /^Send/);
});

// ─── The tracker and the filters ─────────────────────────────────────────────

test('the tracker advances with the state and does not run backwards', () => {
  const order = [
    pair('awaiting_upload', 'awaiting_upload'),
    pair('sent', 'awaiting_upload'),
    pair('approved', 'sent'),
    pair('approved', 'returned'),
    pair('approved', 'approved')
  ];
  // preparation, awaiting_signatures, partially_executed, pending_review, ready_for_invoice
  const seen = order.map(documents => lifecycleIndex({ documents }));
  assert.deepEqual(seen, [0, 1, 2, 3, 4]);
});

test('an ended contract sits past the end of the tracker', () => {
  assert.equal(lifecycleIndex({ rowStatus: 'ended' }), LIFECYCLE_STEPS.length);
});

test('the open filter hides what is finished and nothing else', () => {
  assert.equal(matchesFilter({ documents: pair('sent', 'sent') }, 'open'), true);
  assert.equal(matchesFilter({ rowStatus: 'ended' }, 'open'), false);
  assert.equal(matchesFilter({ rowStatus: 'terminated' }, 'open'), false);
  assert.equal(matchesFilter({ rowStatus: 'active' }, 'open'), true);
});

test('all matches everything, including an empty filter', () => {
  for (const filter of ['all', '']) {
    assert.equal(matchesFilter({ rowStatus: 'terminated' }, filter), true);
  }
});

test('a filter matches exactly the state it names', () => {
  assert.equal(matchesFilter({ documents: pair('approved', 'approved') }, 'ready_for_invoice'), true);
  assert.equal(matchesFilter({ documents: pair('approved', 'sent') }, 'ready_for_invoice'), false);
});

test('the counts add up to the number of contracts', () => {
  const rows = [
    { documents: pair('awaiting_upload', 'awaiting_upload') },
    { documents: pair('sent', 'sent') },
    { documents: pair('approved', 'returned') },
    { documents: pair('approved', 'approved') },
    { rowStatus: 'active' }
  ];
  const counts = stateCounts(rows);
  assert.equal(counts.all, 5);
  assert.equal(counts.preparation, 1);
  assert.equal(counts.awaiting_signatures, 1);
  assert.equal(counts.pending_review, 1);
  assert.equal(counts.ready_for_invoice, 1);
  assert.equal(counts.active, 1);

  const summed = CONTRACT_STATES.reduce((total, state) => total + counts[state], 0);
  assert.equal(summed, counts.all, 'every contract lands in exactly one state');
});

test('every state has a label somebody can read', () => {
  for (const state of CONTRACT_STATES) {
    const label = describeContractState(state);
    assert.ok(label && label !== state, `${state} has no label`);
  }
});
