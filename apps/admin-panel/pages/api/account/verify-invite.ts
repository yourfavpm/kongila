import type { NextApiRequest, NextApiResponse } from 'next';
import { checkOperatorInviteAcceptable } from '@kongila/database';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, resolveRole, type AdminRole } from '@kongila/auth';

import { verifyInvite } from '../../../lib/inviteToken';

/**
 * Checks an operator invitation token and returns what it contains.
 *
 * Unauthenticated by design: it runs before the invited person has an
 * account. It reveals nothing the caller does not already hold — they were
 * sent this token — and a token that fails the signature check returns the
 * same message as a malformed one, so the endpoint cannot be used to probe
 * for valid invitations.
 *
 * The signature proves the token was not edited. It cannot prove the
 * invitation is still wanted, so the row is checked too: a withdrawn
 * invitation is refused here, on the signup screen, rather than after
 * somebody has chosen a password.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let result;
  try {
    result = verifyInvite((req.body || {}).token);
  } catch (error: any) {
    // Thrown only when the signing secret is missing from the environment.
    console.error('[account/verify-invite]', error.message);
    return res.status(500).json({ error: 'Invitations are not configured on this environment.' });
  }

  if (!result.ok) return res.status(400).json({ error: result.reason });

  const { inviteId, email, role, name } = result.payload;

  const acceptable = await checkOperatorInviteAcceptable(inviteId, email);
  if (!acceptable.ok) return res.status(acceptable.status).json({ error: acceptable.error });

  // The role from the row, not from the token. They agree unless somebody
  // changed the invitation after it was sent, in which case the row is the
  // one that counts.
  const resolved = resolveRole(acceptable.data!.role) as AdminRole;

  return res.status(200).json({
    ok: true,
    inviteId,
    email,
    name: acceptable.data!.name || name || '',
    role: resolved,
    roleLabel: ROLE_LABELS[resolved] || resolved,
    roleDescription: ROLE_DESCRIPTIONS[resolved] || ''
  });
}
