import type { NextApiRequest, NextApiResponse } from 'next';
import {
  getRequestUser,
  requestRemoteReadinessEvidence,
  reviewRemoteReadinessEvidence
} from '@kongila/database';

/**
 * The operator's side of vetting stage 4.
 *
 * POST { action: 'request', talentId, note? }
 *   Asks the candidate for the four photographs. Nothing can be uploaded
 *   until this has happened.
 *
 * POST { action: 'review', talentId, decision, items, score?, summary? }
 *   Marks each item adequate or not. 'approve' needs a score out of 100,
 *   because stage 4 is a scored stage and the pipeline validator refuses a
 *   scored stage passed without one. 'request_changes' needs at least one
 *   item marked inadequate, with a note saying why — the candidate is shown
 *   it verbatim.
 *
 * The permission is checked inside the service against `talent.vet`, so the
 * Roles editor governs who may do this rather than a role name compiled in.
 *
 * Approving records the score on the evidence; moving the stage to passed is
 * still done through /api/vetting, which validates the pipeline as a whole.
 * Two writers to the pipeline is how it drifted the first time.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  const body = (req.body || {}) as Record<string, any>;
  const talentId = String(body.talentId || '');

  const result = body.action === 'review'
    ? await reviewRemoteReadinessEvidence(actor, {
        talentId,
        decision: body.decision,
        items: body.items && typeof body.items === 'object' ? body.items : {},
        score: body.score,
        summary: body.summary
      })
    : await requestRemoteReadinessEvidence(actor, { talentId, note: body.note });

  if (!result.ok) return res.status(result.status).json({ error: result.error });
  return res.status(200).json({ ...result.data, warnings: result.warnings });
}
