import type { NextApiRequest, NextApiResponse } from 'next';
import {
  getRequestUser,
  createInvitation,
  prepareResend,
  revokeInvitation,
  markInvitationSent
} from '@kongila/database';

import { sendTeamInvite } from '../../../lib/teamInviteMail';

/**
 * Invitations into a client company's workspace.
 *
 * What this used to be: one POST that took an organizationId from the body,
 * signed a token with it, sent an email and returned. Nothing was written
 * down. The person who sent an invitation could not see that they had sent
 * it, send it again, or stop it, because there was nothing to look at. A
 * colleague who left the week after being invited still held a working link
 * into the company's account for the rest of its seven days.
 *
 * Now every invitation is a row, and the organisation comes from the
 * caller's own profile rather than from the body. The body's
 * `organizationId` is ignored outright: it was the thing being checked
 * against the caller, and a value that is never read cannot be got wrong.
 *
 *   POST   { email, role, name?, jobTitle? }   create and send
 *   POST   { action: 'resend', invitationId }  re-arm and send again
 *   DELETE { invitationId }                    withdraw; the link stops working
 *
 * Every path is behind the team.manage permission, checked in the service
 * against the caller's own access level on their company account.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  const body = (req.body || {}) as Record<string, any>;

  // ── Withdraw ─────────────────────────────────────────────────────────────
  if (req.method === 'DELETE') {
    const result = await revokeInvitation(actor, String(body.invitationId || req.query.id || ''));
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json(result.data);
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ── Send again ───────────────────────────────────────────────────────────
  if (String(body.action || '') === 'resend') {
    const prepared = await prepareResend(actor, String(body.invitationId || ''));
    if (!prepared.ok) return res.status(prepared.status).json({ error: prepared.error });

    const { invitation, organizationName } = prepared.data!;
    const sent = await sendTeamInvite(invitation, {
      companyName: organizationName,
      inviterName: actor.email?.split('@')[0] || 'A colleague'
    });
    if (sent.emailSent) await markInvitationSent(invitation.id);

    return res.status(200).json({
      ok: true,
      invitationId: invitation.id,
      ...sent,
      message: sent.emailSent
        ? `Sent again to ${invitation.email}. The link is valid for 7 days.`
        : 'The invitation was re-armed but the email did not go out. Share the link yourself.'
    });
  }

  // ── Create ───────────────────────────────────────────────────────────────
  const created = await createInvitation(actor, {
    email: body.email,
    // The invite form sent permissionLevel, one of three free-text strings.
    // Both names are read so an older build of the portal still works, and
    // the service refuses anything that is not one of the four roles.
    role: body.role ?? body.permissionLevel,
    name: body.name,
    jobTitle: body.jobTitle
  });
  if (!created.ok) return res.status(created.status).json({ error: created.error });

  const { invitation, organizationName } = created.data!;
  const sent = await sendTeamInvite(invitation, {
    companyName: organizationName,
    inviterName: actor.email?.split('@')[0] || 'A colleague'
  });
  if (sent.emailSent) await markInvitationSent(invitation.id);

  // 201, because an invitation now exists whether or not the email left the
  // building. The old route returned 200 and a success flag for both, so a
  // provider outage looked like nothing had happened at all.
  return res.status(201).json({
    ok: true,
    invitationId: invitation.id,
    ...sent,
    message: sent.emailSent
      ? `Invitation sent to ${invitation.email}. The link is valid for 7 days.`
      : 'Invitation created, but the email was not sent. Share the link yourself.'
  });
}
