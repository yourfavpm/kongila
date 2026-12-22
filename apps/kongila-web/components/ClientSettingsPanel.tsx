import React, { useEffect, useMemo, useState } from 'react';
import { ClientSettings, Contract } from '@kongila/shared-types';
import { TIMEZONE_OPTIONS } from '@kongila/utils';
import SettingsSecurityPanel from './SettingsSecurityPanel';
import { apiFetch } from '../lib/apiFetch';

type SettingsTab = 'account' | 'security' | 'notifications' | 'preferences' | 'billing' | 'privacy';
interface ClientSettingsPanelProps {
  currentUser: any;
  clientProfile: any;
  organization?: any;
  contracts: Contract[];
  onSaveSettings: (settings: ClientSettings & Record<string, any>) => Promise<void>;
  onSaveProfile?: (changes: { profile?: Record<string, any>; organization?: Record<string, any> }) => Promise<void>;
  onOpenBilling?: () => void;
}

const DEFAULT_SETTINGS: ClientSettings = {
  notifications: {
    email: { Requests: true, Matches: true, Interviews: true, Contracts: true, Billing: true, Messages: true, Marketing: false },
    whatsapp: { Requests: false, Matches: true, Interviews: true, Contracts: false, Billing: true, Messages: true, Marketing: false }
  },
  paymentMethods: []
};
const CLIENT_CATEGORIES: Array<{ key: keyof ClientSettings['notifications']['email']; label: string }> = [
  { key: 'Requests', label: 'Hiring requests' }, { key: 'Matches', label: 'Talent matches' }, { key: 'Interviews', label: 'Interviews' },
  { key: 'Contracts', label: 'Contracts and agreements' }, { key: 'Billing', label: 'Billing and invoices' }, { key: 'Messages', label: 'Messages' }, { key: 'Marketing', label: 'Product announcements' }
];

export default function ClientSettingsPanel({ currentUser, clientProfile, organization, onSaveSettings, onSaveProfile, onOpenBilling }: ClientSettingsPanelProps) {
  const [tab, setTab] = useState<SettingsTab>('account');
  const [settings, setSettings] = useState<ClientSettings & Record<string, any>>(() => mergeClientSettings(clientProfile?.settings));
  const [profileDraft, setProfileDraft] = useState({ position: clientProfile?.position || '', phone: clientProfile?.phone || '' });
  const [companyDraft, setCompanyDraft] = useState({ name: organization?.name || '', industry: organization?.industry || '', website: organization?.website || '', country: organization?.country || '', company_size: organization?.companySize || organization?.company_size || '' });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteSent, setDeleteSent] = useState(false);
  const canManageCompany = !['View Only', 'Billing Only'].includes(clientProfile?.permissionLevel || clientProfile?.permission_level || 'Full Access');
  const hasProfileChanges = profileDraft.position !== (clientProfile?.position || '') || profileDraft.phone !== (clientProfile?.phone || '');
  const hasCompanyChanges = companyDraft.name !== (organization?.name || '') || companyDraft.industry !== (organization?.industry || '') || companyDraft.website !== (organization?.website || '') || companyDraft.country !== (organization?.country || '') || String(companyDraft.company_size) !== String(organization?.companySize || organization?.company_size || '');
  const tabs = useMemo(() => [
    { key: 'account' as const, label: 'Account & company', icon: '◫' }, { key: 'security' as const, label: 'Security', icon: '⌑' },
    { key: 'notifications' as const, label: 'Notifications', icon: '◉' }, { key: 'preferences' as const, label: 'Preferences', icon: '◷' },
    { key: 'billing' as const, label: 'Billing', icon: '▤' }, { key: 'privacy' as const, label: 'Privacy & data', icon: '◇' }
  ], []);

  useEffect(() => {
    setSettings(mergeClientSettings(clientProfile?.settings));
    setProfileDraft({ position: clientProfile?.position || '', phone: clientProfile?.phone || '' });
    setCompanyDraft({ name: organization?.name || '', industry: organization?.industry || '', website: organization?.website || '', country: organization?.country || '', company_size: organization?.companySize || organization?.company_size || '' });
  }, [clientProfile, organization]);

  const saveSettings = async (next: ClientSettings & Record<string, any>) => {
    if (saving) return;
    setSaving(true); setFeedback(null);
    try { await onSaveSettings(next); setSettings(next); setFeedback({ tone: 'success', text: 'Your preferences were saved.' }); }
    catch { setFeedback({ tone: 'error', text: 'Your preferences could not be saved. Your previous settings are still in place.' }); }
    finally { setSaving(false); }
  };

  const saveAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onSaveProfile || saving) return;
    setSaving(true); setFeedback(null);
    try {
      const changes: { profile?: Record<string, any>; organization?: Record<string, any> } = {};
      if (hasProfileChanges) changes.profile = profileDraft;
      if (hasCompanyChanges) {
        if (!canManageCompany) throw new Error('Your account does not have permission to update company details.');
        changes.organization = companyDraft;
      }
      await onSaveProfile(changes);
      setFeedback({ tone: 'success', text: 'Your account information was saved.' });
    } catch (error: any) { setFeedback({ tone: 'error', text: error?.message || 'Your information could not be saved. Please retry.' }); }
    finally { setSaving(false); }
  };

  const saveTimezone = (timezone: string) => void saveSettings({ ...settings, preferences: { ...(settings.preferences || {}), timezone } });
  const submitClosureRequest = async (event: React.FormEvent) => {
    event.preventDefault(); if (!deleteReason.trim() || deleteBusy) return;
    setDeleteBusy(true); setFeedback(null);
    try {
      const response = await apiFetch('/api/support', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: 'Account Access', subject: 'Account closure request', description: deleteReason.trim() }) });
      if (!response.ok) throw new Error('The request could not be submitted. Please try again or contact support.');
      setDeleteSent(true); setDeleteReason(''); setFeedback({ tone: 'success', text: 'Your account closure request was sent to support for review.' });
    } catch (error: any) { setFeedback({ tone: 'error', text: error?.message || 'The request could not be submitted.' }); }
    finally { setDeleteBusy(false); }
  };

  return <main className="account-settings-page">
    <header className="account-settings-header"><div><div className="settings-eyebrow">CLIENT PORTAL <span>/</span> ACCOUNT</div><h1>Settings</h1><p>Manage your company account, security, and how Kongila keeps you informed.</p></div></header>
    {feedback && <div className={`settings-global-feedback is-${feedback.tone}`} role={feedback.tone === 'error' ? 'alert' : 'status'}>{feedback.text}<button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss">×</button></div>}
    <div className="settings-layout"><nav className="settings-navigation" aria-label="Settings categories">{tabs.map(item => <button type="button" key={item.key} className={tab === item.key ? 'is-active' : ''} aria-current={tab === item.key ? 'page' : undefined} onClick={() => setTab(item.key)}><span aria-hidden="true">{item.icon}</span>{item.label}</button>)}</nav>
      <div className="settings-content">
        {tab === 'account' && <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">YOUR ORGANISATION</span><h2>Account and company profile</h2><p>Account identity is read-only here. Update your contact and company details below.</p></div></header>
          <form onSubmit={saveAccount} className="settings-form-grid"><ReadOnlyField label="Account holder" value={currentUser?.name || currentUser?.fullName || '—'} /><ReadOnlyField label="Sign-in email" value={currentUser?.email || '—'} help="Contact support to update your sign-in email after identity verification." />
            <label>Role or position<input value={profileDraft.position} onChange={e => setProfileDraft({ ...profileDraft, position: e.target.value })} maxLength={120} /></label><label>Phone number<input type="tel" value={profileDraft.phone} onChange={e => setProfileDraft({ ...profileDraft, phone: e.target.value })} maxLength={40} /></label>
            <div className="settings-form-divider"><span>Company profile</span>{!canManageCompany && <small>Company details are read-only for this access level.</small>}</div>
            <label>Company name<input disabled={!canManageCompany} required value={companyDraft.name} onChange={e => setCompanyDraft({ ...companyDraft, name: e.target.value })} maxLength={255} /></label><label>Industry<input disabled={!canManageCompany} value={companyDraft.industry} onChange={e => setCompanyDraft({ ...companyDraft, industry: e.target.value })} maxLength={255} /></label><label>Website<input disabled={!canManageCompany} type="url" placeholder="https://example.com" value={companyDraft.website} onChange={e => setCompanyDraft({ ...companyDraft, website: e.target.value })} /></label><label>Country<input disabled={!canManageCompany} value={companyDraft.country} onChange={e => setCompanyDraft({ ...companyDraft, country: e.target.value })} maxLength={100} /></label><label>Company size<input disabled={!canManageCompany} value={companyDraft.company_size} onChange={e => setCompanyDraft({ ...companyDraft, company_size: e.target.value })} maxLength={80} /></label>
            {onSaveProfile && <div className="settings-form-actions settings-form-wide"><button className="settings-secondary-button" type="button" onClick={() => { setProfileDraft({ position: clientProfile?.position || '', phone: clientProfile?.phone || '' }); setCompanyDraft({ name: organization?.name || '', industry: organization?.industry || '', website: organization?.website || '', country: organization?.country || '', company_size: organization?.companySize || organization?.company_size || '' }); }}>Discard changes</button><button className="settings-primary-button" type="submit" disabled={saving || (!hasProfileChanges && !hasCompanyChanges)}>{saving ? 'Saving…' : 'Save account details'}</button></div>}
          </form>
        </section>}
        {tab === 'security' && <SettingsSecurityPanel email={currentUser?.email || ''} />}
        {tab === 'notifications' && <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">STAY IN THE LOOP</span><h2>Notification preferences</h2><p>Choose which updates you receive by email and WhatsApp.</p></div></header><div className="settings-preference-list"><div className="settings-preference-row is-heading"><span>Topic</span><span>Email</span><span>WhatsApp</span></div>{CLIENT_CATEGORIES.map(category => <div className="settings-preference-row" key={category.key}><div><strong>{category.label}</strong><small>Updates about {category.label.toLowerCase()}.</small></div>{(['email','whatsapp'] as const).map(channel => <label className="settings-toggle" key={channel} aria-label={`${category.label} by ${channel}`}><input type="checkbox" checked={Boolean(settings.notifications?.[channel]?.[category.key])} disabled={saving || (category.key === 'Billing' && channel === 'email' && Boolean(settings.notifications?.email?.Billing))} onChange={e => void saveSettings({ ...settings, notifications: { ...settings.notifications, [channel]: { ...settings.notifications[channel], [category.key]: e.target.checked } } })} /><span /></label>)}</div>)}</div><p className="settings-field-help">Billing email alerts remain on so invoices and receipts can reach your account.</p></section>}
        {tab === 'preferences' && <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">REGIONAL PREFERENCES</span><h2>Timezone</h2><p>Interview and date displays use this preference where available. Individual interview records retain their scheduled timezone.</p></div></header><label className="settings-single-field">Your timezone<select disabled={saving} value={settings.preferences?.timezone || currentUser?.timezone || 'Africa/Lagos'} onChange={e => saveTimezone(e.target.value)}>{TIMEZONE_OPTIONS.map(zone => <option key={zone.value} value={zone.value}>{zone.label}</option>)}</select></label></section>}
        {tab === 'billing' && <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">FINANCE</span><h2>Billing preferences</h2><p>Invoices, payment records, and billing contacts are managed in the Billing workspace.</p></div></header><div className="settings-info-panel"><span aria-hidden="true">▤</span><div><strong>Billing workspace</strong><p>Review invoices and payment status in one place. Saved card entry is not available in this portal.</p></div></div><button className="settings-primary-button" type="button" onClick={onOpenBilling} disabled={!onOpenBilling}>Open billing</button></section>}
        {tab === 'privacy' && <section className="settings-surface settings-danger-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">ACCOUNT CONTROL</span><h2>Privacy and account closure</h2><p>Submit a request to the support team. Account closure is reviewed against active engagements.</p></div></header>{deleteSent ? <div className="settings-info-panel"><div><strong>Request submitted</strong><p>Support will contact you about the next steps.</p></div></div> : <form className="settings-closure-form" onSubmit={submitClosureRequest}><label>Reason for your request<textarea required minLength={8} maxLength={1000} value={deleteReason} onChange={e => setDeleteReason(e.target.value)} placeholder="Tell us why you are requesting account closure." /></label><button className="settings-danger-button" disabled={deleteBusy}>{deleteBusy ? 'Submitting…' : 'Send closure request'}</button></form>}</section>}
      </div>
    </div>
  </main>;
}

function ReadOnlyField({ label, value, help }: { label: string; value: string; help?: string }) {
  return <label className="settings-readonly-field">{label}<input value={value} readOnly aria-readonly="true" />{help && <small>{help}</small>}</label>;
}

function mergeClientSettings(saved?: any): ClientSettings & Record<string, any> {
  return { ...DEFAULT_SETTINGS, ...(saved || {}), notifications: {
    email: { ...DEFAULT_SETTINGS.notifications.email, ...(saved?.notifications?.email || {}) },
    whatsapp: { ...DEFAULT_SETTINGS.notifications.whatsapp, ...(saved?.notifications?.whatsapp || {}) }
  }, paymentMethods: Array.isArray(saved?.paymentMethods) ? saved.paymentMethods : [] };
}
