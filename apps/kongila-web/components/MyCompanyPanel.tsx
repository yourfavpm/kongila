import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CLIENT_ROLES,
  CLIENT_ROLE_DESCRIPTIONS,
  CLIENT_ROLE_LABELS,
  CLIENT_ACTION_PERMISSIONS,
  clientPermissionsFor,
  type ClientRole
} from '@kongila/auth';

import { apiFetch } from '../lib/apiFetch';

/**
 * My Company.
 *
 * What this screen was: one long form for the organisation, a read-only card
 * naming the account manager, and an "Additional Contacts" block hidden
 * behind `organization.multi_user_enabled` — a flag that defaulted to false
 * and that nothing in the codebase ever set, so in practice no client could
 * invite a colleague at all. The list under it was built from a page-level
 * snapshot, labelled anyone it could not resolve "Pending Invitation", and
 * its Remove button had no handler.
 *
 * What it is now: three tabs over one subject. The company record, the
 * people in it, and what the person reading it can do. The team tab is the
 * one that did not exist.
 */

interface MyCompanyPanelProps {
  currentUser: any;
  /** Kept for the account-manager card, which still comes from the snapshot. */
  organizations?: any[];
  clientProfiles?: any[];
  users?: any[];
}

type TabKey = 'profile' | 'team' | 'access';

interface Access {
  role: ClientRole;
  permissions: string[];
  isPrimaryContact: boolean;
}

interface TeamMember {
  userId: string;
  name: string | null;
  email: string | null;
  position: string | null;
  role: ClientRole;
  isPrimaryContact: boolean;
  isYou: boolean;
  joinedAt: string | null;
  status: 'active' | 'removed';
}

interface Invitation {
  id: string;
  email: string;
  name: string | null;
  jobTitle: string | null;
  role: ClientRole;
  state: string;
  invitedByName: string | null;
  daysLeft: number;
  sendCount: number;
  lastSentAt: string | null;
}

export default function MyCompanyPanel({
  currentUser,
  organizations = [],
  clientProfiles = [],
  users = []
}: MyCompanyPanelProps) {
  const [tab, setTab] = useState<TabKey>('profile');

  // ── The company ──────────────────────────────────────────────────────────
  //
  // This panel used to derive the company from arrays handed down from the
  // page and render "Loading company details…" whenever it could not find a
  // match. Nothing in that path was loading anything, so an empty array left
  // the message on screen for ever. It asks the server for its own company
  // now: loaded, failed with a reason, or no company linked yet.
  const [company, setCompany] = useState<any>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [loadingCompany, setLoadingCompany] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoadingCompany(true);
    setLoadError('');

    (async () => {
      try {
        let res = await apiFetch('/api/company');
        let body = await res.json().catch(() => ({}));

        // A previous signup could create the Auth account but fail partway
        // through client provisioning. Session restoration still lets that
        // authenticated client into the portal, so repair the missing company
        // profile on demand before presenting an error.
        if (res.status === 404 && currentUser?.role === 'client') {
          const provisionRes = await apiFetch('/api/account/provision', {
            method: 'POST',
            body: JSON.stringify({
              role: 'client',
              name: currentUser.name,
              email: currentUser.email,
              companyName: currentUser.companyName
            })
          });
          const provision = await provisionRes.json().catch(() => ({}));
          if (!provisionRes.ok || !provision?.ok) {
            throw new Error(
              provision?.error || body?.error || 'Could not finish setting up your company profile.'
            );
          }
          res = await apiFetch('/api/company');
          body = await res.json().catch(() => ({}));
        }

        if (cancelled) return;
        if (!res.ok) {
          setLoadError(body?.error || `Could not load your company (${res.status}).`);
          setCompany(null);
          return;
        }
        setCompany({
          organization: body?.organization || null,
          profile: body?.profile || null,
          isPrimaryContact: Boolean(body?.isPrimaryContact),
          primaryContact: body?.primaryContact || null
        });
        setAccess(body?.access || null);
      } catch (err: any) {
        if (!cancelled) {
          setLoadError(err?.message || 'Could not reach the server.');
          setCompany(null);
        }
      } finally {
        if (!cancelled) setLoadingCompany(false);
      }
    })();

    return () => { cancelled = true; };
  }, [currentUser?.id, reloadToken]);

  const fallbackProfile = clientProfiles.find(
    (cp: any) => cp.userId === currentUser?.id || cp.user_id === currentUser?.id
  );
  const currentProfile: any = company?.profile || fallbackProfile;
  const organization: any = company?.organization
    || organizations.find(
      (o: any) => o.id === (fallbackProfile?.organizationId || fallbackProfile?.organization_id)
    );

  const permissions = access?.permissions || [];
  const can = useCallback(
    (permission: string) => permissions.includes(permission),
    [permissions]
  );
  const canManageCompany = can('company.manage');
  const canManageTeam = can('team.manage');

  // ── The company form ─────────────────────────────────────────────────────
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [formData, setFormData] = useState({
    name: '', industry: '', company_size: '', country: '', website: '',
    how_did_you_hear_about_us: '',
    contactName: '', contactEmail: '', contactPhone: '', position: ''
  });

  useEffect(() => {
    if (!organization) return;
    setFormData(prev => ({
      ...prev,
      name: organization.name || '',
      industry: organization.industry || '',
      company_size: organization.company_size || '',
      country: organization.country || '',
      website: organization.website || '',
      how_did_you_hear_about_us: organization.how_did_you_hear_about_us || '',
      contactName: currentUser?.name || '',
      contactEmail: currentUser?.email || '',
      contactPhone: currentProfile?.phone || organization.contact_phone || '',
      position: currentProfile?.position || ''
    }));
  }, [organization, currentProfile, currentUser]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSuccessMsg('');
    setErrorMsg('');

    try {
      // Through the server. The route resolves the organisation from the
      // caller's own profile row, so an id in component state cannot send
      // this update to another company.
      //
      // The company half is sent only by someone who may change it. A member
      // who may not still saves their own phone and job title from this
      // form, because those are theirs whatever their access level.
      const response = await apiFetch('/api/company', {
        method: 'PATCH',
        body: JSON.stringify({
          ...(canManageCompany
            ? {
                organization: {
                  name: formData.name,
                  industry: formData.industry,
                  company_size: formData.company_size,
                  country: formData.country,
                  website: formData.website,
                  how_did_you_hear_about_us: formData.how_did_you_hear_about_us,
                  contact_phone: formData.contactPhone
                }
              }
            : {}),
          profile: { position: formData.position, phone: formData.contactPhone }
        })
      });

      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail?.error || 'Failed to update company profile');
      }

      setSuccessMsg(
        canManageCompany ? 'Company profile updated.' : 'Your contact details were updated.'
      );
      // Read it back, so what is on screen is what the server stored rather
      // than what was typed.
      setReloadToken(t => t + 1);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update company profile');
    } finally {
      setSaving(false);
      setTimeout(() => setSuccessMsg(''), 5000);
    }
  };

  // ── The team ─────────────────────────────────────────────────────────────
  const [team, setTeam] = useState<{
    members: TeamMember[];
    invitations: Invitation[];
    invitationsError: string | null;
    you: any;
  } | null>(null);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamError, setTeamError] = useState('');
  const [busyRow, setBusyRow] = useState<string>('');

  const applyTeam = (payload: any) => {
    setTeam({
      members: payload?.members || [],
      invitations: payload?.invitations || [],
      // Set when the colleagues could be read but the pending invitations
      // could not. The usual reason is a migration nobody has run yet, and
      // saying so beats an empty list that looks like nobody was invited.
      invitationsError: payload?.invitationsError || null,
      you: payload?.you || null
    });
    if (payload?.you) {
      setAccess({
        role: payload.you.role,
        permissions: payload.you.permissions || [],
        isPrimaryContact: Boolean(payload.you.isPrimaryContact)
      });
    }
  };

  const loadTeam = useCallback(async () => {
    setTeamLoading(true);
    setTeamError('');
    try {
      const res = await apiFetch('/api/company/team');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `Could not load your team (${res.status}).`);
      applyTeam(body);
    } catch (err: any) {
      setTeamError(err?.message || 'Could not load your team.');
    } finally {
      setTeamLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'team' && !team && !teamLoading) loadTeam();
  }, [tab, team, teamLoading, loadTeam]);

  /** Every mutation answers with the whole team, so the screen re-renders from storage. */
  const mutateTeam = async (
    key: string,
    path: string,
    init: RequestInit,
    onDone?: (body: any) => void
  ) => {
    setBusyRow(key);
    setTeamError('');
    try {
      const res = await apiFetch(path, init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || 'That did not work.');
      if (body?.members) applyTeam(body);
      else await loadTeam();
      onDone?.(body);
    } catch (err: any) {
      setTeamError(err?.message || 'That did not work.');
    } finally {
      setBusyRow('');
    }
  };

  // ── Inviting ─────────────────────────────────────────────────────────────
  const [invite, setInvite] = useState({ name: '', email: '', jobTitle: '', role: 'viewer' });
  const [inviting, setInviting] = useState(false);
  const [inviteResult, setInviteResult] = useState<any>(null);

  const invitableRoles = useMemo(
    () => CLIENT_ROLES.filter(r => r !== 'admin' || access?.isPrimaryContact),
    [access?.isPrimaryContact]
  );

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviting(true);
    setInviteResult(null);
    setTeamError('');
    try {
      const res = await apiFetch('/api/company/invite', {
        method: 'POST',
        body: JSON.stringify({
          email: invite.email,
          name: invite.name,
          jobTitle: invite.jobTitle,
          role: invite.role
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || 'Could not send that invitation.');
      setInviteResult(body);
      setInvite({ name: '', email: '', jobTitle: '', role: 'viewer' });
      await loadTeam();
    } catch (err: any) {
      setInviteResult({ error: err?.message || 'Could not send that invitation.' });
    } finally {
      setInviting(false);
    }
  };

  // ── Shells ───────────────────────────────────────────────────────────────
  if (loadingCompany && !organization) {
    return <div style={emptyStyle}>Loading company details…</div>;
  }

  if (loadError && !organization) {
    return (
      <div style={{ ...emptyStyle, color: '#991B1B' }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>We could not load your company details.</div>
        <div style={{ fontSize: 13, color: '#64748B', marginBottom: 16 }}>{loadError}</div>
        <button type="button" onClick={() => setReloadToken(t => t + 1)} style={secondaryButton}>
          Try again
        </button>
      </div>
    );
  }

  if (!organization) {
    return (
      <div style={emptyStyle}>
        <div style={{ fontWeight: 700, color: '#0F172A', marginBottom: 8 }}>
          No company is linked to your account yet.
        </div>
        <div style={{ fontSize: 13 }}>
          Your company record is created with your first talent request. Submit one, or ask
          whoever invited you to add you to their company.
        </div>
      </div>
    );
  }

  const accountManager = users.find(
    (u: any) => u.id === (organization.accountManagerId || organization.account_manager_id)
  );

  return (
    <div style={{ padding: 32, maxWidth: 1000, margin: '0 auto' }}>
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, color: '#0F172A', marginBottom: 8 }}>
          {organization.name || 'My Company'}
        </h1>
        <p style={{ color: '#64748B', fontSize: 14 }}>
          The account belongs to the company. Manage its details, the colleagues who can reach
          it, and what each of them can do.
        </p>
      </div>

      <WhoHoldsThis company={company} access={access} currentProfile={currentProfile} />

      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid #E2E8F0', marginBottom: 24 }}>
        {([
          ['profile', 'Company profile'],
          ['team', 'Team'],
          ['access', 'Your access']
        ] as [TabKey, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            style={{
              padding: '10px 16px',
              border: 'none',
              background: 'none',
              cursor: 'pointer',
              fontSize: 14,
              fontWeight: 600,
              color: tab === key ? '#2563EB' : '#64748B',
              borderBottom: `2px solid ${tab === key ? '#2563EB' : 'transparent'}`,
              marginBottom: -1
            }}
          >
            {label}
            {key === 'team' && team?.invitations?.length
              ? ` (${team.invitations.filter(i => i.state === 'pending').length})`
              : ''}
          </button>
        ))}
      </div>

      {(successMsg || errorMsg) && tab === 'profile' && (
        <Banner tone={successMsg ? 'good' : 'bad'}>{successMsg || errorMsg}</Banner>
      )}

      {tab === 'profile' && (
        <form onSubmit={handleSave} style={{ display: 'grid', gap: 24 }}>
          {!canManageCompany && (
            <Banner tone="info">
              Your access level does not include editing the company record. You can still
              change your own job title and phone number below.
            </Banner>
          )}

          <Card title="Company profile">
            <div style={twoColumn}>
              <Field label="Company name">
                <input
                  style={inputStyle}
                  value={formData.name}
                  disabled={!canManageCompany}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  required
                />
              </Field>
              <Field label="Industry">
                <input
                  style={inputStyle}
                  value={formData.industry}
                  disabled={!canManageCompany}
                  onChange={e => setFormData({ ...formData, industry: e.target.value })}
                />
              </Field>
              <Field label="Company size">
                <select
                  style={inputStyle}
                  value={formData.company_size}
                  disabled={!canManageCompany}
                  onChange={e => setFormData({ ...formData, company_size: e.target.value })}
                >
                  <option value="">Select size</option>
                  <option value="1-10">1-10 employees</option>
                  <option value="11-50">11-50 employees</option>
                  <option value="51-200">51-200 employees</option>
                  <option value="201-500">201-500 employees</option>
                  <option value="500+">500+ employees</option>
                </select>
              </Field>
              <Field label="Country">
                <input
                  style={inputStyle}
                  value={formData.country}
                  disabled={!canManageCompany}
                  onChange={e => setFormData({ ...formData, country: e.target.value })}
                />
              </Field>
              <Field label="Website">
                <input
                  style={inputStyle}
                  type="url"
                  placeholder="https://"
                  value={formData.website}
                  disabled={!canManageCompany}
                  onChange={e => setFormData({ ...formData, website: e.target.value })}
                />
              </Field>
              <Field label="How did you hear about us?">
                <input
                  style={inputStyle}
                  value={formData.how_did_you_hear_about_us}
                  disabled={!canManageCompany}
                  onChange={e =>
                    setFormData({ ...formData, how_did_you_hear_about_us: e.target.value })
                  }
                />
              </Field>
            </div>
          </Card>

          <Card title="Your details">
            <div style={twoColumn}>
              <Field label="Name" help="Name changes are managed in Settings">
                <input style={inputStyle} value={formData.contactName} disabled />
              </Field>
              <Field label="Email" help="Email changes require verification">
                <input style={inputStyle} value={formData.contactEmail} disabled />
              </Field>
              <Field label="Phone number">
                <input
                  style={inputStyle}
                  value={formData.contactPhone}
                  onChange={e => setFormData({ ...formData, contactPhone: e.target.value })}
                />
              </Field>
              <Field label="Position held">
                <input
                  style={inputStyle}
                  value={formData.position}
                  onChange={e => setFormData({ ...formData, position: e.target.value })}
                />
              </Field>
            </div>
          </Card>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" disabled={saving} style={primaryButton(saving)}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>

          <Card title="Your account team" muted>
            <div style={rowStyle}>
              <div>
                <div style={{ fontWeight: 600, color: '#0F172A' }}>
                  {organization.accountManagerName || accountManager?.name || 'Not assigned yet'}
                </div>
                <div style={{ fontSize: 13, color: '#64748B' }}>
                  Your account manager at Kongila
                </div>
              </div>
            </div>
          </Card>
        </form>
      )}

      {tab === 'team' && (
        <TeamTab
          team={team}
          loading={teamLoading}
          error={teamError}
          busyRow={busyRow}
          canManageTeam={canManageTeam}
          isPrimaryContact={Boolean(access?.isPrimaryContact)}
          invitableRoles={invitableRoles}
          invite={invite}
          setInvite={setInvite}
          inviting={inviting}
          inviteResult={inviteResult}
          onInvite={handleInvite}
          onRetry={loadTeam}
          onSetRole={(userId: string, role: string) =>
            mutateTeam(`role:${userId}`, '/api/company/team', {
              method: 'PATCH',
              body: JSON.stringify({ userId, role })
            })
          }
          onRemove={(userId: string, label: string) => {
            if (!window.confirm(
              `Remove ${label} from ${organization.name || 'the company'}?\n\n`
              + 'They keep their sign-in but will not be able to reach this account. '
              + 'Everything they raised stays on the company record.'
            )) return;
            mutateTeam(`remove:${userId}`, '/api/company/team', {
              method: 'DELETE',
              body: JSON.stringify({ userId })
            });
          }}
          onTransfer={(userId: string, label: string) => {
            if (!window.confirm(
              `Hand the ${organization.name || 'company'} account to ${label}?\n\n`
              + 'They become its primary contact. You stay an administrator, but only they '
              + 'will be able to hand the account on or change another administrator.'
            )) return;
            mutateTeam(`transfer:${userId}`, '/api/company/team', {
              method: 'POST',
              body: JSON.stringify({ action: 'transfer', userId })
            });
          }}
          onResend={(id: string) =>
            mutateTeam(`resend:${id}`, '/api/company/invite', {
              method: 'POST',
              body: JSON.stringify({ action: 'resend', invitationId: id })
            }, (body) => setInviteResult(body))
          }
          onRevoke={(id: string, email: string) => {
            if (!window.confirm(
              `Withdraw the invitation to ${email}?\n\nTheir link stops working immediately.`
            )) return;
            mutateTeam(`revoke:${id}`, '/api/company/invite', {
              method: 'DELETE',
              body: JSON.stringify({ invitationId: id })
            });
          }}
        />
      )}

      {tab === 'access' && <AccessTab access={access} />}
    </div>
  );
}

// ─── Who holds the account ───────────────────────────────────────────────────

function WhoHoldsThis({ company, access, currentProfile }: any) {
  const mine = Boolean(access?.isPrimaryContact ?? company?.isPrimaryContact);
  const role: ClientRole = access?.role || 'viewer';

  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 16,
        flexWrap: 'wrap',
        padding: '16px 18px',
        marginBottom: 24,
        borderRadius: 12,
        background: mine ? '#EFF6FF' : '#F8FAFC',
        border: `1px solid ${mine ? '#BFDBFE' : '#E2E8F0'}`
      }}
    >
      <div>
        <div style={eyebrow}>Primary contact</div>
        <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', marginTop: 2 }}>
          {mine
            ? `You (${company?.primaryContact?.position || currentProfile?.position || 'Administrator'})`
            : company?.primaryContact?.name || company?.primaryContact?.email || 'Not set'}
        </div>
        <div style={{ fontSize: 12, color: '#64748B', marginTop: 4, maxWidth: 620, lineHeight: 1.6 }}>
          {mine
            ? 'This account belongs to the company and you hold it. You can edit its details, invite colleagues, and hand the account on.'
            : company?.primaryContact
              ? `${company.primaryContact.name || company.primaryContact.email} holds this company account. Ask them to change the company details or your access level.`
              : 'No primary contact is recorded for this company. Ask Kongila to set one.'}
        </div>
      </div>
      <RoleChip role={role} />
    </div>
  );
}

function RoleChip({ role, muted }: { role: ClientRole; muted?: boolean }) {
  const label = CLIENT_ROLE_LABELS[role] || role;
  return (
    <span
      title={CLIENT_ROLE_DESCRIPTIONS[role]}
      style={{
        fontSize: 12,
        fontWeight: 700,
        padding: '5px 11px',
        borderRadius: 999,
        background: muted ? '#F1F5F9' : '#FFF',
        border: '1px solid #CBD5E1',
        color: '#334155',
        whiteSpace: 'nowrap'
      }}
    >
      {label}
    </span>
  );
}

// ─── The team tab ────────────────────────────────────────────────────────────

function TeamTab(props: any) {
  const {
    team, loading, error, busyRow, canManageTeam, isPrimaryContact, invitableRoles,
    invite, setInvite, inviting, inviteResult, onInvite, onRetry,
    onSetRole, onRemove, onTransfer, onResend, onRevoke
  } = props;

  if (loading && !team) return <div style={emptyStyle}>Loading your team…</div>;

  if (error && !team) {
    return (
      <div style={{ ...emptyStyle, color: '#991B1B' }}>
        <div style={{ marginBottom: 12 }}>{error}</div>
        <button type="button" onClick={onRetry} style={secondaryButton}>Try again</button>
      </div>
    );
  }

  const members: TeamMember[] = team?.members || [];
  const active = members.filter(m => m.status === 'active');
  const removed = members.filter(m => m.status === 'removed');
  const pending: Invitation[] = (team?.invitations || []).filter(
    (i: Invitation) => i.state === 'pending'
  );
  const stale: Invitation[] = (team?.invitations || []).filter(
    (i: Invitation) => i.state !== 'pending'
  );

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      {error && <Banner tone="bad">{error}</Banner>}

      <Card title={`Colleagues (${active.length})`}>
        <div style={{ display: 'grid', gap: 10 }}>
          {active.map(member => (
            <div key={member.userId} style={rowStyle}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, color: '#0F172A', fontSize: 14 }}>
                  {member.name || member.email || 'Unnamed'}
                  {member.isYou && <span style={tag}>You</span>}
                  {member.isPrimaryContact && <span style={{ ...tag, background: '#DBEAFE', color: '#1D4ED8' }}>Primary contact</span>}
                </div>
                <div style={{ fontSize: 13, color: '#64748B', overflowWrap: 'anywhere' }}>
                  {member.email}
                  {member.position ? ` · ${member.position}` : ''}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {canManageTeam && !member.isYou && !member.isPrimaryContact ? (
                  <select
                    value={member.role}
                    disabled={busyRow === `role:${member.userId}`}
                    onChange={e => onSetRole(member.userId, e.target.value)}
                    style={{ ...inputStyle, width: 'auto', padding: '7px 10px', fontSize: 13 }}
                  >
                    {CLIENT_ROLES.map(role => (
                      <option
                        key={role}
                        value={role}
                        // Only the primary contact mints another
                        // administrator. The server refuses it either way;
                        // this stops the refusal being a surprise.
                        disabled={role === 'admin' && !isPrimaryContact}
                      >
                        {CLIENT_ROLE_LABELS[role]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <RoleChip role={member.role} muted />
                )}

                {canManageTeam && isPrimaryContact && !member.isYou
                  && member.role === 'admin' && !member.isPrimaryContact && (
                  <button
                    type="button"
                    style={linkButton('#2563EB')}
                    disabled={busyRow === `transfer:${member.userId}`}
                    onClick={() => onTransfer(member.userId, member.name || member.email)}
                  >
                    Hand over account
                  </button>
                )}

                {canManageTeam && !member.isYou && !member.isPrimaryContact && (
                  <button
                    type="button"
                    style={linkButton('#EF4444')}
                    disabled={busyRow === `remove:${member.userId}`}
                    onClick={() => onRemove(member.userId, member.name || member.email)}
                  >
                    {busyRow === `remove:${member.userId}` ? 'Removing…' : 'Remove'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {canManageTeam && (
        <Card title={`Invitations (${pending.length} waiting)`}>
          {team?.invitationsError && <Banner tone="warn">{team.invitationsError}</Banner>}

          {!team?.invitationsError && pending.length === 0 && (
            <div style={placeholder}>Nobody is waiting on an invitation.</div>
          )}

          <div style={{ display: 'grid', gap: 10 }}>
            {pending.map(inv => (
              <div key={inv.id} style={rowStyle}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, color: '#0F172A', fontSize: 14 }}>
                    {inv.name || inv.email}
                  </div>
                  <div style={{ fontSize: 13, color: '#64748B', overflowWrap: 'anywhere' }}>
                    {inv.email}
                    {inv.jobTitle ? ` · ${inv.jobTitle}` : ''}
                    {' · '}
                    {inv.daysLeft === 1 ? 'expires tomorrow' : `expires in ${inv.daysLeft} days`}
                    {inv.invitedByName ? ` · invited by ${inv.invitedByName}` : ''}
                    {inv.sendCount > 1 ? ` · sent ${inv.sendCount} times` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <RoleChip role={inv.role} muted />
                  <button
                    type="button"
                    style={linkButton('#2563EB')}
                    disabled={busyRow === `resend:${inv.id}`}
                    onClick={() => onResend(inv.id)}
                  >
                    {busyRow === `resend:${inv.id}` ? 'Sending…' : 'Send again'}
                  </button>
                  <button
                    type="button"
                    style={linkButton('#EF4444')}
                    disabled={busyRow === `revoke:${inv.id}`}
                    onClick={() => onRevoke(inv.id, inv.email)}
                  >
                    Withdraw
                  </button>
                </div>
              </div>
            ))}
          </div>

          {stale.length > 0 && (
            <details style={{ marginTop: 14 }}>
              <summary style={{ cursor: 'pointer', fontSize: 13, color: '#64748B' }}>
                {stale.length} withdrawn or expired
              </summary>
              <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                {stale.map(inv => (
                  <div key={inv.id} style={{ ...rowStyle, opacity: 0.65 }}>
                    <div style={{ fontSize: 13, color: '#475569' }}>
                      {inv.email} · {CLIENT_ROLE_LABELS[inv.role]} · {inv.state}
                    </div>
                    {inv.state === 'expired' && (
                      <button
                        type="button"
                        style={linkButton('#2563EB')}
                        disabled={busyRow === `resend:${inv.id}`}
                        onClick={() => onResend(inv.id)}
                      >
                        Send again
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}

          <form onSubmit={onInvite} style={inviteFormStyle}>
            <h3 style={{ fontSize: 14, fontWeight: 600, color: '#0F172A', marginBottom: 14 }}>
              Invite a colleague
            </h3>
            <div style={{ ...twoColumn, marginBottom: 12 }}>
              <input
                style={inputStyle}
                placeholder="Name"
                value={invite.name}
                onChange={e => setInvite({ ...invite, name: e.target.value })}
                required
              />
              <input
                style={inputStyle}
                type="email"
                placeholder="Work email address"
                value={invite.email}
                onChange={e => setInvite({ ...invite, email: e.target.value })}
                required
              />
              <input
                style={inputStyle}
                placeholder="Job title"
                value={invite.jobTitle}
                onChange={e => setInvite({ ...invite, jobTitle: e.target.value })}
              />
              <select
                style={inputStyle}
                value={invite.role}
                onChange={e => setInvite({ ...invite, role: e.target.value })}
              >
                {invitableRoles.map((role: ClientRole) => (
                  <option key={role} value={role}>{CLIENT_ROLE_LABELS[role]}</option>
                ))}
              </select>
            </div>

            <div style={{ fontSize: 12, color: '#64748B', marginBottom: 14, lineHeight: 1.6 }}>
              {CLIENT_ROLE_DESCRIPTIONS[invite.role as ClientRole]}
              {!isPrimaryContact && (
                <> Only the primary contact can invite another administrator.</>
              )}
            </div>

            {inviteResult?.inviteLink && (
              <Banner tone={inviteResult.emailSent ? 'good' : 'warn'}>
                <strong>
                  {inviteResult.emailSent
                    ? 'Invitation sent.'
                    : 'Invitation created, but the email did not go out.'}
                </strong>
                {inviteResult.emailError ? ` ${inviteResult.emailError}` : ''}
                <br />
                <span style={{ fontSize: 12 }}>Link, if you would rather send it yourself:</span>
                <br />
                <a
                  href={inviteResult.inviteLink}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#2563EB', wordBreak: 'break-all', fontSize: 12 }}
                >
                  {inviteResult.inviteLink}
                </a>
              </Banner>
            )}
            {inviteResult?.error && <Banner tone="bad">{inviteResult.error}</Banner>}

            <button type="submit" disabled={inviting} style={primaryButton(inviting, '#0F172A')}>
              {inviting ? 'Sending…' : 'Send invitation'}
            </button>
          </form>
        </Card>
      )}

      {removed.length > 0 && canManageTeam && (
        <Card title={`No longer with the company (${removed.length})`} muted>
          <div style={{ fontSize: 12, color: '#64748B', marginBottom: 12, lineHeight: 1.6 }}>
            Their sign-in still works and reaches nothing here. The requests, offers and
            signatures they made stay on the company record, which is why the account is kept
            rather than deleted.
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {removed.map(member => (
              <div key={member.userId} style={{ ...rowStyle, opacity: 0.65 }}>
                <div style={{ fontSize: 13, color: '#475569' }}>
                  {member.name || member.email}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

// ─── Your access ─────────────────────────────────────────────────────────────

function AccessTab({ access }: { access: Access | null }) {
  const role: ClientRole = access?.role || 'viewer';
  const held = new Set(access?.permissions || clientPermissionsFor(role));

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      <Card title={`You are ${CLIENT_ROLE_LABELS[role]} on this account`}>
        <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.7, margin: 0 }}>
          {CLIENT_ROLE_DESCRIPTIONS[role]}
          {access?.isPrimaryContact && (
            <>
              {' '}You also hold the account itself, which is separate from your access level:
              only you can hand it on, or change another administrator.
            </>
          )}
        </p>
        <p style={{ fontSize: 13, color: '#64748B', lineHeight: 1.7, marginBottom: 0 }}>
          Your access level is set by the company&rsquo;s primary contact, not by Kongila. Ask
          them if you need more than this.
        </p>
      </Card>

      <Card title="What that means in practice">
        <div style={{ display: 'grid', gap: 8 }}>
          {CLIENT_ACTION_PERMISSIONS.map(permission => {
            const has = held.has(permission.key);
            return (
              <div
                key={permission.key}
                style={{
                  display: 'flex',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 8,
                  border: '1px solid #E2E8F0',
                  background: has ? '#F8FFFB' : '#FAFAFA',
                  opacity: has ? 1 : 0.6
                }}
              >
                <div style={{ color: has ? '#059669' : '#94A3B8', fontWeight: 700, width: 16 }}>
                  {has ? '✓' : '—'}
                </div>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: '#0F172A' }}>
                    {permission.label}
                  </div>
                  <div style={{ fontSize: 12, color: '#64748B', lineHeight: 1.6 }}>
                    {permission.description}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

// ─── Small pieces ────────────────────────────────────────────────────────────

function Card({ title, children, muted }: any) {
  return (
    <div
      style={{
        background: muted ? '#F8FAFC' : '#FFF',
        padding: 24,
        borderRadius: 12,
        border: '1px solid #E2E8F0',
        boxShadow: muted ? 'none' : '0 1px 3px rgba(0,0,0,0.05)'
      }}
    >
      <h2 style={{ fontSize: 16, fontWeight: 600, color: '#1E293B', marginTop: 0, marginBottom: 18 }}>
        {title}
      </h2>
      {children}
    </div>
  );
}

function Field({ label, help, children }: any) {
  return (
    <div>
      <label style={labelStyle}>{label}</label>
      {children}
      {help && <div style={helpTextStyle}>{help}</div>}
    </div>
  );
}

function Banner({ tone, children }: any) {
  const palette: Record<string, [string, string, string]> = {
    good: ['#ECFDF5', '#10B981', '#065F46'],
    bad: ['#FEF2F2', '#EF4444', '#B91C1C'],
    warn: ['#FFFBEB', '#F59E0B', '#92400E'],
    info: ['#EFF6FF', '#BFDBFE', '#1E40AF']
  };
  const [background, border, color] = palette[tone] || palette.info;
  return (
    <div
      style={{
        padding: 14,
        borderRadius: 8,
        marginBottom: 16,
        background,
        border: `1px solid ${border}`,
        color,
        fontSize: 13,
        lineHeight: 1.6
      }}
    >
      {children}
    </div>
  );
}

const twoColumn: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
  gap: 18
};

const rowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 16,
  flexWrap: 'wrap',
  padding: 14,
  border: '1px solid #E2E8F0',
  borderRadius: 8,
  background: '#FFF'
};

const emptyStyle: React.CSSProperties = {
  padding: 40,
  textAlign: 'center',
  color: '#64748B'
};

const placeholder: React.CSSProperties = {
  padding: 20,
  textAlign: 'center',
  border: '1px dashed #CBD5E1',
  borderRadius: 8,
  color: '#64748B',
  fontSize: 14
};

const inviteFormStyle: React.CSSProperties = {
  background: '#F8FAFC',
  padding: 20,
  borderRadius: 8,
  border: '1px solid #E2E8F0',
  marginTop: 20
};

const eyebrow: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  color: '#64748B'
};

const tag: React.CSSProperties = {
  marginLeft: 8,
  fontSize: 11,
  fontWeight: 700,
  padding: '2px 7px',
  borderRadius: 999,
  background: '#F1F5F9',
  color: '#475569'
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  color: '#475569',
  marginBottom: 6
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  borderRadius: 6,
  border: '1px solid #CBD5E1',
  fontSize: 14,
  color: '#0F172A',
  background: '#FFF',
  boxSizing: 'border-box'
};

const helpTextStyle: React.CSSProperties = {
  fontSize: 12,
  color: '#94A3B8',
  marginTop: 4
};

const secondaryButton: React.CSSProperties = {
  padding: '10px 18px',
  borderRadius: 8,
  border: '1px solid #CBD5E1',
  background: '#fff',
  cursor: 'pointer',
  fontWeight: 600
};

function primaryButton(busy: boolean, background = '#2563EB'): React.CSSProperties {
  return {
    background,
    color: '#FFF',
    border: 'none',
    padding: '11px 22px',
    borderRadius: 8,
    fontSize: 14,
    fontWeight: 600,
    cursor: busy ? 'not-allowed' : 'pointer',
    opacity: busy ? 0.7 : 1
  };
}

function linkButton(color: string): React.CSSProperties {
  return {
    background: 'none',
    border: 'none',
    padding: 0,
    color,
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer'
  };
}
