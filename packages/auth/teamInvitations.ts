/**
 * Invitations to a client's workspace.
 *
 * An invitation used to be a signed token and nothing else. Whoever sent it
 * could not see that they had sent it, could not send it again, and could not
 * stop it. A colleague who left the week after being invited still held a
 * working link into the company's account for seven days, and nobody could
 * tell, because there was nothing to look at.
 *
 * An invitation is now a row. The token still carries the role, signed, so
 * acceptance does not have to trust the browser; the row is what makes it
 * visible, repeatable and stoppable. Acceptance checks both: a valid
 * signature on a revoked row is refused.
 *
 * Used for both kinds of invitation — a colleague into a client's workspace,
 * and an operator into Kongila's own admin portal. The decisions are the
 * same for both.
 *
 * This file is the rules. It imports nothing and touches no database, so the
 * decisions can be tested without one.
 */

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked'] as const;
export type InvitationStatus = typeof INVITATION_STATUSES[number];

/** What a caller sees, which includes a state the column cannot hold. */
export type InvitationState = InvitationStatus | 'expired';

export interface InvitationRow {
  id: string;
  /**
   * The company this invitation joins, for a client colleague.
   *
   * Absent for an operator invitation: an operator joins Kongila itself, not
   * one of its clients. The rules in this file never read it — they are
   * about whether an invitation is live, who may accept it and when it
   * lapses, none of which differ between the two — so both kinds share them.
   */
  organizationId?: string;
  email: string;
  role: string;
  name?: string | null;
  jobTitle?: string | null;
  status: string;
  invitedByUserId?: string | null;
  expiresAt: string;
  acceptedAt?: string | null;
  acceptedByUserId?: string | null;
  revokedAt?: string | null;
  revokedByUserId?: string | null;
  lastSentAt?: string | null;
  sendCount?: number | null;
  createdAt?: string | null;
}

export const INVITATION_TTL_DAYS = 7;

/**
 * How many times one invitation may be sent.
 *
 * Not a rate limit on the account — that belongs with the mail provider — but
 * a stop on an invitation that is quietly failing. After this many sends to
 * an address that never accepts, the answer is almost never another email.
 */
export const MAX_INVITATION_SENDS = 5;

function time(value: unknown): number | null {
  if (!value) return null;
  const ms = new Date(String(value)).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * What an invitation actually is right now.
 *
 * Expiry is a clock fact, not a stored one. A nightly job that marks rows
 * expired is one more thing that can stop running, and an invitation whose
 * row says pending an hour after it lapsed is a link that looks live. The
 * column holds the three decisions somebody made; the lapse is computed.
 */
export function invitationState(row: InvitationRow, now: Date = new Date()): InvitationState {
  const status = String(row?.status || '').trim().toLowerCase();
  if (status === 'accepted') return 'accepted';
  if (status === 'revoked') return 'revoked';

  const expiresAt = time(row?.expiresAt);
  if (expiresAt === null) return 'pending';
  return expiresAt <= now.getTime() ? 'expired' : 'pending';
}

/** Whether this invitation still opens the door. */
export function invitationIsLive(row: InvitationRow, now: Date = new Date()): boolean {
  return invitationState(row, now) === 'pending';
}

export type InvitationCheck = { ok: true } | { ok: false; reason: string };

/**
 * Why an invitation cannot be accepted, in words the invited person can act on.
 *
 * The email is compared because the token is a bearer credential: forwarded
 * to a colleague, it would otherwise let whoever opens it join the company at
 * the role the first person was offered.
 */
export function acceptanceProblem(
  row: InvitationRow | null | undefined,
  acceptingEmail: unknown,
  now: Date = new Date()
): InvitationCheck {
  if (!row) {
    return { ok: false, reason: 'This invitation is no longer on file. Ask for a new one.' };
  }

  const state = invitationState(row, now);
  if (state === 'accepted') {
    return { ok: false, reason: 'This invitation has already been used. Sign in instead.' };
  }
  if (state === 'revoked') {
    return { ok: false, reason: 'This invitation was withdrawn. Ask your colleague for a new one.' };
  }
  if (state === 'expired') {
    return { ok: false, reason: 'This invitation has expired. Ask for a new one.' };
  }

  const invited = String(row.email || '').trim().toLowerCase();
  const accepting = String(acceptingEmail || '').trim().toLowerCase();
  if (!accepting || invited !== accepting) {
    return {
      ok: false,
      reason: `This invitation was issued to ${row.email}. Sign up with that address.`
    };
  }

  return { ok: true };
}

export function canResendInvitation(
  row: InvitationRow,
  now: Date = new Date()
): InvitationCheck {
  const state = invitationState(row, now);
  if (state === 'accepted') {
    return { ok: false, reason: 'This colleague has already joined.' };
  }
  if (state === 'revoked') {
    return { ok: false, reason: 'This invitation was withdrawn. Invite them again instead.' };
  }
  if ((row.sendCount || 0) >= MAX_INVITATION_SENDS) {
    return {
      ok: false,
      reason: 'This invitation has been sent as many times as it can be. '
        + 'Check the address, or withdraw it and invite them again.'
    };
  }
  // An expired invitation can be resent: doing so issues a fresh token and a
  // new expiry, which is what the person clicking "send again" means.
  return { ok: true };
}

export function canRevokeInvitation(
  row: InvitationRow,
  now: Date = new Date()
): InvitationCheck {
  const state = invitationState(row, now);
  if (state === 'accepted') {
    return {
      ok: false,
      reason: 'This colleague has already joined. Remove them from the team instead.'
    };
  }
  if (state === 'revoked') {
    return { ok: false, reason: 'This invitation is already withdrawn.' };
  }
  return { ok: true };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeInviteEmail(email: unknown): string {
  return String(email || '').trim().toLowerCase();
}

/**
 * Why a new invitation cannot be created.
 *
 * `existing` is every invitation already on file for this address at this
 * company, and `members` is the addresses already in it. Inviting someone who
 * is already a colleague produces a link that cannot be accepted — acceptance
 * finds an account attached to the company and refuses — so it is caught
 * here, where it can be explained.
 */
export function newInvitationProblem(
  input: { email: unknown; role: unknown },
  context: {
    existing?: InvitationRow[];
    memberEmails?: string[];
    validRoles: readonly string[];
  },
  now: Date = new Date()
): InvitationCheck {
  const email = normalizeInviteEmail(input.email);
  if (!email) return { ok: false, reason: 'An email address is needed.' };
  if (email.length > 254 || !EMAIL.test(email)) {
    return { ok: false, reason: 'Enter a valid email address.' };
  }
  if (!context.validRoles.includes(String(input.role || ''))) {
    return { ok: false, reason: 'Choose an access level for this colleague.' };
  }

  const members = (context.memberEmails || []).map(normalizeInviteEmail);
  if (members.includes(email)) {
    return { ok: false, reason: 'This person is already on your team.' };
  }

  const live = (context.existing || []).filter(row => invitationIsLive(row, now));
  if (live.length > 0) {
    return {
      ok: false,
      reason: 'They already have an invitation waiting. Send it again, or withdraw it first.'
    };
  }

  return { ok: true };
}

/** When a token issued now should stop working. */
export function invitationExpiry(
  now: Date = new Date(),
  ttlDays: number = INVITATION_TTL_DAYS
): Date {
  return new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);
}

/** Whole days left, floored at zero, for the pending list. */
export function daysUntilExpiry(row: InvitationRow, now: Date = new Date()): number {
  const expiresAt = time(row?.expiresAt);
  if (expiresAt === null) return 0;
  const remaining = expiresAt - now.getTime();
  if (remaining <= 0) return 0;
  return Math.ceil(remaining / (24 * 60 * 60 * 1000));
}
