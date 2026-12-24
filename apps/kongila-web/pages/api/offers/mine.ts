import type { NextApiRequest, NextApiResponse } from 'next';
import { getRequestUser, getSupabaseClient, presentOffer, readableOffer, offerHistory } from '@kongila/database';

/**
 * The offers a candidate can actually act on.
 *
 * A dedicated endpoint rather than another table bolted onto readDbAsync,
 * which already reads around thirty tables on every poll. This reads one
 * table, filtered to one candidate.
 *
 * Only offers that have been sent are returned. A draft, or one still
 * waiting on Kongila's approval, is not the candidate's business yet, and
 * showing one would promise something that has not happened.
 *
 * GET              every offer sent to this candidate
 * GET ?offerId=…   one of them, with its history
 */
const VISIBLE = ['sent_to_talent', 'accepted', 'declined', 'expired', 'contract_active', 'withdrawn'];

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  if (actor.kind !== 'talent') return res.status(403).json({ error: 'Not authorised' });
  if (!actor.talentProfileId) return res.status(200).json({ offers: [] });

  const supabase = getSupabaseClient();

  // ── One offer, with its history ─────────────────────────────────────
  const singleId = String(req.query.offerId || '');
  if (singleId) {
    const found = await readableOffer(actor, singleId);
    if (!found.ok) return res.status(found.status).json({ error: found.error });

    const [company, { data: milestones }, history] = await Promise.all([
      companyNameFor(supabase, found.data!.offer.client_id),
      supabase.from('offer_milestones').select('*').eq('offer_id', singleId).order('sequence'),
      offerHistory(actor, singleId)
    ]);

    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({
      offer: {
        ...shapeForTalent(found.data!.offer, company),
        milestones: milestones || []
      },
      events: history.ok ? history.data!.events : []
    });
  }

  // ── The list ────────────────────────────────────────────────────────
  const { data, error } = await supabase
    .from('offers')
    .select('*')
    .eq('talent_id', actor.talentProfileId)
    .in('status', VISIBLE)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[offers/mine] read failed:', error.message);
    return res.status(500).json({ error: `Could not load your offers: ${error.message}` });
  }

  const rows = data || [];
  const clientIds = Array.from(new Set(rows.map((offer: any) => String(offer.client_id || '')).filter(Boolean)));

  const { data: clients, error: clientsError } = clientIds.length
    ? await supabase.from('client_profiles').select('user_id, organization_id').in('user_id', clientIds)
    : { data: [] as any[], error: null };
  if (clientsError) console.error('[offers/mine] client lookup failed:', clientsError.message);

  const organizationIds = Array.from(new Set(
    (clients || []).map((client: any) => String(client.organization_id || '')).filter(Boolean)
  ));
  const { data: organizations } = organizationIds.length
    ? await supabase.from('organizations').select('id, name').in('id', organizationIds)
    : { data: [] as any[] };

  const organizationByUser = new Map<string, string>((clients || []).map((client: any) =>
    [String(client.user_id), String(client.organization_id || '')]));
  const organizationName = new Map<string, string>((organizations || []).map((organization: any) =>
    [String(organization.id), String(organization.name || '')]));

  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).json({
    offers: rows.map((offer: any) => shapeForTalent(
      offer,
      organizationName.get(organizationByUser.get(String(offer.client_id)) || '') || ''
    ))
  });
}

async function companyNameFor(supabase: any, clientId: unknown): Promise<string> {
  if (!clientId) return '';
  const { data: profile } = await supabase
    .from('client_profiles').select('organization_id').eq('user_id', String(clientId)).maybeSingle();
  if (!profile?.organization_id) return '';
  const { data: organization } = await supabase
    .from('organizations').select('name').eq('id', String(profile.organization_id)).maybeSingle();
  return String(organization?.name || '');
}

/**
 * What the candidate is served.
 *
 * presentOffer strips the commercial conversation between Kongila and the
 * client, and gives the amount read from the right column for the service
 * line. The talent portal used to print every figure as "$X per month",
 * which turns a project fee and an annual salary into monthly rates.
 *
 * The older keys are kept exactly as they were so nothing that already
 * reads this endpoint breaks on the way past.
 */
function shapeForTalent(offer: any, clientName: string) {
  const presented = presentOffer(offer, 'talent');
  const now = Date.now();
  const deadline = offer.talent_response_deadline
    ? new Date(offer.talent_response_deadline).getTime()
    : null;

  return {
    ...presented,
    client_name: clientName,
    clientName,
    // Derived rather than stored, so a lapsed deadline reads as expired
    // even before anything has written that status.
    isExpired:
      presented.stage === 'expired' ||
      (presented.stage === 'sent_to_talent' && deadline !== null && deadline < now),
    canRespond:
      presented.stage === 'sent_to_talent' && (deadline === null || deadline >= now),
    daysLeft:
      presented.stage === 'sent_to_talent' && deadline !== null
        ? Math.max(0, Math.ceil((deadline - now) / 86_400_000))
        : null
  };
}
