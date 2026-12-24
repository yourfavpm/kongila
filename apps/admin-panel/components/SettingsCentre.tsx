import React, { useMemo, useState } from 'react';
import { apiFetch } from '../lib/apiFetch';

type Setting = {
  key: string;
  value: unknown;
  description?: string | null;
  category: string;
  updatedAt?: string | null;
  updatedBy?: string | null;
};

const SECTIONS = [
  { key: 'overview', label: 'Overview', description: 'A live summary of the configuration currently stored by Kongila.' },
  { key: 'general', label: 'General', description: 'Platform wide operational defaults and support targets.', available: true },
  { key: 'users-accounts', label: 'Users & accounts', description: 'Registration, account lifecycle, authentication and user activity.', tab: 'users' },
  { key: 'roles-permissions', label: 'Roles & permissions', description: 'Administrative roles and their server-enforced permissions.', tab: 'users' },
  { key: 'talent', label: 'Talent configuration', description: 'Vetting thresholds and talent pipeline operations.', tab: 'vetting' },
  { key: 'clients-hiring', label: 'Client & hiring', description: 'Client onboarding, hiring requests and recruitment operations.', tab: 'hiring-requests' },
  { key: 'matching-engine', label: 'Matching engine', description: 'Candidate matching and shortlist operations.', tab: 'matching' },
  { key: 'interviews', label: 'Interviews', description: 'Interview booking limits, timing and default duration.', available: true, tab: 'interviews' },
  { key: 'offers-contracts', label: 'Offers & contracts', description: 'Offer review and contract document operations.', tab: 'offers' },
  { key: 'finance', label: 'Finance & payroll', description: 'Financial defaults and payout operations.', available: true, tab: 'finance' },
  { key: 'compliance', label: 'Compliance', description: 'Document review and verification operations.', tab: 'compliance' },
  { key: 'communications', label: 'Communications', description: 'Notification and message operations.', tab: 'notifications' },
  { key: 'integrations', label: 'Integrations', description: 'Email, Jitsi and other external service configuration.' },
  { key: 'security', label: 'Security', description: 'Authentication policy, sessions and security events.', tab: 'audit' },
  { key: 'system-health', label: 'System health', description: 'Service, job and integration health signals.' },
  { key: 'feature-management', label: 'Feature management', description: 'Registration availability enforced by the signup APIs.', available: true },
  { key: 'data-management', label: 'Data management', description: 'Retention, export and deletion workflows.' },
  { key: 'audit-governance', label: 'Audit & governance', description: 'Administrative activity history and review.', tab: 'audit' }
] as const;

const SETTING_LABELS: Record<string, string> = {
  platform_fee_rate: 'Platform fee rate',
  default_currency: 'Default contract currency',
  payout_day_of_month: 'Monthly payout day',
  vetting_grade_thresholds: 'Vetting grade thresholds',
  grade_b_deployable: 'Allow Grade B deployment',
  max_interviews_per_candidate: 'Interview booking limit',
  interview_late_change_hours: 'Late rescheduling window',
  interview_default_duration_minutes: 'Default interview duration',
  reminder_hours_before: 'Interview reminder schedule',
  support_sla_hours: 'Support response targets',
  feature_flags: 'Public registration availability',
  contracting_entity_name: 'Contracting entity name',
  contracting_entity_address: 'Contracting entity address',
  governing_law: 'Contract governing law',
  placement_guarantee_period: 'Placement guarantee period',
  placement_guarantee_months: 'Placement guarantee duration'
};

function settingLabel(key: string): string {
  return SETTING_LABELS[key] || key.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function displayValue(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2) ?? '';
}

function parseRecord(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function differs(raw: string, value: unknown): boolean {
  try { return JSON.stringify(JSON.parse(raw)) !== JSON.stringify(value); }
  catch { return raw !== displayValue(value); }
}

function updatedLabel(setting: Setting): string {
  if (!setting.updatedAt || !setting.updatedBy) return 'Using seeded configuration';
  const date = new Date(setting.updatedAt);
  return `Updated ${date.toLocaleString()} by ${setting.updatedBy}`;
}

export default function SettingsCentre({
  settings,
  loading,
  loadError,
  canManage,
  onSave,
  onNavigate
}: {
  settings: Setting[];
  loading: boolean;
  loadError?: string;
  canManage: boolean;
  onSave: (key: string, raw: string, expectedValue: unknown, reason?: string) => Promise<void>;
  onNavigate: (tab: string) => void;
}) {
  const [section, setSection] = useState<string>('overview');
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [integrationStatus, setIntegrationStatus] = useState<any>(null);
  const [integrationLoading, setIntegrationLoading] = useState(false);
  const [integrationError, setIntegrationError] = useState('');
  const pendingCount = Object.keys(drafts).filter(key => {
    const item = settings.find(setting => setting.key === key);
    return item && differs(drafts[key], item.value);
  }).length;
  const filtered = useMemo(() => settings.filter(item => item.category === section &&
    `${item.key} ${item.description || ''}`.toLowerCase().includes(search.toLowerCase())), [settings, section, search]);
  const sectionInfo = SECTIONS.find(item => item.key === section);
  const sectionDestination = sectionInfo && 'tab' in sectionInfo ? sectionInfo.tab : undefined;

  React.useEffect(() => {
    if (section !== 'integrations' || integrationStatus) return;
    let current = true;
    setIntegrationLoading(true);
    apiFetch('/api/settings/integrations')
      .then(async response => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || 'Could not inspect integration configuration.');
        if (current) setIntegrationStatus(payload);
      })
      .catch((err: any) => { if (current) setIntegrationError(err?.message || 'Could not inspect integration configuration.'); })
      .finally(() => { if (current) setIntegrationLoading(false); });
    return () => { current = false; };
  }, [section, integrationStatus]);

  const save = async (item: Setting) => {
    const raw = drafts[item.key] ?? displayValue(item.value);
    const highImpact = ['platform_fee_rate', 'default_currency', 'placement_guarantee_months', 'vetting_grade_thresholds', 'grade_b_deployable', 'max_interviews_per_candidate', 'payout_day_of_month', 'reminder_hours_before', 'support_sla_hours', 'feature_flags'].includes(item.key);
    let reason: string | undefined;
    if (highImpact) {
      if (!window.confirm(`This change affects future ${SETTING_LABELS[item.key]?.toLowerCase() || 'platform'} decisions. Continue to review and save it?`)) return;
      reason = window.prompt('Record the reason for this high impact change:') || '';
      if (!reason.trim()) {
        setError('A reason is required for this high impact change.');
        return;
      }
    }
    setSaving(item.key);
    setError(null);
    setNotice(null);
    try {
      await onSave(item.key, raw, item.value, reason);
      setDrafts(current => { const next = { ...current }; delete next[item.key]; return next; });
      setNotice(`${item.key} saved.`);
    } catch (err: any) {
      setError(err?.message || `Could not save ${item.key}.`);
    } finally {
      setSaving(null);
    }
  };

  const card: React.CSSProperties = { border: '1px solid #e3e8ef', background: '#fff', borderRadius: 8, padding: 18 };
  const button: React.CSSProperties = { border: '1px solid #cbd5e1', background: '#fff', borderRadius: 6, padding: '8px 12px', color: '#172b4d', cursor: 'pointer', fontWeight: 650 };

  return <div style={{ color: '#182536' }}>
    <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, marginBottom: 22 }}>
      <div>
        <div style={{ color: '#42617f', fontSize: 12, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase' }}>Platform administration</div>
        <h1 style={{ margin: '7px 0 5px', fontSize: 26 }}>Settings Centre</h1>
        <p style={{ margin: 0, color: '#66758a', maxWidth: 680 }}>Manage the operational rules currently connected to Kongila services. Each change is validated and recorded in the administrative audit log.</p>
      </div>
      {pendingCount > 0 && <span style={{ background: '#fff3d6', color: '#805600', borderRadius: 6, padding: '8px 10px', fontSize: 12, fontWeight: 700 }}>{pendingCount} unsaved change{pendingCount === 1 ? '' : 's'}</span>}
    </header>

    {error && <div role="alert" style={{ marginBottom: 14, padding: 12, border: '1px solid #e6a6a6', background: '#fff5f5', color: '#8b2525', borderRadius: 6 }}>{error}</div>}
    {loadError && <div role="alert" style={{ marginBottom: 14, padding: 12, border: '1px solid #e6a6a6', background: '#fff5f5', color: '#8b2525', borderRadius: 6 }}>{loadError}</div>}
    {notice && <div role="status" style={{ marginBottom: 14, padding: 12, border: '1px solid #a6d3b2', background: '#f1faf3', color: '#245c35', borderRadius: 6 }}>{notice}</div>}

    <div style={{ display: 'grid', gridTemplateColumns: '220px minmax(0, 1fr)', gap: 22, alignItems: 'start' }}>
      <nav aria-label="Settings categories" style={{ ...card, padding: 8 }}>
        {SECTIONS.map(item => <button key={item.key} type="button" onClick={() => { setSection(item.key); setSearch(''); setError(null); setNotice(null); }} aria-current={section === item.key ? 'page' : undefined} style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, borderRadius: 5, padding: '11px 12px', marginBottom: 2, cursor: 'pointer', color: section === item.key ? '#123b68' : '#536477', background: section === item.key ? '#eaf2fb' : 'transparent', fontWeight: section === item.key ? 750 : 600 }}>{item.label}{item.key !== 'overview' && <span style={{ display: 'block', fontSize: 11, fontWeight: 500, color: '#788697', marginTop: 3 }}>{settings.filter(setting => setting.category === item.key).length} settings</span>}</button>)}
      </nav>

      <main style={{ minWidth: 0 }}>
        {section === 'overview' ? <>
          <div style={{ marginBottom: 16 }}><h2 style={{ margin: '0 0 5px', fontSize: 19 }}>Configuration overview</h2><p style={{ margin: 0, color: '#66758a' }}>A summary of settings backed by the current platform configuration service.</p></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: 10, marginBottom: 16 }}>
            <div style={card}><div style={{ color: '#66758a', fontSize: 12 }}>Configured values</div><strong style={{ display: 'block', fontSize: 25, marginTop: 6 }}>{settings.length}</strong></div>
            <div style={card}><div style={{ color: '#66758a', fontSize: 12 }}>Settings areas</div><strong style={{ display: 'block', fontSize: 25, marginTop: 6 }}>{SECTIONS.length - 1}</strong></div>
            <div style={card}><div style={{ color: '#66758a', fontSize: 12 }}>Unsaved changes</div><strong style={{ display: 'block', fontSize: 25, marginTop: 6 }}>{pendingCount}</strong></div>
          </div>
          <div style={{ ...card, marginBottom: 16 }}><h3 style={{ margin: '0 0 12px', fontSize: 15 }}>Settings areas</h3><div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>{SECTIONS.slice(1).map(item => <button key={item.key} type="button" onClick={() => setSection(item.key)} style={{ ...button, textAlign: 'left' }}><span style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>{item.label}<b>{settings.filter(setting => setting.category === item.key).length || ('tab' in item && item.tab ? '↗' : '—')}</b></span></button>)}</div></div>
          <div style={{ ...card, borderLeft: '3px solid #d39a2c' }}><h3 style={{ margin: '0 0 6px', fontSize: 15 }}>Infrastructure and product dependencies</h3><p style={{ margin: 0, color: '#66758a', lineHeight: 1.55 }}>Advanced registration approvals, password and session policy, payment provider operations, Jitsi participation events, non-registration feature rollout, data retention schedules and system health telemetry are not exposed by the current backend. No connected state is inferred for these.</p></div>
          {settings.length > 0 && <div style={{ ...card, marginTop: 16 }}><h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Recently changed configuration</h3>{settings.filter(item => item.updatedAt && item.updatedBy).sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()).slice(0, 5).map(item => <div key={item.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderTop: '1px solid #edf0f4', padding: '10px 0', fontSize: 12 }}><b>{settingLabel(item.key)}</b><span style={{ color: '#66758a', textAlign: 'right' }}>{updatedLabel(item)}</span></div>)}{settings.every(item => !item.updatedBy) && <p style={{ color: '#66758a', margin: 0 }}>No administrator changes have been recorded yet.</p>}</div>}
        </> : section === 'integrations' ? <>
          <div style={{ marginBottom: 14 }}><h2 style={{ margin: '0 0 5px', fontSize: 19 }}>Integrations</h2><p style={{ margin: 0, color: '#66758a' }}>Configuration presence is reported from server environment checks. No connection test is run and no credentials are returned.</p></div>
          {integrationLoading && <div style={card}>Checking configured integration details…</div>}
          {integrationError && <div role="alert" style={{ ...card, color: '#8b2525' }}>{integrationError}</div>}
          {integrationStatus && <div style={{ display: 'grid', gap: 10 }}>
            <div style={card}><div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><h3 style={{ margin: 0, fontSize: 15 }}>Email delivery</h3><b style={{ color: integrationStatus.email?.configured ? '#267044' : '#9a5b00' }}>{integrationStatus.email?.configured ? 'Configuration present' : 'Not configured'}</b></div><p style={{ color: '#66758a', margin: '9px 0 0' }}>Sender: {integrationStatus.email?.sender || 'Not set'} · Provider connectivity: not tested.</p></div>
            <div style={card}><div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><h3 style={{ margin: 0, fontSize: 15 }}>Interview video rooms</h3><b style={{ color: integrationStatus.video?.configured ? '#267044' : '#9a5b00' }}>{integrationStatus.video?.configured ? 'Room link generation configured' : 'Room link generation unavailable'}</b></div><p style={{ color: '#66758a', margin: '9px 0 0' }}>Provider: {integrationStatus.video?.provider} · Host: {integrationStatus.video?.host || 'Unavailable'}</p><p style={{ color: '#66758a', margin: '5px 0 0' }}>Participation and room-end events are not integrated. A generated room link does not confirm an interview took place.</p></div>
          </div>}
        </> : settings.some(item => item.category === section) ? <>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, alignItems: 'flex-end', marginBottom: 15 }}><div><h2 style={{ margin: '0 0 5px', fontSize: 19 }}>{sectionInfo?.label}</h2><p style={{ margin: 0, color: '#66758a' }}>{sectionInfo?.description}</p></div><label style={{ fontSize: 12, color: '#66758a' }}>Search settings<input value={search} onChange={event => setSearch(event.target.value)} placeholder="Name or description" style={{ display: 'block', marginTop: 5, width: 220, border: '1px solid #cbd5e1', borderRadius: 5, padding: '8px 10px' }} /></label></div>
          {loading ? <div style={card}>Loading configuration…</div> : filtered.length === 0 ? <div style={card}>No settings match this category and search.</div> : filtered.map(item => {
            const original = displayValue(item.value);
            const draft = drafts[item.key] ?? original;
            const dirty = differs(draft, item.value);
            return <section key={item.key} style={{ ...card, marginBottom: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 18, alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0, flex: 1 }}><h3 style={{ fontSize: 14, margin: '0 0 5px' }}>{settingLabel(item.key)}</h3><p style={{ margin: 0, color: '#66758a', fontSize: 13, lineHeight: 1.5 }}>{item.description || 'No description is available.'}</p><div style={{ color: '#8591a0', fontSize: 11, marginTop: 8 }}>{updatedLabel(item)} · applies through connected business workflows</div></div>
                <div style={{ width: 'min(42%, 350px)', minWidth: 200 }}>
                  {item.key === 'feature_flags' ? <div style={{ display: 'grid', gap: 8, border: '1px solid #e3e8ef', padding: 10, borderRadius: 5 }}>{Object.entries(parseRecord(draft)).map(([flag, enabled]) => <label key={flag} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}><input type="checkbox" checked={enabled === true} disabled={!canManage} onChange={event => setDrafts(current => ({ ...current, [item.key]: JSON.stringify({ ...parseRecord(current[item.key] ?? original), [flag]: event.target.checked }) }))} />{flag === 'talent_registration' ? 'Allow new talent registrations' : flag === 'client_registration' ? 'Allow new client registrations' : flag}</label>)}</div> : typeof item.value === 'boolean' ? <select aria-label={item.key} value={draft} disabled={!canManage} onChange={event => setDrafts(current => ({ ...current, [item.key]: event.target.value }))} style={{ width: '100%', padding: '9px 10px', border: '1px solid #cbd5e1', borderRadius: 5, background: '#fff' }}><option value="true">Enabled</option><option value="false">Disabled</option></select> : <textarea aria-label={item.key} value={draft} disabled={!canManage} onChange={event => setDrafts(current => ({ ...current, [item.key]: event.target.value }))} rows={typeof item.value === 'object' ? 3 : 1} spellCheck={false} style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', padding: '9px 10px', border: '1px solid #cbd5e1', borderRadius: 5, fontFamily: typeof item.value === 'object' ? 'ui-monospace, monospace' : 'inherit' }} />}
                  {dirty && canManage && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 7, marginTop: 8 }}><button type="button" style={button} onClick={() => setDrafts(current => { const next = { ...current }; delete next[item.key]; return next; })}>Discard</button><button type="button" disabled={saving === item.key} onClick={() => save(item)} style={{ ...button, color: '#fff', background: '#174f86', borderColor: '#174f86', opacity: saving === item.key ? .65 : 1 }}>{saving === item.key ? 'Saving…' : 'Save setting'}</button></div>}
                </div>
              </div>
            </section>;
          })}
          {!canManage && settings.some(item => item.category === section) && <p style={{ color: '#66758a', fontSize: 12 }}>Read only. A Super Admin with settings management permission can change these values.</p>}
        </> : <>
          <div style={{ marginBottom: 14 }}><h2 style={{ margin: '0 0 5px', fontSize: 19 }}>{sectionInfo?.label}</h2><p style={{ margin: 0, color: '#66758a' }}>{sectionInfo?.description}</p></div>
          {sectionInfo && sectionDestination ? <div style={card}><p style={{ margin: '0 0 12px', color: '#536477', lineHeight: 1.55 }}>This area is managed in Kongila’s existing {sectionInfo.label.toLowerCase()} workspace. Open it to review the current records and actions.</p><button type="button" style={{ ...button, background: '#174f86', borderColor: '#174f86', color: '#fff' }} onClick={() => onNavigate(sectionDestination)}>Open {sectionInfo.label} workspace ↗</button></div> : <div style={{ ...card, borderLeft: '3px solid #d39a2c' }}><strong style={{ fontSize: 13 }}>No live configuration controls are available for this area.</strong><p style={{ margin: '7px 0 0', color: '#66758a', lineHeight: 1.55 }}>The application does not currently expose a backend setting or operational status source for this area. It is not possible to change or report its state from this screen.</p></div>}
        </>}
      </main>
    </div>
    <style jsx>{`@media (max-width: 760px) { div[style*="220px minmax"] { grid-template-columns: 1fr !important; } nav[aria-label="Settings categories"] { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); } }`}</style>
  </div>;
}
