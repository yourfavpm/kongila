import type { NextApiRequest, NextApiResponse } from 'next';
import {
  getRequestUser,
  getSupabaseClient,
  complianceGate,
  setOfferMilestones,
  requireClientPermission,
  saveOfferDraft,
  submitOffer,
  withdrawOffer,
  listClientOffers,
  readableOffer,
  presentOffer,
  recordOfferEvent
} from '@kongila/database';
import { hasOfferCapacity, requestedHeadcount, serviceLineOf, milestonePlanProblem } from '@kongila/workflows';
import { requestTitle } from '@kongila/shared-types';

/**
 * Offers, from the client's side.
 *
 * GET                               every offer this client's company has
 * GET  ?offerId=…                   one offer, if it is theirs
 * POST { action: 'draft', … }       create or update a draft
 * POST { action: 'submit', … }      send it to Kongila for review
 * POST { action: 'withdraw', … }    pull it back
 * POST { … }                        create and submit in one go (the old call)
 *
 * The last form is what the Send Offer button has always done and still
 * works unchanged, so nothing breaks while the new workspace is built. It
 * runs every eligibility check: the candidate must be matched to the role,
 * must have completed an interview, must not already have a live offer, and
 * the role must have headcount left.
 *
 * A draft skips those checks because a draft reaches nobody. They are
 * applied at submission, which is the point the offer leaves the client.
 */

/** Every user id in this client's organisation. */
async function orgUserIds(supabase: any, actor: any): Promise<string[]> {
  if (!actor.organizationId) return [actor.userId];
  const { data, error } = await supabase
    .from('client_profiles')
    .select('user_id')
    .eq('organization_id', actor.organizationId);
  if (error) throw new Error(`Could not verify company membership: ${error.message}`);
  const ids = (data || []).map((r: any) => String(r.user_id));
  if (!ids.includes(String(actor.userId))) ids.push(String(actor.userId));
  return ids;
}

/** Requests carry a row id and a payload id; both are accepted via bound filters. */
async function loadRequestById(supabase: any, requestId: string): Promise<any | null> {
  const { data: rowMatch, error: rowError } = await supabase
    .from('talent_requests').select('*').eq('id', requestId).maybeSingle();
  if (rowError) throw new Error(rowError.message);
  if (rowMatch) return rowMatch;

  const { data: payloadMatch, error: payloadError } = await supabase
    .from('talent_requests').select('*').eq('payload->>id', requestId).maybeSingle();
  if (payloadError) throw new Error(payloadError.message);
  return payloadMatch || null;
}

/**
 * Everything that must be true before an offer may leave the client.
 *
 * Returns a refusal, or the request and match it verified. Pulled out of the
 * create path so the draft flow can run exactly the same checks at
 * submission rather than a looser copy of them.
 */
async function eligibilityRefusal(
  supabase: any,
  actor: any,
  input: { requestId: string; matchId: string; talentId: string; offerId?: string | null }
): Promise<{ status: number; error: string } | { request: any; match: any; requestIds: string[] }> {
  const request = await loadRequestById(supabase, String(input.requestId));
  if (!request) return { status: 404, error: 'Request not found' };

  const requestStatus = String(request.payload?.status || request.status || '')
    .toLowerCase().replace(/[_-]+/g, ' ');
  if (['closed', 'closed/cancelled', 'onboarding'].includes(requestStatus)) {
    return { status: 409, error: `An offer cannot be created for a ${requestStatus} role` };
  }

  if (actor.kind === 'client') {
    const allowed = await orgUserIds(supabase, actor);
    if (!allowed.includes(String(request?.client_id))) {
      console.warn(`[api/offers] client ${actor.userId} attempted an offer on request ${input.requestId}`);
      return { status: 403, error: 'Not authorised for this request' };
    }
  }

  const requestIds = Array.from(new Set([
    String(request.id),
    String(request.payload?.id || '')
  ].filter(Boolean)));

  const { data: match, error: matchError } = await supabase
    .from('matches').select('id, request_id, talent_id, status')
    .eq('id', String(input.matchId)).maybeSingle();
  if (matchError) {
    console.error('[api/offers] match lookup failed:', matchError.message);
    return { status: 500, error: 'Could not verify the candidate for this role' };
  }
  if (!match
    || String(match.talent_id) !== String(input.talentId)
    || !requestIds.includes(String(match.request_id))) {
    return { status: 403, error: 'That candidate is not matched to this role' };
  }
  if (String(match.status).toLowerCase() === 'rejected') {
    return { status: 409, error: 'An offer cannot be sent to a rejected candidate' };
  }

  const { data: candidateInterviews, error: interviewsError } = await supabase
    .from('interviews').select('status')
    .in('request_id', requestIds).eq('match_id', match.id).eq('talent_id', input.talentId);
  if (interviewsError) {
    console.error('[api/offers] interview lookup failed:', interviewsError.message);
    return { status: 500, error: 'Could not verify the interview history for this candidate' };
  }
  const completedInterview = (candidateInterviews || []).some(
    (interview: any) => String(interview.status).toLowerCase() === 'completed'
  );
  if (!completedInterview) {
    return { status: 409, error: 'A completed interview is required before an offer can be created' };
  }

  // Only after confirming the caller owns this request and candidate, so
  // this endpoint cannot be used to probe another candidate's compliance.
  const refusal = await complianceGate('extend_offer', String(input.talentId));
  if (refusal) return { status: 409, error: refusal };

  // Headcount. A draft that is being submitted is already a row, so it must
  // not be counted against its own role's capacity.
  const LIVE = ['submitted', 'revision_requested', 'admin_approved', 'sent_to_talent', 'accepted', 'contract_active'];

  const { data: existingOffers, error: offersError } = await supabase
    .from('offers').select('id').in('request_id', requestIds).in('status', LIVE);
  if (offersError) {
    console.error('[api/offers] existing offer lookup failed:', offersError.message);
    return { status: 500, error: 'Could not verify how many hires are already in progress' };
  }

  const otherOffers = (existingOffers || []).filter((row: any) => String(row.id) !== String(input.offerId || ''));
  const targetHires = requestedHeadcount(request.payload?.numberOfHires);
  if (!hasOfferCapacity(targetHires, otherOffers.length)) {
    return {
      status: 409,
      error: `This role already has ${otherOffers.length} offer(s) in progress for ${targetHires} requested hire(s).`
    };
  }

  // One live offer per candidate per request.
  const { data: existing, error: existingError } = await supabase
    .from('offers').select('id, status')
    .eq('talent_id', input.talentId).in('request_id', requestIds).in('status', LIVE);
  if (existingError) {
    console.error('[api/offers] candidate offer lookup failed:', existingError.message);
    return { status: 500, error: 'Could not verify whether this candidate already has an offer' };
  }
  const otherForCandidate = (existing || []).filter((row: any) => String(row.id) !== String(input.offerId || ''));
  if (otherForCandidate.length > 0) {
    return { status: 409, error: 'There is already an open offer for this candidate on this request.' };
  }

  return { request, match, requestIds };
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  if (actor.kind === 'talent') return res.status(403).json({ error: 'Not authorised' });

  // ── Reading ───────────────────────────────────────────────────────────
  if (req.method === 'GET') {
    const refusedRead = requireClientPermission(actor, 'view:offers');
    if (refusedRead) return res.status(refusedRead.status).json({ error: refusedRead.error });

    const offerId = String(req.query.offerId || '');
    if (offerId) {
      const one = await readableOffer(actor, offerId);
      if (!one.ok) return res.status(one.status).json({ error: one.error });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({ offer: presentOffer(one.data!.offer, 'client') });
    }

    const list = await listClientOffers(actor);
    if (!list.ok) return res.status(list.status).json({ error: list.error });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({ offers: list.data!.offers, warnings: list.warnings || [] });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // A colleague's access level on this company account. The value has been
  // written to client_profiles since team invitations existed and read by
  // nothing, so until now a member invited as View Only could do this.
  const refused = requireClientPermission(actor, 'offers.create');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const body = (req.body || {}) as Record<string, any>;
  const action = String(body.action || '').toLowerCase();
  const supabase = getSupabaseClient();

  try {
    // ── Drafts ────────────────────────────────────────────────────────
    //
    // No eligibility checks here on purpose: a draft reaches nobody, and
    // refusing to save one because an interview has not been marked
    // complete loses the client's typing for a reason that has nothing to
    // do with what they were doing.
    if (action === 'draft') {
      const saved = await saveOfferDraft(actor, {
        offerId: body.offerId || null,
        requestId: body.requestId,
        matchId: body.matchId,
        talentId: body.talentId,
        fields: body.fields || body
      });
      if (!saved.ok) return res.status(saved.status).json({ error: saved.error });

      // A project's plan is saved alongside the draft so the client can come
      // back to half a milestone schedule. It is validated at submission.
      if (Array.isArray(body.milestones) && saved.data?.offer?.id) {
        const plan = await setOfferMilestones(actor, {
          offerId: String(saved.data.offer.id),
          milestones: body.milestones
        });
        if (!plan.ok) {
          return res.status(saved.status).json({
            offer: saved.data.offer,
            warnings: [`The draft was saved but its delivery plan was not: ${plan.error}`]
          });
        }
      }

      return res.status(saved.status).json({ offer: saved.data!.offer, warnings: saved.warnings || [] });
    }

    // ── Submitting a draft ────────────────────────────────────────────
    if (action === 'submit') {
      const current = await readableOffer(actor, String(body.offerId || ''));
      if (!current.ok) return res.status(current.status).json({ error: current.error });
      const offer = current.data!.offer;

      const verdict = await eligibilityRefusal(supabase, actor, {
        requestId: String(offer.request_id),
        matchId: String(offer.match_id),
        talentId: String(offer.talent_id),
        offerId: String(offer.id)
      });
      if ('error' in verdict) return res.status(verdict.status).json({ error: verdict.error });

      if (serviceLineOf(offer.service_type) === 'project') {
        const fee = Number(offer.project_fee_usd ?? offer.proposed_rate_usd);
        const { data: plan } = await supabase
          .from('offer_milestones').select('*').eq('offer_id', String(offer.id)).order('sequence');
        const problem = milestonePlanProblem(
          (plan || []).map((row: any) => ({
            name: row.name,
            description: row.description,
            dueDate: row.due_date,
            percent: row.percent,
            amountUsd: row.amount_usd
          })),
          fee
        );
        if (problem) return res.status(422).json({ error: problem });
      }

      const sent = await submitOffer(actor, { offerId: String(offer.id), note: body.note || null });
      if (!sent.ok) return res.status(sent.status).json({ error: sent.error });
      return res.status(200).json({ ok: true, offer: sent.data!.offer, warnings: sent.warnings || [] });
    }

    // ── Withdrawing ───────────────────────────────────────────────────
    if (action === 'withdraw') {
      const pulled = await withdrawOffer(actor, {
        offerId: String(body.offerId || ''),
        reason: body.reason || null
      });
      if (!pulled.ok) return res.status(pulled.status).json({ error: pulled.error });
      return res.status(200).json({ ok: true, offer: pulled.data!.offer, warnings: pulled.warnings || [] });
    }

    // ── Create and submit in one call ─────────────────────────────────
    //
    // What the Send Offer button has always sent. Kept working so the old
    // screen keeps working while the new workspace is built.
    const {
      requestId, matchId, talentId, proposedRateUsd, engagementType, hoursPerWeek,
      proposedStartDate, contractDurationType, contractMonths, paymentModel,
      paymentPeriod, paymentDueDay, clientNote, entryPoint, projectFeeUsd, milestones
    } = body;

    if (!requestId || !matchId || !talentId
      || !Number.isFinite(Number(proposedRateUsd)) || Number(proposedRateUsd) <= 0) {
      return res.status(400).json({
        error: 'requestId, matchId, talentId and a positive proposedRateUsd are required'
      });
    }

    const verdict = await eligibilityRefusal(supabase, actor, { requestId, matchId, talentId });
    if ('error' in verdict) return res.status(verdict.status).json({ error: verdict.error });
    const { request, match } = verdict;

    const roleTitle = requestTitle({
      ...(request.payload || {}),
      title: request.payload?.title || request.title
    });
    const serviceType = request.payload?.serviceType || request.service_type;
    if (!roleTitle || !serviceType) {
      return res.status(422).json({ error: 'The role request is missing its title or service type' });
    }

    const isProject = serviceLineOf(serviceType) === 'project';
    const projectFee = isProject ? Number(projectFeeUsd ?? proposedRateUsd) : 0;

    if (isProject) {
      const problem = milestonePlanProblem(Array.isArray(milestones) ? milestones : [], projectFee);
      if (problem) return res.status(422).json({ error: problem });
    }

    const insertRow: Record<string, any> = {
      request_id: request.id,
      match_id: match.id,
      client_id: request.client_id,
      talent_id: talentId,
      initiated_by: actor.kind === 'admin' ? 'admin' : 'client',
      entry_point: entryPoint || 'matched_talent_page',
      // A client submits for approval. Operations can approve their own
      // directly, since they are the ones who would approve it, but even
      // then it still has to be sent as a separate act.
      status: actor.kind === 'admin' ? 'admin_approved' : 'submitted',
      submitted_at: new Date().toISOString(),
      role_title: roleTitle,
      service_type: serviceType,
      engagement_type: engagementType || null,
      hours_per_week: hoursPerWeek || null,
      proposed_start_date: proposedStartDate || null,
      contract_duration_type: contractDurationType || null,
      contract_months: contractMonths || null,
      payment_model: paymentModel || 'flat_rate',
      payment_period: paymentPeriod || 'monthly',
      payment_due_day: paymentDueDay || null,
      proposed_rate_usd: proposedRateUsd,
      project_fee_usd: isProject ? projectFee : null,
      client_note_to_admin: clientNote || null
    };

    const { data: offer, error } = await supabase
      .from('offers').insert(insertRow).select().single();

    if (error) {
      // Columns that arrive with a migration. Retry without them rather than
      // refusing the offer outright, so a deploy ahead of its migration
      // degrades instead of blocking the business.
      const missingColumn = /column "?([a-z_]+)"? .* does not exist|(project_fee_usd|submitted_at)/i.test(String(error.message));
      if (missingColumn) {
        const { submitted_at, project_fee_usd, ...fallback } = insertRow;
        const { data: retried, error: retryError } = await supabase
          .from('offers').insert(fallback).select().single();
        if (retryError) {
          console.error('[api/offers] insert failed:', retryError.message);
          return res.status(500).json({ error: `Could not create the offer: ${retryError.message}` });
        }
        return res.status(201).json({
          ok: true,
          offer: retried,
          warnings: ['This database has not had the 2026-12-17 offer workspace migration run, so '
            + 'some of the offer was not saved with it.']
        });
      }
      console.error('[api/offers] insert failed:', error.message);
      return res.status(500).json({ error: `Could not create the offer: ${error.message}` });
    }

    const warnings: string[] = [];

    if (isProject && offer?.id) {
      // The offer exists, so a plan that fails to save is a warning rather
      // than a failure: operations can set it during review, and losing the
      // offer would mean the client re-entering everything.
      const saved = await setOfferMilestones(actor, {
        offerId: String(offer.id),
        milestones: Array.isArray(milestones) ? milestones : []
      });
      if (!saved.ok) {
        console.error('[api/offers] milestone plan not saved:', saved.error);
        warnings.push(`The offer was created but its delivery plan was not saved: ${saved.error}`);
      }
    }

    await recordOfferEvent(actor, {
      offerId: String(offer.id),
      event: 'offer.submitted',
      toStatus: String(offer.status),
      note: clientNote || null,
      visibility: 'client'
    });

    return res.status(201).json({ ok: true, offer, warnings });
  } catch (error: any) {
    console.error('[api/offers] unexpected failure:', error);
    return res.status(500).json({ error: error.message || 'Could not create the offer' });
  }
}
