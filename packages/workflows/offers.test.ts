/**
 * Run with:  pnpm test
 *
 * offers.ts imports nothing, so this runs under node --test directly.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeOfferStage,
  offerTransition,
  describeOfferStage,
  offerTrailPosition,
  isOpenOffer,
  isLiveOffer,
  OFFER_TRAIL,
  offerHeadlineAmount,
  offerContractValue,
  offerCommercialProblem,
  offerTakeHome,
  salaryConsistency,
  offerTermsFingerprint,
  dispatchBlockedReason
} from './offers.ts';

test('a candidate never sees an offer Kongila has not sent', () => {
  // Kongila is the employer of record, so the terms are Kongila's to approve
  // before they reach anyone. A client pressing send cannot skip that.
  assert.equal(offerTransition('draft', 'client_submits'), 'submitted');
  assert.equal(offerTransition('submitted', 'talent_accepts'), null);
  assert.equal(offerTransition('admin_approved', 'talent_accepts'), null);

  // And approval is not dispatch. An offer cannot jump from the review queue
  // to the candidate's inbox: somebody has to have approved the terms, and
  // that approval is a separate recorded act.
  assert.equal(offerTransition('submitted', 'admin_sends'), null);
  assert.equal(offerTransition('submitted', 'admin_approves'), 'admin_approved');
  assert.equal(offerTransition('admin_approved', 'admin_sends'), 'sent_to_talent');
  assert.equal(offerTransition('sent_to_talent', 'talent_accepts'), 'accepted');
});

test('a revision goes back to the client and can come round again', () => {
  assert.equal(offerTransition('submitted', 'admin_requests_revision'), 'revision_requested');
  assert.equal(describeOfferStage('revision_requested').waitingOn, 'client');
  assert.equal(offerTransition('revision_requested', 'client_revises'), 'submitted');
  // A revised offer goes back through review. It does not go out because
  // somebody had already looked at the version before the revision.
  assert.equal(offerTransition('revision_requested', 'admin_sends'), null);
  assert.equal(offerTransition('revision_requested', 'admin_approves'), 'admin_approved');
});

test('a contract only exists after a candidate has accepted', () => {
  assert.equal(offerTransition('sent_to_talent', 'contract_created'), null);
  assert.equal(offerTransition('submitted', 'contract_created'), null);
  assert.equal(offerTransition('accepted', 'contract_created'), 'contract_active');
});

test('an offer that is over cannot be moved on', () => {
  for (const dead of ['declined', 'admin_declined', 'expired', 'contract_active']) {
    assert.equal(offerTransition(dead, 'admin_sends'), null, dead);
    assert.equal(offerTransition(dead, 'talent_accepts'), null, dead);
  }
});

test('every stage says whose move it is', () => {
  assert.equal(describeOfferStage('submitted').waitingOn, 'admin');
  assert.equal(describeOfferStage('sent_to_talent').waitingOn, 'talent');
  assert.equal(describeOfferStage('declined').waitingOn, null);

  assert.equal(isOpenOffer('sent_to_talent'), true);
  assert.equal(isOpenOffer('accepted'), false);
  assert.equal(isLiveOffer('accepted'), true);
  assert.equal(isLiveOffer('contract_active'), true);
  assert.equal(isLiveOffer('declined'), false);
});

test('the trail never reads as going backwards', () => {
  assert.equal(offerTrailPosition('submitted'), 0);
  assert.equal(
    offerTrailPosition('revision_requested'),
    offerTrailPosition('submitted'),
    'a revision is still the review step, not progress lost'
  );
  assert.equal(offerTrailPosition('contract_active'), OFFER_TRAIL.length - 1);
});

test('an unknown status reads as a draft rather than throwing', () => {
  assert.equal(normalizeOfferStage(undefined), 'draft');
  assert.equal(normalizeOfferStage('Sent To Talent'), 'sent_to_talent');
  assert.equal(normalizeOfferStage('nonsense'), 'draft');
});

// ═══════════════════════════════════════════════════════════════════════════
// Withdrawal
// ═══════════════════════════════════════════════════════════════════════════

test('an offer can be pulled while it is still open, and not after acceptance', () => {
  assert.equal(offerTransition('submitted', 'withdraw'), 'withdrawn');
  assert.equal(offerTransition('admin_approved', 'withdraw'), 'withdrawn');
  // After dispatch too: a role that gets filled leaves a candidate holding
  // an offer nobody intends to honour, and they should be told.
  assert.equal(offerTransition('sent_to_talent', 'withdraw'), 'withdrawn');

  // Once the candidate has agreed, this is not the event for it.
  assert.equal(offerTransition('accepted', 'withdraw'), null);
  assert.equal(offerTransition('declined', 'withdraw'), null);
});

test('a withdrawn offer is closed, not open and not live', () => {
  assert.equal(isOpenOffer('withdrawn'), false);
  assert.equal(isLiveOffer('withdrawn'), false);
  assert.equal(describeOfferStage('withdrawn').tone, 'dead');
  assert.equal(describeOfferStage('withdrawn').waitingOn, null);
});

// ═══════════════════════════════════════════════════════════════════════════
// The four service lines are bought four different ways
// ═══════════════════════════════════════════════════════════════════════════

test('a direct hire reads as an annual salary, not a twelfth of one', () => {
  const amount = offerHeadlineAmount({
    service_type: 'hire_talent',
    currency: 'NGN',
    annual_salary: 14_400_000,
    proposed_rate_usd: 1_200_000
  });
  assert.equal(amount.amount, 14_400_000);
  assert.equal(amount.currency, 'NGN');
  assert.equal(amount.basis, 'per year');
});

test('an old direct hire with no salary column says what its figure is', () => {
  // Rather than multiplying by twelve and presenting the guess as agreed.
  const amount = offerHeadlineAmount({
    service_type: 'direct_hire',
    proposed_rate_usd: 5000
  });
  assert.equal(amount.amount, 5000);
  assert.equal(amount.basis, 'per month');
  assert.equal(amount.currency, 'USD');
});

test('a project reads as a fee for the project', () => {
  const amount = offerHeadlineAmount({
    service_type: 'project_execution',
    project_fee_usd: 48_000,
    proposed_rate_usd: 48_000
  });
  assert.equal(amount.amount, 48_000);
  assert.equal(amount.basis, 'for the project');
});

test('a managed workforce is priced per seat and totals across them', () => {
  const offer = {
    service_type: 'managed_workforce',
    seats: 6,
    proposed_rate_usd: 1500,
    payment_period: 'monthly'
  };
  assert.equal(offerHeadlineAmount(offer).amount, 1500);
  assert.match(offerHeadlineAmount(offer).basis, /6 seats/);
  assert.equal(offerContractValue(offer), 9000);
});

test('one seat is a seat, not seats', () => {
  assert.match(
    offerHeadlineAmount({ service_type: 'managed_workforce', seats: 1, proposed_rate_usd: 100 }).basis,
    /1 seat\b/
  );
});

test('a currency that is not three letters falls back rather than lying', () => {
  assert.equal(offerHeadlineAmount({ service_type: 'outsourcing', currency: 'naira', proposed_rate_usd: 10 }).currency, 'USD');
  assert.equal(offerHeadlineAmount({ service_type: 'outsourcing', currency: 'ngn', proposed_rate_usd: 10 }).currency, 'NGN');
});

// ═══════════════════════════════════════════════════════════════════════════
// What each line needs before it can be submitted
// ═══════════════════════════════════════════════════════════════════════════

test('a direct hire without a salary is not a complete offer', () => {
  const problem = offerCommercialProblem({
    service_type: 'hire_talent',
    role_title: 'Backend Engineer',
    proposed_start_date: '2027-01-05'
  });
  // 'Annual gross salary' since take-home joined it on the same offer.
  assert.match(String(problem), /annual gross salary/i);
});

test('a project without milestoneable basics is not a complete offer', () => {
  const base = {
    service_type: 'project_execution',
    role_title: 'Payments integration',
    proposed_start_date: '2027-01-05'
  };
  assert.match(String(offerCommercialProblem(base)), /project fee/i);
  assert.match(String(offerCommercialProblem({ ...base, project_fee_usd: 40000 })), /scope of work/i);
  assert.match(
    String(offerCommercialProblem({ ...base, project_fee_usd: 40000, scope_of_work: 'Build it' })),
    /completion date/i
  );
  assert.equal(
    offerCommercialProblem({
      ...base, project_fee_usd: 40000, scope_of_work: 'Build it', proposed_end_date: '2027-06-01'
    }),
    null
  );
});

test('a managed workforce needs a seat count that is a number', () => {
  const base = {
    service_type: 'managed_workforce',
    role_title: 'Support desk',
    proposed_start_date: '2027-01-05',
    proposed_rate_usd: 1200
  };
  assert.match(String(offerCommercialProblem({ ...base, seats: 0 })), /number of seats/i);
  assert.match(String(offerCommercialProblem({ ...base, seats: 'a few' })), /number of seats/i);
  assert.equal(offerCommercialProblem({ ...base, seats: 4 }), null);
});

test('a complete direct hire passes', () => {
  assert.equal(offerCommercialProblem({
    service_type: 'hire_talent',
    role_title: 'Backend Engineer',
    currency: 'NGN',
    annual_salary: 14_400_000,
    // Both figures now, so a candidate can see what reaches their account.
    monthly_net_salary: 920_000,
    proposed_start_date: '2027-01-05'
  }), null);
});

// ═══════════════════════════════════════════════════════════════════════════
// Terms cannot move between approval and dispatch
// ═══════════════════════════════════════════════════════════════════════════

test('an approved offer whose terms have not moved may be sent', () => {
  const offer: any = {
    status: 'admin_approved',
    service_type: 'hire_talent',
    role_title: 'Backend Engineer',
    currency: 'USD',
    annual_salary: 96_000,
    proposed_start_date: '2027-01-05'
  };
  offer.approved_terms_fingerprint = offerTermsFingerprint(offer);
  assert.equal(dispatchBlockedReason(offer), null);
});

test('a salary raised after approval stops the dispatch and names the field', () => {
  const offer: any = {
    status: 'admin_approved',
    service_type: 'hire_talent',
    role_title: 'Backend Engineer',
    currency: 'USD',
    annual_salary: 96_000,
    proposed_start_date: '2027-01-05'
  };
  offer.approved_terms_fingerprint = offerTermsFingerprint(offer);
  offer.annual_salary = 120_000;

  const reason = dispatchBlockedReason(offer);
  assert.match(String(reason), /annual salary/);
  assert.match(String(reason), /approving again/);
});

test('a date that arrives as a timestamp is the same date', () => {
  // The column gives '2027-01-05'; a form gives the full instant. Comparing
  // the raw strings would refuse every dispatch.
  const offer: any = {
    status: 'admin_approved',
    service_type: 'outsourcing',
    role_title: 'Analyst',
    proposed_rate_usd: 3000,
    proposed_start_date: '2027-01-05'
  };
  offer.approved_terms_fingerprint = offerTermsFingerprint(offer);
  offer.proposed_start_date = '2027-01-05T00:00:00.000Z';
  assert.equal(dispatchBlockedReason(offer), null);
});

test('an amount typed as text is the same amount', () => {
  const offer: any = {
    status: 'admin_approved',
    service_type: 'outsourcing',
    role_title: 'Analyst',
    proposed_rate_usd: 3000
  };
  offer.approved_terms_fingerprint = offerTermsFingerprint(offer);
  offer.proposed_rate_usd = '3000';
  assert.equal(dispatchBlockedReason(offer), null);
});

test('an unapproved offer cannot be sent whatever its fingerprint says', () => {
  assert.match(
    String(dispatchBlockedReason({ status: 'submitted', service_type: 'outsourcing' })),
    /approved offer/i
  );
});

test('an offer approved before fingerprints existed is not stranded', () => {
  assert.equal(dispatchBlockedReason({
    status: 'admin_approved',
    service_type: 'outsourcing',
    role_title: 'Analyst',
    proposed_rate_usd: 3000
  }), null);
});

// ─── What the candidate takes home ──────────────────────────────────────────

const HIRE = {
  service_type: 'direct_hire',
  role_title: 'Backend Engineer',
  currency: 'NGN',
  annual_salary: 18_000_000,
  monthly_net_salary: 1_150_000,
  proposed_start_date: '2027-02-01'
};

test('a direct hire states the gross for the year and the take-home each month', () => {
  const headline = offerHeadlineAmount(HIRE);
  assert.equal(headline.amount, 18_000_000);
  assert.equal(headline.basis, 'per year');
  // The word matters once there are two salary figures on the same offer.
  assert.equal(headline.label, 'Annual gross salary');

  const home = offerTakeHome(HIRE);
  assert.equal(home?.amount, 1_150_000);
  assert.equal(home?.currency, 'NGN');
  assert.match(home?.basis || '', /per month/);
});

test('take-home is what the client stated, never a twelfth of the gross', () => {
  // Deriving it would put a number nobody agreed to in front of somebody
  // deciding whether to leave their job.
  const unstated = offerTakeHome({ ...HIRE, monthly_net_salary: null });
  assert.equal(unstated?.amount, null);
  assert.notEqual(unstated?.amount, 18_000_000 / 12);
});

test('only a direct hire has a take-home figure', () => {
  // On the other lines Kongila pays the candidate and payroll works the net
  // out from the rate less commission. A second figure would be a second
  // answer to the same question.
  for (const service of ['talent_outsourcing', 'project', 'managed_workforce']) {
    assert.equal(offerTakeHome({ ...HIRE, service_type: service }), null, service);
  }
});

test('a direct hire is not complete until the take-home is stated', () => {
  assert.equal(offerCommercialProblem(HIRE), null);
  assert.match(
    String(offerCommercialProblem({ ...HIRE, monthly_net_salary: null })),
    /take-home/
  );
  assert.match(
    String(offerCommercialProblem({ ...HIRE, annual_salary: null })),
    /annual gross salary/
  );
});

test('take-home that exceeds the gross is flagged, not refused', () => {
  const wrong = { ...HIRE, monthly_net_salary: 1_800_000 };
  assert.match(String(salaryConsistency(wrong)), /cannot be the larger figure/);
  // Flagged, and still submittable: deductions vary and an odd pair is
  // sometimes right.
  assert.equal(offerCommercialProblem(wrong), null);
});

test('a take-home far below the gross is worth a second look', () => {
  assert.match(String(salaryConsistency({ ...HIRE, monthly_net_salary: 600_000 })), /large deduction/);
  // A normal Nigerian deduction is nothing like that, and says nothing.
  assert.equal(salaryConsistency(HIRE), null);
});

test('nothing is said until both figures exist', () => {
  assert.equal(salaryConsistency({ ...HIRE, monthly_net_salary: null }), null);
  assert.equal(salaryConsistency({ ...HIRE, annual_salary: null }), null);
  assert.equal(salaryConsistency({ ...HIRE, service_type: 'project' }), null);
});

test('changing the take-home sends the offer back for approval', () => {
  // A candidate accepted on what reaches their account. Moving it after
  // approval is a change to the terms, not a correction.
  const approved = offerTermsFingerprint(HIRE);
  const moved = offerTermsFingerprint({ ...HIRE, monthly_net_salary: 900_000 });
  assert.notEqual(approved, moved);
});
