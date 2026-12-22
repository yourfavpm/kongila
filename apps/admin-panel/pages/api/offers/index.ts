import type { NextApiRequest, NextApiResponse } from 'next';
import {
  requirePermission,
  getRequestUser,
  getSupabaseClient,
  readableOffer,
  presentOffer,
  listOfferAttachments
} from '@kongila/database';
import { normalizeOfferStage, describeOfferStage } from '@kongila/workflows';

/**
 * The offer queue operations work from.
 *
 * GET                  every offer, enriched enough to read without opening one
 * GET ?scope=open      only the ones somebody still owes an answer on
 * GET ?offerId=…       one offer in full: milestones, attachments, the lot
 *
 * Reads the offers table directly rather than going through readDbAsync,
 * which pulls around thirty. Candidate and company names are resolved in a
 * second pass so the queue is readable without opening each row.
 */

const OPEN_STATUSES = [
  'submitted',
  'admin_approved',
  'revision_requested',
  'sent_to_talent',
  // Accepted offers are the input to contract generation and stay in the
  // operator's open queue until a contract is created.
  'accepted'
];

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  if (actor.kind !== 'admin') return res.status(403).json({ error: 'Not authorised' });

  // What this operator may do, checked against the permission the super
  // admin granted the role rather than against the role's name. Hiding a
  // tab is not access control; this is where the refusal happens.
  const refused = requirePermission(actor, 'view:offers');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const supabase = getSupabaseClient();

  try {
    // ── One offer, in full ────────────────────────────────────────────
    const singleId = String(req.query.offerId || '');
    if (singleId) {
      const found = await readableOffer(actor, singleId);
      if (!found.ok) return res.status(found.status).json({ error: found.error });
      const offer = found.data!.offer;

      const [names, { data: milestones }, attachments, { data: request }] = await Promise.all([
        resolveNames(supabase, [offer]),
        supabase.from('offer_milestones').select('*').eq('offer_id', singleId).order('sequence'),
        listOfferAttachments(actor, singleId),
        offer.request_id
          ? supabase.from('talent_requests').select('*').eq('id', String(offer.request_id)).maybeSingle()
          : Promise.resolve({ data: null })
      ]);

      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({
        offer: {
          ...presentOffer(offer, 'admin'),
          ...names.decorate(offer),
          milestones: milestones || [],
          attachments: attachments.ok ? attachments.data!.attachments : [],
          request: request || null
        },
        warnings: attachments.warnings || []
      });
    }

    // ── The queue ─────────────────────────────────────────────────────
    let query = supabase.from('offers').select('*').order('created_at', { ascending: false });
    if (String(req.query.scope || 'all') === 'open') query = query.in('status', OPEN_STATUSES);

    const { data: offers, error } = await query;
    if (error) {
      console.error('[admin offers] read failed:', error.message);
      return res.status(500).json({ error: `Could not load offers: ${error.message}` });
    }

    const rows = offers || [];
    if (rows.length === 0) return res.status(200).json({ offers: [] });

    const names = await resolveNames(supabase, rows);
    const now = Date.now();

    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({
      offers: rows.map((offer: any) => {
        const stage = normalizeOfferStage(offer.status);
        return {
          ...presentOffer(offer, 'admin'),
          ...names.decorate(offer),
          // Derived rather than stored, so a lapsed deadline reads as
          // overdue before anything has written that status.
          isOverdue:
            stage === 'sent_to_talent' &&
            Boolean(offer.talent_response_deadline) &&
            new Date(offer.talent_response_deadline).getTime() < now
        };
      })
    });
  } catch (error: any) {
    console.error('[admin offers] unexpected failure:', error);
    return res.status(500).json({ error: error.message || 'Could not load offers' });
  }
}

/**
 * Candidate, company and reviewer names, in three lookups rather than three
 * per row. A queue that needs a round trip per line is a queue nobody opens.
 */
async function resolveNames(supabase: any, rows: any[]) {
  const talentIds = [...new Set(rows.map((o: any) => o.talent_id).filter(Boolean))].map(String);
  const clientIds = [...new Set(rows.map((o: any) => o.client_id).filter(Boolean))].map(String);
  const operatorIds = [...new Set(rows.flatMap((o: any) =>
    [o.assigned_reviewer_id, o.approved_by, o.sent_by]).filter(Boolean))].map(String);

  const [{ data: talents }, { data: profiles }, { data: operators }] = await Promise.all([
    talentIds.length
      ? supabase.from('talent_profiles').select('id, full_name, country').in('id', talentIds)
      : Promise.resolve({ data: [] as any[] }),
    clientIds.length
      ? supabase.from('client_profiles').select('user_id, organization_id').in('user_id', clientIds)
      : Promise.resolve({ data: [] as any[] }),
    operatorIds.length
      ? supabase.from('users').select('id, name, email').in('id', operatorIds)
      : Promise.resolve({ data: [] as any[] })
  ]);

  const orgIds = [...new Set((profiles || []).map((p: any) => p.organization_id).filter(Boolean))];
  const { data: orgs } = orgIds.length
    ? await supabase.from('organizations').select('id, name').in('id', orgIds)
    : { data: [] as any[] };

  const talentName = new Map((talents || []).map((t: any) => [String(t.id), t.full_name]));
  const orgName = new Map((orgs || []).map((o: any) => [String(o.id), o.name]));
  const orgForUser = new Map(
    (profiles || []).map((p: any) => [String(p.user_id), orgName.get(String(p.organization_id)) || null])
  );
  const operatorName = new Map(
    (operators || []).map((u: any) => [String(u.id), u.name || u.email || null])
  );

  return {
    decorate(offer: any) {
      const stage = normalizeOfferStage(offer.status);
      return {
        talentName: talentName.get(String(offer.talent_id)) || 'Unknown candidate',
        clientName: orgForUser.get(String(offer.client_id)) || 'Unknown company',
        reviewerName: operatorName.get(String(offer.assigned_reviewer_id)) || null,
        approvedByName: operatorName.get(String(offer.approved_by)) || null,
        sentByName: operatorName.get(String(offer.sent_by)) || null,
        waitingOn: describeOfferStage(stage).waitingOn
      };
    }
  };
}
