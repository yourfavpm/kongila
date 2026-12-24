import type { NextApiRequest, NextApiResponse } from 'next';
import { checkInterviewAvailability, getRequestUser, requireClientPermission } from '@kongila/database';

/** Returns only free/busy slot ids for an authorised client and matched role. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  const refused = requireClientPermission(actor, 'interviews.manage');
  if (refused) return res.status(refused.status).json({ error: refused.error });
  const result = await checkInterviewAvailability(actor, req.body || {});
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).json(result.data);
}
