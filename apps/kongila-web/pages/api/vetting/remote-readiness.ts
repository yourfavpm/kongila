import type { NextApiRequest, NextApiResponse } from 'next';
import { getOwnRemoteReadiness, submitRemoteReadinessEvidence } from '@kongila/database';
import { getRequestUser } from '@kongila/database';

/**
 * The candidate's side of vetting stage 4.
 *
 * GET  -> { remoteReadiness }  the state of their own request
 * POST { uploads, note } -> saves what has arrived so far, and marks the
 *        evidence submitted once all four are in.
 *
 * The candidate is identified from the verified session, never from the
 * request, so there is no talentId to pass and none is accepted.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  if (req.method === 'GET') {
    const result = await getOwnRemoteReadiness(actor);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json(result.data);
  }

  if (req.method === 'POST') {
    const body = (req.body || {}) as Record<string, any>;
    const result = await submitRemoteReadinessEvidence(actor, {
      uploads: body.uploads && typeof body.uploads === 'object' ? body.uploads : {},
      note: body.note
    });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json(result.data);
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method not allowed' });
}
