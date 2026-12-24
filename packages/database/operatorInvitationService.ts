/**
 * Invitations into the Kongila admin portal.
 *
 * What this replaces: `inviteOperator` called
 * `supabase.auth.admin.generateLink({ type: 'invite' })` and emailed the link
 * that came back. That link points at Supabase's own verify endpoint, and it
 * only reaches the admin portal if the redirect is on the project's
 * allow-list and its Site URL is set. The new production project's never
 * were, so every invitation landed on a Supabase page. The missing setting
 * was the symptom; the fault was that an email could only work if somebody
 * had configured a dashboard this codebase does not control.
 *
 * An invitation is now a row here and a signed link to the admin portal's own
 * signup page. The same shape as a client's team invitation, and the two
 * share their rules — packages/auth/teamInvitations.ts — because whether an
 * invitation is live, who may accept it and when it lapses do not differ
 * between a colleague joining a client workspace and an operator joining
 * Kongila.
 *
 * The auth account is created when the invited person signs up, not when the
 * invitation is sent. generateLink created one immediately, so a withdrawn or
 * never-accepted invitation left an auth user behind that nobody could reach
 * and that looked, in the operators list, like a working account.
 */

import {
  ADMIN_ROLES,
  ROLE_LABELS,
  resolveRole,
  acceptanceProblem,
  canResendInvitation,
  canRevokeInvitation,
  daysUntilExpiry,
  invitationExpiry,
  invitationState,
  newInvitationProblem,
  normalizeInviteEmail,
  type AdminRole,
  type InvitationRow
} from '@kongila/auth';

import { getSupabaseClient } from './index';
import { recordAudit } from './audit';
import type { RequestActor as Actor } from './scope';

export interface OperatorInviteResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
  warnings?: string[];
}

function fail(status: number, error: string): OperatorInviteResult {
  return { ok: false, status, error };
}

function done<T>(data: T): OperatorInviteResult<T> {
  return { ok: true, status: 200, data };
}

const MIGRATION = 'docs/migrations/2026-12-18-operator-invitations.sql';

/** 42P01 is a missing table, 42703 a missing column. Both mean the same here. */
function notMigratedYet(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  if (code === '42P01' || code === '42703') return true;
  const message = String(error.message || '').toLowerCase();
  return message.includes('operator_invitations')
    && (message.includes('does not exist') || message.includes('schema cache'));
}

function migrationMissing(): OperatorInviteResult {
  return fail(
    503,
    `Operator invitations are not set up on this database yet. Run ${MIGRATION}, staging first.`
  );
}

function toRow(row: any): InvitationRow {
  return {
    id: String(row.id),
    email: String(row.email),
    role: String(row.role),
    name: row.name ?? null,
    status: String(row.status),
    invitedByUserId: row.invited_by_user_id ?? null,
    expiresAt: String(row.expires_at),
    acceptedAt: row.accepted_at ?? null,
    acceptedByUserId: row.accepted_by_user_id ?? null,
    revokedAt: row.revoked_at ?? null,
    revokedByUserId: row.revoked_by_user_id ?? null,
    lastSentAt: row.last_sent_at ?? null,
    sendCount: row.send_count ?? 0,
    createdAt: row.created_at ?? null
  };
}

/**
 * Creates the invitation row.
 *
 * Does not send anything and does not create an account. The caller signs a
 * token from the row it gets back and sends the email, then calls
 * `markOperatorInviteSent`. Keeping the send out of here means a mail
 * provider outage leaves a pending invitation somebody can see and send
 * again, rather than no record that they ever tried.
 */
export async function createOperatorInvitation(
  actor: Actor,
  input: { email: unknown; role: unknown; name?: unknown }
): Promise<OperatorInviteResult<{ invitation: InvitationRow }>> {
  const email = normalizeInviteEmail(input.email);
  const role = resolveRole(input.role);

  if (!role || !(ADMIN_ROLES as readonly string[]).includes(role)) {
    return fail(400, `"${input.role}" is not one of the six roles.`);
  }

  const supabase = getSupabaseClient();

  // An account that already exists is a role change, not an invitation.
  const { data: existing, error: existingError } = await supabase
    .from('users')
    .select('id, role, status')
    .eq('email', email)
    .maybeSingle();

  if (existingError) {
    return fail(500, `The existing account could not be checked: ${existingError.message}`);
  }
  if (existing) {
    return fail(409, `${email} already has an account. Change their role instead of inviting them again.`);
  }

  const { data: outstanding, error: outstandingError } = await supabase
    .from('operator_invitations')
    .select('*')
    .eq('email', email);

  if (notMigratedYet(outstandingError)) return migrationMissing();

  const problem = newInvitationProblem(
    { email, role },
    { existing: (outstanding || []).map(toRow), validRoles: ADMIN_ROLES }
  );
  if (!problem.ok) return fail(409, problem.reason);

  const { data: inserted, error } = await supabase
    .from('operator_invitations')
    .insert({
      email,
      role,
      name: typeof input.name === 'string' ? input.name.trim().slice(0, 120) || null : null,
      status: 'pending',
      invited_by_user_id: actor.userId,
      expires_at: invitationExpiry().toISOString(),
      send_count: 0
    })
    .select('*')
    .maybeSingle();

  if (error || !inserted) {
    if (notMigratedYet(error)) return migrationMissing();
    // The partial unique index is the authority on one live invitation per
    // address, so two super admins racing each other land here rather than
    // producing two working links at possibly different roles.
    if (error?.code === '23505') {
      return fail(409, `${email} already has an invitation waiting.`);
    }
    return fail(500, `The invitation could not be created: ${error?.message}`);
  }

  await recordAudit(actor, {
    action: 'Invite Operator',
    details: `Invited ${email} as ${ROLE_LABELS[role as AdminRole]}. `
      + 'No account exists until they accept.',
    entityType: 'operator_invitation',
    entityId: String(inserted.id)
  });

  return done({ invitation: toRow(inserted) });
}

/**
 * Re-arms an invitation for another send.
 *
 * Pushes the expiry out, because a token signed now against an expiry left in
 * the past is a link that fails the moment it is clicked — the opposite of
 * what "send again" means. The send count rises only once the email is away.
 */
export async function prepareOperatorInviteResend(
  actor: Actor,
  invitationId: unknown
): Promise<OperatorInviteResult<{ invitation: InvitationRow }>> {
  const supabase = getSupabaseClient();
  const { data: row, error: readError } = await supabase
    .from('operator_invitations')
    .select('*')
    .eq('id', String(invitationId || ''))
    .maybeSingle();

  if (notMigratedYet(readError)) return migrationMissing();
  if (!row) return fail(404, 'That invitation is not on file.');

  const invitation = toRow(row);
  const allowed = canResendInvitation(invitation);
  if (!allowed.ok) return fail(409, allowed.reason);

  const { data: updated, error } = await supabase
    .from('operator_invitations')
    .update({ expires_at: invitationExpiry().toISOString(), status: 'pending' })
    .eq('id', invitation.id)
    .select('*')
    .maybeSingle();

  if (error || !updated) return fail(500, `The invitation could not be prepared: ${error?.message}`);

  await recordAudit(actor, {
    action: 'Resend Operator Invitation',
    details: `Sent the invitation to ${invitation.email} again.`,
    entityType: 'operator_invitation',
    entityId: invitation.id
  });

  return done({ invitation: toRow(updated) });
}

/** Best effort: a failure here loses a count, not a link. */
export async function markOperatorInviteSent(invitationId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { data: row } = await supabase
    .from('operator_invitations')
    .select('send_count')
    .eq('id', String(invitationId))
    .maybeSingle();

  const { error } = await supabase
    .from('operator_invitations')
    .update({
      last_sent_at: new Date().toISOString(),
      send_count: Number(row?.send_count || 0) + 1
    })
    .eq('id', String(invitationId));

  if (error) console.warn('[operatorInvite] send count not recorded:', error.message);
}

export async function revokeOperatorInvitation(
  actor: Actor,
  invitationId: unknown
): Promise<OperatorInviteResult> {
  const supabase = getSupabaseClient();
  const { data: row, error: readError } = await supabase
    .from('operator_invitations')
    .select('*')
    .eq('id', String(invitationId || ''))
    .maybeSingle();

  if (notMigratedYet(readError)) return migrationMissing();
  if (!row) return fail(404, 'That invitation is not on file.');

  const invitation = toRow(row);
  const allowed = canRevokeInvitation(invitation);
  if (!allowed.ok) return fail(409, allowed.reason);

  const { error } = await supabase
    .from('operator_invitations')
    .update({
      status: 'revoked',
      revoked_at: new Date().toISOString(),
      revoked_by_user_id: actor.userId
    })
    .eq('id', invitation.id);

  if (error) return fail(500, `The invitation could not be withdrawn: ${error.message}`);

  await recordAudit(actor, {
    action: 'Withdraw Operator Invitation',
    details: `Withdrew the invitation to ${invitation.email}. The link stops working now.`,
    entityType: 'operator_invitation',
    entityId: invitation.id
  });

  return done({ id: invitation.id });
}

/** Everything outstanding, for the Operators screen. */
export async function listOperatorInvitations(): Promise<OperatorInviteResult> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('operator_invitations')
    .select('*')
    .neq('status', 'accepted')
    .order('created_at', { ascending: false });

  if (notMigratedYet(error)) return migrationMissing();
  if (error) return fail(500, `The invitations could not be read: ${error.message}`);

  return done(
    (data || []).map((row: any) => {
      const invitation = toRow(row);
      return {
        id: invitation.id,
        email: invitation.email,
        name: invitation.name || null,
        role: invitation.role,
        roleLabel: ROLE_LABELS[invitation.role as AdminRole] || invitation.role,
        state: invitationState(invitation),
        invitedByUserId: invitation.invitedByUserId || null,
        expiresAt: invitation.expiresAt,
        daysLeft: daysUntilExpiry(invitation),
        lastSentAt: invitation.lastSentAt || null,
        sendCount: invitation.sendCount || 0,
        createdAt: invitation.createdAt || null
      };
    })
  );
}

/**
 * Whether this invitation may be accepted, and by whom.
 *
 * Called from the signup page's own provisioning route, which has verified
 * the signature on the token but cannot know from the token alone whether the
 * invitation was withdrawn. This is the check that makes withdrawing mean
 * something: a token signed last week is cryptographically perfect and still
 * refused.
 *
 * Unauthenticated by nature — the person accepting has no account yet — so it
 * reveals nothing beyond what whoever holds the token was already sent.
 */
export async function checkOperatorInviteAcceptable(
  invitationId: unknown,
  email: unknown
): Promise<OperatorInviteResult<InvitationRow>> {
  if (!invitationId) {
    return fail(400, 'This invitation link is not valid.');
  }

  const supabase = getSupabaseClient();
  const { data: row, error } = await supabase
    .from('operator_invitations')
    .select('*')
    .eq('id', String(invitationId))
    .maybeSingle();

  if (notMigratedYet(error)) return migrationMissing();

  const invitation = row ? toRow(row) : null;
  const problem = acceptanceProblem(invitation, email);
  if (!problem.ok) return fail(409, problem.reason);

  return done(invitation!);
}

/**
 * Creates the operator account the invitation promised.
 *
 * The auth user is created here, with the service role and
 * `email_confirm: true`, rather than by the browser calling
 * `supabase.auth.signUp`. Two reasons.
 *
 * A browser signUp returns no session while the project has "Confirm email"
 * on, so provisioning would have nothing to authenticate and the operator
 * would be stuck waiting for a second email. Depending on a project auth
 * setting is exactly what sent invited operators to a Supabase page in the
 * first place; doing it here means the flow works whatever that setting is.
 *
 * And the address is already proven. The invitation token was delivered to
 * that inbox, so holding it is the proof — a confirmation email would check
 * the same fact a second time.
 *
 * The role comes from the invitation row and from nowhere else: never from
 * the request body, and never from auth metadata, which the person signing
 * up writes. That is the hole that let anyone register as super_admin before
 * getRequestUser stopped reading user_metadata.
 */
export async function acceptOperatorInvitation(input: {
  invitationId: unknown;
  email: unknown;
  password: unknown;
  name?: unknown;
}): Promise<OperatorInviteResult> {
  const acceptable = await checkOperatorInviteAcceptable(input.invitationId, input.email);
  if (!acceptable.ok) return acceptable;

  const invitation = acceptable.data!;
  const role = resolveRole(invitation.role);
  if (!role || !(ADMIN_ROLES as readonly string[]).includes(role)) {
    // The row passed a CHECK constraint when it was written, so this is a
    // role retired since. Refuse rather than fall back to one of the others.
    return fail(409, 'The role on this invitation no longer exists. Ask for a new one.');
  }

  const password = String(input.password || '');
  if (password.length < 10) {
    return fail(422, 'Use a password of at least 10 characters.');
  }

  const supabase = getSupabaseClient();
  const email = normalizeInviteEmail(input.email);

  const { data: existingRow } = await supabase
    .from('users').select('id').eq('email', email).maybeSingle();
  if (existingRow) {
    return fail(409, 'An account already exists for this address. Sign in instead.');
  }

  const name = typeof input.name === 'string' && input.name.trim()
    ? input.name.trim().slice(0, 120)
    : invitation.name || email.split('@')[0];

  const { data: created, error: createError } = await supabase.auth.admin.createUser({
    email,
    password,
    // Proven by the invitation having reached this address.
    email_confirm: true,
    user_metadata: { full_name: name },
    // Deliberately not the role. user_metadata is writable by the account
    // holder, so a role stored there is a role they can edit.
    app_metadata: {}
  });

  if (createError || !created?.user) {
    const message = String(createError?.message || '');
    if (/already (been )?registered|already exists/i.test(message)) {
      return fail(409, 'An account already exists for this address. Sign in instead.');
    }
    return fail(500, `Your account could not be created: ${message}`);
  }

  const userId = created.user.id;

  const { error: rowError } = await supabase.from('users').insert({
    id: userId,
    email,
    name,
    role,
    status: 'active',
    password_hash: 'auth_managed',
    email_verified: true,
    created_at: new Date().toISOString()
  });

  if (rowError) {
    // An auth user with no operator row can sign in and reach nothing, which
    // looks like a broken account rather than a failed signup. Take it back
    // out so the invitation can be used again.
    await supabase.auth.admin.deleteUser(userId).catch(() => undefined);
    return fail(500, `Your operator account could not be created: ${rowError.message}`);
  }

  // Marked used only now. A failure above would otherwise burn the
  // invitation and leave them with no way in and nothing to resend.
  await markOperatorInviteAccepted(invitation.id, userId);

  return { ok: true, status: 201, data: { id: userId, email, role, name } };
}

export async function markOperatorInviteAccepted(
  invitationId: string,
  userId: string
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('operator_invitations')
    .update({
      status: 'accepted',
      accepted_at: new Date().toISOString(),
      accepted_by_user_id: String(userId)
    })
    .eq('id', String(invitationId))
    .eq('status', 'pending');

  if (error) console.warn('[operatorInvite] acceptance not recorded:', error.message);
}
