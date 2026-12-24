import type { NextApiRequest, NextApiResponse } from 'next';
import { acceptOperatorInvitation } from '@kongila/database';

import { verifyInvite } from '../../../lib/inviteToken';

/**
 * Creates the operator account an invitation promised.
 *
 * Unauthenticated, because the person accepting has no account yet. The
 * signed token is the credential: it cannot be edited without the secret, it
 * expires, and the invitation row behind it is checked so a withdrawn one is
 * refused however valid the signature.
 *
 * The role is read from that row, server-side. It is never taken from the
 * request body, and never from auth metadata — metadata is written by the
 * account holder with the public anon key, so a role read from there is a
 * role anyone can choose. That is why getRequestUser stopped reading it.
 *
 * The password is set here with the service role rather than by the browser
 * calling supabase.auth.signUp, so the flow does not depend on whether the
 * project has "Confirm email" switched on. A dependency on a project setting
 * outside this codebase is what sent invited operators to a Supabase page in
 * the first place.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { token, password, name } = (req.body || {}) as Record<string, any>;

  let verified;
  try {
    verified = verifyInvite(token);
  } catch (error: any) {
    // Thrown only when the signing secret is missing from the environment.
    console.error('[account/provision-operator]', error.message);
    return res.status(500).json({ error: 'Invitations are not configured on this environment.' });
  }
  if (!verified.ok) return res.status(400).json({ error: verified.reason });

  const result = await acceptOperatorInvitation({
    invitationId: verified.payload.inviteId,
    // From the token, not from the body. The address is what the invitation
    // was issued to and what acceptance is checked against.
    email: verified.payload.email,
    password,
    name
  });

  if (!result.ok) return res.status(result.status).json({ error: result.error });

  // The email, so the page can sign them in with the password they just
  // chose. Nothing else: the role is on their session from the next request.
  return res.status(201).json({ ok: true, email: result.data!.email });
}
