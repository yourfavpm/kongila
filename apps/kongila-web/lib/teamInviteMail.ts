import {
  CLIENT_ROLE_DESCRIPTIONS,
  CLIENT_ROLE_LABELS,
  daysUntilExpiry,
  resolveClientRoleOrDefault,
  type InvitationRow
} from '@kongila/auth';
import { buildNotification, emailIsConfigured, sendEmail } from '@kongila/notifications';

import { signInvite } from './inviteToken';

/**
 * Turns an invitation row into a link, and sends it.
 *
 * Both the first send and every resend come through here, so a resent
 * invitation is identical to the original rather than a second thing that
 * drifts from it. The token is minted fresh each time from the row's current
 * expiry: an old token with a stale expiry is a link that fails the moment
 * somebody clicks it, which is the opposite of what "send again" means.
 *
 * Server-side only. signInvite reads a secret.
 */

export interface InviteSendResult {
  inviteLink: string;
  emailSent: boolean;
  emailError?: string;
}

export function buildInviteLink(invitation: InvitationRow): string {
  const ttlDays = Math.max(1, daysUntilExpiry(invitation));
  const token = signInvite(
    {
      orgId: String(invitation.organizationId || ''),
      email: invitation.email,
      permissionLevel: invitation.role,
      name: invitation.name || '',
      jobTitle: invitation.jobTitle || '',
      inviteId: invitation.id
    },
    ttlDays
  );

  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  return `${baseUrl}/?invite=${encodeURIComponent(token)}`;
}

export async function sendTeamInvite(
  invitation: InvitationRow,
  context: { companyName?: string | null; inviterName?: string | null }
): Promise<InviteSendResult> {
  const inviteLink = buildInviteLink(invitation);
  const role = resolveClientRoleOrDefault(invitation.role);
  const daysLeft = Math.max(1, daysUntilExpiry(invitation));

  const content = buildNotification('team_invitation', {
    recipientName: String(invitation.name || '').trim() || undefined,
    companyName: context.companyName || 'your company',
    inviterName: context.inviterName || 'A colleague',
    actionUrl: inviteLink,
    expiresIn: daysLeft === 1 ? '1 day' : `${daysLeft} days`
  });

  // What they will actually be able to do. The invitation said only that
  // somebody had invited them, so an accountant and a hiring manager got the
  // same email and neither learned anything from it.
  const accessLine =
    `You are being added as ${CLIENT_ROLE_LABELS[role]}. `
    + CLIENT_ROLE_DESCRIPTIONS[role];

  const body = `${content.body}\n\n${accessLine}`;

  if (!emailIsConfigured()) {
    return {
      inviteLink,
      emailSent: false,
      emailError: 'Email is not configured on this environment. Share the link yourself.'
    };
  }

  const result = await sendEmail({
    to: invitation.email,
    subject: content.subject,
    body
  });

  return {
    inviteLink,
    emailSent: result.success,
    ...(result.success
      ? {}
      : { emailError: result.error || 'The mail provider did not accept the invitation.' })
  };
}
