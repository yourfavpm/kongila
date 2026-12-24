/**
 * A client company's own team.
 *
 * Everything a company does to its own members goes through here: who is in
 * it, what each of them may do, who has been invited and not yet joined, and
 * the four changes anyone can make — invite, change an access level, remove
 * a colleague, hand the account over.
 *
 * The authorisation decisions themselves are in packages/auth/clientRoles.ts
 * and packages/auth/teamInvitations.ts, which import nothing and are tested
 * on their own. This file is the part that has to talk to a database: it
 * loads the two rows a decision needs, asks, and writes the answer down.
 *
 * Two rules it keeps throughout.
 *
 * The organisation is never taken from the request body. It is read from the
 * caller's own client_profiles row, the same way companyService does it.
 * An id sent up from a browser is a suggestion, and the previous invite
 * endpoint accepted one.
 *
 * A removed colleague is tombstoned, not deleted. Their requests, offers and
 * signatures are part of the company's history, and the foreign keys holding
 * them would refuse the delete in any case.
 */

import {
  CLIENT_ROLES,
  clientPermissionsFor,
  resolveClientRoleOrDefault,
  canChangeMemberRole,
  canInviteAtRole,
  canRemoveMember,
  canTransferPrimaryContact,
  acceptanceProblem,
  canResendInvitation,
  canRevokeInvitation,
  daysUntilExpiry,
  invitationExpiry,
  invitationState,
  newInvitationProblem,
  normalizeInviteEmail,
  type ClientRole,
  type TeamMemberView,
  type InvitationRow
} from '@kongila/auth';

import { getSupabaseClient } from './index';
import { recordAudit } from './audit';
import type { RequestActor as Actor } from './scope';

export interface TeamResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
}

function fail(status: number, error: string): TeamResult {
  return { ok: false, status, error };
}

function done<T>(data: T): TeamResult<T> {
  return { ok: true, status: 200, data };
}

const MIGRATION = 'docs/migrations/2026-12-16-client-team-rbac.sql';

/**
 * Whether this failure is the migration not having been run.
 *
 * 42P01 is a table that is not there, 42703 a column. Both mean the same
 * thing here, and both deserve an answer that names the file to run rather
 * than 'Could not read your team', which sends somebody looking for a bug
 * that is not there. Everything else is a real failure and is reported as
 * one.
 */
function notMigratedYet(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  if (code === '42P01' || code === '42703') return true;
  const message = String(error.message || '').toLowerCase();
  return message.includes('team_invitations')
    && (message.includes('does not exist') || message.includes('schema cache'));
}

function migrationMissing(subject: string): TeamResult {
  return fail(
    503,
    `${subject} is not set up on this database yet. Run ${MIGRATION}, staging first.`
  );
}

// ─── Who the caller is in their own company ──────────────────────────────────

export interface Membership {
  profileId: string;
  userId: string;
  organizationId: string;
  organizationName: string | null;
  role: ClientRole;
  permissions: string[];
  isPrimaryContact: boolean;
  /** For the pure rule functions, which take exactly this shape. */
  view: TeamMemberView;
}

/**
 * The caller's membership, or why they have none.
 *
 * Reads the profile and the organisation in one place so every route below
 * works from the same two facts rather than each going and fetching its own.
 */
export async function loadMembership(actor: Actor): Promise<TeamResult<Membership>> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'client') return fail(403, 'Only a client has a company team.');

  const supabase = getSupabaseClient();
  // Whole row, not named columns: removed_at, joined_at and
  // invited_by_user_id arrive with 2026-12-16-client-team-rbac.sql, and
  // naming one that is not there yet makes Postgres reject the query. The
  // company screen should keep working before the migration runs, with the
  // team features saying plainly that they are not set up yet.
  const { data: profile, error } = await supabase
    .from('client_profiles')
    .select('*')
    .eq('user_id', actor.userId)
    .maybeSingle();

  if (error) {
    console.error('[clientTeam] profile lookup failed:', error.message);
    return fail(500, 'Could not read your company membership.');
  }
  if (!profile) return fail(404, 'You do not have a company profile yet.');
  if (profile.removed_at) {
    // The account still authenticates; the membership behind it is gone.
    return fail(403, 'You are no longer a member of this company.');
  }
  if (!profile.organization_id) return fail(409, 'You are not attached to a company yet.');

  const { data: organization } = await supabase
    .from('organizations')
    .select('id, name, primary_contact_user_id')
    .eq('id', profile.organization_id)
    .maybeSingle();

  const role = resolveClientRoleOrDefault(profile.permission_level);
  const isPrimaryContact =
    Boolean(organization?.primary_contact_user_id)
    && String(organization?.primary_contact_user_id) === String(actor.userId);

  return done<Membership>({
    profileId: String(profile.id),
    userId: String(actor.userId),
    organizationId: String(profile.organization_id),
    organizationName: organization?.name || null,
    role,
    permissions: clientPermissionsFor(role),
    isPrimaryContact,
    view: { userId: String(actor.userId), role, isPrimaryContact }
  });
}

/**
 * The caller's membership, provided it carries this permission.
 *
 * What the functions below call before doing anything, because they need the
 * membership itself as well as the verdict. A route that only needs the
 * verdict calls the synchronous twin in index.ts, which reads the
 * permissions already resolved onto the actor and costs no query.
 */
export async function requireTeamPermission(
  actor: Actor,
  permission: string
): Promise<TeamResult<Membership>> {
  const membership = await loadMembership(actor);
  if (!membership.ok) return membership;

  if (!membership.data!.permissions.includes(permission)) {
    console.warn(
      `[clientTeam] ${actor.userId} (${membership.data!.role}) lacks ${permission}`
    );
    return fail(403, 'Your access level on this company account does not allow that.');
  }
  return membership;
}

// ─── The team ────────────────────────────────────────────────────────────────

export interface TeamMember {
  userId: string;
  profileId: string;
  name: string | null;
  email: string | null;
  position: string | null;
  phone: string | null;
  role: ClientRole;
  isPrimaryContact: boolean;
  isYou: boolean;
  joinedAt: string | null;
  invitedByUserId: string | null;
  status: 'active' | 'removed';
  removedAt: string | null;
}

export interface PendingInvitation {
  id: string;
  email: string;
  name: string | null;
  jobTitle: string | null;
  role: ClientRole;
  state: string;
  invitedByUserId: string | null;
  invitedByName: string | null;
  expiresAt: string;
  daysLeft: number;
  lastSentAt: string | null;
  sendCount: number;
  createdAt: string | null;
}

function toInvitationRow(row: any): InvitationRow {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    email: String(row.email),
    role: String(row.role),
    name: row.name ?? null,
    jobTitle: row.job_title ?? null,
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
 * Everyone in the company, and everyone invited into it.
 *
 * Members are visible to anyone who can open the company screen: knowing who
 * your colleagues are is not a privilege. The pending invitations are not —
 * an invitation names an address and the access level it was offered at, so
 * it is served only to whoever manages the team.
 */
export async function getTeam(actor: Actor): Promise<TeamResult> {
  const membership = await loadMembership(actor);
  if (!membership.ok) return membership;
  const me = membership.data!;

  const supabase = getSupabaseClient();

  const { data: profiles, error: profileError } = await supabase
    .from('client_profiles')
    .select('*')
    .eq('organization_id', me.organizationId);

  if (profileError) {
    console.error('[clientTeam] team lookup failed:', profileError.message);
    return fail(500, 'Could not read your team.');
  }

  const userIds = (profiles || []).map((p: any) => p.user_id).filter(Boolean).map(String);
  const { data: users } = userIds.length
    ? await supabase.from('users').select('id, name, email, status').in('id', userIds)
    : { data: [] as any[] };

  const userById = new Map<string, any>();
  for (const user of users || []) userById.set(String(user.id), user);

  const members: TeamMember[] = (profiles || [])
    .filter((p: any) => p.user_id)
    .map((p: any) => {
      const user = userById.get(String(p.user_id));
      return {
        userId: String(p.user_id),
        profileId: String(p.id),
        name: user?.name || null,
        email: user?.email || null,
        position: p.position || null,
        phone: p.phone || null,
        role: resolveClientRoleOrDefault(p.permission_level),
        // Stamped from the organisation row below. The member rows do not
        // know which of them holds the account.
        isPrimaryContact: false,
        isYou: String(p.user_id) === String(me.userId),
        joinedAt: p.joined_at || null,
        invitedByUserId: p.invited_by_user_id || null,
        status: p.removed_at ? 'removed' : 'active',
        removedAt: p.removed_at || null
      };
    });

  // The primary contact is a fact about the organisation, not about the
  // caller, so it is stamped from the organisation row rather than inferred
  // from whether the caller happens to be it.
  const { data: organization } = await supabase
    .from('organizations')
    .select('id, name, primary_contact_user_id, account_manager_id, created_at')
    .eq('id', me.organizationId)
    .maybeSingle();

  const primaryContactUserId = organization?.primary_contact_user_id
    ? String(organization.primary_contact_user_id)
    : null;
  for (const member of members) {
    member.isPrimaryContact = Boolean(primaryContactUserId)
      && member.userId === primaryContactUserId;
  }

  members.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    if (a.isPrimaryContact !== b.isPrimaryContact) return a.isPrimaryContact ? -1 : 1;
    return (a.name || a.email || '').localeCompare(b.name || b.email || '');
  });

  let invitations: PendingInvitation[] = [];
  let invitationsError: string | null = null;
  if (me.permissions.includes('team.manage')) {
    const { data: rows, error: inviteError } = await supabase
      .from('team_invitations')
      .select('*')
      .eq('organization_id', me.organizationId)
      .neq('status', 'accepted')
      .order('created_at', { ascending: false });

    if (inviteError) {
      // A failure here does not take the team list down with it: the
      // colleagues are the point of the screen, and the invitations are a
      // section of it. The reason travels to the screen rather than only to
      // a server log, because the usual reason is a migration somebody still
      // has to run.
      console.warn('[clientTeam] invitations lookup failed:', inviteError.message);
      invitationsError = notMigratedYet(inviteError)
        ? `Invitations are not set up on this database yet. Run ${MIGRATION}.`
        : 'The list of pending invitations could not be read.';
    } else {
      invitations = (rows || []).map((row: any) => {
        const invitation = toInvitationRow(row);
        const inviter = invitation.invitedByUserId
          ? userById.get(String(invitation.invitedByUserId))
          : null;
        return {
          id: invitation.id,
          email: invitation.email,
          name: invitation.name || null,
          jobTitle: invitation.jobTitle || null,
          role: resolveClientRoleOrDefault(invitation.role),
          state: invitationState(invitation),
          invitedByUserId: invitation.invitedByUserId || null,
          invitedByName: inviter?.name || inviter?.email || null,
          expiresAt: invitation.expiresAt,
          daysLeft: daysUntilExpiry(invitation),
          lastSentAt: invitation.lastSentAt || null,
          sendCount: invitation.sendCount || 0,
          createdAt: invitation.createdAt || null
        };
      });
    }
  }

  return done({
    organization: organization
      ? {
          id: String(organization.id),
          name: organization.name || null,
          primaryContactUserId,
          createdAt: organization.created_at || null
        }
      : null,
    members,
    invitations,
    invitationsError,
    you: {
      userId: me.userId,
      role: me.role,
      permissions: me.permissions,
      isPrimaryContact: me.isPrimaryContact,
      canManageTeam: me.permissions.includes('team.manage')
    },
    roles: CLIENT_ROLES
  });
}

// ─── Invitations ─────────────────────────────────────────────────────────────

export interface InvitationDraft {
  email: unknown;
  role: unknown;
  name?: unknown;
  jobTitle?: unknown;
}

/**
 * Creates an invitation row.
 *
 * Does not send anything. The caller signs a token from the row it gets back
 * and sends the email, then calls markInvitationSent. Keeping the send out of
 * here means a mail provider outage leaves a pending invitation the inviter
 * can see and send again, rather than no record that they ever tried.
 */
export async function createInvitation(
  actor: Actor,
  draft: InvitationDraft
): Promise<TeamResult<{ invitation: InvitationRow; organizationName: string | null }>> {
  const gate = await requireTeamPermission(actor, 'team.manage');
  // A refusal carries no data, so forward it in this function’s own result
  // shape. Returning `gate` hands back a Membership-shaped result from a
  // function that promises an invitation, which is the shape mismatch the
  // build reports — on the path where there is no data either way.
  if (!gate.ok) return { ok: false, status: gate.status, error: gate.error };
  const me = gate.data!;

  const email = normalizeInviteEmail(draft.email);
  const role = resolveClientRoleOrDefault(draft.role, 'viewer');
  // resolveClientRoleOrDefault floors an unreadable value at viewer, which is
  // right when reading a stored row and wrong when someone is choosing. A
  // choice that did not land on a real role is an error, not a viewer.
  if (!(CLIENT_ROLES as readonly string[]).includes(String(draft.role || ''))) {
    return fail(422, 'Choose an access level for this colleague.');
  }

  const allowed = canInviteAtRole(me.view, role);
  if (!allowed.ok) return fail(403, allowed.reason);

  const supabase = getSupabaseClient();

  const { data: memberProfiles } = await supabase
    .from('client_profiles')
    .select('*')
    .eq('organization_id', me.organizationId);

  const memberIds = (memberProfiles || [])
    .filter((p: any) => !p.removed_at)
    .map((p: any) => p.user_id)
    .filter(Boolean)
    .map(String);
  const { data: memberUsers } = memberIds.length
    ? await supabase.from('users').select('email').in('id', memberIds)
    : { data: [] as any[] };

  const { data: existingRows } = await supabase
    .from('team_invitations')
    .select('*')
    .eq('organization_id', me.organizationId)
    .eq('email', email);

  const problem = newInvitationProblem(
    { email, role },
    {
      existing: (existingRows || []).map(toInvitationRow),
      memberEmails: (memberUsers || []).map((u: any) => u.email).filter(Boolean),
      validRoles: CLIENT_ROLES
    }
  );
  if (!problem.ok) return fail(409, problem.reason);

  const expiresAt = invitationExpiry();
  const { data: inserted, error } = await supabase
    .from('team_invitations')
    .insert({
      organization_id: me.organizationId,
      email,
      role,
      name: typeof draft.name === 'string' ? draft.name.trim().slice(0, 120) || null : null,
      job_title:
        typeof draft.jobTitle === 'string' ? draft.jobTitle.trim().slice(0, 120) || null : null,
      status: 'pending',
      invited_by_user_id: me.userId,
      expires_at: expiresAt.toISOString(),
      send_count: 0
    })
    .select('*')
    .maybeSingle();

  if (error || !inserted) {
    // The partial unique index is the authority on one live invitation per
    // address, so a race between two administrators lands here rather than
    // producing two working links.
    if (error?.code === '23505') {
      return fail(409, 'They already have an invitation waiting.');
    }
    if (notMigratedYet(error)) return migrationMissing('Team invitations');
    console.error('[clientTeam] invitation insert failed:', error?.message);
    return fail(500, 'Could not create the invitation.');
  }

  await recordAudit(actor, {
    action: 'Invite Colleague',
    details: `Invited ${email} to ${me.organizationName || 'the company'} as ${role}.`,
    entityType: 'team_invitation',
    entityId: String(inserted.id)
  });

  return done({
    invitation: toInvitationRow(inserted),
    organizationName: me.organizationName
  });
}

/**
 * Re-arms an invitation for another send.
 *
 * Pushes the expiry out, because a token signed now and an expiry left in the
 * past is a link that fails the moment it is clicked. The send count goes up
 * only once the email is actually away, in markInvitationSent.
 */
export async function prepareResend(
  actor: Actor,
  invitationId: string
): Promise<TeamResult<{ invitation: InvitationRow; organizationName: string | null }>> {
  const gate = await requireTeamPermission(actor, 'team.manage');
  // A refusal carries no data, so forward it in this function’s own result
  // shape. Returning `gate` hands back a Membership-shaped result from a
  // function that promises an invitation, which is the shape mismatch the
  // build reports — on the path where there is no data either way.
  if (!gate.ok) return { ok: false, status: gate.status, error: gate.error };
  const me = gate.data!;

  const supabase = getSupabaseClient();
  const { data: row, error: readError } = await supabase
    .from('team_invitations')
    .select('*')
    .eq('id', String(invitationId))
    .eq('organization_id', me.organizationId)
    .maybeSingle();

  if (notMigratedYet(readError)) return migrationMissing('Team invitations');
  if (!row) return fail(404, 'That invitation is not on this account.');

  const invitation = toInvitationRow(row);
  const allowed = canResendInvitation(invitation);
  if (!allowed.ok) return fail(409, allowed.reason);

  const expiresAt = invitationExpiry();
  const { data: updated, error } = await supabase
    .from('team_invitations')
    .update({ expires_at: expiresAt.toISOString(), status: 'pending' })
    .eq('id', invitation.id)
    .select('*')
    .maybeSingle();

  if (error || !updated) {
    console.error('[clientTeam] invitation resend failed:', error?.message);
    return fail(500, 'Could not prepare the invitation.');
  }

  return done({
    invitation: toInvitationRow(updated),
    organizationName: me.organizationName
  });
}

/** Records that the email went out. Best effort: a failure here loses a count, not a link. */
export async function markInvitationSent(invitationId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { data: row } = await supabase
    .from('team_invitations')
    .select('send_count')
    .eq('id', String(invitationId))
    .maybeSingle();

  const { error } = await supabase
    .from('team_invitations')
    .update({
      last_sent_at: new Date().toISOString(),
      send_count: Number(row?.send_count || 0) + 1
    })
    .eq('id', String(invitationId));

  if (error) console.warn('[clientTeam] send count not recorded:', error.message);
}

export async function revokeInvitation(
  actor: Actor,
  invitationId: string
): Promise<TeamResult> {
  const gate = await requireTeamPermission(actor, 'team.manage');
  if (!gate.ok) return gate;
  const me = gate.data!;

  const supabase = getSupabaseClient();
  const { data: row, error: readError } = await supabase
    .from('team_invitations')
    .select('*')
    .eq('id', String(invitationId))
    .eq('organization_id', me.organizationId)
    .maybeSingle();

  if (notMigratedYet(readError)) return migrationMissing('Team invitations');
  if (!row) return fail(404, 'That invitation is not on this account.');

  const invitation = toInvitationRow(row);
  const allowed = canRevokeInvitation(invitation);
  if (!allowed.ok) return fail(409, allowed.reason);

  const { error } = await supabase
    .from('team_invitations')
    .update({
      status: 'revoked',
      revoked_at: new Date().toISOString(),
      revoked_by_user_id: me.userId
    })
    .eq('id', invitation.id);

  if (error) {
    console.error('[clientTeam] invitation revoke failed:', error.message);
    return fail(500, 'Could not withdraw the invitation.');
  }

  await recordAudit(actor, {
    action: 'Withdraw Invitation',
    details: `Withdrew the invitation to ${invitation.email}. The link stops working now.`,
    entityType: 'team_invitation',
    entityId: invitation.id
  });

  return getTeam(actor);
}

/**
 * Whether this invitation may be accepted, and by whom.
 *
 * Called from provisioning, which has verified the signature on the token but
 * cannot know from the token alone whether the invitation was withdrawn. This
 * is the check that makes revocation mean something: a token signed last week
 * is cryptographically perfect and still refused.
 */
export async function checkInvitationAcceptable(
  invitationId: unknown,
  email: unknown
): Promise<TeamResult<InvitationRow>> {
  if (!invitationId) {
    // A token issued before invitations had rows. Nothing to check against,
    // and refusing would strand anyone mid-signup on an old link; the
    // signature and expiry inside the token still have to pass.
    return done(null as any);
  }

  const supabase = getSupabaseClient();
  const { data: row, error } = await supabase
    .from('team_invitations')
    .select('*')
    .eq('id', String(invitationId))
    .maybeSingle();

  // On a database without the migration there is no row to check and no way
  // for one to have been revoked, so the token's own signature and expiry
  // are the whole story — which is what they were before invitations had
  // rows. Refusing here would strand an invited colleague mid-signup over a
  // migration that is nothing to do with them.
  if (notMigratedYet(error)) {
    console.warn('[clientTeam] invitations table missing; accepting on the token alone');
    return done(null as any);
  }

  const invitation = row ? toInvitationRow(row) : null;
  const problem = acceptanceProblem(invitation, email);
  if (!problem.ok) return fail(409, problem.reason);

  return done(invitation!);
}

/** Marks an invitation used. Called once provisioning has created the profile. */
export async function markInvitationAccepted(
  invitationId: string,
  userId: string
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('team_invitations')
    .update({
      status: 'accepted',
      accepted_at: new Date().toISOString(),
      accepted_by_user_id: String(userId)
    })
    .eq('id', String(invitationId))
    .eq('status', 'pending');

  if (error) console.warn('[clientTeam] acceptance not recorded:', error.message);
}

// ─── Members ─────────────────────────────────────────────────────────────────

async function loadTargetMember(
  organizationId: string,
  targetUserId: unknown
): Promise<{ profile: any; view: TeamMemberView } | null> {
  const supabase = getSupabaseClient();
  const { data: profile } = await supabase
    .from('client_profiles')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('user_id', String(targetUserId || ''))
    .maybeSingle();

  if (!profile) return null;

  const { data: organization } = await supabase
    .from('organizations')
    .select('primary_contact_user_id')
    .eq('id', organizationId)
    .maybeSingle();

  return {
    profile,
    view: {
      userId: String(profile.user_id),
      role: resolveClientRoleOrDefault(profile.permission_level),
      isPrimaryContact:
        Boolean(organization?.primary_contact_user_id)
        && String(organization?.primary_contact_user_id) === String(profile.user_id)
    }
  };
}

export async function changeMemberRole(
  actor: Actor,
  targetUserId: unknown,
  nextRole: unknown
): Promise<TeamResult> {
  const gate = await requireTeamPermission(actor, 'team.manage');
  if (!gate.ok) return gate;
  const me = gate.data!;

  if (!(CLIENT_ROLES as readonly string[]).includes(String(nextRole || ''))) {
    return fail(422, 'That is not an access level.');
  }
  const role = String(nextRole) as ClientRole;

  const target = await loadTargetMember(me.organizationId, targetUserId);
  if (!target) return fail(404, 'That person is not on your team.');
  if (target.profile.removed_at) {
    return fail(409, 'That person has been removed from the company.');
  }

  const allowed = canChangeMemberRole(me.view, target.view, role);
  if (!allowed.ok) return fail(403, allowed.reason);

  if (target.view.role === role) return getTeam(actor);

  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('client_profiles')
    .update({ permission_level: role })
    .eq('id', target.profile.id);

  if (error) {
    console.error('[clientTeam] role change failed:', error.message);
    return fail(500, 'Could not change that access level.');
  }

  await recordAudit(actor, {
    action: 'Change Colleague Access',
    details: `Changed ${target.view.userId} from ${target.view.role} to ${role}.`,
    entityType: 'client_profile',
    entityId: String(target.profile.id)
  });

  return getTeam(actor);
}

export async function removeMember(
  actor: Actor,
  targetUserId: unknown
): Promise<TeamResult> {
  const gate = await requireTeamPermission(actor, 'team.manage');
  if (!gate.ok) return gate;
  const me = gate.data!;

  const target = await loadTargetMember(me.organizationId, targetUserId);
  if (!target) return fail(404, 'That person is not on your team.');
  if (target.profile.removed_at) return getTeam(actor);

  const allowed = canRemoveMember(me.view, target.view);
  if (!allowed.ok) return fail(403, allowed.reason);

  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('client_profiles')
    .update({
      removed_at: new Date().toISOString(),
      removed_by_user_id: me.userId,
      // Dropped to the role that can do nothing, so a tombstone that is ever
      // read without its removed_at still grants nothing.
      permission_level: 'viewer'
    })
    .eq('id', target.profile.id);

  if (error) {
    if (notMigratedYet(error)) return migrationMissing('Removing a colleague');
    console.error('[clientTeam] member removal failed:', error.message);
    return fail(500, 'Could not remove that colleague.');
  }

  // Their sign-in still works and now reaches nothing, which is the point.
  // Suspending the user row would be wrong: the same person may hold a
  // talent account, and the account is not the membership.
  await recordAudit(actor, {
    action: 'Remove Colleague',
    details: `Removed ${target.view.userId} from ${me.organizationName || 'the company'}. `
      + 'Their history is kept; they can no longer reach the account.',
    entityType: 'client_profile',
    entityId: String(target.profile.id)
  });

  // Any invitation still outstanding for them is withdrawn in the same move,
  // or removing someone would leave a live link that lets them back in.
  const { data: user } = await supabase
    .from('users').select('email').eq('id', String(targetUserId)).maybeSingle();
  if (user?.email) {
    await supabase
      .from('team_invitations')
      .update({
        status: 'revoked',
        revoked_at: new Date().toISOString(),
        revoked_by_user_id: me.userId
      })
      .eq('organization_id', me.organizationId)
      .eq('email', normalizeInviteEmail(user.email))
      .eq('status', 'pending');
  }

  return getTeam(actor);
}

/**
 * Hands the account to another administrator.
 *
 * One statement, because an organisation with two primary contacts and an
 * organisation with none are both worse than the state it started in.
 */
export async function transferPrimaryContact(
  actor: Actor,
  targetUserId: unknown
): Promise<TeamResult> {
  const membership = await loadMembership(actor);
  if (!membership.ok) return membership;
  const me = membership.data!;

  const target = await loadTargetMember(me.organizationId, targetUserId);
  if (!target) return fail(404, 'That person is not on your team.');
  if (target.profile.removed_at) {
    return fail(409, 'That person has been removed from the company.');
  }

  const allowed = canTransferPrimaryContact(me.view, target.view);
  if (!allowed.ok) return fail(403, allowed.reason);

  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('organizations')
    .update({ primary_contact_user_id: String(targetUserId) })
    .eq('id', me.organizationId)
    // Scoped to the caller still being the primary contact, so two transfers
    // racing each other cannot both succeed.
    .eq('primary_contact_user_id', me.userId);

  if (error) {
    console.error('[clientTeam] transfer failed:', error.message);
    return fail(500, 'Could not hand the account over.');
  }

  await recordAudit(actor, {
    action: 'Transfer Company Account',
    details: `Handed ${me.organizationName || 'the company'} account to ${targetUserId}. `
      + 'They are now its primary contact.',
    entityType: 'organization',
    entityId: me.organizationId
  });

  return getTeam(actor);
}
