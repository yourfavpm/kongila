import type { NextApiRequest, NextApiResponse } from 'next';
import { getRequestUser, updateEngagementSupervisor } from '@kongila/database';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated.' });
  if (req.method !== 'PATCH') {
    res.setHeader('Allow', 'PATCH');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const result = await updateEngagementSupervisor(actor, {
    assignmentId: String(req.body?.assignmentId || ''),
    supervisorId: req.body?.supervisorId == null ? null : String(req.body.supervisorId)
  });
  return res.status(result.status).json(result.ok ? result : { error: result.error });
}
