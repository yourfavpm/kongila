import type { NextApiRequest, NextApiResponse } from 'next';
import {
  requirePermission,
  getRequestUser,
  getSupabaseClient,
  canAccessRequest,
  requestActivity
} from '@kongila/database';

/**
 * What has happened to a hiring request.
 *
 * GET ?requestId=…
 *
 * Ownership is checked against the request itself, through the same
 * canAccessRequest the detail route uses, so an account manager cannot read
 * the history of a request outside their portfolio by sending its id.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  if (actor.kind !== 'admin') return res.status(403).json({ error: 'Not authorised' });

  const refused = requirePermission(actor, 'view:hiring-requests');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const requestId = String(req.query.requestId || '');
  if (!requestId) return res.status(400).json({ error: 'Which request?' });

  const supabase = getSupabaseClient();
  const { data: rows, error } = await supabase
    .from('talent_requests').select('*')
    .or(`id.eq.${requestId},payload->>id.eq.${requestId}`).limit(1);

  if (error) return res.status(500).json({ error: error.message });
  const row = rows?.[0];
  if (!row) return res.status(404).json({ error: 'Request not found' });

  try {
    // Not found rather than forbidden: telling somebody a request exists but
    // is not theirs is itself a leak.
    if (!await canAccessRequest(supabase, actor, row)) {
      return res.status(404).json({ error: 'Request not found' });
    }
  } catch (visibilityError: any) {
    console.error('[requests/activity] ownership lookup failed:', visibilityError.message);
    return res.status(500).json({ error: 'Could not verify request ownership.' });
  }

  const history = await requestActivity(actor, String(row.id), {
    payloadId: row.payload?.id || null
  });
  if (!history.ok) return res.status(history.status).json({ error: history.error });

  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).json({
    events: history.data!.events,
    warnings: history.warnings || []
  });
}
