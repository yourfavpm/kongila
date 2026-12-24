import type { NextApiRequest, NextApiResponse } from 'next';
import { requirePermission, getRequestUser, createAssessment, updateAssessment } from '@kongila/database';

/**
 * Creating and editing an assessment.
 *
 * Replaces the default branch of /api/assessments, which spread `body.data`
 * straight into the row. `status` was among the columns that reached, so the
 * browser could publish by sending a string and skip every rule the publish
 * path applies. Status now moves only through /api/assessments/status.
 *
 * POST { ...fields }            creates a draft
 * PUT  { id, ...fields }        edits, or forks if the assessment has been sat
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'PUT') {
    res.setHeader('Allow', 'POST, PUT');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  // Authoring, not marking. A skill assessor may enter a score and may not
  // rewrite the paper; until this permission existed, one allowed both.
  const refused = requirePermission(actor, 'assessments.author');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const body = (req.body || {}) as Record<string, any>;
  const result = req.method === 'POST'
    ? await createAssessment(actor, body)
    : await updateAssessment(actor, body.id, body);

  if (!result.ok) return res.status(result.status).json({ error: result.error });
  return res.status(result.status).json(result.data);
}
