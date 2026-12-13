import type { NextApiRequest, NextApiResponse } from 'next';
import { getRequestUser } from '@kongila/database';

/**
 * Retired.
 *
 * This read the whole database, edited the contracts array in memory and
 * wrote every table back with writeDbAsync. Any operator, whatever their
 * role, could POST a contract built from an arbitrary request body, or PUT
 * any field onto an existing one, including status 'Signed' with no
 * signature behind it. DELETE removed the row only from the in-memory copy,
 * so it reported success and deleted nothing. GET returned every contract
 * with both sides of the money to every operator.
 *
 * Nothing in the admin panel called it. Contracts are opened from an
 * accepted offer (/api/contracts/uploads), their documents are uploaded and
 * approved there, and status changes go through /api/contracts/status.
 * Kept as a refusal so anything still calling it fails loudly.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  console.warn(`[api/contracts] refused retired ${req.method} from ${actor.kind} ${actor.userId}`);
  return res.status(410).json({
    error:
      'This endpoint has been retired. Open contracts from an accepted offer with '
      + '/api/contracts/uploads, and change status with /api/contracts/status.'
  });
}
