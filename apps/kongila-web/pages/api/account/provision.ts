import type { NextApiRequest, NextApiResponse } from 'next';
import {
  getAuthenticatedUserId,
  getSupabaseClient,
  checkInvitationAcceptable,
  markInvitationAccepted,
  getSetting
} from '@kongila/database';
import { resolveClientRoleOrDefault } from '@kongila/auth';
import { verifyInvite } from '../../../lib/inviteToken';

/**
 * Creates the application records that back a newly registered account.
 *
 * Signup used to do this from the browser: a users upsert, then an
 * organizations insert, then a client_profiles insert, each unchecked against
 * the next. Two problems followed.
 *
 * The browser can no longer write public.users at all. The privilege
 * escalation migration revoked UPDATE and granted it back on name, last_login
 * and updated_at only, so the upsert fails with "permission denied for table
 * users". Granting the column back would re-open the hole, because role lives
 * on that table.
 *
 * A failure partway through can leave the person with an auth account and no
 * profile. Provisioning is idempotent so an authenticated retry or next login
 * can finish setup without requiring a second auth signup.
 *
 * The operations happen here, with the service role key, after verifying the
 * caller's token. The role is never taken from the request body beyond client
 * or talent: an administrator cannot be created through this route.
 */

const SELF_SERVICE_ROLES = new Set(['client', 'talent']);

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Not getRequestUser: there is no public.users row yet, by definition.
  const auth = await getAuthenticatedUserId(req);
  if (!auth) return res.status(401).json({ error: 'Not authenticated' });

  const {
    role,
    name,
    companyName,
    inviteToken,
    position,
    phone,
    contactEmail,
    contactPhone
  } = req.body || {};

  if (!SELF_SERVICE_ROLES.has(String(role))) {
    return res.status(400).json({ error: 'role must be client or talent' });
  }
  if (!inviteToken) {
    const flags = await getSetting<Record<string, boolean>>('feature_flags');
    const key = role === 'talent' ? 'talent_registration' : 'client_registration';
    if (flags?.[key] === false) {
      return res.status(403).json({ error: `New ${role} registrations are currently paused. Contact Kongila support for assistance.` });
    }
  }

  const supabase = getSupabaseClient();
  let userId = auth.userId;
  const email = String(auth.email || req.body?.email || '').trim().toLowerCase() || null;

  try {
    // If this signup came from an invitation, the organisation and permission
    // level come from re-verifying the signed token here. Client state is not
    // trusted for either.
    let inviteOrgId: string | null = null;
    let invitePermission: string | null = null;
    let inviteId: string | null = null;
    let invitedByUserId: string | null = null;
    if (inviteToken) {
      const result = verifyInvite(inviteToken);
      if (!result.ok) return res.status(400).json({ error: result.reason });
      inviteOrgId = result.payload.orgId;
      inviteId = result.payload.inviteId || null;

      // The signature proves the token was not edited. It cannot prove the
      // invitation is still wanted: one signed on Monday is just as valid on
      // Friday to somebody who was withdrawn on Tuesday. This is the check
      // that makes withdrawing mean something.
      //
      // The address is compared against the row rather than against the
      // token, because the token is a bearer credential — forwarded to a
      // colleague, it would otherwise let whoever opens it join the company
      // at the access level the first person was offered.
      const acceptable = await checkInvitationAcceptable(inviteId, email);
      if (!acceptable.ok) {
        return res.status(409).json({ error: acceptable.error });
      }
      invitedByUserId = acceptable.data?.invitedByUserId || null;

      // Tokens issued before the four roles existed carry one of the three
      // free-text strings here. resolveClientRoleOrDefault maps those, so a
      // link already in somebody's inbox still works and still lands on a
      // role the server can enforce.
      invitePermission = resolveClientRoleOrDefault(result.payload.permissionLevel);
    }

    // ── users ────────────────────────────────────────────────────────────────
    let { data: existingUser, error: existingUserError } = await supabase
      .from('users').select('role, name, email_verified').eq('id', userId).maybeSingle();
    if (existingUserError) {
      console.error('[account/provision] users lookup failed:', existingUserError.message);
      return res.status(500).json({ error: 'Could not verify your account record.' });
    }
    if (existingUser && String(existingUser.role).toLowerCase() !== role) {
      return res.status(409).json({ error: 'This account is already registered with a different role.' });
    }

    const personName = String(name || '').trim();

    // Older signup code created a public.users row with a generated app ID
    // instead of the Supabase Auth ID. The email is unique, so a later
    // verified signup could authenticate successfully but fail here on
    // users_email_key. Reattach that legacy row to the authenticated ID and
    // keep its related records through ON UPDATE CASCADE foreign keys.
    if (!existingUser && email) {
      const { data: emailUser, error: emailLookupError } = await supabase
        .from('users')
        .select('id, role, name, email_verified')
        .eq('email', email)
        .maybeSingle();
      if (emailLookupError) {
        console.error('[account/provision] email account lookup failed:', emailLookupError.message);
        return res.status(500).json({ error: 'Could not verify your account email.' });
      }

      if (emailUser) {
        if (String(emailUser.role).toLowerCase() !== role) {
          return res.status(409).json({ error: 'This email is already attached to an account with a different role. Sign in to that account to continue.' });
        }
        if (!auth.emailConfirmed) {
          return res.status(403).json({ error: 'Verify this email address before linking it to the existing account.' });
        }

        // Do not take over an application row that is still attached to a
        // different live Auth identity. Only an orphaned legacy row can be
        // safely rebound after this caller proves ownership of the email.
        const owner = await supabase.auth.admin.getUserById(String(emailUser.id));
        if (owner.error && owner.error.status !== 404) {
          console.error('[account/provision] legacy auth owner lookup failed:', owner.error.message);
          return res.status(503).json({ error: 'Could not verify the existing account owner. Please try again.' });
        }
        if (owner.data?.user && String(emailUser.id) !== auth.userId) {
          return res.status(409).json({ error: 'This email is attached to another active account. Sign in with that account or contact Kongila support.' });
        }

        const { data: adoptedUser, error: adoptionError } = await supabase
          .from('users')
          .update({
            id: auth.userId,
            email,
            ...(personName && !String(emailUser.name || '').trim() ? { name: personName } : {}),
            email_verified: true
          })
          .eq('id', String(emailUser.id))
          .select('role, name, email_verified')
          .maybeSingle();
        if (adoptionError || !adoptedUser) {
          console.error('[account/provision] legacy account link failed:', adoptionError?.message || 'row not found');
          return res.status(409).json({
            error: adoptionError?.code === '23503'
              ? 'This existing account has related records that could not be linked. Apply the latest database migration, then retry.'
              : 'Could not link the existing account to this verified sign-in. Please retry or contact Kongila support.'
          });
        }

        userId = auth.userId;
        existingUser = adoptedUser;
      }
    }

    if (!existingUser) {
      const { error: userError } = await supabase.from('users').insert({
        id: userId,
        email,
        // The name goes in. This insert left it null, and public.users.name is
        // what the admin company list, the company detail page and the request
        // board all read for the contact, so every organisation on the admin
        // side showed a primary contact with a blank name.
        name: personName || null,
        password_hash: 'auth_managed',
        role,
        status: role === 'talent' ? 'inactive' : 'active',
        email_verified: auth.emailConfirmed
      });
      if (userError) {
        console.error('[account/provision] users insert failed:', userError.message);
        return res.status(500).json({ error: `Could not create your account record: ${userError.message}` });
      }
    } else if (
      (personName && !String((existingUser as any).name || '').trim())
      || (auth.emailConfirmed && !existingUser.email_verified)
    ) {
      // An account provisioned before the line above existed. Fill the name in
      // on the next pass rather than leaving it blank for ever. A name the
      // person has already set is never overwritten.
      const { error: nameError } = await supabase
        .from('users').update({
          ...(personName && !String((existingUser as any).name || '').trim() ? { name: personName } : {}),
          ...(auth.emailConfirmed ? { email_verified: true } : {})
        }).eq('id', userId);
      if (nameError) {
        console.warn('[account/provision] users name backfill failed:', nameError.message);
      }
    }

    if (role === 'talent') {
      const { error: talentCreateError } = await supabase.from('talent_profiles').upsert(
        {
          id: userId,
          user_id: userId,
          full_name: name || null,
          status: 'active',
          vetting_stage: 'Application Screening',
          vetting_status: 'Applied',
          grade: 'Ungraded'
        },
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (talentCreateError) {
        console.error('[account/provision] talent_profiles insert failed:', talentCreateError.message);
        return res.status(500).json({ error: `Could not create your profile: ${talentCreateError.message}` });
      }

      const { error: talentUpdateError } = await supabase
        .from('talent_profiles')
        .update({ full_name: name || null, status: 'active' })
        .eq('id', userId);
      if (talentUpdateError) {
        console.error('[account/provision] talent_profiles update failed:', talentUpdateError.message);
        return res.status(500).json({ error: `Could not update your profile: ${talentUpdateError.message}` });
      }
      return res.status(201).json({ ok: true, role });
    }

    // ── client: organisation then profile ────────────────────────────────────
    const { data: existingProfile, error: profileLookupError } = await supabase
      .from('client_profiles')
      .select('id, organization_id')
      .eq('user_id', userId)
      .limit(1)
      .maybeSingle();
    if (profileLookupError) {
      console.error('[account/provision] client_profiles lookup failed:', profileLookupError.message);
      return res.status(500).json({ error: 'Could not check your company profile.' });
    }
    if (existingProfile && inviteOrgId && existingProfile.organization_id !== inviteOrgId) {
      return res.status(409).json({ error: 'This account is already linked to a different company.' });
    }

    let organizationId = inviteOrgId || existingProfile?.organization_id || null;

    if (!organizationId) {
      const { data: existingOrganization, error: organizationLookupError } = await supabase
        .from('organizations')
        .select('id')
        .eq('created_by', userId)
        .limit(1)
        .maybeSingle();
      if (organizationLookupError) {
        console.error('[account/provision] organizations lookup failed:', organizationLookupError.message);
        return res.status(500).json({ error: 'Could not check your company record.' });
      }

      organizationId = existingOrganization?.id || null;
      if (!organizationId) {
        // The company must be named. This used to fall back to
        // "<person>'s Company", which put a person's name on a company record
        // and left operations guessing who they were actually dealing with.
        // Both signup paths collect it, so a request without one is a bug in
        // the caller and should say so rather than invent a name.
        const organizationName = String(companyName || '').trim();
        if (!organizationName) {
          return res.status(400).json({
            error: 'A company name is required to create a client account.'
          });
        }

        organizationId = require('crypto').randomUUID();
        const { error: orgError } = await supabase.from('organizations').insert({
          id: organizationId,
          name: organizationName,
          created_by: userId,
          // The account belongs to the company; this person is its primary
          // contact and administrator. created_by records who inserted the
          // row and cannot be transferred, so it is not the same fact.
          primary_contact_user_id: userId,
          contact_email: contactEmail || email || null,
          contact_phone: contactPhone || null
        });
        if (orgError) {
          console.error('[account/provision] organizations insert failed:', orgError.message);
          return res.status(500).json({ error: `Could not create your company: ${orgError.message}` });
        }
      }
    }

    if (!existingProfile) {
      const { error: profileError } = await supabase.from('client_profiles').insert({
        id: require('crypto').randomUUID(),
        user_id: userId,
        organization_id: organizationId,
        position: position || (invitePermission ? 'Team Member' : 'Admin'),
        phone: phone || null,
        // 'admin' for whoever signs their own company up, which is what
        // 'Full Access' meant here before the roles were real. An invited
        // colleague gets what the invitation said and nothing wider.
        permission_level: invitePermission || 'admin',
        invited_by_user_id: invitedByUserId,
        joined_at: new Date().toISOString()
      });
      if (profileError) {
        console.error('[account/provision] client_profiles insert failed:', profileError.message);
        return res.status(500).json({ error: `Could not create your profile: ${profileError.message}` });
      }
    }

    // The invitation has done its job. Marked used after the profile exists,
    // not before: a failure between the two would otherwise burn the
    // invitation and leave the person with no way in and nothing to resend.
    if (inviteId) {
      await markInvitationAccepted(inviteId, userId);
    }

    // ── what the caller needs to confirm the account ─────────────────────────
    //
    // This returned { ok, role, organizationId } and nothing else, so the
    // portal could only say "Account created successfully" and had no way to
    // name the company it had just created or tell the person what they are
    // in it. The confirmation screen is built from what comes back here.
    const { data: organization } = await supabase
      .from('organizations')
      .select('id, name, primary_contact_user_id, contact_email, contact_phone, created_at')
      .eq('id', organizationId)
      .maybeSingle();

    // An organisation whose primary contact was never recorded, which is any
    // company created before the column existed, is adopted by whoever is
    // provisioning now if they created it. Nothing is taken from anyone: a
    // contact that is already set is left alone.
    let primaryContactUserId = organization?.primary_contact_user_id || null;
    if (!primaryContactUserId && !inviteOrgId) {
      const { error: adoptError } = await supabase
        .from('organizations')
        .update({ primary_contact_user_id: userId })
        .eq('id', organizationId)
        .is('primary_contact_user_id', null);
      if (adoptError) {
        console.warn('[account/provision] primary contact not set:', adoptError.message);
      } else {
        primaryContactUserId = userId;
      }
    }

    const { data: profileRow } = await supabase
      .from('client_profiles')
      .select('position, permission_level')
      .eq('user_id', userId)
      .maybeSingle();

    return res.status(201).json({
      ok: true,
      role,
      organizationId,
      organization: {
        id: organizationId,
        name: organization?.name || null,
        contactEmail: organization?.contact_email || null,
        contactPhone: organization?.contact_phone || null,
        createdAt: organization?.created_at || null
      },
      membership: {
        isPrimaryContact: String(primaryContactUserId || '') === String(userId),
        joinedByInvitation: Boolean(inviteOrgId),
        position: profileRow?.position || null,
        permissionLevel: profileRow?.permission_level || null
      }
    });
  } catch (error: any) {
    console.error('[account/provision] unexpected failure:', error);
    return res.status(500).json({ error: error.message || 'Could not finish creating your account' });
  }
}
