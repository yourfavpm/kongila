import type { NextApiRequest, NextApiResponse } from 'next';
import { requirePermission, getRequestUser, changeAssessmentStatus } from '@kongila/database';

/**
 * Publish, pause, resume, archive, restore.
 *
 * The Archive button on the old screen was `onClick={() => {}}` and there was
 * no route behind it, so nothing could be archived at all. Publishing went
 * through the generic save route, where the validation lived in two copies
 * that had already drifted apart.
 *
 * A refused publish returns the full list of faults, so the builder's review
 * step shows all of them at once rather than one per attempt.
 *
 * POST { id, action: 'publish' | 'pause' | 'resume' | 'archive' | 'restore' }
 */
const ACTIONS = ['publish', 'pause', 'resume', 'archive', 'restore'];

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  const refused = requirePermission(actor, 'assessments.author');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const body = (req.body || {}) as Record<string, any>;
  if (!ACTIONS.includes(String(body.action))) {
    return res.status(400).json({ error: `Action must be one of: ${ACTIONS.join(', ')}.` });
  }

  const result = await changeAssessmentStatus(actor, body.id, body.action);
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error, blockers: result.blockers });
  }
  return res.status(result.status).json(result.data);
}
