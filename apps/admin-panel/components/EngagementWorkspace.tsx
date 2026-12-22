import React, { useMemo, useState } from 'react';
import { formatCurrency } from '@kongila/utils';

const SERVICE_LABELS: Record<string, string> = {
  placement: 'Hire Talent', outsourcing: 'Talent Outsourcing',
  managed_workforce: 'Managed Workforce', project: 'Project Execution'
};

const STATUS_LABELS: Record<string, string> = {
  active: 'Active', pending_start: 'Pending Start', paused: 'On Hold', ended: 'Ended'
};

const DOCUMENT_LABELS: Record<string, string> = {
  not_issued: 'Not issued', sent: 'Awaiting signed document', returned: 'Submitted for approval',
  rejected: 'Changes requested', approved: 'Approved'
};

const dateLabel = (value: any) => value ? new Date(value).toLocaleDateString() : 'Not set';
const dateTimeLabel = (value: any) => value ? new Date(value).toLocaleString() : '';

export default function EngagementWorkspace({
  row,
  relatedRows = [],
  permissions = [],
  operators = [],
  onBack,
  onNavigate,
  onSetSupervisor,
  onMilestoneAction,
  busy = ''
}: {
  row: any;
  relatedRows?: any[];
  permissions?: string[];
  operators?: any[];
  onBack: () => void;
  onNavigate: (tab: string) => void;
  onSetSupervisor: (assignmentId: string, supervisorId: string | null) => Promise<void>;
  onMilestoneAction: (recordId: string, action: string) => Promise<void>;
  busy?: string;
}) {
  const serviceLine = String(row.service_line || '');
  const isProject = serviceLine === 'project';
  const isManagedTeam = serviceLine === 'managed_workforce';
  const isManagedTalent = serviceLine === 'outsourcing';
  const financialPermission = permissions.includes('finance.manage') || permissions.includes('invoices.manage');
  const canSeeAmounts = permissions.includes('finance.manage');
  const [section, setSection] = useState('overview');
  const milestones = useMemo(() => {
    const all = relatedRows.flatMap((item: any) => item.milestones || []);
    return all.filter((item: any, index: number) => all.findIndex((other: any) => String(other.id) === String(item.id)) === index)
      .sort((a: any, b: any) => Number(a.sequence || 0) - Number(b.sequence || 0));
  }, [relatedRows]);
  const teamRows = relatedRows.length ? relatedRows : [row];
  const reasons = row.attention?.reasons || [];
  const health = row.attention?.health || 'healthy';
  const healthText = health === 'at_risk' ? 'At Risk' : health === 'needs_attention' ? 'Needs Attention' : 'Healthy';
  const tone = health === 'at_risk' ? { bg: '#FCE8E6', fg: '#9A3026' } : health === 'needs_attention' ? { bg: '#FFF4D6', fg: '#775A12' } : { bg: '#E9F4EC', fg: '#2D6841' };
  const supervisorRequired = isManagedTeam || row.management_mode === 'kongila_managed';

  const sections = [
    { id: 'overview', label: 'Overview' },
    ...(isProject ? [{ id: 'project', label: 'Project Team' }, { id: 'milestones', label: 'Milestones' }] : []),
    ...(isManagedTalent ? [{ id: 'workforce', label: 'Workforce' }] : []),
    ...(isManagedTeam ? [{ id: 'team', label: 'Team & Seats' }] : []),
    ...(serviceLine === 'placement' ? [{ id: 'placement', label: 'Placement' }] : []),
    { id: 'documents', label: 'Documents' },
    ...(financialPermission ? [{ id: 'billing', label: 'Financial Overview' }] : []),
    { id: 'activity', label: 'Activity' }
  ];

  const heading = row.engagement_groups?.name || row.projects?.name || row.contracts?.role_title || row.role || 'Engagement';
  const teamCount = teamRows.filter((item: any) => item.status === 'active').length;
  const contractedSeats = Number(row.contracts?.seats || 0);
  const vacantSeats = contractedSeats > teamCount ? contractedSeats - teamCount : 0;

  return <main style={{ display: 'grid', gap: 20, width: '100%', maxWidth: 1440, margin: '0 auto', padding: '22px clamp(12px, 2.4vw, 34px)', color: '#14213D' }}>
    <button type="button" onClick={onBack} style={{ justifySelf: 'start', border: 0, padding: 0, background: 'transparent', color: '#1B5EE0', fontWeight: 750, cursor: 'pointer' }}>← Back to Active Work</button>
    <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 18, borderBottom: '1px solid #E1E7EF', paddingBottom: 18 }}>
      <div><div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 9 }}><h1 style={{ margin: 0, fontSize: 28, letterSpacing: '-.025em' }}>{heading}</h1><span style={{ padding: '5px 10px', borderRadius: 999, background: tone.bg, color: tone.fg, fontSize: 12, fontWeight: 800 }}>{healthText}</span></div>
        <p style={{ margin: '7px 0 0', color: '#617086', fontSize: 14 }}>{row.clientName || row.client?.name || 'Client'} · {SERVICE_LABELS[serviceLine] || serviceLine} · Ref {String(row.id || '').slice(0, 12)}</p></div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}><span style={{ padding: '6px 10px', borderRadius: 8, background: '#EFF4FA', color: '#34465E', fontSize: 12, fontWeight: 750 }}>{STATUS_LABELS[String(row.status || '').toLowerCase()] || row.status}</span>
        {permissions.includes('view:contracts') || permissions.includes('contracts.view') || permissions.includes('contracts.manage') ? <button type="button" onClick={() => onNavigate('contracts')} style={{ border: '1px solid #CDD8E5', background: '#fff', borderRadius: 8, padding: '8px 11px', color: '#28415F', fontWeight: 700, cursor: 'pointer' }}>Open Contract</button> : null}
        {financialPermission ? <button type="button" onClick={() => onNavigate('finance')} style={{ border: '1px solid #CDD8E5', background: '#fff', borderRadius: 8, padding: '8px 11px', color: '#28415F', fontWeight: 700, cursor: 'pointer' }}>Open Finance</button> : null}</div>
    </header>

    {sections.length > 1 && <nav aria-label="Engagement sections" style={{ display: 'flex', gap: 8, overflowX: 'auto', borderBottom: '1px solid #E1E7EF', paddingBottom: 9 }}>
      {sections.map(item => <button type="button" key={item.id} aria-pressed={section === item.id} onClick={() => setSection(item.id)} style={{ flex: '0 0 auto', border: section === item.id ? '1px solid #1B5EE0' : '1px solid #DFE5ED', borderRadius: 8, background: section === item.id ? '#EDF4FF' : '#fff', color: section === item.id ? '#174FB8' : '#4F5F73', padding: '8px 12px', fontWeight: 700, cursor: 'pointer' }}>{item.label}</button>)}
    </nav>}

    {section === 'overview' && <div style={{ display: 'grid', gap: 18 }}>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(175px,1fr))', gap: 12 }}>
        {[
          ['Client', row.clientName || row.client?.name || 'Client'],
          ['Professional', isManagedTeam || isProject ? `${teamCount} assigned` : row.talent?.full_name || row.role || 'Not assigned'],
          ['Account manager', row.accountManager?.name || 'Unassigned'],
          ['Supervisor', row.supervisor?.name || (supervisorRequired ? 'Unassigned' : 'Client managed')],
          ['Start date', dateLabel(row.start_date)],
          ['End date', dateLabel(row.end_date)],
          ['Contract reference', row.contracts?.reference_number || row.contract_id || 'Unavailable']
        ].map(([label, value]) => <div key={label} style={{ borderBottom: '1px solid #DCE3EC', padding: '12px 3px' }}><div style={{ color: '#6B7A8E', fontSize: 12 }}>{label}</div><strong style={{ display: 'block', marginTop: 5, fontSize: 14 }}>{value}</strong></div>)}
      </section>
      <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.25fr) minmax(260px,.75fr)', gap: 18 }}>
        <div style={{ border: '1px solid #DFE5ED', borderRadius: 12, padding: 18, background: '#fff' }}><h2 style={{ margin: 0, fontSize: 16 }}>Service responsibilities</h2>
          <p style={{ color: '#52647A', fontSize: 13.5, lineHeight: 1.65, margin: '9px 0 0' }}>{serviceLine === 'placement'
            ? 'The client manages this professional directly. Kongila tracks placement, the client relationship, and the recorded guarantee period.'
            : serviceLine === 'project'
              ? 'Delivery is tracked against the agreed project milestones. Progress and invoicing follow the recorded milestone plan.'
              : serviceLine === 'managed_workforce'
                ? 'Kongila manages this workforce group. The roster and contracted seat capacity shown here come from the active assignments and contract.'
                : row.management_mode === 'kongila_managed'
                  ? 'Kongila provides workforce supervision for this outsourced engagement.'
                  : row.management_mode === 'hybrid'
                    ? 'Workforce responsibilities are shared between Kongila and the client under the recorded hybrid arrangement.'
                    : 'The client directs day-to-day work. Kongila coordinates the contracted service and relationship.'}</p>
        </div>
        <div style={{ border: `1px solid ${reasons.length ? '#EAD8AE' : '#DFE5ED'}`, borderRadius: 12, padding: 18, background: reasons.length ? '#FFFCF4' : '#fff' }}><h2 style={{ margin: 0, fontSize: 16 }}>Operational attention</h2>
          {reasons.length ? <ul style={{ margin: '9px 0 0', paddingLeft: 19, color: '#705719', fontSize: 13, lineHeight: 1.7 }}>{reasons.map((reason: string) => <li key={reason}>{reason}</li>)}</ul> : <p style={{ color: '#52647A', fontSize: 13.5, lineHeight: 1.6, margin: '9px 0 0' }}>No recorded operational exceptions or upcoming milestone deadlines.</p>}
        </div>
      </section>
    </div>}

    {(section === 'workforce' || section === 'team' || section === 'project' || section === 'placement') && <section style={{ display: 'grid', gap: 16 }}>
      <div><h2 style={{ margin: 0, fontSize: 19 }}>{isProject ? 'Project team' : serviceLine === 'placement' ? 'Placement record' : isManagedTeam ? 'Managed workforce roster' : 'Outsourced workforce roster'}</h2><p style={{ margin: '6px 0 0', color: '#65758A', fontSize: 13 }}>Assigned professionals and their active assignment details.</p></div>
      {serviceLine === 'placement' && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 12, border: '1px solid #DFE5ED', borderRadius: 10, padding: 15 }}><div><small>Placement date</small><strong style={{ display: 'block', marginTop: 4 }}>{dateLabel(row.start_date)}</strong></div><div><small>Placement status</small><strong style={{ display: 'block', marginTop: 4 }}>{STATUS_LABELS[String(row.status || '').toLowerCase()] || row.status}</strong></div>{canSeeAmounts && <><div><small>Agreed compensation</small><strong style={{ display: 'block', marginTop: 4 }}>{row.contracts?.currency || 'USD'} {formatCurrency(Number(row.contracts?.rate_amount || 0))} {row.contracts?.rate_type || ''}</strong></div><div><small>Placement fee</small><strong style={{ display: 'block', marginTop: 4 }}>{row.contracts?.currency || 'USD'} {formatCurrency(Number(row.contracts?.placement_fee_usd || 0))}</strong></div></>}</div>}
      {isManagedTeam && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 12 }}>
        {[['Contracted seats', contractedSeats || 'Not recorded'], ['Assigned professionals', teamCount], ['Vacant contracted seats', contractedSeats ? vacantSeats : 'Capacity unavailable'], ['Coverage', row.engagement_groups?.coverage_type || 'Not recorded']].map(([label, value]) => <div key={label} style={{ padding: 14, borderBottom: '1px solid #DCE3EC' }}><div style={{ fontSize: 12, color: '#65758A' }}>{label}</div><strong style={{ display: 'block', marginTop: 5, fontSize: 17 }}>{value}</strong></div>)}
      </div>}
      {isProject && row.projects && <div style={{ padding: 16, background: '#F7F9FC', borderRadius: 10, color: '#465A72', fontSize: 13.5, lineHeight: 1.6 }}><strong style={{ color: '#14213D' }}>{row.projects.name}</strong>{row.projects.description ? ` · ${row.projects.description}` : ''}<div style={{ marginTop: 5 }}>Target completion: {dateLabel(row.projects.deadline)}</div></div>}
      <div style={{ overflowX: 'auto', border: '1px solid #DFE5ED', borderRadius: 11, background: '#fff' }}><table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 700, fontSize: 13 }}><thead><tr>{['Professional', 'Role', 'Assignment', 'Start date', 'Supervisor', 'Work arrangement'].map(label => <th key={label} style={{ padding: '12px 14px', textAlign: 'left', color: '#6B7A8E', fontSize: 11, textTransform: 'uppercase', letterSpacing: '.04em', borderBottom: '1px solid #E4E9F0' }}>{label}</th>)}</tr></thead><tbody>
        {teamRows.map((item: any) => <tr key={item.id}><td style={{ padding: 14, borderBottom: '1px solid #EDF0F4', fontWeight: 750 }}>{item.talent?.full_name || item.role || 'Professional'}</td><td style={{ padding: 14, borderBottom: '1px solid #EDF0F4' }}>{item.contracts?.role_title || item.role || 'Not specified'}</td><td style={{ padding: 14, borderBottom: '1px solid #EDF0F4' }}>{STATUS_LABELS[String(item.status || '').toLowerCase()] || item.status}</td><td style={{ padding: 14, borderBottom: '1px solid #EDF0F4' }}>{dateLabel(item.start_date)}</td><td style={{ padding: 14, borderBottom: '1px solid #EDF0F4' }}>{item.supervisor?.name || 'Unassigned'}</td><td style={{ padding: 14, borderBottom: '1px solid #EDF0F4' }}>{String(item.working_pattern || item.management_mode || 'Not recorded').replace(/_/g, ' ')}</td></tr>)}
        </tbody></table></div>
    </section>}

    {section === 'milestones' && <section style={{ display: 'grid', gap: 12 }}><div><h2 style={{ margin: 0, fontSize: 19 }}>Project milestones</h2><p style={{ margin: '6px 0 0', color: '#65758A', fontSize: 13 }}>Progress is based on the recorded delivery and invoice states.</p></div>
      {milestones.length ? milestones.map((milestone: any) => <article key={milestone.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid #E2E8EF', padding: '13px 4px' }}><div><strong>{milestone.sequence}. {milestone.title || milestone.name}</strong><div style={{ marginTop: 5, color: '#68788C', fontSize: 12.5 }}>{milestone.description || 'No description recorded'} · Due {dateLabel(milestone.due_date)} · {String(milestone.status || '').replace(/_/g, ' ')}</div>{milestone.completed_at && <small style={{ color: '#68788C' }}>Completed {dateTimeLabel(milestone.completed_at)}</small>}</div><div style={{ display: 'flex', gap: 7 }}>
        {['pending', 'in_progress'].includes(milestone.status) && permissions.includes('contracts.manage') && <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => void onMilestoneAction(String(milestone.id), 'complete')}>Mark delivered</button>}
        {milestone.status === 'completed' && permissions.includes('finance.manage') && <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => void onMilestoneAction(String(milestone.id), 'invoice')}>Draft milestone invoice</button>}
      </div></article>) : <p style={{ color: '#68788C' }}>No project milestones are recorded for this engagement.</p>}
      {row.projects?.status !== 'completed' && milestones.length > 0 && milestones.every((milestone: any) => ['completed', 'invoiced'].includes(milestone.status)) && permissions.includes('contracts.manage') && <button type="button" className="btn-primary" style={{ justifySelf: 'start' }} disabled={Boolean(busy)} onClick={() => void onMilestoneAction(String(row.project_id), 'complete_project')}>Complete project handover</button>}
    </section>}

    {section === 'documents' && <section style={{ border: '1px solid #DFE5ED', borderRadius: 12, padding: 19, background: '#fff' }}><h2 style={{ margin: 0, fontSize: 18 }}>Contract documents</h2>
      {!row.workflow?.available ? <p role="status" style={{ color: '#896A20', fontSize: 13 }}>Document status is unavailable. Open Contracts and retry the document workspace.</p> : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 12, marginTop: 14 }}>{[['Client document', row.workflow?.clientDocumentStatus, row.workflow?.clientDocumentApprovedAt], ['Talent document', row.workflow?.talentDocumentStatus, row.workflow?.talentDocumentApprovedAt]].map(([label, status, approvedAt]) => <div key={String(label)} style={{ padding: 14, background: '#F7F9FC', borderRadius: 9 }}><div style={{ color: '#68788C', fontSize: 12 }}>{label}</div><strong style={{ display: 'block', marginTop: 5 }}>{DOCUMENT_LABELS[String(status)] || 'Status unavailable'}</strong>{approvedAt && <small style={{ display: 'block', marginTop: 4, color: '#68788C' }}>Approved {dateTimeLabel(approvedAt)}</small>}</div>)}</div>}
      {(permissions.includes('view:contracts') || permissions.includes('contracts.view') || permissions.includes('contracts.manage')) && <button type="button" onClick={() => onNavigate('contracts')} style={{ marginTop: 14, border: '1px solid #CDD8E5', background: '#fff', borderRadius: 8, padding: '8px 11px', color: '#28415F', fontWeight: 700, cursor: 'pointer' }}>Open contract documents</button>}
    </section>}

    {section === 'overview' && <section style={{ display: 'flex', flexWrap: 'wrap', gap: 8, borderTop: '1px solid #E1E7EF', paddingTop: 14 }}>
      {permissions.includes('view:compliance') && <button type="button" className="btn-secondary" onClick={() => onNavigate('compliance')}>Open Compliance</button>}
      {permissions.includes('view:support') && <button type="button" className="btn-secondary" onClick={() => onNavigate('support')}>Open Support Center</button>}
      {(permissions.includes('view:messages') || permissions.includes('view:messaging')) && <button type="button" className="btn-secondary" onClick={() => onNavigate('messages')}>Open Messages</button>}
    </section>}

    {section === 'billing' && financialPermission && <section style={{ display: 'grid', gap: 12 }}><h2 style={{ margin: 0, fontSize: 19 }}>Financial overview</h2>
      {!row.workflow?.invoiceStatusAvailable ? <p role="status" style={{ color: '#896A20' }}>Invoice status is unavailable right now.</p> : row.workflow?.invoices?.length ? row.workflow.invoices.map((invoice: any) => <div key={invoice.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', borderBottom: '1px solid #E1E7EF', padding: '12px 3px' }}><div><strong>{invoice.reference}</strong><div style={{ color: '#68788C', fontSize: 12.5, marginTop: 4 }}>Status: {String(invoice.status || 'unknown').replace(/_/g, ' ')}{invoice.issuedAt ? ` · Issued ${dateLabel(invoice.issuedAt)}` : ''}</div></div>{invoice.amount != null && <strong>{invoice.currency} {formatCurrency(invoice.amount)}</strong>}</div>) : <p style={{ color: '#68788C' }}>No invoices are linked to this engagement.</p>}
      <button type="button" onClick={() => onNavigate('finance')} style={{ justifySelf: 'start', border: '1px solid #CDD8E5', background: '#fff', borderRadius: 8, padding: '8px 11px', color: '#28415F', fontWeight: 700, cursor: 'pointer' }}>Open Finance</button>
    </section>}

    {section === 'activity' && <section style={{ display: 'grid', gap: 12 }}><h2 style={{ margin: 0, fontSize: 19 }}>Recorded activity</h2>
      {(() => {
        const events: { label: string; at: any }[] = [];
        if (row.activated_at) events.push({ label: 'Engagement activated', at: row.activated_at });
        if (row.workflow?.clientDocumentIssuedAt) events.push({ label: 'Client contract issued', at: row.workflow.clientDocumentIssuedAt });
        if (row.workflow?.clientDocumentReturnedAt) events.push({ label: 'Client executed document submitted', at: row.workflow.clientDocumentReturnedAt });
        if (row.workflow?.clientDocumentApprovedAt) events.push({ label: 'Client document approved', at: row.workflow.clientDocumentApprovedAt });
        if (row.workflow?.talentDocumentIssuedAt) events.push({ label: 'Talent contract issued', at: row.workflow.talentDocumentIssuedAt });
        if (row.workflow?.talentDocumentReturnedAt) events.push({ label: 'Talent executed document submitted', at: row.workflow.talentDocumentReturnedAt });
        if (row.workflow?.talentDocumentApprovedAt) events.push({ label: 'Talent document approved', at: row.workflow.talentDocumentApprovedAt });
        for (const milestone of milestones) if (milestone.completed_at) events.push({ label: `Milestone delivered: ${milestone.title || milestone.name}`, at: milestone.completed_at });
        for (const invoice of row.workflow?.invoices || []) if (invoice.issuedAt) events.push({ label: `Invoice issued: ${invoice.reference}`, at: invoice.issuedAt });
        if (row.updated_at) events.push({ label: 'Engagement record updated', at: row.updated_at });
        events.sort((a, b) => Date.parse(String(b.at)) - Date.parse(String(a.at)));
        return events.length ? <ol style={{ margin: 0, paddingLeft: 21, color: '#506178', lineHeight: 2 }}>{events.map((event, index) => <li key={`${event.label}_${index}`}><strong style={{ color: '#24364F' }}>{event.label}</strong> - {dateTimeLabel(event.at)}</li>)}</ol> : <p style={{ color: '#68788C' }}>No timestamped engagement activity has been recorded.</p>;
      })()}
    </section>}
    {permissions.includes('contracts.manage') && <section style={{ display: 'grid', gridTemplateColumns: 'minmax(170px,1fr) minmax(220px,2fr) auto', alignItems: 'end', gap: 10, borderTop: '1px solid #E1E7EF', paddingTop: 14 }}>
      <div><div style={{ color: '#68788C', fontSize: 12 }}>Kongila supervisor</div><strong style={{ display: 'block', marginTop: 4 }}>{row.supervisor?.name || 'Unassigned'}</strong></div>
      <select aria-label="Assign supervisor" defaultValue={row.kongila_supervisor_id || ''} onChange={event => { const value = event.target.value || null; if (window.confirm(value ? 'Assign this supervisor to the engagement?' : 'Remove the supervisor assignment?')) void onSetSupervisor(String(row.id), value); event.currentTarget.value = row.kongila_supervisor_id || ''; }} style={{ minHeight: 38, border: '1px solid #CAD5E2', borderRadius: 8, padding: '7px 10px', background: '#fff' }}>
        {!supervisorRequired && <option value="">No supervisor</option>}
        {supervisorRequired && row.kongila_supervisor_id && <option value={row.kongila_supervisor_id}>{row.supervisor?.name || 'Current supervisor'}</option>}
        {operators.map((operator: any) => <option key={operator.id} value={operator.id}>{operator.name} · {String(operator.role).replace(/_/g, ' ')}</option>)}
      </select>
      <span style={{ color: '#68788C', fontSize: 12 }}>{supervisorRequired ? 'Required for this management arrangement' : 'Optional assignment'}</span>
    </section>}
  </main>;
}
