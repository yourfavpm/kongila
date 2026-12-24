import { ROLE_DESCRIPTIONS, ROLE_LABELS, daysUntilExpiry, resolveRole, type AdminRole, type InvitationRow } from '@kongila/auth';
import { buildNotification, emailIsConfigured, sendEmail } from '@kongila/notifications';

import { signInvite } from './inviteToken';

/**
 * Turns an operator invitation into a link, and sends it.
 *
 * Both the first send and every resend come through here, so a resent
 * invitation is identical to the original rather than a second thing that
 * drifts from it. The token is minted fresh each time from the row's current
 * expiry: an old token against a stale expiry is a link that fails the
 * moment somebody clicks it.
 *
 * Server-side only. signInvite reads a secret.
 */

export interface InviteSendResult {
  inviteLink: string;
  emailSent: boolean;
  emailError?: string;
}

function adminBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_ADMIN_URL?.trim()
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')
    || 'http://localhost:3002'
  ).replace(/\/+$/, '');
}

export function buildOperatorInviteLink(invitation: InvitationRow): string {
  const ttlDays = Math.max(1, daysUntilExpiry(invitation));
  const token = signInvite(
    {
      inviteId: invitation.id,
      email: invitation.email,
      role: invitation.role,
      name: invitation.name || ''
    },
    ttlDays
  );
  // This portal's own page. The link used to be Supabase's verify endpoint,
  // which is why invitations arrived at a Supabase page rather than here.
  return `${adminBaseUrl()}/signup?invite=${encodeURIComponent(token)}`;
}

export async function sendOperatorInvite(
  invitation: InvitationRow,
  context: { inviterName?: string | null }
): Promise<InviteSendResult> {
  const inviteLink = buildOperatorInviteLink(invitation);
  const role = resolveRole(invitation.role) as AdminRole;
  const daysLeft = Math.max(1, daysUntilExpiry(invitation));

  const content = buildNotification('team_invitation', {
    recipientName: String(invitation.name || '').trim() || undefined,
    companyName: 'Kongila',
    inviterName: context.inviterName || 'Your Kongila administrator',
    roleTitle: ROLE_LABELS[role] || invitation.role,
    actionUrl: inviteLink,
    expiresIn: daysLeft === 1 ? '1 day' : `${daysLeft} days`
  });

  // What the role actually covers. The invitation named it and said nothing
  // about what it meant, so an account manager and a finance operator got
  // the same email.
  const body = ROLE_DESCRIPTIONS[role]
    ? `${content.body}\n\nAs ${ROLE_LABELS[role]}: ${ROLE_DESCRIPTIONS[role]}`
    : content.body;

  if (!emailIsConfigured()) {
    return {
      inviteLink,
      emailSent: false,
      emailError: 'Email is not configured on this environment. Share the link yourself.'
    };
  }

  const result = await sendEmail({ to: invitation.email, subject: content.subject, body });

  return {
    inviteLink,
    emailSent: result.success,
    ...(result.success
      ? {}
      : { emailError: result.error || 'The mail provider did not accept the invitation.' })
  };
}
