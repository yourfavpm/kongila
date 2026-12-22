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
    // No ORDER BY. The contracts table has never had a created_at column, in
    // any environment, and Postgres rejects a whole query over one unknown
    // column — so this answered "Could not load contracts" to every client
    // and every candidate who opened the screen. Sorted below on a date the
    // table actually carries.
    const query = supabase.from('contracts').select('*');
    const { data, error } = actor.kind === 'talent'
      ? await query.eq('talent_id', actor.talentProfileId || actor.userId)
      : await query.in('client_id', await companyClientIds(actor));

    if (error) {
      console.error('[contracts] list failed:', error.message);
      return res.status(500).json({ error: 'Could not load contracts' });
    }

    const recency = (row: any) => {
      const value = row?.executed_at || row?.signed_at || row?.updated_at || row?.start_date;
      const at = value ? Date.parse(String(value)) : NaN;
      return Number.isFinite(at) ? at : 0;
    };
    (data || []).sort((a: any, b: any) => recency(b) - recency(a));

    // This sent the raw rows, which carried both sides of the money (the
    // client's fee and agreement, the talent's pay, the placement fee) to
    // whichever party asked. The rows were also snake_case while the talent
    // dashboard reads camelCase, so its talentId filter matched nothing and
    // the list was always empty. Map with the same function as /api/db, then
    // keep only what this side of the contract may see.
    const rows = data || [];
    const contractIds = rows.map((contract: any) => String(contract.id));
    const { data: documents, error: documentsError } = contractIds.length
      ? await supabase.from('contract_documents').select('*').in('contract_id', contractIds)
      : { data: [], error: null };
    if (documentsError) console.error('[contracts] document status lookup failed:', documentsError.message);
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
    const documentsByContract = new Map<string, any[]>();
    for (const document of documents || []) {
      const key = String(document.contract_id);
      documentsByContract.set(key, [...(documentsByContract.get(key) || []), document]);
    }
    const contracts = rows
      .filter((c: any) => actor.kind !== 'talent' || contractVisibleToTalent(c))
      .map((c: any) => {
      const mapped = view(mapContractRow(c, {
      talentName: talentName.get(String(c.talent_id)) || '',
      clientName: orgName.get(clientOrg.get(String(c.client_id)) || '') || ''
      }));
      const docs = documentsByContract.get(String(c.id)) || [];
      const ownAudience = actor.kind === 'talent' ? 'talent' : 'client';
      const own = docs.find((document: any) => document.audience === ownAudience);
      const other = docs.find((document: any) => document.audience !== ownAudience);
      return {
        ...mapped,
        workflow: documentsError ? { available: false } : {
          available: true,
          ownDocumentStatus: own?.status || 'not_issued',
          ownIssuedAt: own?.issued_at || own?.sent_at || null,
          ownReturnedAt: own?.returned_at || null,
          ownApprovedAt: own?.approved_at || null,
          ownRejectionReason: own?.rejection_reason || null,
          otherDocumentStatus: other?.status || 'not_issued',
          otherApprovedAt: other?.approved_at || null
        }
      };
    });
    return res.status(200).json({ contracts, workflowAvailable: !documentsError });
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
