import type { NextApiRequest, NextApiResponse } from 'next';
import {
  requirePermission,
  getRequestUser,
  listOperators,
  inviteOperator,
  changeOperatorRole,
  setOperatorStatus,
  resendOperatorInvite,
  setOperatorPassword,
  deleteAccount,
  listOperatorInvitations,
  prepareOperatorInviteResend,
  revokeOperatorInvitation,
  markOperatorInviteSent
} from '@kongila/database';

import { sendOperatorInvite } from '../../../lib/operatorInviteMail';

/**
 * Operator accounts.
 *
 * There was no surface for this at all, so an admin existed only if someone
 * edited the database by hand or their email happened to end in @kongila.co,
 * which the browser auto-provisioned — a way in, not a feature.
 *
 * Every action here is refused to anyone who is not a super admin, checked
 * server-side from the verified token rather than from anything the browser
 * sends, and recorded in the audit log.
 *
 * The invitation email is sent from this route rather than from the service,
 * because the link has to be signed with a secret the app holds and the
 * service lives in a package that does not read it.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  // What this operator may do, checked against the permission the super
  // admin granted the role rather than against the role's name. Hiding a
  // tab is not access control; this is where the refusal happens.
  const refused = requirePermission(actor, 'users.manage');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const inviterName = actor.email?.split('@')[0] || 'Your Kongila administrator';

  if (req.method === 'GET') {
    const result = await listOperators(actor);
    if (!result.ok) return res.status(result.status).json({ error: result.error });

    // Outstanding invitations alongside the accounts. An invitation used to
    // create the account immediately, so somebody who never accepted sat in
    // this list looking exactly like a working operator. They are two
    // different things and the screen now shows them as two.
    const invitations = await listOperatorInvitations();

    return res.status(200).json({
      operators: result.data,
      invitations: invitations.ok ? invitations.data : [],
      ...(invitations.ok ? {} : { invitationsError: invitations.error })
    });
  }

  if (req.method === 'POST') {
    const { action } = req.body || {};

    // ── Invite, and send the link ────────────────────────────────────────
    if (action === 'invite' || !action) {
      const created = await inviteOperator(actor, req.body);
      if (!created.ok) return res.status(created.status).json({ error: created.error });

      // The password method creates the account there and then and returns a
      // temporary password instead of an invitation. Nothing to send.
      const invitation = (created.data as any)?.invitation;
      if (!invitation) {
        return res.status(created.status).json({ ...created.data, warnings: created.warnings || [] });
      }

      const sent = await sendOperatorInvite(invitation, { inviterName });
      if (sent.emailSent) await markOperatorInviteSent(invitation.id);

      return res.status(201).json({
        ok: true,
        invitationId: invitation.id,
        email: invitation.email,
        role: invitation.role,
        ...sent,
        warnings: sent.emailSent
          ? []
          : [`The invitation was created, but the email was not sent: ${sent.emailError}. Share the link below securely.`]
      });
    }

    // ── Send an invitation again ─────────────────────────────────────────
    if (action === 'resendInvitation') {
      const prepared = await prepareOperatorInviteResend(actor, req.body?.invitationId);
      if (!prepared.ok) return res.status(prepared.status).json({ error: prepared.error });

      const { invitation } = prepared.data!;
      const sent = await sendOperatorInvite(invitation, { inviterName });
      if (sent.emailSent) await markOperatorInviteSent(invitation.id);

      return res.status(200).json({ ok: true, invitationId: invitation.id, ...sent });
    }

    if (action === 'revokeInvitation') {
      const result = await revokeOperatorInvitation(actor, req.body?.invitationId);
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      return res.status(200).json({ ok: true, ...result.data });
    }

    const result =
      action === 'changeRole' ? await changeOperatorRole(actor, req.body)
      : action === 'setStatus' ? await setOperatorStatus(actor, req.body)
      // For an operator who already has an account and cannot get into it.
      // An invitation nobody has accepted is resendInvitation above.
      : action === 'resendInvite' ? await resendOperatorInvite(actor, req.body)
      : action === 'setPassword' ? await setOperatorPassword(actor, req.body)
      // Any account, client and candidate included: a super admin only,
      // checked again in the service, with the email typed back to confirm.
      : action === 'deleteAccount' ? await deleteAccount(actor, req.body)
      : { ok: false, status: 400, error: `Unknown action "${action}".` };

    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(result.status).json({ ...result.data, warnings: result.warnings || [] });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
