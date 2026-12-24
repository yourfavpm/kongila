import React, { useMemo, useState } from 'react';
import { describeInterviewStage, normalizeInterviewStage } from '@kongila/workflows';
import { formatInstantInZone, interviewInstant, viewerTimeZone } from '@kongila/utils';

type View = 'all' | 'needs-action' | 'upcoming' | 'evaluation' | 'completed' | 'closed';
type Props = {
  interviews: any[];
  saving?: boolean;
  onSend: (row: any) => void;
  onDecline: (row: any, reason: string) => void;
  onAttendance: (row: any, held: boolean, note: string, attendanceStatus?: string) => void;
  onEvaluate: (row: any, recommendation: string, notes: string) => void;
  onGenerateLink: (row: any) => void;
  onCancel: (row: any, reason: string) => void;
  onApproveReschedule: (row: any) => void;
  onRejectReschedule: (row: any) => void;
};

const stageTone: Record<string, { bg: string; color: string; dot: string }> = {
  client_requested: { bg: '#FFF5E5', color: '#8B5700', dot: '#D28A17' },
  admin_reviewing: { bg: '#FFF5E5', color: '#8B5700', dot: '#D28A17' },
  sent_to_talent: { bg: '#EEF3FF', color: '#284E9C', dot: '#4775D1' },
  talent_countered: { bg: '#F4F0FF', color: '#6846A5', dot: '#8A68C4' },
  confirmed: { bg: '#E8F5F0', color: '#176B57', dot: '#299276' },
  held: { bg: '#FFF3E7', color: '#965315', dot: '#D77D28' },
  completed: { bg: '#E7F5F0', color: '#176B57', dot: '#299276' },
  cancelled: { bg: '#F3F4F6', color: '#596579', dot: '#8993A2' },
  no_show: { bg: '#FDECEC', color: '#9D3434', dot: '#C95C5C' },
  expired: { bg: '#F3F4F6', color: '#596579', dot: '#8993A2' },
  talent_declined: { bg: '#FDECEC', color: '#9D3434', dot: '#C95C5C' },
  admin_declined: { bg: '#FDECEC', color: '#9D3434', dot: '#C95C5C' }
};

function dateLabel(row: any) {
  const instant = interviewInstant(row);
  if (!instant) return 'Time not set';
  try { return formatInstantInZone(instant, row.scheduledTimezone || row.clientTimezone || viewerTimeZone()); }
  catch { return new Date(instant).toLocaleString(); }
}

export default function InterviewManagementWorkspace(props: Props) {
  const { interviews, saving, onSend, onDecline, onAttendance, onEvaluate, onGenerateLink, onCancel, onApproveReschedule, onRejectReschedule } = props;
  const [view, setView] = useState<View>('needs-action');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<any>(null);
  const [formAction, setFormAction] = useState<{ kind: 'decline' | 'cancel' | 'held' | 'no-show' | 'evaluation'; row: any } | null>(null);
  const [formNote, setFormNote] = useState('');
  const [recommendation, setRecommendation] = useState('Proceed to Hire');
  const [attendanceStatus, setAttendanceStatus] = useState('candidate_no_show');
  const now = Date.now();
  const stats = useMemo(() => ({
    total: interviews.length,
    today: interviews.filter(row => { const at = interviewInstant(row); return normalizeInterviewStage(row.status) === 'confirmed' && at && new Date(at).toDateString() === new Date().toDateString(); }).length,
    action: interviews.filter(row => ['client_requested', 'admin_reviewing', 'sent_to_talent', 'talent_countered'].includes(normalizeInterviewStage(row.status)) || row.rescheduleRequested).length,
    upcoming: interviews.filter(row => normalizeInterviewStage(row.status) === 'confirmed' && (interviewInstant(row) ? new Date(interviewInstant(row) as string).getTime() >= now : true)).length,
    evaluation: interviews.filter(row => normalizeInterviewStage(row.status) === 'held').length,
    completed: interviews.filter(row => normalizeInterviewStage(row.status) === 'completed').length,
    closed: interviews.filter(row => ['cancelled', 'no_show', 'expired', 'talent_declined', 'admin_declined'].includes(normalizeInterviewStage(row.status))).length
  }), [interviews, now]);
  const tabs: Array<{ key: View; label: string; count: number }> = [
    { key: 'needs-action', label: 'Needs attention', count: stats.action + stats.evaluation },
    { key: 'upcoming', label: 'Upcoming', count: stats.upcoming },
    { key: 'evaluation', label: 'Held · evaluation', count: stats.evaluation },
    { key: 'completed', label: 'Completed', count: stats.completed },
    { key: 'closed', label: 'Closed', count: stats.closed },
    { key: 'all', label: 'All interviews', count: stats.total }
  ];
  const shown = useMemo(() => interviews.filter(row => {
    const stage = normalizeInterviewStage(row.status);
    const q = query.trim().toLowerCase();
    if (q && ![row.talentName, row.clientName, row.title, row.requestId].some(value => String(value || '').toLowerCase().includes(q))) return false;
    if (view === 'needs-action') return ['client_requested', 'admin_reviewing', 'sent_to_talent', 'talent_countered', 'held'].includes(stage) || Boolean(row.rescheduleRequested);
    if (view === 'upcoming') return stage === 'confirmed' && (!interviewInstant(row) || new Date(interviewInstant(row) as string).getTime() >= now);
    if (view === 'evaluation') return stage === 'held';
    if (view === 'completed') return stage === 'completed';
    if (view === 'closed') return ['cancelled', 'no_show', 'expired', 'talent_declined', 'admin_declined'].includes(stage);
    return true;
  }).sort((a, b) => String(interviewInstant(a) || a.createdAt || '').localeCompare(String(interviewInstant(b) || b.createdAt || ''))), [interviews, query, view, now]);

  const metric = (label: string, value: number, tone: string, target: View) => <button key={label} type="button" onClick={() => setView(target)} className="im-metric" style={{ borderTopColor: tone }}>
    <span>{label}</span><strong>{value}</strong>
  </button>;
  const avatar = (row: any) => row.talentAvatar ? <img src={row.talentAvatar} alt="" className="im-avatar" /> : <span className="im-avatar im-avatar-fallback" aria-hidden="true">{String(row.talentName || '?').split(/\s+/).slice(0, 2).map((s: string) => s[0]).join('').toUpperCase()}</span>;
  const status = (row: any) => {
    const stage = normalizeInterviewStage(row.status); const tone = stageTone[stage] || stageTone.client_requested;
    return <span className="im-status" style={{ background: tone.bg, color: tone.color }}><i style={{ background: tone.dot }} />{describeInterviewStage(stage).label}</span>;
  };
  const openForm = (kind: NonNullable<typeof formAction>['kind'], row: any) => {
    setFormAction({ kind, row }); setFormNote(''); setRecommendation('Proceed to Hire'); setAttendanceStatus('candidate_no_show');
  };
  const submitForm = () => {
    if (!formAction) return;
    const { kind, row } = formAction;
    if ((kind === 'decline' || kind === 'cancel') && !formNote.trim()) return;
    if (kind === 'decline') onDecline(row, formNote.trim());
    if (kind === 'cancel') onCancel(row, formNote.trim());
    if (kind === 'held') onAttendance(row, true, formNote.trim());
    if (kind === 'no-show') onAttendance(row, false, formNote.trim(), attendanceStatus);
    if (kind === 'evaluation') onEvaluate(row, recommendation, formNote.trim());
    setFormAction(null);
  };
  /**
   * What the client said about the interview.
   *
   * The client is emailed for their opinion the moment an interview is
   * marked held, and nothing in this portal ever showed the answer, so the
   * operator recorded an evaluation without it. It appears on the record and
   * again in the evaluation dialog, which is where it changes a decision.
   */
  const clientSaid = (row: any) => {
    const rating = Number(row?.clientRating);
    const written = String(row?.clientFeedback || '').trim();
    const rated = Number.isFinite(rating) && rating > 0;
    if (!rated && !written) {
      return <div className="im-detail-link"><span>What the client said</span><p>The client has not given their feedback yet.</p></div>;
    }
    return (
      <div className="im-detail-link">
        <span>What the client said</span>
        <p>{rated ? `Rated ${rating} of 5.` : 'No rating given.'}{written ? ` ${written}` : ' No written comment.'}</p>
      </div>
    );
  };

  const actions = (row: any) => {
    const stage = normalizeInterviewStage(row.status); const at = interviewInstant(row); const elapsed = at ? new Date(at).getTime() <= now : false;
    return <div className="im-actions">
      {['client_requested', 'admin_reviewing'].includes(stage) && <><button className="im-button im-primary" disabled={saving} onClick={() => onSend(row)}>Review & send to candidate</button><button className="im-button im-quiet-danger" disabled={saving} onClick={() => openForm('decline', row)}>Decline request</button></>}
      {row.rescheduleRequested && <><button className="im-button im-primary" disabled={saving} onClick={() => onApproveReschedule(row)}>Review new time</button><button className="im-button im-secondary" disabled={saving} onClick={() => onRejectReschedule(row)}>Keep current time</button></>}
      {stage === 'confirmed' && elapsed && <><button className="im-button im-primary" disabled={saving} onClick={() => openForm('held', row)}>Confirm held</button><button className="im-button im-secondary" disabled={saving} onClick={() => openForm('no-show', row)}>Record no-show</button></>}
      {stage === 'held' && <button className="im-button im-primary" disabled={saving} onClick={() => openForm('evaluation', row)}>Record evaluation</button>}
      {stage === 'completed' && <button className="im-button im-secondary" disabled={saving} onClick={() => openForm('evaluation', row)}>Review evaluation</button>}
      {stage === 'confirmed' && !row.meetingLink && <button className="im-button im-secondary" disabled={saving} onClick={() => onGenerateLink(row)}>Generate Jitsi room</button>}
      {['client_requested', 'admin_reviewing', 'sent_to_talent', 'talent_countered', 'confirmed'].includes(stage) && <button className="im-button im-quiet-danger" disabled={saving} onClick={() => openForm('cancel', row)}>Cancel interview</button>}
    </div>;
  };

  return <main className="im-workspace">
    <header className="im-heading"><div><div className="im-eyebrow">RECRUITMENT OPERATIONS</div><h1>Interview management</h1><p>Coordinate conversations, resolve outstanding actions and keep every decision connected to its interview.</p></div><div className="im-heading-date">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div></header>
    <section className="im-metrics" aria-label="Interview overview">
      {metric('All interviews', stats.total, '#315FC1', 'all')}{metric('Today', stats.today, '#8C64B9', 'upcoming')}{metric('Needs attention', stats.action, '#D18A1C', 'needs-action')}{metric('Upcoming', stats.upcoming, '#26846D', 'upcoming')}{metric('Awaiting evaluation', stats.evaluation, '#D77D28', 'evaluation')}{metric('Completed', stats.completed, '#4B987D', 'completed')}
    </section>
    <section className="im-queue"><div><span className="im-queue-icon">!</span><div><strong>{stats.action + stats.evaluation} items need operational attention</strong><p>Requests, candidate responses and held interviews waiting for an evaluation are gathered here.</p></div></div><button onClick={() => setView('needs-action')}>Open attention queue <span aria-hidden="true">→</span></button></section>
    <section className="im-list-shell">
      <div className="im-list-top"><div><h2>Interview queue</h2><p>Open a record for its schedule, meeting details and recorded history.</p></div><label className="im-search"><span aria-hidden="true">⌕</span><input aria-label="Search interviews" value={query} onChange={e => setQuery(e.target.value)} placeholder="Candidate, client, role or request" /></label></div>
      <div role="tablist" aria-label="Interview filters" className="im-tabs">{tabs.map(tab => <button type="button" role="tab" aria-selected={view === tab.key} key={tab.key} className={view === tab.key ? 'is-active' : ''} onClick={() => setView(tab.key)}>{tab.label}<span>{tab.count}</span></button>)}</div>
      {shown.length === 0 ? <div className="im-empty"><span>◷</span><h3>No interviews in this view</h3><p>Try a different filter or search term. New interview records appear here when a request is created.</p><button className="im-button im-secondary" onClick={() => { setView('all'); setQuery(''); }}>Reset filters</button></div> : <div className="im-card-grid">{shown.map(row => <article className="im-card" key={row.id}>
        <div className="im-card-head">{avatar(row)}<div className="im-person"><h3>{row.talentName || 'Candidate'}</h3><p>{row.title || 'Interview'}{row.clientName ? ` · ${row.clientName}` : ''}</p></div>{status(row)}</div>
        <div className="im-schedule"><div><span>DATE & TIME</span><strong>{dateLabel(row)}</strong></div><div><span>DURATION</span><strong>{row.durationMinutes ? `${row.durationMinutes} min` : 'Not set'}</strong></div><div><span>FORMAT</span><strong>{String(row.interviewType || 'Video').replace('_', ' ')}</strong></div></div>
        {row.notes && <p className="im-note">“{row.notes}”</p>}
        {row.meetingLink && <a className="im-meeting-link" href={row.meetingLink} target="_blank" rel="noreferrer">↗ Open joining room</a>}
        {row.attendanceStatus && <div className="im-attendance">Attendance <strong>{String(row.attendanceStatus).replace(/_/g, ' ')}</strong>{row.attendanceConfirmedBy && <span>by {row.attendanceConfirmedBy}</span>}</div>}
        {row.adminOutcome && <div className="im-outcome"><span>Latest evaluation</span><strong>{row.adminOutcome}</strong>{row.evaluationHistory?.length > 1 && <small>{row.evaluationHistory.length} revisions</small>}</div>}
        <footer className="im-card-footer"><button className="im-button im-secondary" onClick={() => setSelected(row)}>View details</button>{actions(row)}</footer>
      </article>)}</div>}
    </section>
    {selected && <div className="im-overlay" onMouseDown={e => { if (e.target === e.currentTarget) setSelected(null); }}><section className="im-detail" role="dialog" aria-modal="true" aria-labelledby="im-detail-title"><button className="im-close" aria-label="Close interview details" onClick={() => setSelected(null)}>×</button><div className="im-detail-kicker">INTERVIEW RECORD</div><div className="im-detail-person">{avatar(selected)}<div><h2 id="im-detail-title">{selected.talentName || 'Candidate'}</h2><p>{selected.title || 'Interview'}{selected.clientName ? ` · ${selected.clientName}` : ''}</p></div>{status(selected)}</div>
      <div className="im-detail-grid"><section><span>Current status</span>{status(selected)}</section><section><span>Scheduled time</span><strong>{dateLabel(selected)}</strong></section><section><span>Duration</span><strong>{selected.durationMinutes ? `${selected.durationMinutes} minutes` : 'Not specified'}</strong></section><section><span>Interview format</span><strong>{String(selected.interviewType || 'Video').replace('_', ' ')}</strong></section><section><span>Request reference</span><strong>{selected.requestId || 'Not linked to a client request'}</strong></section><section><span>Attendance</span><strong>{selected.attendanceStatus ? String(selected.attendanceStatus).replace(/_/g, ' ') : 'Not verified'}</strong></section></div>
      <h3 className="im-section-title">Recorded history</h3><ol className="im-timeline"><li><i /><div><strong>Interview request created</strong><time>{selected.createdAt ? new Date(selected.createdAt).toLocaleString() : 'Timestamp unavailable'}</time></div></li>{selected.revealedToTalentAt && <li><i /><div><strong>Invitation sent to candidate</strong><time>{new Date(selected.revealedToTalentAt).toLocaleString()}</time></div></li>}{selected.attendanceConfirmedAt && <li><i /><div><strong>{selected.attendanceStatus === 'manually_confirmed' ? 'Attendance manually confirmed' : `Attendance: ${String(selected.attendanceStatus).replace(/_/g, ' ')}`}</strong><time>{new Date(selected.attendanceConfirmedAt).toLocaleString()}{selected.attendanceConfirmedBy ? ` · ${selected.attendanceConfirmedBy}` : ''}</time></div></li>}{(selected.evaluationHistory || []).map((entry: any, index: number) => <li key={`${entry.submittedAt}-${index}`}><i /><div><strong>Evaluation: {entry.recommendation}</strong><time>{new Date(entry.submittedAt).toLocaleString()} · {entry.submittedBy}{entry.notes ? ` — ${entry.notes}` : ''}</time></div></li>)}</ol>
      {clientSaid(selected)}
      {selected.meetingLink ? <div className="im-detail-link"><span>Joining room</span><a href={selected.meetingLink} target="_blank" rel="noreferrer">Open meeting link ↗</a></div> : <div className="im-detail-link"><span>Joining room</span><p>No meeting link is saved on this record.</p></div>}
      <div className="im-detail-actions">{actions(selected)}<button className="im-button im-secondary" onClick={() => setSelected(null)}>Close details</button></div>
    </section></div>}
    {formAction && <div className="im-overlay im-form-overlay"><section className="im-confirm" role="dialog" aria-modal="true" aria-labelledby="im-confirm-title"><button className="im-close" aria-label="Close" onClick={() => setFormAction(null)}>×</button><div className="im-detail-kicker">{formAction.kind === 'evaluation' ? 'INTERVIEW EVALUATION' : 'CONFIRM ACTION'}</div><h2 id="im-confirm-title">{formAction.kind === 'decline' ? 'Decline this request' : formAction.kind === 'cancel' ? 'Cancel this interview' : formAction.kind === 'held' ? 'Confirm interview was held' : formAction.kind === 'no-show' ? 'Record interview attendance' : 'Record interview evaluation'}</h2><p className="im-confirm-context">{formAction.row.talentName || 'Candidate'} · {formAction.row.title || 'Interview'}</p>
      {formAction.kind === 'evaluation' && clientSaid(formAction.row)}
      {formAction.kind === 'evaluation' && <label className="im-field">Recommendation<select value={recommendation} onChange={e => setRecommendation(e.target.value)}><option>Proceed to Hire</option><option>No Fit</option><option>Hold</option></select></label>}
      {formAction.kind === 'no-show' && <label className="im-field">Attendance result<select value={attendanceStatus} onChange={e => setAttendanceStatus(e.target.value)}><option value="candidate_no_show">Candidate did not attend</option><option value="interviewer_no_show">Interviewer did not attend</option><option value="both_no_show">Neither party attended</option><option value="unknown">Could not verify attendance</option></select></label>}
      <label className="im-field">{formAction.kind === 'decline' ? 'Reason' : formAction.kind === 'cancel' ? 'Cancellation reason' : formAction.kind === 'evaluation' ? 'Internal evaluation notes' : 'Notes'}{(formAction.kind === 'decline' || formAction.kind === 'cancel') && <em>Required</em>}<textarea value={formNote} onChange={e => setFormNote(e.target.value)} rows={4} placeholder={formAction.kind === 'evaluation' ? 'Add strengths, concerns or context for this recommendation…' : 'Add context for the interview record…'} /></label>
      <div className="im-confirm-actions"><button className="im-button im-secondary" onClick={() => setFormAction(null)}>Go back</button><button className={`im-button ${formAction.kind === 'cancel' || formAction.kind === 'decline' ? 'im-danger' : 'im-primary'}`} disabled={saving || ((formAction.kind === 'decline' || formAction.kind === 'cancel') && !formNote.trim())} onClick={submitForm}>{saving ? 'Saving…' : formAction.kind === 'decline' ? 'Decline request' : formAction.kind === 'cancel' ? 'Confirm cancellation' : formAction.kind === 'held' ? 'Confirm attendance' : formAction.kind === 'no-show' ? 'Save attendance' : 'Save evaluation'}</button></div>
    </section></div>}
    <style jsx>{`
      .im-confirm{position:relative;width:min(460px,calc(100% - 28px));max-height:90vh;overflow:auto;background:#fff;border-radius:14px;padding:25px;box-shadow:0 25px 80px rgba(12,25,46,.2)}.im-confirm h2{font-size:19px;letter-spacing:-.025em;color:#182842;margin:5px 35px 5px 0}.im-confirm-context{color:#718096;font-size:11px;margin:0 0 19px}.im-field{display:block;margin:0 0 14px;color:#33435c;font-size:11px;font-weight:750}.im-field em{color:#a14f50;font-style:normal;font-weight:600;margin-left:6px}.im-field select,.im-field textarea{display:block;width:100%;box-sizing:border-box;margin-top:7px;border:1px solid #d9e0e8;border-radius:8px;background:#fff;padding:10px 11px;color:#2b3b54;font:inherit;outline-color:#7192d4}.im-field textarea{resize:vertical;min-height:90px;line-height:1.5}.im-confirm-actions{display:flex;justify-content:flex-end;gap:8px;padding-top:5px}.im-danger{border:1px solid #ae4d4d;background:#ae4d4d;color:#fff}.im-form-overlay{align-items:center;justify-content:center}
      .im-workspace{max-width:1440px;margin:0 auto;padding:4px 2px 44px;color:#1c2b43}.im-heading{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin:0 0 22px}.im-eyebrow,.im-detail-kicker{font-size:10px;letter-spacing:.13em;font-weight:850;color:#637490}.im-heading h1{font-size:29px;line-height:1.15;letter-spacing:-.04em;margin:7px 0;color:#14233f}.im-heading p{margin:0;color:#69788e;font-size:13px}.im-heading-date{font-size:12px;color:#64738a;padding:10px 13px;background:#f2f4f7;border-radius:9px;white-space:nowrap}.im-metrics{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin-bottom:14px}.im-metric{text-align:left;background:#fff;border:1px solid #e6e9ef;border-top:3px solid;border-radius:10px;padding:13px 15px;color:#617087;cursor:pointer;transition:background .15s,border-color .15s}.im-metric:hover{background:#f8faff;border-color:#cfd8e8}.im-metric span{display:block;font-size:10px;font-weight:750;text-transform:uppercase;letter-spacing:.05em}.im-metric strong{display:block;margin-top:6px;font-size:25px;color:#182842}.im-queue{display:flex;justify-content:space-between;align-items:center;gap:16px;background:#fff9ef;border:1px solid #f0dfbd;border-radius:11px;padding:13px 16px;margin-bottom:18px}.im-queue>div{display:flex;align-items:center;gap:11px}.im-queue-icon{display:grid;place-items:center;width:29px;height:29px;border-radius:8px;background:#f5e3be;color:#8a5809;font-weight:900}.im-queue strong{font-size:12px;color:#533b17}.im-queue p{margin:3px 0 0;font-size:11px;color:#806d4c}.im-queue button{border:0;background:none;color:#28539f;font-weight:750;cursor:pointer;font-size:11px;white-space:nowrap}.im-list-shell{background:#fff;border:1px solid #e5e8ed;border-radius:13px;overflow:hidden}.im-list-top{display:flex;justify-content:space-between;align-items:center;gap:18px;padding:19px 20px 15px}.im-list-top h2{margin:0;font-size:16px;color:#1d2c45}.im-list-top p{margin:4px 0 0;font-size:11px;color:#778398}.im-search{display:flex;gap:8px;align-items:center;border:1px solid #dce1e8;background:#fbfcfd;border-radius:9px;padding:0 11px;min-width:280px;color:#8792a3}.im-search input{height:36px;min-width:0;width:100%;border:0;outline:0;background:transparent;color:#26364f;font-size:12px}.im-tabs{display:flex;gap:5px;overflow-x:auto;padding:0 16px;border-bottom:1px solid #e8ebf0}.im-tabs button{display:flex;align-items:center;gap:7px;flex-shrink:0;border:0;border-bottom:2px solid transparent;background:none;padding:11px 10px;color:#6b778a;font-size:11px;font-weight:700;cursor:pointer}.im-tabs button.is-active{border-color:#315fc1;color:#234e9f}.im-tabs button span{font-size:10px;border-radius:99px;background:#eff2f6;padding:2px 7px;color:#5f6d81}.im-card-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr));gap:12px;padding:16px}.im-card{min-width:0;border:1px solid #e3e7ed;border-radius:11px;padding:15px;background:#fff;transition:border-color .15s,box-shadow .15s}.im-card:hover{border-color:#cbd5e3;box-shadow:0 5px 15px rgba(28,43,67,.06)}.im-card-head{display:flex;gap:10px;align-items:center}.im-avatar{width:42px;height:42px;border-radius:11px;object-fit:cover;flex:0 0 42px}.im-avatar-fallback{display:grid;place-items:center;background:#eaf0fa;color:#31558e;font-size:12px;font-weight:850}.im-person{min-width:0;flex:1}.im-person h3{margin:0;font-size:14px;color:#1b2a43}.im-person p{margin:3px 0 0;color:#718096;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.im-status{display:inline-flex;align-items:center;gap:6px;padding:5px 8px;border-radius:20px;font-size:10px;font-weight:750;white-space:nowrap}.im-status i{width:6px;height:6px;border-radius:50%}.im-schedule{display:grid;grid-template-columns:1.5fr .8fr .8fr;gap:8px;background:#f7f8fa;border-radius:8px;padding:11px;margin-top:14px}.im-schedule div{min-width:0}.im-schedule span,.im-detail-grid section>span,.im-detail-link>span{display:block;font-size:9px;color:#778398;font-weight:800;letter-spacing:.05em;text-transform:uppercase;margin-bottom:4px}.im-schedule strong{font-size:11px;color:#24344d;line-height:1.4;overflow-wrap:anywhere}.im-note{font-size:11px;line-height:1.5;color:#65748a;background:#f8f8f6;border-left:2px solid #d8caa9;padding:8px 10px;margin:10px 0 0}.im-meeting-link{display:inline-block;margin-top:10px;font-size:11px;font-weight:750;color:#315fc1;text-decoration:none}.im-attendance,.im-outcome{display:flex;align-items:center;gap:7px;font-size:10px;color:#69768a;margin-top:10px}.im-attendance strong,.im-outcome strong{color:#315a4c;text-transform:capitalize}.im-attendance span{color:#8792a3}.im-outcome{background:#f2f8f5;border-radius:7px;padding:8px 9px}.im-outcome span{margin-right:auto}.im-outcome small{font-size:9px;color:#7c8796}.im-card-footer{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:13px;padding-top:11px;border-top:1px solid #edf0f3}.im-actions{display:flex;justify-content:flex-end;gap:6px;flex-wrap:wrap}.im-button{border-radius:7px;padding:7px 10px;font-size:10px;font-weight:750;cursor:pointer;transition:background .12s,border-color .12s;white-space:nowrap}.im-button:disabled{opacity:.55;cursor:not-allowed}.im-primary{border:1px solid #315fc1;background:#315fc1;color:#fff}.im-primary:hover:not(:disabled){background:#264e9f}.im-secondary{border:1px solid #d7dfe8;background:#fff;color:#34445e}.im-secondary:hover:not(:disabled){background:#f4f7fb}.im-quiet-danger{border:1px solid transparent;background:transparent;color:#a14f50}.im-quiet-danger:hover:not(:disabled){background:#fbefef}.im-empty{text-align:center;padding:48px 18px}.im-empty>span{display:inline-grid;place-items:center;width:42px;height:42px;background:#eef3fb;color:#4066aa;border-radius:12px;font-size:20px}.im-empty h3{margin:12px 0 4px;font-size:15px;color:#26364f}.im-empty p{max-width:370px;margin:0 auto 14px;font-size:11px;line-height:1.5;color:#778398}.im-overlay{position:fixed;inset:0;z-index:1500;display:flex;justify-content:flex-end;background:rgba(15,25,43,.42);backdrop-filter:blur(2px)}.im-detail{position:relative;width:min(620px,100%);height:100%;overflow-y:auto;background:#fff;padding:30px 29px 26px;box-shadow:-20px 0 60px rgba(12,25,46,.14)}.im-close{position:absolute;right:20px;top:18px;width:32px;height:32px;border:1px solid #e0e4ea;border-radius:8px;background:#fff;color:#59677a;font-size:21px;cursor:pointer}.im-detail-kicker{margin-bottom:12px}.im-detail-person{display:flex;align-items:center;gap:12px;padding:0 32px 19px 0;border-bottom:1px solid #e9edf1}.im-detail-person>div{flex:1;min-width:0}.im-detail-person h2{font-size:20px;margin:0;color:#182842}.im-detail-person p{margin:4px 0 0;color:#718096;font-size:12px}.im-detail-grid{display:grid;grid-template-columns:1fr 1fr;gap:17px 20px;padding:19px 0;border-bottom:1px solid #e9edf1}.im-detail-grid strong{font-size:12px;color:#273750}.im-section-title{font-size:13px;color:#26364f;margin:20px 0 11px}.im-timeline{list-style:none;padding:0 0 0 8px;margin:0}.im-timeline li{position:relative;display:flex;gap:11px;padding:0 0 16px}.im-timeline li:not(:last-child):after{content:'';position:absolute;left:4px;top:12px;bottom:-2px;width:1px;background:#dce4ed}.im-timeline i{z-index:1;width:9px;height:9px;flex:0 0 9px;border-radius:50%;background:#4775bf;border:2px solid #eef3fa;margin-top:2px}.im-timeline strong{display:block;font-size:11px;color:#2a3951}.im-timeline time{display:block;margin-top:3px;color:#7b8798;font-size:10px;line-height:1.4}.im-detail-link{background:#f4f7fa;border-radius:9px;padding:12px;margin:5px 0 16px}.im-detail-link a{font-size:12px;color:#315fc1;font-weight:750}.im-detail-link p{margin:0;color:#718096;font-size:11px}.im-detail-actions{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}.im-detail-actions .im-actions{justify-content:flex-start}@media(max-width:800px){.im-workspace{padding-bottom:24px}.im-heading{align-items:flex-start;flex-direction:column;gap:10px}.im-heading h1{font-size:25px}.im-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}.im-list-top{align-items:stretch;flex-direction:column}.im-search{min-width:0}.im-card-grid{grid-template-columns:1fr;padding:10px}.im-detail{padding:25px 19px}.im-queue{align-items:flex-start;flex-direction:column}.im-schedule{grid-template-columns:1fr 1fr}.im-schedule div:first-child{grid-column:1/-1}}@media(max-width:430px){.im-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.im-card-footer{align-items:stretch;flex-direction:column}.im-actions{justify-content:flex-start}.im-detail-grid{grid-template-columns:1fr}.im-status{font-size:9px;padding:4px 6px}}
      .im-confirm{position:relative;width:min(460px,calc(100% - 28px));max-height:90vh;overflow:auto;background:#fff;border-radius:14px;padding:25px;box-shadow:0 25px 80px rgba(12,25,46,.2)}.im-confirm h2{font-size:19px;letter-spacing:-.025em;color:#182842;margin:5px 35px 5px 0}.im-confirm-context{color:#718096;font-size:11px;margin:0 0 19px}.im-field{display:block;margin:0 0 14px;color:#33435c;font-size:11px;font-weight:750}.im-field em{color:#a14f50;font-style:normal;font-weight:600;margin-left:6px}.im-field select,.im-field textarea{display:block;width:100%;box-sizing:border-box;margin-top:7px;border:1px solid #d9e0e8;border-radius:8px;background:#fff;padding:10px 11px;color:#2b3b54;font:inherit;outline-color:#7192d4}.im-field textarea{resize:vertical;min-height:90px;line-height:1.5}.im-confirm-actions{display:flex;justify-content:flex-end;gap:8px;padding-top:5px}.im-danger{border:1px solid #ae4d4d;background:#ae4d4d;color:#fff}.im-form-overlay{align-items:center;justify-content:center}
    `}</style>
  </main>;
}
