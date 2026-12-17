import type { NextApiRequest, NextApiResponse } from 'next';
import {
  getRequestUser,
  getTeam,
  changeMemberRole,
  removeMember,
  transferPrimaryContact
} from '@kongila/database';

/**
 * A client company's colleagues.
 *
 * There was no such endpoint. The team list on the company screen was built
 * from the /api/db snapshot: it showed whatever client_profiles rows happened
 * to be in it, labelled anyone whose user row was missing "Pending
 * Invitation" — which was not a state that existed anywhere — and its Remove
 * button did nothing at all.
 *
 *   GET                                 the team, and what you may do to it
 *   PATCH  { userId, role }             change a colleague's access level
 *   DELETE { userId }                   remove a colleague from the company
 *   POST   { action: 'transfer', userId }  hand the account to another admin
 *
 * Everything but GET is behind team.manage, and the three rules that
 * team.manage does not cover — nobody edits themselves, the primary
 * contact's own role is not editable, and only the primary contact touches
 * another administrator — are enforced in packages/auth/clientRoles.ts and
 * tested there.
 *
 * Every mutation answers with the whole team, so the screen re-renders from
 * what the server stored rather than from what it hoped it had sent.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  const body = (req.body || {}) as Record<string, any>;

  if (req.method === 'GET') {
    const result = await getTeam(actor);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json(result.data);
  }

  if (req.method === 'PATCH') {
    const result = await changeMemberRole(actor, body.userId, body.role);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json(result.data);
  }

  if (req.method === 'DELETE') {
    const result = await removeMember(actor, body.userId || req.query.userId);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json(result.data);
  }

  if (req.method === 'POST') {
    if (String(body.action || '') !== 'transfer') {
      return res.status(400).json({ error: 'Unknown action.' });
    }
    const result = await transferPrimaryContact(actor, body.userId);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json(result.data);
  }

  res.setHeader('Allow', 'GET, PATCH, DELETE, POST');
  return res.status(405).json({ error: 'Method not allowed' });
}
