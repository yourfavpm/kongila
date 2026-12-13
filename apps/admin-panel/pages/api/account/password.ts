import type { NextApiRequest, NextApiResponse } from 'next';
import { getAuthenticatedUserId, getSupabaseClient, passwordProblem, recordAudit } from '@kongila/database';

/**
 * An operator replacing the temporary password they were given.
 *
 * The forced change used to happen in the browser: supabase.auth.updateUser
 * set the password and cleared must_change_password in user_metadata, which
 * the user can write. Clearing the flag on its own, without changing the
 * password, worked just as well, and the server never looked at it anyway.
 *
 * The flag the server enforces is now in app_metadata (see getRequestUser),
 * which only the service role can write. This route sets the new password and
 * clears both copies of the flag in one call, so the password cannot be left
 * unchanged with the flag cleared.
 *
 * Not getRequestUser: that gives an operator in this state no permissions,
 * by design. Who the caller is comes from the verified token.
 *
 * POST { password } -> { ok: true }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await getAuthenticatedUserId(req);
  if (!auth) return res.status(401).json({ error: 'Not authenticated' });

  const password = String(req.body?.password || '');
  const problem = passwordProblem(password);
  if (problem) return res.status(400).json({ error: problem });

  const supabase = getSupabaseClient();
  const { data: current, error: readError } = await supabase.auth.admin.getUserById(auth.userId);
  if (readError || !current?.user) {
    return res.status(500).json({ error: 'Your account could not be read. Try again.' });
  }

  const { error } = await supabase.auth.admin.updateUserById(auth.userId, {
    password,
    user_metadata: { ...(current.user.user_metadata || {}), must_change_password: false },
    app_metadata: { ...(current.user.app_metadata || {}), must_change_password: false }
  });

  if (error) {
    // Supabase refuses a "new" password identical to the old one, which is
    // the one case where this message is the whole answer.
    return res.status(400).json({ error: `Your password was not saved: ${error.message}` });
  }

  await recordAudit({
    userId: auth.userId, email: auth.email, role: 'operator', kind: 'admin',
    organizationId: null, talentProfileId: null
  } as any, {
    action: 'Change Own Password',
    details: 'Replaced a temporary password.',
    entityType: 'user',
    entityId: auth.userId
  });

  return res.status(200).json({ ok: true });
}
