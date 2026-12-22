import type { NextApiRequest, NextApiResponse } from 'next';
import { getRequestUser, requireClientPermission, offerHistory } from '@kongila/database';

/**
 * What has happened to an offer.
 *
 * GET ?offerId=…
 *
 * Filtered to what the reader may see: an internal reviewer note never
 * reaches a client, and a client's note to Kongila never reaches the
 * candidate. That decision lives on the event row itself, in the service, so
 * no caller has to remember to make it.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  const refused = requireClientPermission(actor, 'view:offers');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const history = await offerHistory(actor, String(req.query.offerId || ''));
  if (!history.ok) return res.status(history.status).json({ error: history.error });

  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).json({
    events: history.data!.events,
    warnings: history.warnings || []
  });
}
