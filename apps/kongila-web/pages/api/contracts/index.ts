import type { NextApiRequest, NextApiResponse } from 'next';
import {
  getRequestUser,
  getSupabaseClient,
  mapContractRow,
  contractForClient,
  contractForTalent,
  contractVisibleToTalent,
  companyClientIds
} from '@kongila/database';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  if (req.method === 'GET') {
    if (actor.kind !== 'client' && actor.kind !== 'talent') {
      return res.status(403).json({ error: 'Not authorised' });
    }

    const supabase = getSupabaseClient();
    const query = supabase.from('contracts').select('*').order('created_at', { ascending: false });
    const { data, error } = actor.kind === 'talent'
      ? await query.eq('talent_id', actor.talentProfileId || actor.userId)
      : await query.in('client_id', await companyClientIds(actor));

    if (error) {
      console.error('[contracts] list failed:', error.message);
      return res.status(500).json({ error: 'Could not load contracts' });
    }

    // This sent the raw rows, which carried both sides of the money (the
    // client's fee and agreement, the talent's pay, the placement fee) to
    // whichever party asked. The rows were also snake_case while the talent
    // dashboard reads camelCase, so its talentId filter matched nothing and
    // the list was always empty. Map with the same function as /api/db, then
    // keep only what this side of the contract may see.
    const rows = data || [];
    const talentIds = Array.from(new Set(rows.map((c: any) => String(c.talent_id)).filter(Boolean)));
    const clientIds = Array.from(new Set(rows.map((c: any) => String(c.client_id)).filter(Boolean)));
    const [talentRes, profileRes] = await Promise.all([
      talentIds.length
        ? supabase.from('talent_profiles').select('id, full_name').in('id', talentIds)
        : Promise.resolve({ data: [] as any[] }),
      clientIds.length
        ? supabase.from('client_profiles').select('user_id, organization_id').in('user_id', clientIds)
        : Promise.resolve({ data: [] as any[] })
    ]);
    const orgIds = Array.from(new Set((profileRes.data || []).map((p: any) => String(p.organization_id)).filter(Boolean)));
    const orgRes = orgIds.length
      ? await supabase.from('organizations').select('id, name').in('id', orgIds)
      : { data: [] as any[] };

    const talentName = new Map<string, string>((talentRes.data || []).map((t: any) => [String(t.id), String(t.full_name || '')] as [string, string]));
    const orgName = new Map<string, string>((orgRes.data || []).map((o: any) => [String(o.id), String(o.name || '')] as [string, string]));
    const clientOrg = new Map<string, string>((profileRes.data || []).map((p: any) => [String(p.user_id), String(p.organization_id)] as [string, string]));

    const view = actor.kind === 'talent' ? contractForTalent : contractForClient;
    const contracts = rows
      .filter((c: any) => actor.kind !== 'talent' || contractVisibleToTalent(c))
      .map((c: any) => view(mapContractRow(c, {
      talentName: talentName.get(String(c.talent_id)) || '',
      clientName: orgName.get(clientOrg.get(String(c.client_id)) || '') || ''
    })));
    return res.status(200).json({ contracts });
  }

  // POST is retired.
  //
  // It let a signed-in client create a contract for any talentId at any
  // budget they typed, with no offer, no Kongila approval and no candidate
  // agreement, and handed the whole row back. Nothing in either portal
  // called it. Contracts now come from an accepted offer, and the documents
  // are uploaded and approved by operations. Kept as a refusal, like
  // /api/hire, so anything still calling it fails loudly.
  if (req.method === 'POST') {
    console.warn(`[contracts] refused retired POST from ${actor.kind} ${actor.userId}`);
    return res.status(410).json({
      error:
        'Contracts are no longer created here. Send an offer with POST /api/offers; '
        + 'Kongila prepares the contract once the candidate accepts.'
    });
  }

  res.setHeader('Allow', 'GET');
  return res.status(405).json({ error: 'Method not allowed' });
}
