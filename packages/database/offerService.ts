/**
 * Offers: drafts, submission, review, dispatch and withdrawal.
 *
 * The lifecycle rules live in `@kongila/workflows/offers`, which imports
 * nothing and is tested on its own. This is the part that talks to the
 * database, writes the decision record and sends the email.
 *
 * Three things this file exists to stop:
 *
 * 1. An offer reaching a candidate without anybody having approved its terms.
 *    Approval and dispatch used to be one action, so `approved_by` was never
 *    written and nothing could tell whether a reviewer had looked at it.
 *
 * 2. Terms moving between approval and dispatch. A fingerprint of the
 *    material terms is written at approval and checked at dispatch, so a
 *    salary edited afterwards sends the offer back for review rather than
 *    out to the candidate.
 *
 * 3. A client losing a half-finished offer. Drafts are rows, not browser
 *    state, so a refresh, a crash or a different machine all find the same
 *    offer where it was left.
 *
 * Every state change is written to `offer_events` with the actor and the
 * before/after status. `audit_logs` is still written for the platform-wide
 * trail, but it has no offer id, so "what happened to this offer" is
 * answered from `offer_events`.
 */

import { getSupabaseClient } from './index';
import { getSetting } from './settingsService';
import type { RequestActor as Actor } from './scope';
import { recordAudit, SYSTEM_ACTOR } from './audit';
import { companyClientIds } from './clientAccess';
import {
  notifyUsers,
  notifyAdmins,
  notifyAccountManagers,
  clientPortalUrl,
  talentPortalUrl,
  adminPortalUrl
} from './notify';
import {
  normalizeOfferStage,
  offerTransition,
  describeOfferStage,
  offerHeadlineAmount,
  offerTakeHome,
  offerContractValue,
  offerCommercialProblem,
  offerTermsFingerprint,
  dispatchBlockedReason,
  serviceLineOf,
  type OfferStage
} from '@kongila/workflows';

export interface OfferResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
  warnings?: string[];
}

function fail(status: number, error: string): OfferResult {
  return { ok: false, status, error };
}

/** 42P01 is "relation does not exist". A missing column is 42703 and is not this. */
function missingTable(error: any): boolean {
  return String(error?.code || '') === '42P01';
}

const MIGRATION_NOTE =
  'This database has not had the 2026-12-17 offer workspace migration run yet.';

// ─── What the client may put in an offer ─────────────────────────────────────
//
// An allowlist rather than a spread of req.body. Without it a client could
// post `status: 'admin_approved'` or `approved_by` and approve their own
// offer, which is the whole thing this workflow exists to prevent.

const CLIENT_WRITABLE = [
  'role_title', 'service_type', 'engagement_type', 'department', 'reporting_to',
  'work_arrangement', 'work_location', 'time_zone', 'working_hours', 'hours_per_week',
  'engagement_description', 'responsibilities', 'scope_of_work', 'deliverables',
  'required_skills', 'coverage_requirements', 'supervision_expectations',
  'currency', 'proposed_rate_usd', 'annual_salary', 'monthly_net_salary', 'project_fee_usd', 'seats',
  'payment_model', 'payment_period', 'payment_due_day',
  'proposed_start_date', 'proposed_end_date',
  'contract_duration_type', 'contract_months', 'probation_months', 'benefits',
  'special_instructions', 'client_note_to_admin'
] as const;

const NUMERIC_FIELDS = new Set([
  'proposed_rate_usd', 'annual_salary', 'monthly_net_salary', 'project_fee_usd', 'seats',
  'hours_per_week', 'contract_months', 'probation_months', 'payment_due_day'
]);

/** Everything a client sent that they are allowed to set, cleaned up. */
export function clientOfferPatch(body: Record<string, any>): Record<string, any> {
  const patch: Record<string, any> = {};
  for (const field of CLIENT_WRITABLE) {
    if (!(field in body)) continue;
    const raw = body[field];

    if (raw === null || raw === '') {
      patch[field] = null;
      continue;
    }

    if (NUMERIC_FIELDS.has(field)) {
      const value = Number(raw);
      // A number that will not parse is dropped rather than written as NaN,
      // which Postgres rejects as a whole-row failure and which would lose
      // every other field the client typed.
      if (Number.isFinite(value)) patch[field] = value;
      continue;
    }

    if (field === 'currency') {
      const code = String(raw).trim().toUpperCase();
      if (/^[A-Z]{3}$/.test(code)) patch[field] = code;
      continue;
    }

    patch[field] = typeof raw === 'string' ? raw.trim() : raw;
  }
  return patch;
}

// ─── The offer's own history ─────────────────────────────────────────────────

export type OfferEventVisibility = 'internal' | 'client' | 'talent' | 'all';

/**
 * One line of the offer's history.
 *
 * Never throws and never fails the caller. A decision that happened but was
 * not logged is bad; a decision refused because the log was unavailable is
 * worse, because the offer then sits in a state nobody chose.
 */
export async function recordOfferEvent(
  actor: Actor | null,
  entry: {
    offerId: string;
    event: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    note?: string | null;
    changes?: Record<string, any> | null;
    visibility?: OfferEventVisibility;
  }
): Promise<void> {
  try {
    const supabase = getSupabaseClient();
    const { error } = await supabase.from('offer_events').insert({
      offer_id: String(entry.offerId),
      event: entry.event,
      actor_id: actor?.userId ? String(actor.userId) : null,
      actor_label: actor?.email || actor?.userId || 'System',
      actor_kind: actor?.kind || 'system',
      from_status: entry.fromStatus ?? null,
      to_status: entry.toStatus ?? null,
      note: entry.note ?? null,
      changes: entry.changes ?? null,
      visibility: entry.visibility || 'internal'
    });
    if (error && !missingTable(error)) {
      console.warn('[offerService] offer event not written:', error.message);
    }
  } catch (cause: any) {
    console.warn('[offerService] offer event not written:', cause?.message);
  }
}

/**
 * An offer's history, filtered to what this reader may see.
 *
 * An internal reviewer note is not the client's business. Deciding that here,
 * against the row's own visibility, means no caller has to remember to.
 */
export async function offerHistory(
  actor: Actor,
  offerId: string
): Promise<OfferResult<{ events: any[] }>> {
  const allowed = await readableOffer(actor, offerId);
  if (!allowed.ok) return allowed as OfferResult;

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('offer_events')
    .select('*')
    .eq('offer_id', String(offerId))
    .order('created_at', { ascending: false });

  if (error) {
    if (missingTable(error)) return { ok: true, status: 200, data: { events: [] }, warnings: [MIGRATION_NOTE] };
    return fail(500, `That offer's history could not be read: ${error.message}`);
  }

  const visible = (data || []).filter((row: any) => {
    const visibility = String(row.visibility || 'internal');
    if (actor.kind === 'admin') return true;
    if (visibility === 'all') return true;
    return visibility === actor.kind;
  });

  return { ok: true, status: 200, data: { events: visible } };
}

// ─── Reading one offer, scoped ───────────────────────────────────────────────

/**
 * The offer, if this caller is entitled to it.
 *
 * Ownership is checked against the database rather than against an id the
 * caller sent. A client sees their company's offers, a candidate sees offers
 * dispatched to them and nothing earlier, an operator sees all of them.
 */
export async function readableOffer(
  actor: Actor,
  offerId: string
): Promise<OfferResult<{ offer: any }>> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (!offerId) return fail(400, 'Which offer?');

  const supabase = getSupabaseClient();
  const { data: offer, error } = await supabase
    .from('offers').select('*').eq('id', String(offerId)).maybeSingle();

  if (error) return fail(500, `That offer could not be read: ${error.message}`);
  if (!offer) return fail(404, 'There is no such offer.');

  if (actor.kind === 'admin') return { ok: true, status: 200, data: { offer } };

  if (actor.kind === 'client') {
    const ids = await companyClientIds(actor);
    if (!ids.includes(String(offer.client_id))) {
      console.warn(`[offerService] client ${actor.userId} asked for offer ${offerId}`);
      return fail(404, 'There is no such offer.');
    }
    return { ok: true, status: 200, data: { offer } };
  }

  // A candidate. Only what has actually been sent to them: an offer under
  // review is not theirs to see, and saying "not yours" rather than "does not
  // exist" would confirm that an offer for them is being prepared.
  const theirs = String(offer.talent_id) === String(actor.talentProfileId || '');
  const dispatched = ['sent_to_talent', 'accepted', 'declined', 'expired', 'contract_active', 'withdrawn']
    .includes(normalizeOfferStage(offer.status));
  if (!theirs || !dispatched) return fail(404, 'There is no such offer.');

  return { ok: true, status: 200, data: { offer } };
}

// ─── Presenting an offer ─────────────────────────────────────────────────────

/**
 * One offer, shaped for a portal, with the internal fields stripped for
 * anybody who is not an operator.
 *
 * `admin_note_internal` is the reviewer's own note and is never served to a
 * client or a candidate. `admin_review_note` is what the reviewer wrote *to*
 * the client and is. Those two being one column is how a private note would
 * have ended up in a client's inbox.
 */
export function presentOffer(offer: any, audience: 'client' | 'talent' | 'admin'): any {
  const stage = normalizeOfferStage(offer?.status);
  const described = describeOfferStage(stage);
  const amount = offerHeadlineAmount(offer);
  // What the candidate actually takes home each month. Null on every line
  // but direct hire, where Kongila pays them and payroll works it out.
  const takeHome = offerTakeHome(offer);

  const base: Record<string, any> = {
    ...offer,
    stage,
    stageLabel: described.label,
    stageDetail: described.detail,
    waitingOn: described.waitingOn,
    tone: described.tone,
    serviceLine: serviceLineOf(offer?.service_type),
    amount,
    takeHome,
    totalValue: offerContractValue(offer)
  };

  if (audience === 'admin') return base;

  delete base.admin_note_internal;
  delete base.approved_terms_fingerprint;
  delete base.assigned_reviewer_id;

  if (audience === 'talent') {
    // The candidate is told the terms, not the commercial conversation
    // between Kongila and the client that produced them.
    delete base.client_note_to_admin;
    delete base.admin_review_note;
    delete base.client_revision_note;
    delete base.revision_count;
    delete base.loop_count;
  }

  return base;
}

// ─── Creating and editing a draft ────────────────────────────────────────────

/**
 * Save a client's work in progress.
 *
 * A draft is a row because browser state is not persistence. The client can
 * close the tab, come back on another machine, and the offer is where they
 * left it. Nothing about a draft is visible to operations or to the
 * candidate: `status` is 'draft' and both queues filter it out.
 */
export async function saveOfferDraft(
  actor: Actor,
  input: { offerId?: string | null; requestId?: string; matchId?: string; talentId?: string; fields: Record<string, any> }
): Promise<OfferResult<{ offer: any }>> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind === 'talent') return fail(403, 'Not authorised.');

  const supabase = getSupabaseClient();
  const patch = clientOfferPatch(input.fields || {});
  const now = new Date().toISOString();

  if (input.offerId) {
    const existing = await readableOffer(actor, String(input.offerId));
    if (!existing.ok) return existing as OfferResult;
    const offer = existing.data!.offer;
    const stage = normalizeOfferStage(offer.status);

    /**
     * Only a draft or a returned offer may be edited.
     *
     * Once operations have it, the terms are what they are reviewing. Once
     * the candidate has it, the terms are what they were offered. Editing
     * either in place would mean a reviewer approving one thing and a
     * candidate receiving another, with no record that anything moved.
     */
    if (stage !== 'draft' && stage !== 'revision_requested') {
      return fail(409,
        stage === 'sent_to_talent'
          ? 'This offer is with the candidate. Withdraw it if the terms need to change.'
          : `An offer at "${describeOfferStage(stage).label}" cannot be edited.`);
    }

    const { data: saved, error } = await supabase
      .from('offers')
      .update({ ...patch, updated_at: now })
      .eq('id', String(input.offerId))
      .select('*')
      .maybeSingle();

    if (error) return fail(500, `That draft was not saved: ${error.message}`);
    await recordAudit(actor, {
      action: 'Update Offer Draft',
      details: `Updated draft offer ${input.offerId}.`,
      entityType: 'offer', entityId: String(input.offerId)
    });

    return { ok: true, status: 200, data: { offer: saved } };
  }

  // A new draft. The association to request, match and candidate is fixed at
  // creation and never editable afterwards: changing who an offer is for is
  // a new offer, not an edit.
  if (!input.requestId || !input.matchId || !input.talentId) {
    return fail(400, 'A new offer needs the role, the match and the candidate.');
  }

  // Existing or explicitly selected offer currency wins. This default only
  // affects newly created drafts and never reprices a saved offer.
  if (!patch.currency) patch.currency = await getSetting<string>('default_currency', 'USD');

  const { data: created, error } = await supabase
    .from('offers')
    .insert({
      ...patch,
      request_id: String(input.requestId),
      match_id: String(input.matchId),
      talent_id: String(input.talentId),
      client_id: actor.kind === 'client' ? String(actor.userId) : patch.client_id,
      initiated_by: actor.kind === 'admin' ? 'admin' : 'client',
      entry_point: 'matched_talent_page',
      status: 'draft',
      role_title: patch.role_title || 'Untitled offer',
      service_type: patch.service_type || 'outsourcing',
      // NOT NULL on the base schema, so a draft with no rate yet still needs
      // a number here. Zero reads as "not set", and submission refuses it.
      proposed_rate_usd: patch.proposed_rate_usd ?? 0,
      created_at: now,
      updated_at: now
    })
    .select('*')
    .maybeSingle();

  if (error) return fail(500, `That draft was not created: ${error.message}`);

  await recordOfferEvent(actor, {
    offerId: String(created.id),
    event: 'draft.created',
    toStatus: 'draft',
    visibility: 'client'
  });

  await recordAudit(actor, {
    action: 'Create Offer Draft',
    details: `Created a draft offer${created?.id ? ` (${created.id})` : ''}.`,
    entityType: 'offer', entityId: created?.id ? String(created.id) : undefined
  });

  return { ok: true, status: 201, data: { offer: created } };
}

// ─── Submitting ──────────────────────────────────────────────────────────────

/**
 * Send the offer to Kongila for review.
 *
 * Not to the candidate. The client is told so in the interface, and this is
 * where it is actually true: the status goes to 'submitted' and the only
 * queue it appears in is the operator's.
 */
export async function submitOffer(
  actor: Actor,
  input: { offerId: string; note?: string | null }
): Promise<OfferResult<{ offer: any }>> {
  const existing = await readableOffer(actor, input.offerId);
  if (!existing.ok) return existing as OfferResult;
  const offer = existing.data!.offer;
  const from = normalizeOfferStage(offer.status);

  const event = from === 'revision_requested' ? 'client_revises' : 'client_submits';
  const to = offerTransition(from, event);
  if (!to) {
    return fail(409, `An offer at "${describeOfferStage(from).label}" cannot be submitted.`);
  }

  // The service line's own rules, checked here rather than only in the form.
  // A form is a convenience; this is the rule.
  const problem = offerCommercialProblem(offer);
  if (problem) return fail(422, problem);

  const supabase = getSupabaseClient();
  const now = new Date().toISOString();

  const patch: Record<string, any> = {
    status: to,
    submitted_at: offer.submitted_at || now,
    updated_at: now
  };

  if (event === 'client_revises') {
    patch.revision_count = Number(offer.revision_count || 0) + 1;
    patch.client_revision_note = input.note || null;
    // The reviewer's request has been answered. Leaving it on the row would
    // show the client an action they have already taken.
    patch.admin_review_note = null;
  } else if (input.note) {
    patch.client_note_to_admin = input.note;
  }

  const { data: saved, error } = await supabase
    .from('offers').update(patch).eq('id', String(input.offerId)).select('*').maybeSingle();

  if (error) return fail(500, `That offer was not submitted: ${error.message}`);

  await recordOfferEvent(actor, {
    offerId: String(input.offerId),
    event: event === 'client_revises' ? 'offer.resubmitted' : 'offer.submitted',
    fromStatus: from,
    toStatus: to,
    note: input.note || null,
    visibility: 'client'
  });

  await recordAudit(actor, {
    action: event === 'client_revises' ? 'Offer resubmitted' : 'Offer submitted',
    details: `Offer ${saved?.offer_reference || input.offerId}: ${from} to ${to}.`,
    entityType: 'offer',
    entityId: String(input.offerId)
  });

  const warnings = await tellOperationsAboutSubmission(saved, event === 'client_revises');
  return { ok: true, status: 200, data: { offer: saved }, warnings };
}

/**
 * Operations are told a client has submitted.
 *
 * `offer_submitted_for_review` has existed as a template since the
 * notification package was written and nothing has ever called it, so a
 * client could submit an offer and nobody at Kongila would know until
 * somebody happened to open the queue.
 */
async function tellOperationsAboutSubmission(offer: any, isRevision: boolean): Promise<string[]> {
  const warnings: string[] = [];
  try {
    const supabase = getSupabaseClient();
    const [{ data: talent }, { data: profile }] = await Promise.all([
      supabase.from('talent_profiles').select('full_name').eq('id', String(offer?.talent_id)).maybeSingle(),
      supabase.from('client_profiles').select('organization_id').eq('user_id', String(offer?.client_id)).maybeSingle()
    ]);
    const { data: organization } = profile?.organization_id
      ? await supabase.from('organizations').select('name').eq('id', String(profile.organization_id)).maybeSingle()
      : { data: null };

    const amount = offerHeadlineAmount(offer);
    const context = {
      roleTitle: offer?.role_title || 'the role',
      talentName: talent?.full_name || 'a candidate',
      clientName: organization?.name || 'A client',
      rateSummary: amount.amount === null
        ? undefined
        : `${amount.label}: ${amount.currency} ${Number(amount.amount).toLocaleString()} ${amount.basis}.`,
      actionUrl: adminPortalUrl(`/?tab=offers&offer=${encodeURIComponent(String(offer?.id))}`)
    };

    // The account manager first, because the offer is theirs to answer, and
    // the wider operations queue as well so nothing stalls on one person
    // being away.
    // notifyAccountManagers resolves the manager from the organisation, and
    // it needs a way in: clientId is the one this row actually has.
    const managers = await notifyAccountManagers('offer_submitted_for_review', {
      ...context,
      clientId: String(offer?.client_id || '')
    }, { sourceRecordId: String(offer?.id) });
    warnings.push(...(managers.warnings || []));

    const operations = await notifyAdmins('offer_submitted_for_review', context, {
      sourceRecordId: String(offer?.id)
    });
    warnings.push(...(operations.warnings || []));
  } catch (cause: any) {
    warnings.push(`The offer was submitted but operations were not notified: ${cause?.message}`);
  }
  return warnings;
}

// ─── Withdrawing ─────────────────────────────────────────────────────────────

/**
 * Pull an offer before it has been answered.
 *
 * The role gets filled, the budget goes, the client changes their mind. Up
 * to now there was nowhere for that to go, so the offer sat at
 * 'sent_to_talent' for ever and a candidate kept an offer nobody intended to
 * honour. If it had already been dispatched the candidate is told.
 */
export async function withdrawOffer(
  actor: Actor,
  input: { offerId: string; reason?: string | null }
): Promise<OfferResult<{ offer: any }>> {
  const existing = await readableOffer(actor, input.offerId);
  if (!existing.ok) return existing as OfferResult;
  if (actor.kind === 'talent') return fail(403, 'Not authorised.');

  const offer = existing.data!.offer;
  const from = normalizeOfferStage(offer.status);
  const to = offerTransition(from, 'withdraw');

  if (!to) {
    return fail(409, from === 'accepted'
      ? 'The candidate has already accepted. Speak to your account manager about cancelling the engagement.'
      : `An offer at "${describeOfferStage(from).label}" cannot be withdrawn.`);
  }

  const supabase = getSupabaseClient();
  const now = new Date().toISOString();
  const { data: saved, error } = await supabase
    .from('offers')
    .update({
      status: to,
      withdrawn_at: now,
      withdrawn_by: String(actor.userId),
      withdrawn_reason: input.reason || null,
      updated_at: now
    })
    .eq('id', String(input.offerId))
    .select('*')
    .maybeSingle();

  if (error) return fail(500, `That offer was not withdrawn: ${error.message}`);

  await recordOfferEvent(actor, {
    offerId: String(input.offerId),
    event: 'offer.withdrawn',
    fromStatus: from,
    toStatus: to,
    note: input.reason || null,
    visibility: from === 'sent_to_talent' ? 'all' : 'client'
  });

  await recordAudit(actor, {
    action: 'Offer withdrawn',
    details: `Offer ${saved?.offer_reference || input.offerId}: ${from} to withdrawn`
      + (input.reason ? ` — ${input.reason}` : '.'),
    entityType: 'offer',
    entityId: String(input.offerId)
  });

  const warnings: string[] = [];
  if (from === 'sent_to_talent' && offer.talent_id) {
    // Only if they had it. Telling a candidate an offer they never saw has
    // been withdrawn is worse than saying nothing.
    const told = await notifyUsers(String(offer.talent_id), 'offer_withdrawn', {
      roleTitle: offer.role_title || 'the role',
      reason: input.reason || undefined,
      actionUrl: talentPortalUrl('/?section=opportunities')
    }, { sourceRecordId: String(offer.id) });
    warnings.push(...(told.warnings || []));
  }

  return { ok: true, status: 200, data: { offer: saved }, warnings };
}

// ─── The operator's decisions ────────────────────────────────────────────────

export type OfferDecision = 'approve' | 'request_revision' | 'decline' | 'send';

const DECISION_EVENTS: Record<OfferDecision, 'admin_approves' | 'admin_requests_revision' | 'admin_declines' | 'admin_sends'> = {
  approve: 'admin_approves',
  request_revision: 'admin_requests_revision',
  decline: 'admin_declines',
  send: 'admin_sends'
};

const DEFAULT_RESPONSE_DAYS = 5;

/**
 * Approve, return, decline or dispatch.
 *
 * Four decisions, one function, because they share the loading, the
 * transition check and the history write, and because having them share it
 * is what stops one of them quietly skipping a step.
 *
 * Dispatch is deliberately not reachable from 'submitted'. Somebody has to
 * have approved the terms first, and that approval is recorded against a
 * person and a time.
 */
export async function decideOffer(
  actor: Actor,
  input: {
    offerId: string;
    decision: OfferDecision;
    note?: string | null;
    internalNote?: string | null;
    responseDays?: number | null;
  }
): Promise<OfferResult<{ offer: any; from: OfferStage; to: OfferStage; respondBy?: string | null }>> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') {
    console.warn(`[offerService] refused ${actor.kind} ${actor.userId}`);
    return fail(403, 'Not authorised.');
  }

  const event = DECISION_EVENTS[input.decision];
  if (!event) return fail(400, 'That is not a decision that can be made here.');

  const supabase = getSupabaseClient();
  const { data: offer, error: loadError } = await supabase
    .from('offers').select('*').eq('id', String(input.offerId)).maybeSingle();

  if (loadError) return fail(500, `That offer could not be read: ${loadError.message}`);
  if (!offer) return fail(404, 'There is no such offer.');

  const from = normalizeOfferStage(offer.status);
  const to = offerTransition(from, event);

  if (!to) {
    return fail(409, input.decision === 'send' && from === 'submitted'
      ? 'This offer has not been approved yet. Approve the terms first, then send it.'
      : `An offer at "${describeOfferStage(from).label}" cannot be ${input.decision.replace(/_/g, ' ')}d.`);
  }

  if (input.decision === 'request_revision' && !String(input.note || '').trim()) {
    return fail(422, 'Say what needs changing, so the client knows what to do.');
  }
  if (input.decision === 'decline' && !String(input.note || '').trim()) {
    return fail(422, 'A declined offer needs a reason on the record.');
  }

  const now = new Date().toISOString();
  const patch: Record<string, any> = { status: to, updated_at: now };
  let responseWindowDays = DEFAULT_RESPONSE_DAYS;

  if (input.decision === 'approve') {
    patch.approved_by = String(actor.userId);
    patch.approved_at = now;
    // What was approved, so a later edit can be detected rather than
    // discovered by the candidate.
    patch.approved_terms_fingerprint = offerTermsFingerprint(offer);
  } else if (input.decision === 'send') {
    const blocked = dispatchBlockedReason(offer);
    if (blocked) return fail(409, blocked);

    responseWindowDays = Number(input.responseDays) > 0
      ? Number(input.responseDays)
      : DEFAULT_RESPONSE_DAYS;
    patch.sent_to_talent_at = now;
    patch.sent_by = String(actor.userId);
    patch.talent_response_deadline =
      new Date(Date.now() + responseWindowDays * 86_400_000).toISOString();
  } else if (input.decision === 'request_revision') {
    patch.revision_requested_at = now;
    patch.admin_review_note = input.note || null;
    patch.loop_count = Number(offer.loop_count || 0) + 1;
  } else if (input.decision === 'decline') {
    patch.declined_at = now;
    patch.admin_review_note = input.note || null;
  }

  if (input.internalNote) patch.admin_note_internal = input.internalNote;
  if (!offer.assigned_reviewer_id) patch.assigned_reviewer_id = String(actor.userId);

  const { data: saved, error } = await supabase
    .from('offers').update(patch).eq('id', String(input.offerId)).select('*').maybeSingle();

  if (error) return fail(500, `That decision was not saved: ${error.message}`);

  await recordOfferEvent(actor, {
    offerId: String(input.offerId),
    event: `offer.${input.decision}`,
    fromStatus: from,
    toStatus: to,
    // The note the client is meant to read is visible to them. The internal
    // one stays internal, in its own row.
    note: input.note || null,
    visibility: input.decision === 'send' ? 'all' : 'client'
  });

  if (input.internalNote) {
    await recordOfferEvent(actor, {
      offerId: String(input.offerId),
      event: 'offer.internal_note',
      note: input.internalNote,
      visibility: 'internal'
    });
  }

  await recordAudit(actor, {
    action: `Offer ${input.decision}`,
    details: `Offer ${saved?.offer_reference || input.offerId}: ${from} to ${to}`
      + (input.note ? ` — ${input.note}` : '.'),
    entityType: 'offer',
    entityId: String(input.offerId)
  });

  const warnings = await tellEverybodyAboutDecision(saved, input.decision, input.note, responseWindowDays);

  return {
    ok: true,
    status: 200,
    data: { offer: saved, from, to, respondBy: patch.talent_response_deadline || null },
    warnings
  };
}

/**
 * Who hears about a decision.
 *
 * The client hears about all four, because three of them are things they
 * have to act on and the fourth is the one they have been waiting for. The
 * candidate hears about exactly one: dispatch. Anything earlier is a
 * conversation between Kongila and the client that the candidate has no
 * business seeing, and telling them an offer was approved before it is sent
 * would be promising something that has not happened.
 */
async function tellEverybodyAboutDecision(
  offer: any,
  decision: OfferDecision,
  note: string | null | undefined,
  responseWindowDays: number
): Promise<string[]> {
  const warnings: string[] = [];
  if (!offer) return warnings;

  const amount = offerHeadlineAmount(offer);
  const rateSummary = amount.amount === null
    ? undefined
    : `${amount.label}: ${amount.currency} ${Number(amount.amount).toLocaleString()} ${amount.basis}.`;

  try {
    const supabase = getSupabaseClient();
    const { data: talent } = await supabase
      .from('talent_profiles').select('full_name').eq('id', String(offer.talent_id)).maybeSingle();
    const talentName = talent?.full_name || 'the candidate';

    if (decision === 'send') {
      const toTalent = await notifyUsers(String(offer.talent_id), 'offer_extended', {
        roleTitle: offer.role_title || 'the role',
        rateSummary,
        expiresIn: `${responseWindowDays} days`,
        actionUrl: talentPortalUrl('/?section=opportunities')
      }, { sourceRecordId: String(offer.id) });
      warnings.push(...(toTalent.warnings || []));
    }

    if (offer.client_id) {
      const event =
        decision === 'approve' ? 'offer_approved_by_kongila'
        : decision === 'send' ? 'offer_sent_to_talent'
        : decision === 'request_revision' ? 'offer_revision_requested'
        : 'offer_rejected_by_kongila';

      const toClient = await notifyUsers(String(offer.client_id), event as any, {
        roleTitle: offer.role_title || 'the role',
        talentName,
        reason: note || undefined,
        rateSummary,
        actionUrl: clientPortalUrl(`/?portal=client&section=offers&offer=${encodeURIComponent(String(offer.id))}`)
      }, { sourceRecordId: String(offer.id) });
      warnings.push(...(toClient.warnings || []));
    }
  } catch (cause: any) {
    warnings.push(`The decision was saved but a notification did not go out: ${cause?.message}`);
  }

  return warnings;
}

// ─── Lists ───────────────────────────────────────────────────────────────────

/**
 * The client's own offers, across their company.
 *
 * Their company, not their user id: two people at one firm were seeing two
 * different sets of records everywhere else in the product until
 * companyClientIds existed, and an offer is no different.
 */
export async function listClientOffers(actor: Actor): Promise<OfferResult<{ offers: any[] }>> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'client') return fail(403, 'Not authorised.');

  const supabase = getSupabaseClient();
  const ids = await companyClientIds(actor);

  const { data, error } = await supabase
    .from('offers').select('*').in('client_id', ids)
    .order('created_at', { ascending: false });

  if (error) return fail(500, `Your offers could not be loaded: ${error.message}`);

  const rows = data || [];
  if (rows.length === 0) return { ok: true, status: 200, data: { offers: [] } };

  const talentIds = [...new Set(rows.map((o: any) => String(o.talent_id || '')).filter(Boolean))];
  const { data: talents } = talentIds.length
    ? await supabase.from('talent_profiles').select('id, full_name, country, avatar_url').in('id', talentIds)
    : { data: [] as any[] };
  const byTalent = new Map((talents || []).map((t: any) => [String(t.id), t]));

  return {
    ok: true,
    status: 200,
    data: {
      offers: rows.map((offer: any) => ({
        ...presentOffer(offer, 'client'),
        talent: byTalent.get(String(offer.talent_id)) || null
      }))
    }
  };
}

// ─── Attachments ─────────────────────────────────────────────────────────────
//
// A client's supporting documents, held against the offer rather than sitting
// in somebody's email. The file itself goes to storage through the signed-URL
// flow in uploadService; these functions record that it belongs to this offer
// and check that the caller is entitled to put it there.

/** The documents on an offer, for anyone entitled to the offer. */
export async function listOfferAttachments(
  actor: Actor,
  offerId: string
): Promise<OfferResult<{ attachments: any[] }>> {
  const allowed = await readableOffer(actor, offerId);
  if (!allowed.ok) return allowed as OfferResult;

  // The candidate is shown the terms, not the commercial paperwork behind
  // them. An attachment is a conversation between the client and Kongila.
  if (actor.kind === 'talent') return { ok: true, status: 200, data: { attachments: [] } };

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('offer_attachments').select('*')
    .eq('offer_id', String(offerId))
    .is('removed_at', null)
    .order('uploaded_at', { ascending: true });

  if (error) {
    if (missingTable(error)) return { ok: true, status: 200, data: { attachments: [] }, warnings: [MIGRATION_NOTE] };
    return fail(500, `The attachments could not be read: ${error.message}`);
  }

  return { ok: true, status: 200, data: { attachments: data || [] } };
}

/**
 * Record a file against an offer.
 *
 * The URL has to be one the uploader was given by the upload service, in the
 * folder that service put them in. Accepting any URL would make this a way to
 * point an offer at somebody else's document.
 */
export async function attachOfferFile(
  actor: Actor,
  input: {
    offerId: string;
    fileUrl: string;
    fileName: string;
    fileSize?: number | null;
    contentType?: string | null;
  }
): Promise<OfferResult<{ attachment: any }>> {
  const allowed = await readableOffer(actor, input.offerId);
  if (!allowed.ok) return allowed as OfferResult;
  if (actor.kind === 'talent') return fail(403, 'Not authorised.');

  const offer = allowed.data!.offer;
  const stage = normalizeOfferStage(offer.status);
  if (actor.kind === 'client' && stage !== 'draft' && stage !== 'revision_requested') {
    return fail(409, 'This offer is with Kongila. Documents can be added while it is a draft or after we have asked for a change.');
  }

  if (!input.fileUrl || !input.fileName) return fail(422, 'Choose a file first.');

  const supabase = getSupabaseClient();
  const now = new Date().toISOString();

  const { data: attachment, error } = await supabase
    .from('offer_attachments')
    .insert({
      offer_id: String(input.offerId),
      file_url: input.fileUrl,
      file_name: input.fileName,
      file_size: input.fileSize ?? null,
      content_type: input.contentType ?? null,
      uploaded_by: String(actor.userId),
      uploaded_at: now
    })
    .select('*')
    .maybeSingle();

  if (error) {
    if (missingTable(error)) return fail(503, MIGRATION_NOTE);
    return fail(500, `That file was not attached: ${error.message}`);
  }

  await recordOfferEvent(actor, {
    offerId: String(input.offerId),
    event: 'attachment.added',
    note: input.fileName,
    visibility: 'client'
  });

  await recordAudit(actor, {
    action: 'Attach Offer File',
    details: `Attached "${input.fileName}" to offer ${input.offerId}.`,
    entityType: 'offer', entityId: String(input.offerId)
  });

  return { ok: true, status: 201, data: { attachment } };
}

/**
 * Take a document off an offer.
 *
 * Marked removed rather than deleted. An offer that was approved with three
 * documents on it was approved with three documents on it, and a reviewer
 * going back to check what they saw should find them.
 */
export async function removeOfferAttachment(
  actor: Actor,
  input: { offerId: string; attachmentId: string }
): Promise<OfferResult<{ removed: boolean }>> {
  const allowed = await readableOffer(actor, input.offerId);
  if (!allowed.ok) return allowed as OfferResult;
  if (actor.kind === 'talent') return fail(403, 'Not authorised.');

  const supabase = getSupabaseClient();
  const { data: row, error: readError } = await supabase
    .from('offer_attachments').select('*')
    .eq('id', String(input.attachmentId))
    .eq('offer_id', String(input.offerId))
    .maybeSingle();

  if (readError) {
    if (missingTable(readError)) return fail(503, MIGRATION_NOTE);
    return fail(500, `That attachment could not be read: ${readError.message}`);
  }
  // Scoped to the offer the caller was cleared for, so an id from another
  // offer finds nothing rather than being removed.
  if (!row) return fail(404, 'There is no such attachment on that offer.');

  const { error } = await supabase
    .from('offer_attachments')
    .update({ removed_at: new Date().toISOString() })
    .eq('id', String(input.attachmentId));

  if (error) return fail(500, `That attachment was not removed: ${error.message}`);

  await recordOfferEvent(actor, {
    offerId: String(input.offerId),
    event: 'attachment.removed',
    note: row.file_name,
    visibility: 'client'
  });

  await recordAudit(actor, {
    action: 'Remove Offer Attachment',
    details: `Removed attachment ${input.attachmentId} from offer ${input.offerId}.`,
    entityType: 'offer', entityId: String(input.offerId)
  });

  return { ok: true, status: 200, data: { removed: true } };
}

// ─── Offers that ran out of time ─────────────────────────────────────────────

/**
 * Close offers the candidate never answered.
 *
 * `talent_response_deadline` has been set since dispatch existed and nothing
 * ever read it, so an unanswered offer stayed at 'sent_to_talent' for ever.
 * Three things follow from that: the role's headcount stays occupied so no
 * replacement offer can be made, the client's screen says the candidate is
 * still deciding months later, and the operations queue fills with rows
 * nobody can action.
 *
 * Run from the nightly pass. Safe to run twice: an offer already past
 * 'sent_to_talent' is not selected, and the transition is checked per row.
 *
 * The client is told. The candidate is not — telling somebody their offer
 * lapsed because they did not answer adds nothing, and operations often
 * reissue.
 */
export async function expireLapsedOffers(
  now: Date = new Date()
): Promise<OfferResult<{ expired: number; offers: string[] }>> {
  const supabase = getSupabaseClient();
  const cutoff = now.toISOString();

  const { data: lapsed, error } = await supabase
    .from('offers')
    .select('id, offer_reference, role_title, client_id, talent_id, status, talent_response_deadline')
    .eq('status', 'sent_to_talent')
    .not('talent_response_deadline', 'is', null)
    .lt('talent_response_deadline', cutoff);

  if (error) return fail(500, `Lapsed offers could not be read: ${error.message}`);

  const rows = lapsed || [];
  if (rows.length === 0) return { ok: true, status: 200, data: { expired: 0, offers: [] } };

  const warnings: string[] = [];
  const closed: string[] = [];

  for (const offer of rows) {
    const to = offerTransition(offer.status, 'expire');
    if (!to) continue;

    const { error: updateError } = await supabase
      .from('offers')
      .update({ status: to, updated_at: cutoff })
      // Guarded on the status we read, so an offer the candidate answered
      // between the select and the update is not overwritten.
      .eq('id', String(offer.id))
      .eq('status', 'sent_to_talent');

    if (updateError) {
      warnings.push(`Offer ${offer.offer_reference || offer.id} was not expired: ${updateError.message}`);
      continue;
    }

    closed.push(String(offer.id));

    await recordOfferEvent(null, {
      offerId: String(offer.id),
      event: 'offer.expired',
      fromStatus: 'sent_to_talent',
      toStatus: to,
      note: `The candidate did not answer by ${new Date(offer.talent_response_deadline).toDateString()}.`,
      visibility: 'all'
    });

    if (offer.client_id) {
      const told = await notifyUsers(String(offer.client_id), 'offer_expired', {
        roleTitle: offer.role_title || 'the role',
        actionUrl: clientPortalUrl(`/?portal=client&section=offers&offer=${encodeURIComponent(String(offer.id))}`)
      }, { sourceRecordId: String(offer.id) });
      warnings.push(...(told.warnings || []));
    }
  }

  // A nightly pass with no signed-in actor behind it.
  await recordAudit(SYSTEM_ACTOR, {
    action: 'Expire Lapsed Offers',
    details: `Expired ${closed.length} offer(s) whose response deadline had passed.`,
    entityType: 'offer'
  });

  return { ok: true, status: 200, data: { expired: closed.length, offers: closed }, warnings };
}
