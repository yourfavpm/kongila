/**
 * Where a candidate has reached on one hiring request, and what the client
 * can still do about them.
 *
 * The client's matched-candidate list offered the same buttons whatever had
 * happened. A candidate who had already been sent an offer still showed
 * "Request Interview", so a client could open an interview request against
 * somebody who was deciding whether to accept a job. Nothing in the list said
 * where anybody had got to either, so the only way to find out was to open
 * each one.
 *
 * One candidate, one request. A client hiring two people on one request has
 * two of these.
 *
 * This file imports only the offer and interview vocabularies, both of which
 * import nothing, so it can be tested on its own.
 */

import { normalizeOfferStage, isOpenOffer, isLiveOffer } from './offers.ts';
import { normalizeInterviewStage } from './interviews.ts';

export type CandidateStage =
  | 'proposed'
  | 'shortlisted'
  | 'interview_requested'
  | 'interview_booked'
  | 'interviewed'
  | 'offer_drafting'
  | 'offer_in_review'
  | 'offer_with_candidate'
  | 'offer_accepted'
  | 'offer_declined'
  | 'not_selected';

export interface CandidateProgress {
  stage: CandidateStage;
  /** A few words for a status chip. */
  label: string;
  /** Whose move it is: 'You', 'Kongila', 'The candidate', or '' when nobody's. */
  waitingOn: string;
  canShortlist: boolean;
  canRequestInterview: boolean;
  canMakeOffer: boolean;
  /**
   * Why an action is unavailable, in words a client can read. Null when
   * everything that applies at this stage is available.
   */
  blockedReason: string | null;
}

const LABELS: Record<CandidateStage, string> = {
  proposed: 'Proposed',
  shortlisted: 'Shortlisted',
  interview_requested: 'Interview requested',
  interview_booked: 'Interview booked',
  interviewed: 'Interviewed',
  offer_drafting: 'Offer being prepared',
  offer_in_review: 'Offer with Kongila',
  offer_with_candidate: 'Offer with the candidate',
  offer_accepted: 'Offer accepted',
  offer_declined: 'Offer declined',
  not_selected: 'Not selected'
};

/** Interview stages that mean the conversation already happened. */
const INTERVIEW_DONE = new Set(['held', 'completed', 'no_show']);

/** Interview stages that are over without having happened. */
const INTERVIEW_OFF = new Set(['cancelled', 'talent_declined', 'admin_declined', 'expired']);

function latestOfferStage(offers: any[]): string | null {
  // The offers that still mean something. A withdrawn or expired offer does
  // not hold a candidate in place; a declined one does, because re-offering
  // is a decision rather than a default.
  const meaningful = (offers || [])
    .map(offer => normalizeOfferStage(offer?.status))
    .filter(stage => stage !== 'withdrawn' && stage !== 'expired');
  if (meaningful.length === 0) return null;

  // Whichever has gone furthest, so a redrafted second offer does not read as
  // a step backwards from one already with the candidate.
  const order: string[] = [
    'draft', 'revision_requested', 'submitted', 'admin_approved',
    'sent_to_talent', 'declined', 'accepted', 'contract_active'
  ];
  return meaningful.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b)).pop() || null;
}

function liveInterviewStage(interviews: any[]): string | null {
  const stages = (interviews || []).map(iv => normalizeInterviewStage(iv?.status));
  if (stages.some(stage => INTERVIEW_DONE.has(stage))) return 'done';
  const live = stages.find(stage => !INTERVIEW_OFF.has(stage));
  return live || null;
}

/**
 * What the client can do about this candidate, and what to show instead of
 * the buttons that no longer apply.
 */
export function candidateProgress(
  match: any,
  interviews: any[] = [],
  offers: any[] = []
): CandidateProgress {
  const matchStatus = String(match?.status || '').trim().toLowerCase();
  const offerStage = latestOfferStage(offers);

  const settled = (stage: CandidateStage, waitingOn: string, blockedReason: string | null): CandidateProgress => ({
    stage,
    label: LABELS[stage],
    waitingOn,
    canShortlist: false,
    canRequestInterview: false,
    canMakeOffer: false,
    blockedReason
  });

  // ── An offer outranks everything, because it is the furthest anybody got ──
  if (offerStage === 'accepted' || offerStage === 'contract_active') {
    return settled('offer_accepted', '',
      'This candidate accepted your offer. The engagement is being set up.');
  }
  if (offerStage === 'declined') {
    return settled('offer_declined', '',
      'This candidate declined your offer. Talk to your Kongila team about what happens next.');
  }
  if (offerStage === 'sent_to_talent') {
    return settled('offer_with_candidate', 'The candidate',
      'Your offer is with this candidate. Interviews and new offers are closed while they decide.');
  }
  if (offerStage === 'submitted' || offerStage === 'admin_approved') {
    return settled('offer_in_review', 'Kongila',
      'Kongila is reviewing your offer for this candidate.');
  }
  if (offerStage === 'draft' || offerStage === 'revision_requested') {
    const progress = settled('offer_drafting', 'You',
      'You have an offer in progress for this candidate. Finish it, or withdraw it to go back to interviewing.');
    return { ...progress, canMakeOffer: true };
  }

  // ── Rejected candidates are off the list ─────────────────────────────────
  if (matchStatus === 'rejected') {
    return settled('not_selected', '', 'You passed on this candidate.');
  }

  // ── Interviews ───────────────────────────────────────────────────────────
  const interviewStage = liveInterviewStage(interviews);

  if (interviewStage === 'done') {
    return {
      stage: 'interviewed',
      label: LABELS.interviewed,
      waitingOn: 'You',
      canShortlist: false,
      canRequestInterview: true,
      canMakeOffer: true,
      blockedReason: null
    };
  }

  if (interviewStage === 'confirmed') {
    return {
      stage: 'interview_booked',
      label: LABELS.interview_booked,
      waitingOn: '',
      canShortlist: false,
      canRequestInterview: false,
      canMakeOffer: true,
      blockedReason: 'An interview is already booked with this candidate.'
    };
  }

  if (interviewStage) {
    return {
      stage: 'interview_requested',
      label: LABELS.interview_requested,
      waitingOn: interviewStage === 'talent_countered' ? 'You' : 'Kongila',
      canShortlist: false,
      canRequestInterview: false,
      canMakeOffer: false,
      blockedReason: 'An interview request is already in progress for this candidate.'
    };
  }

  // ── Nothing has happened yet ─────────────────────────────────────────────
  const shortlisted = matchStatus === 'shortlisted' || matchStatus === 'accepted';
  return {
    stage: shortlisted ? 'shortlisted' : 'proposed',
    label: shortlisted ? LABELS.shortlisted : LABELS.proposed,
    waitingOn: 'You',
    canShortlist: !shortlisted,
    canRequestInterview: true,
    canMakeOffer: shortlisted,
    blockedReason: shortlisted ? null : null
  };
}

/** The candidate's own interviews and offers on one request, from the lot. */
export function forPairing<T extends Record<string, any>>(
  rows: T[],
  requestId: unknown,
  talentId: unknown
): T[] {
  const request = String(requestId ?? '');
  const talent = String(talentId ?? '');
  return (rows || []).filter(row =>
    String(row?.requestId ?? row?.request_id ?? '') === request
    && String(row?.talentId ?? row?.talent_id ?? '') === talent
  );
}
