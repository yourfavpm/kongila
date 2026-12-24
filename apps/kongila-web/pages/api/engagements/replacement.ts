import type { NextApiRequest, NextApiResponse } from 'next';
import { getRequestUser, requestPlacementReplacement, requireClientPermission } from '@kongila/database';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated.' });
  // A colleague's access level on this company account. The value has been
  // written to client_profiles since team invitations existed and read by
  // nothing, so until now a member invited as View Only could do this.
  // No-ops for an operator and for a candidate, who are governed elsewhere.
  const refused = requireClientPermission(actor, 'engagements.manage');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const result = await requestPlacementReplacement(actor, {
    assignmentId: String(req.body?.assignmentId || ''),
    reason: String(req.body?.reason || ''),
    notes: String(req.body?.notes || '')
  });
  return res.status(result.status).json(result.ok ? result : { error: result.error });
}
