import type { NextApiRequest, NextApiResponse } from 'next';
import { getRequestUser, getSupabaseClient, requirePermission } from '@kongila/database';
import { isAdminRole } from '@kongila/auth';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated.' });
  const refused = requirePermission(actor, 'contracts.manage');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const { data, error } = await getSupabaseClient().from('users')
    .select('id, name, email, role, status').eq('status', 'active');
  if (error) return res.status(500).json({ error: `Could not load eligible supervisors: ${error.message}` });
  const operators = (data || [])
    .filter((user: any) => isAdminRole(user.role) && !['finance', 'skill_assessor'].includes(String(user.role)))
    .map((user: any) => ({ id: String(user.id), name: String(user.name || user.email || 'Kongila operator'), role: String(user.role) }));
  return res.status(200).json({ operators });
}
