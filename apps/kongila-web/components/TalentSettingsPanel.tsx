import React, { useEffect, useState } from 'react';
import { TalentProfile, TalentSettings } from '@kongila/shared-types';
import { TIMEZONE_OPTIONS } from '@kongila/utils';
import { apiFetch } from '../lib/apiFetch';
import SettingsSecurityPanel from './SettingsSecurityPanel';

type Tab = 'account' | 'security' | 'notifications' | 'preferences' | 'availability' | 'privacy';
type NotificationCategory = 'VettingUpdates' | 'InterviewAlerts' | 'PaymentAlerts' | 'Messages' | 'Marketing';
const NOTIFICATION_CATEGORIES: Array<{ key: NotificationCategory; label: string; description: string }> = [
  { key: 'VettingUpdates', label: 'Vetting progress', description: 'Reviews, assessment progress, and profile checks.' },
  { key: 'InterviewAlerts', label: 'Interviews', description: 'Invitations, scheduling changes, and interview outcomes.' },
  { key: 'PaymentAlerts', label: 'Payments and earnings', description: 'Payment status and earnings updates.' },
  { key: 'Messages', label: 'Messages', description: 'New messages from clients and the Kongila team.' },
  { key: 'Marketing', label: 'Platform announcements', description: 'Product news and occasional platform updates.' }
];
const DEFAULT_SETTINGS: TalentSettings & Record<string, any> = { notifications: {
  email: { VettingUpdates: true, InterviewAlerts: true, PaymentAlerts: true, Messages: true, Marketing: false },
  whatsapp: { VettingUpdates: true, InterviewAlerts: true, PaymentAlerts: true, Messages: true, Marketing: false }
} };

export default function TalentSettingsPanel({ profile, onOpenProfile, onSettingsSaved }: { profile: TalentProfile; onOpenProfile?: () => void; onSettingsSaved?: (settings: Record<string, any>) => void }) {
  const [tab, setTab] = useState<Tab>('account');
  const [settings, setSettings] = useState<TalentSettings & Record<string, any>>(() => mergeSettings(profile?.settings));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteSent, setDeleteSent] = useState(false);
  const profileAvailabilityHours = (profile as any)?.availabilityHours;
  const tabs: Array<{ key: Tab; label: string; icon: string }> = [
    { key: 'account', label: 'Profile & account', icon: '◫' }, { key: 'security', label: 'Security', icon: '⌑' },
    { key: 'notifications', label: 'Notifications', icon: '◉' }, { key: 'preferences', label: 'Preferences', icon: '◷' },
    { key: 'availability', label: 'Availability', icon: '▦' }, { key: 'privacy', label: 'Privacy & data', icon: '◇' }
  ];
  useEffect(() => setSettings(mergeSettings(profile?.settings)), [profile?.settings]);

  const persistSettings = async (next: TalentSettings & Record<string, any>, success = 'Your preferences were saved.') => {
    if (saving) return;
    const previous = settings;
    setSettings(next); setSaving(true); setFeedback(null);
    try {
      const response = await apiFetch('/api/profile/talent', { method: 'PATCH', body: JSON.stringify({ action: 'settings', settings: next }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Your preferences could not be saved.');
      onSettingsSaved?.(next);
      setFeedback({ tone: 'success', text: success });
    } catch {
      setSettings(previous);
      setFeedback({ tone: 'error', text: 'Your preferences could not be saved. Your previous choices are still in place.' });
    } finally { setSaving(false); }
  };

  const saveTimezone = (timezone: string) => void persistSettings({ ...settings, preferences: { ...(settings.preferences || {}), timezone } }, 'Your timezone preference was saved.');
  const submitDeletion = async (event: React.FormEvent) => {
    event.preventDefault(); if (deleteBusy || !deleteReason.trim()) return;
    setDeleteBusy(true); setFeedback(null);
    try {
      const response = await apiFetch('/api/support', { method: 'POST', body: JSON.stringify({ category: 'Account Access', subject: 'Account deletion request', description: deleteReason.trim() }) });
      if (!response.ok) throw new Error('The request could not be submitted. Please try again or contact support.');
      setDeleteSent(true); setDeleteReason(''); setFeedback({ tone: 'success', text: 'Your account request was submitted to support.' });
    } catch (error: any) { setFeedback({ tone: 'error', text: error?.message || 'Your request could not be submitted.' }); }
    finally { setDeleteBusy(false); }
  };

  return <main className="account-settings-page">
    <header className="account-settings-header"><div><div className="settings-eyebrow">TALENT PORTAL <span>/</span> ACCOUNT</div><h1>Settings</h1><p>Manage account security, communication preferences, and the details that shape your experience.</p></div></header>
    {feedback && <div className={`settings-global-feedback is-${feedback.tone}`} role={feedback.tone === 'error' ? 'alert' : 'status'}>{feedback.text}<button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss">×</button></div>}
    <div className="settings-layout"><nav className="settings-navigation" aria-label="Settings categories">{tabs.map(item => <button type="button" key={item.key} className={tab === item.key ? 'is-active' : ''} aria-current={tab === item.key ? 'page' : undefined} onClick={() => setTab(item.key)}><span aria-hidden="true">{item.icon}</span>{item.label}</button>)}</nav>
      <div className="settings-content">
        {tab === 'account' && <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">ACCOUNT IDENTITY</span><h2>Profile and account</h2><p>Your professional profile has its own workspace so skills, experience, and vetting details stay together.</p></div></header><div className="settings-account-summary"><div className="settings-profile-avatar">{profile?.avatar ? <img src={profile.avatar} alt=""/> : (profile?.name || 'T').split(/\s+/).map(x => x[0]).slice(0,2).join('').toUpperCase()}</div><div><strong>{profile?.name || 'Talent account'}</strong><span>{profile?.title || 'Professional profile'}</span><small>{profile?.email || 'Email unavailable'}</small></div></div><div className="settings-info-panel"><span aria-hidden="true">↗</span><div><strong>Professional information</strong><p>Update your photo, contact details, headline, location, and profile information in My Profile.</p></div></div><button type="button" className="settings-primary-button" onClick={onOpenProfile} disabled={!onOpenProfile}>Open My Profile</button></section>}
        {tab === 'security' && <SettingsSecurityPanel email={profile?.email || ''} />}
        {tab === 'notifications' && <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">COMMUNICATION</span><h2>Notification preferences</h2><p>Choose where you want to receive important account and work updates.</p></div></header><div className="settings-preference-list"><div className="settings-preference-row is-heading"><span>Topic</span><span>Email</span><span>WhatsApp</span></div>{NOTIFICATION_CATEGORIES.map(category => <div className="settings-preference-row" key={category.key}><div><strong>{category.label}</strong><small>{category.description}</small></div>{(['email','whatsapp'] as const).map(channel => <label className="settings-toggle" key={channel} aria-label={`${category.label} by ${channel}`}><input type="checkbox" checked={Boolean(settings.notifications[channel][category.key])} disabled={saving || (['VettingUpdates','InterviewAlerts','PaymentAlerts'].includes(category.key) && Boolean(settings.notifications[channel][category.key]) && !settings.notifications[channel === 'email' ? 'whatsapp' : 'email'][category.key])} onChange={e => void persistSettings({ ...settings, notifications: { ...settings.notifications, [channel]: { ...settings.notifications[channel], [category.key]: e.target.checked } } })} /><span /></label>)}</div>)}</div><p className="settings-field-help">At least one delivery channel stays enabled for vetting, interview, and payment updates.</p></section>}
        {tab === 'preferences' && <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">REGIONAL PREFERENCES</span><h2>Timezone</h2><p>Interview dates and times use your saved timezone when the interview record supports viewer-local formatting.</p></div></header><label className="settings-single-field">Your timezone<select disabled={saving} value={settings.preferences?.timezone || profile?.timezone || 'Africa/Lagos'} onChange={e => saveTimezone(e.target.value)}>{TIMEZONE_OPTIONS.map(zone => <option key={zone.value} value={zone.value}>{zone.label}</option>)}</select></label><p className="settings-field-help">Language and date format controls are not available yet.</p></section>}
        {tab === 'availability' && <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">WORK PREFERENCES</span><h2>Availability</h2><p>Your working availability is part of your professional profile and is used by the Kongila team during matching.</p></div></header><div className="settings-info-panel"><span aria-hidden="true">▦</span><div><strong>Current availability</strong><p>{profileAvailabilityHours != null ? `${profileAvailabilityHours} hours per week` : profile?.availability != null ? `${profile.availability}% availability recorded in your profile` : 'Not provided'}. Timezone: {settings.preferences?.timezone || profile?.timezone || 'Not set'}.</p></div></div><button type="button" className="settings-primary-button" onClick={onOpenProfile} disabled={!onOpenProfile}>Manage in My Profile</button></section>}
        {tab === 'privacy' && <section className="settings-surface settings-danger-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">PRIVACY & DATA</span><h2>Account and data requests</h2><p>Request an account review from support. This creates a support case; it does not delete your account automatically.</p></div></header>{deleteSent ? <div className="settings-info-panel"><div><strong>Request submitted</strong><p>Support will follow up about the next steps.</p></div></div> : <form className="settings-closure-form" onSubmit={submitDeletion}><label>Describe your request<textarea required minLength={8} maxLength={1000} value={deleteReason} onChange={e => setDeleteReason(e.target.value)} placeholder="Tell the support team what you would like help with." /></label><button className="settings-danger-button" disabled={deleteBusy}>{deleteBusy ? 'Submitting…' : 'Send account request'}</button></form>}</section>}
      </div>
    </div>
  </main>;
}

function mergeSettings(saved?: TalentSettings): TalentSettings & Record<string, any> {
  return { ...DEFAULT_SETTINGS, ...(saved || {}), notifications: {
    email: { ...DEFAULT_SETTINGS.notifications.email, ...(saved?.notifications?.email || {}) },
    whatsapp: { ...DEFAULT_SETTINGS.notifications.whatsapp, ...(saved?.notifications?.whatsapp || {}) }
  } };
}
