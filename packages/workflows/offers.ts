/**
 * Where an offer has got to, and whose move it is.
 *
 * An offer is not a document a client hands a candidate. Kongila is the
 * employer of record, so the commercial terms are Kongila's to approve before
 * the candidate ever sees them, and `offer_status_enum` has modelled that
 * from the start:
 *
 *   draft → submitted → admin_approved → sent_to_talent → accepted
 *                   ↘ revision_requested ↗
 *                   ↘ admin_declined        ↘ declined / expired
 *                                                      ↘ contract_active
 *
 * What was missing was any way for the three portals to agree on what those
 * words mean. The client saw a raw status string, operations saw the same
 * string, and the candidate saw nothing until an offer arrived — so nobody
 * could tell whether an offer was waiting on Kongila, on the candidate, or on
 * the client to revise it.
 *
 * This file imports one pure helper and nothing else, so the whole flow can
 * be tested with node --test.
 */

import { serviceLineOf } from './billing.ts';

export type OfferStage =
  | 'draft'
  | 'submitted'
  | 'revision_requested'
  | 'admin_approved'
  | 'sent_to_talent'
  | 'accepted'
  | 'declined'
  | 'admin_declined'
  | 'contract_active'
  | 'expired'
  | 'withdrawn';

export type OfferEvent =
  | 'client_submits'
  | 'admin_approves'
  | 'admin_requests_revision'
  | 'admin_declines'
  | 'admin_sends'
  | 'client_revises'
  | 'talent_accepts'
  | 'talent_declines'
  | 'expire'
  | 'withdraw'
  | 'contract_created';

const OFFER_STAGES = new Set<OfferStage>([
  'draft', 'submitted', 'revision_requested', 'admin_approved',
  'sent_to_talent', 'accepted', 'declined', 'admin_declined',
  'contract_active', 'expired', 'withdrawn'
]);

export function normalizeOfferStage(status?: string | null): OfferStage {
  const raw = String(status || '').trim().toLowerCase().replace(/[-\s]+/g, '_');
  return OFFER_STAGES.has(raw as OfferStage) ? (raw as OfferStage) : 'draft';
}

const TRANSITIONS: Record<OfferEvent, { from: OfferStage[]; to: OfferStage }> = {
  client_submits: { from: ['draft'], to: 'submitted' },
  admin_approves: { from: ['submitted', 'revision_requested'], to: 'admin_approved' },
  admin_requests_revision: { from: ['submitted', 'admin_approved'], to: 'revision_requested' },
  admin_declines: { from: ['submitted', 'admin_approved', 'revision_requested'], to: 'admin_declined' },
  /**
   * Dispatch follows approval, and only approval.
   *
   * This used to allow a send straight from `submitted`, on the reasoning
   * that approving and sending are the same decision when the terms are
   * fine. They are not the same decision, and treating them as one is how an
   * offer reaches a candidate with no record of anybody having agreed to its
   * terms: nothing was written to approved_by or approved_at, because no
   * approval happened. Two steps means the decision and the act are each
   * attributable, and it means the terms can be checked for having changed
   * in between.
   */
  admin_sends: { from: ['admin_approved'], to: 'sent_to_talent' },
  client_revises: { from: ['revision_requested'], to: 'submitted' },
  talent_accepts: { from: ['sent_to_talent'], to: 'accepted' },
  talent_declines: { from: ['sent_to_talent'], to: 'declined' },
  expire: { from: ['sent_to_talent'], to: 'expired' },
  /**
   * Pulled before anybody answered.
   *
   * Legal from anywhere the offer is still open, including after dispatch:
   * a role gets filled, a budget goes, and the candidate should be told
   * rather than left holding an offer nobody intends to honour. Not legal
   * from accepted — once the candidate has agreed, withdrawing is a
   * different and more serious conversation than this event models.
   */
  withdraw: {
    from: ['draft', 'submitted', 'revision_requested', 'admin_approved', 'sent_to_talent'],
    to: 'withdrawn'
  },
  contract_created: { from: ['accepted'], to: 'contract_active' }
};

/** The stage this event moves an offer to, or null when it is not legal. */
export function offerTransition(
  current: string | null | undefined,
  event: OfferEvent
): OfferStage | null {
  const rule = TRANSITIONS[event];
  if (!rule) return null;
  return rule.from.includes(normalizeOfferStage(current)) ? rule.to : null;
}

export interface OfferStageDescription {
  label: string;
  waitingOn: 'client' | 'admin' | 'talent' | null;
  detail: string;
  tone: 'pending' | 'active' | 'done' | 'dead';
}

const DESCRIPTIONS: Record<OfferStage, OfferStageDescription> = {
  draft: {
    label: 'Draft',
    waitingOn: 'client',
    detail: 'This offer has not been sent to your Kongila team yet.',
    tone: 'pending'
  },
  submitted: {
    label: 'With your Kongila team',
    waitingOn: 'admin',
    detail: 'Kongila is reviewing the terms before the candidate sees them.',
    tone: 'active'
  },
  revision_requested: {
    label: 'Changes requested',
    waitingOn: 'client',
    detail: 'Your Kongila team has asked for a change before this goes out.',
    tone: 'active'
  },
  admin_approved: {
    label: 'Approved, not yet sent',
    waitingOn: 'admin',
    detail: 'The terms are approved. Kongila is about to put it to the candidate.',
    tone: 'active'
  },
  sent_to_talent: {
    label: 'With the candidate',
    waitingOn: 'talent',
    detail: 'The candidate has the offer and is deciding.',
    tone: 'active'
  },
  accepted: {
    label: 'Accepted',
    waitingOn: 'admin',
    detail: 'The candidate accepted. The contract is being prepared.',
    tone: 'done'
  },
  declined: {
    label: 'Declined by candidate',
    waitingOn: null,
    detail: 'The candidate turned this offer down.',
    tone: 'dead'
  },
  admin_declined: {
    label: 'Not proceeding',
    waitingOn: null,
    detail: 'Your Kongila team did not take this offer forward.',
    tone: 'dead'
  },
  contract_active: {
    label: 'Contract issued',
    waitingOn: null,
    detail: 'The contract has been created and is waiting on signatures.',
    tone: 'done'
  },
  expired: {
    label: 'Expired',
    waitingOn: null,
    detail: 'The candidate did not answer before the deadline.',
    tone: 'dead'
  },
  withdrawn: {
    label: 'Withdrawn',
    waitingOn: null,
    detail: 'This offer was pulled before it was answered.',
    tone: 'dead'
  }
};

export function describeOfferStage(stage: OfferStage | string): OfferStageDescription {
  return DESCRIPTIONS[normalizeOfferStage(String(stage))];
}

/** The happy path, for a progress trail. */
export const OFFER_TRAIL: OfferStage[] = [
  'submitted',
  'admin_approved',
  'sent_to_talent',
  'accepted'
];

export function offerTrailPosition(stage: OfferStage | string): number {
  const normalized = normalizeOfferStage(String(stage));
  // A revision is still the review step, not a step lost.
  if (normalized === 'revision_requested' || normalized === 'draft') return 0;
  if (normalized === 'contract_active') return OFFER_TRAIL.length - 1;
  const index = OFFER_TRAIL.indexOf(normalized);
  return index >= 0 ? index : 0;
}

/** True while somebody still owes an answer. */
export function isOpenOffer(status?: string | null): boolean {
  const stage = normalizeOfferStage(status);
  return stage === 'draft' || stage === 'submitted' || stage === 'revision_requested'
    || stage === 'admin_approved' || stage === 'sent_to_talent';
}

/** True once an offer has been taken up — the hire is happening. */
export function isLiveOffer(status?: string | null): boolean {
  const stage = normalizeOfferStage(status);
  return stage === 'accepted' || stage === 'contract_active';
}

// ═══════════════════════════════════════════════════════════════════════════
// The commercial terms
//
// Four service lines are bought four different ways, and until now all four
// were squeezed into one monthly figure in US dollars. A direct hire is
// agreed as an annual salary. A project is a fixed fee against milestones. A
// managed workforce is priced per seat. Flattening those into
// `proposed_rate_usd` loses the thing the client and Kongila actually agreed,
// and every number downstream - the placement fee, the invoice, the payroll
// line - is then derived from a figure nobody recognises.
//
// These helpers import nothing beyond the service-line reader, so the whole
// lot runs under `node --test` without a database.
// ═══════════════════════════════════════════════════════════════════════════

/** The money on an offer, in the shape the service line is actually sold in. */
export interface OfferAmount {
  /** The figure, as a number. Never a formatted string. */
  amount: number | null;
  /** Three letters. An amount with no currency is not an amount. */
  currency: string;
  /** What the figure means: 'per year', 'per month', 'for the project'. */
  basis: string;
  /** A short label for a column heading. */
  label: string;
}

const DEFAULT_CURRENCY = 'USD';

function money(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function currencyOf(offer: any): string {
  const raw = String(offer?.currency || '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(raw) ? raw : DEFAULT_CURRENCY;
}

/**
 * The headline commercial figure, read from the right column for the line.
 *
 * Falls back to proposed_rate_usd for rows written before the service-
 * specific columns existed, so an old offer still shows a number rather than
 * a dash. The basis says which it is, so a monthly figure is never read as a
 * salary.
 */
export function offerHeadlineAmount(offer: any): OfferAmount {
  const currency = currencyOf(offer);
  const line = serviceLineOf(offer?.service_type);

  if (line === 'placement') {
    const salary = money(offer?.annual_salary);
    if (salary !== null) {
      // 'Annual salary' was ambiguous next to a take-home figure. It has
      // always been the gross; now it says so.
      return { amount: salary, currency, basis: 'per year', label: 'Annual gross salary' };
    }
    // Pre-migration row: a monthly rate is all there is. Say so rather than
    // multiplying by twelve and presenting the guess as the agreed salary.
    return {
      amount: money(offer?.proposed_rate_usd),
      currency,
      basis: 'per month',
      label: 'Monthly rate'
    };
  }

  if (line === 'project') {
    return {
      amount: money(offer?.project_fee_usd) ?? money(offer?.proposed_rate_usd),
      currency,
      basis: 'for the project',
      label: 'Project fee'
    };
  }

  if (line === 'managed_workforce') {
    const seats = Number(offer?.seats);
    const perSeat = money(offer?.proposed_rate_usd);
    return {
      amount: perSeat,
      currency,
      basis: Number.isFinite(seats) && seats > 0
        ? `per seat, per ${offer?.payment_period || 'month'} (${seats} seat${seats === 1 ? '' : 's'})`
        : `per ${offer?.payment_period || 'month'}`,
      label: 'Rate per seat'
    };
  }

  return {
    amount: money(offer?.proposed_rate_usd),
    currency,
    basis: `per ${offer?.payment_period || 'month'}`,
    label: 'Rate'
  };
}

/**
 * What the candidate takes home each month.
 *
 * Entered by the client, not derived from the gross. Nigerian PAYE, pension
 * and any employer-specific deductions vary enough that a twelfth of the
 * gross minus a guessed tax rate would be a number nobody agreed to, and a
 * candidate reading it would plan around it.
 *
 * Only direct hire. On the other lines Kongila pays the candidate and
 * payroll computes the net from the rate less commission, so a second
 * figure entered by hand would be a second answer to the same question.
 */
export function offerTakeHome(offer: any): OfferAmount | null {
  if (serviceLineOf(offer?.service_type) !== 'placement') return null;
  return {
    amount: money(offer?.monthly_net_salary),
    currency: currencyOf(offer),
    basis: 'per month, after deductions',
    label: 'Monthly take-home'
  };
}

/**
 * Whether the take-home and the gross can both be true.
 *
 * Returns a sentence to show the client, or null when there is nothing to
 * say. It warns and does not block: deductions differ by employer and by
 * state, a pair that looks odd is sometimes right, and refusing an offer
 * over arithmetic Kongila is guessing at would stop real hires.
 */
export function salaryConsistency(offer: any): string | null {
  if (serviceLineOf(offer?.service_type) !== 'placement') return null;
  const gross = money(offer?.annual_salary);
  const net = money(offer?.monthly_net_salary);
  if (gross === null || net === null) return null;

  const netPerYear = net * 12;
  if (netPerYear > gross) {
    return 'The monthly take-home comes to more over a year than the annual gross salary. '
      + 'Take-home is what is left after deductions, so it cannot be the larger figure. '
      + 'Check both before sending.';
  }
  // Below about half the gross is possible but unusual enough to be worth a
  // second look; it is most often a figure typed into the wrong box.
  if (netPerYear < gross * 0.5) {
    return 'The monthly take-home is less than half the annual gross salary once a year is counted. '
      + 'That is a large deduction. Check the two figures are the right way round.';
  }
  return null;
}

/** The total value of a managed workforce offer: rate times seats. */
export function offerContractValue(offer: any): number | null {
  const headline = offerHeadlineAmount(offer);
  if (headline.amount === null) return null;
  if (serviceLineOf(offer?.service_type) !== 'managed_workforce') return headline.amount;
  const seats = Number(offer?.seats);
  return Number.isFinite(seats) && seats > 0 ? headline.amount * seats : headline.amount;
}

/**
 * What is missing before this offer can go to Kongila.
 *
 * Returns the first problem in plain words, or null when the offer is
 * complete. Checked on the server, not only in the form, because a form is
 * a convenience and a constraint is a rule.
 */
export function offerCommercialProblem(offer: any): string | null {
  const line = serviceLineOf(offer?.service_type);
  if (!line) return 'This offer has no recognised service type.';

  if (!String(offer?.role_title || '').trim()) {
    return 'The offer needs a job title.';
  }

  const currency = String(offer?.currency || '').trim().toUpperCase();
  if (currency && !/^[A-Z]{3}$/.test(currency)) {
    return 'The currency should be a three-letter code, such as USD or NGN.';
  }

  if (!offer?.proposed_start_date) {
    return line === 'project'
      ? 'The offer needs a project start date.'
      : 'The offer needs a proposed start date.';
  }

  if (line === 'placement') {
    if (money(offer?.annual_salary) === null) {
      return 'A direct hire needs an annual gross salary.';
    }
    // Required, not optional. A candidate deciding whether to leave a job
    // is deciding on what reaches their account, and an offer that states
    // only the gross leaves them to guess at it.
    if (money(offer?.monthly_net_salary) === null) {
      return 'A direct hire needs the monthly take-home salary, so the candidate can see what they are paid each month.';
    }
    return null;
  }

  if (line === 'project') {
    if (money(offer?.project_fee_usd) === null) {
      return 'A project needs an agreed project fee.';
    }
    if (!String(offer?.scope_of_work || offer?.engagement_description || '').trim()) {
      return 'A project needs a scope of work.';
    }
    if (!offer?.proposed_end_date) {
      return 'A project needs an expected completion date.';
    }
    return null;
  }

  if (line === 'managed_workforce') {
    const seats = Number(offer?.seats);
    if (!Number.isFinite(seats) || seats < 1) {
      return 'A managed workforce offer needs a number of seats.';
    }
    if (money(offer?.proposed_rate_usd) === null) {
      return 'A managed workforce offer needs a rate per seat.';
    }
    return null;
  }

  // Outsourcing.
  if (money(offer?.proposed_rate_usd) === null) {
    return 'An outsourcing offer needs the agreed compensation.';
  }
  if (!offer?.payment_period) {
    return 'An outsourcing offer needs a payment frequency.';
  }
  return null;
}

// ─── Did the terms change after approval? ────────────────────────────────────

/**
 * The fields whose value is what a reviewer approved.
 *
 * Deliberately only the commercial and material ones. Fixing a typo in the
 * engagement description should not force a second approval; changing the
 * salary, the start date or the seat count should. Anything added to this
 * list makes approvals stricter, which is the safe direction.
 */
export const APPROVED_TERM_FIELDS = [
  'service_type',
  'role_title',
  'currency',
  'proposed_rate_usd',
  'annual_salary',
  'monthly_net_salary',
  'project_fee_usd',
  'seats',
  'payment_model',
  'payment_period',
  'hours_per_week',
  'proposed_start_date',
  'proposed_end_date',
  'contract_duration_type',
  'contract_months',
  'probation_months',
  'engagement_type',
  'work_arrangement'
] as const;

/**
 * A stable string for the approved terms.
 *
 * Written to the offer at approval and compared at dispatch. Not a
 * cryptographic hash: this guards against an honest edit slipping out
 * unapproved, not against somebody with database access forging one. A
 * readable string is worth more here than an opaque digest, because when
 * dispatch is refused somebody has to work out what moved.
 */
export function offerTermsFingerprint(offer: any): string {
  return APPROVED_TERM_FIELDS
    .map(field => {
      const value = offer?.[field];
      if (value === null || value === undefined || value === '') return `${field}=`;
      // Dates arrive as '2026-04-01' from a date column and as a full
      // timestamp from a form. Compare the day, or every dispatch fails.
      if (/_date$/.test(field)) {
        const day = String(value).slice(0, 10);
        return `${field}=${day}`;
      }
      if (typeof value === 'number') return `${field}=${value}`;
      const asNumber = Number(value);
      if (String(value).trim() !== '' && Number.isFinite(asNumber)) {
        // '5000' and 5000 are the same agreed amount.
        return `${field}=${asNumber}`;
      }
      return `${field}=${String(value).trim().toLowerCase()}`;
    })
    .join('|');
}

/** The fields that moved between two fingerprints, for the refusal message. */
export function changedTerms(before: string, after: string): string[] {
  const read = (fingerprint: string) =>
    new Map(String(fingerprint || '').split('|').map(part => {
      const at = part.indexOf('=');
      return at < 0 ? [part, ''] : [part.slice(0, at), part.slice(at + 1)];
    }));

  const was = read(before);
  const now = read(after);
  const names = new Set([...was.keys(), ...now.keys()]);

  return [...names]
    .filter(name => was.get(name) !== now.get(name))
    .map(name => name.replace(/_/g, ' ').replace(/\busd\b/, '').trim());
}

/**
 * Whether this offer may be sent, given what was approved.
 *
 * Null means send it. A string means do not, and says why.
 */
export function dispatchBlockedReason(offer: any): string | null {
  if (normalizeOfferStage(offer?.status) !== 'admin_approved') {
    return 'Only an approved offer can be sent to the candidate.';
  }

  const approved = String(offer?.approved_terms_fingerprint || '');
  // An offer approved before fingerprints existed has nothing to compare
  // against. Refusing those would strand every offer already in the queue.
  if (!approved) return null;

  const current = offerTermsFingerprint(offer);
  if (current === approved) return null;

  const moved = changedTerms(approved, current);
  return `The terms changed after this offer was approved (${moved.join(', ')}). `
    + 'It needs approving again before it goes to the candidate.';
}
