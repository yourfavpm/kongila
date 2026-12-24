import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/apiFetch';
import EngagementWorkspace from './EngagementWorkspace';

const SERVICES: Record<string, string> = { placement: 'Hire Talent', outsourcing: 'Talent Outsourcing', managed_workforce: 'Managed Workforce', project: 'Project Execution' };
const STATUSES = ['active', 'pending_start', 'paused', 'ended'];

export default function EngagementsManager({ currentAdminId, permissions = [], onNavigate = () => {} }: { currentAdminId?: string; permissions?: string[]; onNavigate?: (tab: string) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const [operators, setOperators] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [query, setQuery] = useState('');
  const [service, setService] = useState('all');
  const [status, setStatus] = useState('all');
  const [health, setHealth] = useState('all');
  const [mine, setMine] = useState(false);
  const [clientId, setClientId] = useState('all');
  const [managerId, setManagerId] = useState('all');
  const [supervisorId, setSupervisorId] = useState('all');
  const [talentId, setTalentId] = useState('all');
  const [startFrom, setStartFrom] = useState('');
  const [startTo, setStartTo] = useState('');
  const [upcomingOnly, setUpcomingOnly] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const response = await apiFetch('/api/engagements');
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Active work could not be loaded.');
      setRows(body.engagements || []); setError('');
    } catch (e: any) { setError(e?.message || 'Active work could not be loaded.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); if (permissions.includes('contracts.manage')) apiFetch('/api/engagements/assignees').then(r => r.json()).then(b => setOperators(b.operators || [])).catch(() => {}); }, []);

  const selected = rows.find(row => String(row.id) === selectedId);
  const related = useMemo(() => selected ? rows.filter(row => row.id === selected.id || (selected.engagement_group_id && row.engagement_group_id === selected.engagement_group_id) || (selected.project_id && row.project_id === selected.project_id)) : [], [rows, selected]);
  const visible = useMemo(() => rows.filter(row => {
    const haystack = [row.id, row.contract_id, row.contracts?.reference_number, row.clientName, row.client?.name, row.talent?.full_name, row.contracts?.role_title, row.role, row.engagement_groups?.name, row.projects?.name, SERVICES[row.service_line]].join(' ').toLowerCase();
    const assignedToMe = String(row.account_manager_id || '') === String(currentAdminId || '') || String(row.kongila_supervisor_id || row.supervisor_id || '') === String(currentAdminId || '');
    const started = row.start_date ? new Date(row.start_date).toISOString().slice(0, 10) : '';
    const hasUpcoming = (row.milestones || []).some((m: any) => m.due_date && new Date(m.due_date) >= new Date() && new Date(m.due_date) <= new Date(Date.now() + 7 * 86400000));
    const rowHealth = row.attention?.health || 'healthy';
    return (!query || haystack.includes(query.toLowerCase())) && (service === 'all' || row.service_line === service) && (status === 'all' || row.status === status) && (health === 'all' || (health === 'attention' ? rowHealth !== 'healthy' : rowHealth === health)) && (!mine || assignedToMe)
      && (clientId === 'all' || String(row.contracts?.client_id || '') === clientId)
      && (managerId === 'all' || String(row.account_manager_id || '') === managerId)
      && (supervisorId === 'all' || String(row.kongila_supervisor_id || row.supervisor_id || '') === supervisorId)
      && (talentId === 'all' || String(row.talent_id || '') === talentId)
      && (!startFrom || (started && started >= startFrom)) && (!startTo || (started && started <= startTo)) && (!upcomingOnly || hasUpcoming);
  }), [rows, query, service, status, health, mine, currentAdminId, clientId, managerId, supervisorId, talentId, startFrom, startTo, upcomingOnly]);

  const distinct = (key: string, getId: (row: any) => any, getLabel: (row: any) => any) => {
    const seen = new Map<string, string>();
    rows.forEach(row => { const id = getId(row); const label = getLabel(row); if (id && label) seen.set(String(id), String(label)); });
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  };
  const clients = distinct('client', r => r.contracts?.client_id, r => r.clientName || r.client?.name);
  const managers = distinct('manager', r => r.account_manager_id, r => r.accountManager?.name);
  const supervisors = distinct('supervisor', r => r.kongila_supervisor_id || r.supervisor_id, r => r.supervisor?.name);
  const talents = distinct('talent', r => r.talent_id, r => r.talent?.full_name);

  const mutate = async (url: string, payload: any, success: string) => {
    setBusy(String(payload.assignmentId || payload.milestoneId || payload.projectId || 'record')); setError(''); setNotice('');
    try { const r = await apiFetch(url, { method: 'POST', body: JSON.stringify(payload) }); const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b?.error || 'The update could not be saved.'); setNotice(success); await load(); }
    catch (e: any) { setError(e?.message || 'The update could not be saved.'); }
    finally { setBusy(''); }
  };
  const setSupervisor = async (assignmentId: string, supervisorId: string | null) => {
    setBusy(assignmentId); setError(''); setNotice('');
    try { const r = await apiFetch('/api/engagements/assignments', { method: 'PATCH', body: JSON.stringify({ assignmentId, supervisorId }) }); const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b?.error || 'Supervisor could not be updated.'); setNotice('Supervisor assignment updated.'); await load(); }
    catch (e: any) { setError(e?.message || 'Supervisor could not be updated.'); }
    finally { setBusy(''); }
  };

  if (selected) return <div style={{ display: 'grid', gap: 12 }}>
    {error && <div role="alert" style={{ color: '#B91C1C' }}>{error}</div>}{notice && <div role="status" style={{ color: '#166534' }}>{notice}</div>}
    <EngagementWorkspace row={selected} relatedRows={related} permissions={permissions} operators={operators} onBack={() => setSelectedId('')} onNavigate={onNavigate} onSetSupervisor={setSupervisor} onMilestoneAction={(id, action) => mutate('/api/engagements/milestones', { milestoneId: action === 'complete_project' ? undefined : id, projectId: action === 'complete_project' ? id : undefined, action }, 'Engagement updated.')} busy={busy} />
  </div>;

  const count = (predicate: (row: any) => boolean) => rows.filter(predicate).length;
  return <main style={{ display: 'grid', gap: 18, color: '#14213D', padding: '10px 0' }}>
    <header style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}><div><h1 style={{ margin: 0, fontSize: 26 }}>Active Work</h1><p style={{ margin: '6px 0 0', color: '#64748B', fontSize: 13 }}>Manage active client engagements, workforce delivery, assigned professionals and ongoing operational responsibilities.</p></div><button className="btn-secondary" onClick={() => void load()} disabled={loading}>Refresh</button></header>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10 }}>{[
      ['Active engagements', count(r => r.status === 'active'), () => setStatus(status === 'active' ? 'all' : 'active')],
      ['Active professionals', new Set(rows.filter(r => r.status === 'active' && r.talent?.id).map(r => String(r.talent.id))).size, () => setStatus(status === 'active' ? 'all' : 'active')],
      ['Managed outsourced talent', new Set(rows.filter(r => r.status === 'active' && r.service_line === 'outsourcing' && r.talent?.id).map(r => String(r.talent.id))).size, () => { setService(service === 'outsourcing' ? 'all' : 'outsourcing'); setStatus('active'); }],
      ['Needs attention', count(r => r.attention?.health && r.attention.health !== 'healthy'), () => setHealth(health === 'all' ? 'attention' : 'all')],
      ['Upcoming milestones', count(r => (r.milestones || []).some((m: any) => m.due_date && new Date(m.due_date) >= new Date() && new Date(m.due_date) <= new Date(Date.now()+7*86400000))), () => setUpcomingOnly(!upcomingOnly)],
      ['Unassigned manager', count(r => !r.accountManager?.id), () => { setClientId('all'); setManagerId(''); }]
    ].map(([label, value, action]) => <button type="button" key={String(label)} onClick={action as () => void} className="table-container" style={{ padding: 14, textAlign: 'left', cursor: 'pointer', border: '1px solid #E2E8F0', background: '#fff', color: '#14213D' }}><div style={{ color: '#64748B', fontSize: 12 }}>{String(label)}</div><strong style={{ display: 'block', fontSize: 22, marginTop: 5 }}>{String(value)}</strong></button>)}</div>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}><input aria-label="Search engagements" placeholder="Search client, professional, role…" value={query} onChange={e => setQuery(e.target.value)} style={{ minWidth: 230, padding: 9, border: '1px solid #D8E0EA', borderRadius: 8 }} />
      <select aria-label="Service line" value={service} onChange={e => setService(e.target.value)}><option value="all">All services</option>{Object.entries(SERVICES).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select>
      <select aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}><option value="all">All statuses</option>{STATUSES.map(v => <option key={v} value={v}>{v.replace(/_/g,' ')}</option>)}</select>
      <select aria-label="Health" value={health} onChange={e => setHealth(e.target.value)}><option value="all">All health</option><option value="attention">Needs attention or at risk</option><option value="needs_attention">Needs attention</option><option value="at_risk">At risk</option><option value="healthy">Healthy</option></select>
      <select aria-label="Client" value={clientId} onChange={e => setClientId(e.target.value)}><option value="all">All clients</option>{clients.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
      <select aria-label="Account manager" value={managerId} onChange={e => setManagerId(e.target.value)}><option value="all">All account managers</option><option value="">Unassigned</option>{managers.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
      <select aria-label="Supervisor" value={supervisorId} onChange={e => setSupervisorId(e.target.value)}><option value="all">All supervisors</option>{supervisors.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
      <select aria-label="Talent" value={talentId} onChange={e => setTalentId(e.target.value)}><option value="all">All professionals</option>{talents.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
      <label style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 12 }}>Started after <input type="date" value={startFrom} onChange={e => setStartFrom(e.target.value)} /></label>
      <label style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 12 }}>Started before <input type="date" value={startTo} onChange={e => setStartTo(e.target.value)} /></label>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} />Assigned to me</label>
      <button type="button" className="btn-secondary" onClick={() => { setQuery(''); setService('all'); setStatus('all'); setHealth('all'); setMine(false); setClientId('all'); setManagerId('all'); setSupervisorId('all'); setTalentId('all'); setStartFrom(''); setStartTo(''); setUpcomingOnly(false); }}>Reset filters</button>
    </div>
    {error && <div role="alert" style={{ color: '#B91C1C' }}>{error}</div>}
    {loading ? <p style={{ color: '#64748B' }}>Loading active work…</p> : visible.length === 0 ? <div className="table-container" style={{ padding: 24, color: '#64748B' }}>{rows.length ? 'No engagements match these filters.' : 'No activated engagements yet. Activate a signed contract to start tracking work here.'}</div> : <div className="table-container" style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1080 }}><thead><tr>{['Engagement / professional','Client','Service','Workforce','Account manager','Supervisor','Started','Health','Status','Action'].map(h => <th key={h} style={{ textAlign: 'left', padding: 12, borderBottom: '1px solid #E2E8F0', color: '#64748B', fontSize: 11 }}>{h}</th>)}</tr></thead><tbody>{visible.map(row => { const group = row.project_id ? rows.filter(item => item.project_id === row.project_id) : row.engagement_group_id ? rows.filter(item => item.engagement_group_id === row.engagement_group_id) : [row]; const professionals = new Set(group.filter(item => item.status === 'active' && item.talent_id).map(item => String(item.talent_id))).size; return <tr key={row.id} onClick={() => setSelectedId(String(row.id))} style={{ cursor: 'pointer' }}><td style={{ padding: 12, borderBottom: '1px solid #F1F5F9' }}><strong>{row.engagement_groups?.name || row.projects?.name || row.contracts?.role_title || row.role || 'Engagement'}</strong><div style={{ fontSize: 12, color: '#64748B' }}>{row.talent?.full_name || `${String(row.id).slice(0, 12)} · ${professionals} professional${professionals === 1 ? '' : 's'}`}</div></td><td style={{ padding: 12 }}>{row.clientName || row.client?.name || 'Client'}</td><td style={{ padding: 12 }}>{SERVICES[row.service_line] || row.service_line}</td><td style={{ padding: 12 }}>{professionals}</td><td style={{ padding: 12 }}>{row.accountManager?.name || 'Unassigned'}</td><td style={{ padding: 12 }}>{row.supervisor?.name || 'Unassigned'}</td><td style={{ padding: 12 }}>{row.start_date ? new Date(row.start_date).toLocaleDateString() : '—'}</td><td style={{ padding: 12 }}><span title={(row.attention?.reasons || []).join('; ')}>{row.attention?.health === 'at_risk' ? 'At risk' : row.attention?.health === 'needs_attention' ? 'Needs attention' : 'Healthy'}</span></td><td style={{ padding: 12 }}>{String(row.status || '').replace(/_/g,' ')}</td><td style={{ padding: 12, color: '#1B5EE0' }}>Manage →</td></tr>; })}</tbody></table></div>}
  </main>;
}
