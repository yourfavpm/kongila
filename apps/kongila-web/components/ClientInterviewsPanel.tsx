import React, { useEffect, useMemo, useState } from "react";
import { Interview, TalentProfile } from "@kongila/shared-types";
import { apiFetch } from "../lib/apiFetch";
import { interviewInstant, formatForBothParties, formatInstantInZone, viewerTimeZone } from "@kongila/utils";
import { confirmInApp, promptInApp } from '@kongila/ui';
import { normalizeInterviewStage, isConfirmedInterview, isOpenInterview, isPastInterviewStatus } from "@kongila/workflows";
import { interviewTrail } from "../lib/interviewTrail";

function interviewStartMs(iv: any): number {
  const iso = interviewInstant(iv);
  return iso ? new Date(iso).getTime() : Number.MAX_SAFE_INTEGER;
}

interface ClientInterviewsPanelProps {
  currentUser: any;
  preferredTimezone?: string;
  interviews: Interview[];
  talents: TalentProfile[];
  setInterviews?: (interviews: Interview[]) => void;
  onReschedule?: (interview: Interview) => void;
}

type TabType = "action" | "upcoming" | "inflight" | "past";

export default function ClientInterviewsPanel({ currentUser, preferredTimezone, interviews, talents, setInterviews, onReschedule }: ClientInterviewsPanelProps) {
  const [activeTab, setActiveTab] = useState<TabType>("upcoming");
  const [ratingModalOpen, setRatingModalOpen] = useState(false);
  const [selectedInterview, setSelectedInterview] = useState<Interview | null>(null);
  const [detailsInterview, setDetailsInterview] = useState<Interview | null>(null);
  const [clientRating, setClientRating] = useState(0);
  const [clientFeedback, setClientFeedback] = useState("");
  const [answering, setAnswering] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const now = new Date();

  const sortedInterviews = useMemo(() => [...interviews].sort((a, b) => interviewStartMs(a) - interviewStartMs(b)), [interviews]);
  const awaitingClientAnswer = (iv: any) => normalizeInterviewStage(iv.status as string) === 'talent_countered'
    || Boolean(iv?.rescheduleRequested && String(iv?.rescheduleRequestedBy || '') === 'talent' && (iv?.proposedTime || iv?.proposedNewDate));
  const needsAnswer = sortedInterviews.filter(iv => !isPastInterviewStatus(iv.status as string) && awaitingClientAnswer(iv));

  useEffect(() => {
    if (needsAnswer.length > 0 && activeTab === 'upcoming') setActiveTab('action');
  }, [needsAnswer.length, activeTab]);

  const upcomingInterviews = sortedInterviews.filter(iv => isConfirmedInterview(iv.status as string) && interviewStartMs(iv) >= now.getTime());
  const inflightInterviews = sortedInterviews.filter(iv => isOpenInterview(iv.status as string) && !awaitingClientAnswer(iv));
  // 'held' and 'no_show' were missing from this list, and an interview in
  // either stage is no longer confirmed, so it failed the second test too.
  // The moment operations marked an interview held it fell out of Upcoming,
  // out of Being arranged, and never arrived in Past: every tab read zero
  // and the client's own interview vanished until the evaluation was
  // recorded days later.
  const pastInterviews = sortedInterviews.filter(iv => {
    const stage = normalizeInterviewStage(iv.status as string);
    return ['held', 'no_show', 'completed', 'cancelled', 'talent_declined', 'admin_declined', 'expired'].includes(stage)
      || (isConfirmedInterview(iv.status as string) && interviewStartMs(iv) < now.getTime());
  }).reverse();
  const completedCount = sortedInterviews.filter(iv => normalizeInterviewStage(iv.status as string) === 'completed').length;

  const answerCounter = async (iv: Interview, accept: boolean) => {
    if (answering) return;
    let reason: string | null = '';
    if (!accept) {
      reason = await promptInApp('What should we tell them? Your Kongila team will find another time.', { title: 'That time does not work', placeholder: 'Reason (optional)' });
      if (reason === null) return;
    }
    setAnswering(String(iv.id));
    try {
      const response = await apiFetch('/api/interviews/counter-response', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ interviewId: iv.id, accept, reason }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Could not save your answer (${response.status}).`);
      if (setInterviews && payload.interview) setInterviews(interviews.map(existing => String(existing.id) === String(iv.id) ? {
        ...existing, status: payload.interview.status, scheduledTime: payload.interview.scheduled_time,
        scheduledTimezone: payload.interview.scheduled_timezone, date: payload.interview.date, time: payload.interview.time,
        rescheduledFrom: payload.interview.rescheduled_from, rescheduleRequested: false, rescheduleRequestedBy: null,
        rescheduleReason: undefined, proposedTime: undefined, proposedTimezone: undefined, proposedNewDate: undefined, proposedNewTime: undefined
      } as Interview : existing));
      setFeedback(accept ? 'The new interview time is confirmed for both sides.' : 'The proposed time was declined. Kongila has been notified to coordinate next steps.');
    } catch (err: any) {
      console.error('[ClientInterviewsPanel] counter answer failed:', err);
      setFeedback(err?.message || 'Could not save your answer.');
    } finally { setAnswering(null); }
  };

  const handleCancel = async (iv: Interview) => {
    if (isPastInterviewStatus(iv.status as string)) return;
    if (!await confirmInApp('Are you sure you want to cancel this interview?', 'Cancel interview')) return;
    try {
      const response = await apiFetch('/api/interviews/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ interviewId: iv.id }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Could not cancel (${response.status}).`);
      setInterviews?.(interviews.map(i => i.id === iv.id ? { ...i, status: 'Cancelled' } : i));
      setFeedback('The interview was cancelled and the participants were notified.');
    } catch (err: any) {
      console.error('[ClientInterviewsPanel] cancel failed:', err);
      setFeedback(`Failed to cancel interview: ${err?.message || 'unknown error'}`);
    }
  };

  const handleReschedule = async (iv: Interview) => {
    if (isPastInterviewStatus(iv.status as string)) return;
    if (onReschedule) { onReschedule(iv); return; }
    const reason = await promptInApp('Why do you need to move this interview?', { title: 'Request a new interview time', placeholder: 'Reason (optional)' });
    if (reason === null) return;
    try {
      const response = await apiFetch('/api/interviews/reschedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ interviewId: iv.id, reason }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Could not request a reschedule (${response.status}).`);
      setInterviews?.(interviews.map(i => i.id === iv.id ? { ...i, status: 'Reschedule Requested', rescheduleRequested: true } : i));
      setFeedback('Your request has been sent to the Kongila team.');
    } catch (err: any) { console.error('[ClientInterviewsPanel] reschedule failed:', err); setFeedback(err?.message || 'Could not request a reschedule.'); }
  };

  const openRatingModal = (iv: Interview) => { setSelectedInterview(iv); setClientRating(iv.clientRating || 0); setClientFeedback(iv.clientFeedback || ''); setRatingModalOpen(true); };
  const submitRating = async () => {
    if (!selectedInterview) return;
    try {
      const response = await apiFetch('/api/interviews/rate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ interviewId: selectedInterview.id, rating: clientRating, feedback: clientFeedback }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Could not save the rating (${response.status}).`);
      // Not 'Completed'. Giving feedback does not finish an interview; only
      // operations recording the evaluation does, and claiming otherwise here
      // showed the client a status the server had not written.
      setInterviews?.(interviews.map(i => i.id === selectedInterview.id ? { ...i, clientRating, clientFeedback } : i));
      setFeedback('Your interview feedback was saved.');
      setRatingModalOpen(false); setSelectedInterview(null);
    } catch (err: any) { console.error('[ClientInterviewsPanel] rating failed:', err); setFeedback(err?.message || 'Failed to submit rating.'); }
  };

  const tabs: { id: TabType; label: string; count: number }[] = [
    ...(needsAnswer.length ? [{ id: 'action' as const, label: 'Needs your answer', count: needsAnswer.length }] : []),
    { id: 'upcoming', label: 'Upcoming', count: upcomingInterviews.length },
    { id: 'inflight', label: 'Being arranged', count: inflightInterviews.length },
    { id: 'past', label: 'Past', count: pastInterviews.length }
  ];
  const list = activeTab === 'action' ? needsAnswer : activeTab === 'upcoming' ? upcomingInterviews : activeTab === 'inflight' ? inflightInterviews : pastInterviews;
  const emptyCopy = activeTab === 'action'
    ? ['No response needed right now', 'Candidate time proposals that need your attention will appear here.']
    : activeTab === 'upcoming'
      ? ['No interviews scheduled yet', "When an interview is confirmed, you'll find the details here."]
      : activeTab === 'inflight'
        ? ['No requests being arranged', 'New requests will appear here while Kongila coordinates with candidates.']
        : ['No past interviews yet', 'Completed and concluded interviews will appear here.'];

  return (
    <main className="client-interviews-workspace">
      <header className="ci-header">
        <div><div className="ci-eyebrow">HIRING WORKSPACE <span> / </span> INTERVIEWS</div><h1>Interviews</h1><p>Manage interview requests, coordinate with candidates, and keep track of every conversation.</p></div>
      </header>

      {feedback && <div className="ci-feedback" role="status" aria-live="polite"><span>{feedback}</span><button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss notification">×</button></div>}

      <section className="ci-overview" aria-label="Interview overview">
        <div className="ci-overview-intro"><span className="ci-overview-icon" aria-hidden="true">◷</span><div><strong>Interview overview</strong><small>Current activity across your roles</small></div></div>
        <Metric label="Upcoming" value={upcomingInterviews.length} tone="blue" />
        <Metric label="Awaiting your answer" value={needsAnswer.length} tone="amber" />
        <Metric label="Being arranged" value={inflightInterviews.length} tone="violet" />
        <Metric label="Completed" value={completedCount} tone="green" />
      </section>

      <section className="ci-list-section" aria-label="Interview records">
        <nav className="ci-tabs" aria-label="Interview groups">
          {tabs.map(tab => <button key={tab.id} type="button" className={`ci-tab ${activeTab === tab.id ? 'is-active' : ''} ${tab.id === 'action' ? 'is-attention' : ''}`} aria-current={activeTab === tab.id ? 'page' : undefined} onClick={() => setActiveTab(tab.id)}>
            <span>{tab.label}</span><span className="ci-tab-count">{tab.count}</span>
          </button>)}
        </nav>
        {list.length === 0 ? <EmptyState title={emptyCopy[0]} message={emptyCopy[1]} /> : <div className="ci-interview-list">
          {list.map(iv => <InterviewRecord key={iv.id} interview={iv} talents={talents} now={now} preferredTimezone={preferredTimezone} isPending={activeTab === 'inflight' || activeTab === 'action'} isPast={activeTab === 'past'} onOpen={() => setDetailsInterview(iv)} onCancel={() => handleCancel(iv)} onReschedule={() => handleReschedule(iv)} onRate={() => openRatingModal(iv)} onAcceptCounter={() => answerCounter(iv, true)} onDeclineCounter={() => answerCounter(iv, false)} busy={answering === String(iv.id)} needsAnswer={awaitingClientAnswer(iv)} />)}
        </div>}
      </section>

      {detailsInterview && <InterviewDetails interview={detailsInterview} talent={talents.find(t => t.id === detailsInterview.talentId)} preferredTimezone={preferredTimezone} onClose={() => setDetailsInterview(null)} onCancel={() => { setDetailsInterview(null); handleCancel(detailsInterview); }} onReschedule={() => { setDetailsInterview(null); handleReschedule(detailsInterview); }} />}

      {ratingModalOpen && selectedInterview && <div className="ci-modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setRatingModalOpen(false); }}><section className="ci-rating-modal" role="dialog" aria-modal="true" aria-labelledby="ci-rating-title">
        <button className="ci-dialog-close" type="button" onClick={() => setRatingModalOpen(false)} aria-label="Close feedback">×</button><div className="ci-modal-kicker">INTERVIEW FEEDBACK</div><h2 id="ci-rating-title">How did the conversation go?</h2><p>Your feedback helps your Kongila account manager coordinate next steps.</p>
        <div className="ci-stars" role="group" aria-label="Rating out of five">{[1,2,3,4,5].map(star => <button key={star} type="button" aria-label={`${star} star${star === 1 ? '' : 's'}`} aria-pressed={star <= clientRating} onClick={() => setClientRating(star)}>{star <= clientRating ? '★' : '☆'}</button>)}</div>
        <label className="ci-feedback-label">Optional notes<textarea value={clientFeedback} onChange={e => setClientFeedback(e.target.value)} placeholder="Share any highlights or concerns…" /></label>
        <div className="ci-modal-actions"><button className="ci-button-secondary" type="button" onClick={() => setRatingModalOpen(false)}>Cancel</button><button className="ci-button-primary" type="button" onClick={submitRating} disabled={!clientRating}>Save feedback</button></div>
      </section></div>}
    </main>
  );
}

function Metric({ label, value, tone }: { label: string; value: number; tone: string }) {
  return <div className={`ci-metric ci-tone-${tone}`}><span className="ci-metric-dot" aria-hidden="true" /><div><strong>{value}</strong><span>{label}</span></div></div>;
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return <div className="ci-empty"><div className="ci-empty-mark" aria-hidden="true"><span>◷</span></div><div><h2>{title}</h2><p>{message}</p></div></div>;
}

function InterviewRecord({ interview, talents, now, preferredTimezone, isPending, isPast, onOpen, onCancel, onReschedule, onRate, onAcceptCounter, onDeclineCounter, busy, needsAnswer }: {
  interview: Interview; talents: TalentProfile[]; now: Date; preferredTimezone?: string; isPending: boolean; isPast: boolean; onOpen: () => void; onCancel: () => void; onReschedule: () => void; onRate: () => void; onAcceptCounter: () => void; onDeclineCounter: () => void; busy: boolean; needsAnswer: boolean;
}) {
  const talent: any = talents.find(t => t.id === interview.talentId);
  const startMs = interviewStartMs(interview);
  const trail = interviewTrail(interview.status, 'client', interview);
  const stage = normalizeInterviewStage(interview.status as string);
  const canModify = !isPast && !isPastInterviewStatus(interview.status as string);
  const zone = preferredTimezone || interview.clientTimezone || interview.scheduledTimezone || viewerTimeZone();
  const timing = whenForClient(interview, preferredTimezone);
  // This read `!isPast && ... && isConfirmedInterview(...)`, which cannot
  // both hold: a confirmed interview whose time has passed is in the Past
  // tab by definition, so isPast was always true wherever the rest matched
  // and the button never rendered once. The email asking the client how it
  // went pointed at a form nobody could open.
  const canRate = !isPending
    && startMs < now.getTime()
    && ['held', 'completed'].includes(stage);
  const proposed = (interview as any).proposedTime || (interview as any).proposed_time;
  const proposedZone = interview.clientTimezone || viewerTimeZone();
  const proposedSlots: string[] = Array.isArray((interview as any).proposedSlots) ? (interview as any).proposedSlots : [];
  const wasConfirmed = isConfirmedInterview(interview.status as string) && Boolean((interview as any).rescheduleRequested);
  const currentWhen = interviewInstant(interview) ? formatInstantInZone(interviewInstant(interview)!, proposedZone) : null;
  const name = interview.talentName || 'Candidate';
  const initials = name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase();
  const statusLabel = trail.label || String(interview.status).replace(/_/g, ' ');
  const role = roleForInterview(interview.title);

  return <article className={`ci-record ${needsAnswer ? 'is-needs-answer' : ''}`}>
    <div className="ci-record-main">
      <button type="button" className="ci-person ci-record-open" onClick={onOpen} aria-label={`View interview details for ${name}`}>
        <span className="ci-avatar">{interview.talentAvatar || talent?.avatar ? <img src={interview.talentAvatar || talent?.avatar} alt="" /> : initials}</span>
        <span className="ci-person-copy"><strong>{name}</strong><span title={role}>{role}</span></span>
      </button>
      <div className="ci-record-time"><span className="ci-time-icon" aria-hidden="true">◷</span><div><strong>{timing.viewer || 'Time to be confirmed'}</strong>{timing.other && <span>{timing.other}</span>}<small>{interview.durationMinutes ? `${interview.durationMinutes} min` : 'Duration pending'} · {zone}</small></div></div>
      <div className="ci-record-status"><span className={`ci-status-dot ci-status-${statusTone(stage)}`} /><div><strong>{statusLabel}</strong><span>{trail.detail}</span></div></div>
      <div className="ci-record-actions"><button type="button" className="ci-view-button" onClick={onOpen}>View details</button>{(canModify || talent) && <details className="ci-actions-menu"><summary aria-label={`More actions for ${name}`} title="More actions">•••</summary><div className="ci-actions-popover">
        {canModify && <><button type="button" onClick={onReschedule}>Request a new time</button><button type="button" className="is-danger" onClick={onCancel}>Cancel interview</button></>}
        {talent && <button type="button" onClick={onOpen}>Candidate details</button>}
      </div></details>}</div>
    </div>
    {needsAnswer && proposed && <div className="ci-counter-card"><div className="ci-counter-copy"><span className="ci-counter-eyebrow">{wasConfirmed ? 'CANDIDATE REQUESTED A CHANGE' : 'CANDIDATE PROPOSED A TIME'}</span><strong>{formatInstantInZone(proposed, proposedZone)}</strong>{currentWhen && <small>Current time: {currentWhen}</small>}{(interview as any).rescheduleReason && <p>“{(interview as any).rescheduleReason}”</p>}</div><div className="ci-counter-actions"><button type="button" className="ci-button-secondary" disabled={busy} onClick={onDeclineCounter}>Suggest another time</button><button type="button" className="ci-button-primary" disabled={busy} onClick={onAcceptCounter}>{busy ? 'Saving…' : 'Accept this time'}</button></div><p className="ci-counter-note">If you decline, Kongila will coordinate another option. An already confirmed time stays in place until a change is agreed.</p></div>}
    {!isPast && proposedSlots.length > 1 && !isConfirmedInterview(interview.status as string) && <div className="ci-proposed-slots"><span>YOUR PREFERRED TIMES</span>{proposedSlots.map((slot, i) => <span className={i === 0 ? 'is-first' : ''} key={slot}>{formatInstantInZone(slot, proposedZone)}{i === 0 ? ' · first choice' : ''}</span>)}</div>}
    {canRate && <div className="ci-record-footer"><span>The scheduled time has passed. Add your feedback when you’re ready.</span><button type="button" className="ci-button-primary" onClick={onRate}>Mark complete & give feedback</button></div>}
    {!isPast && !canRate && interview.meetingLink && !isPending && <div className="ci-record-footer"><span>Joining details are ready</span><a className="ci-join-button" href={interview.meetingLink} target="_blank" rel="noreferrer">Join video call ↗</a></div>}
  </article>;
}

function roleForInterview(title?: string) {
  const clean = String(title || '').replace(/^interview\s*:\s*/i, '').replace(/^interview\s+(with|for)\s+/i, '').trim();
  const roleMarker = clean.toLowerCase().lastIndexOf(' for ');
  return roleMarker >= 0 ? clean.slice(roleMarker + 5).trim() || 'Hiring request' : clean || 'Hiring request';
}

function statusTone(stage: string) {
  if (stage === 'completed') return 'green';
  if (stage.includes('declined') || stage === 'cancelled' || stage === 'expired') return 'muted';
  if (stage === 'talent_countered') return 'amber';
  if (stage === 'scheduled' || stage === 'rescheduled' || stage === 'talent_accepted') return 'green';
  if (stage === 'client_requested' || stage === 'sent_to_talent') return 'blue';
  return 'violet';
}

function whenForClient(interview: any, preferredTimezone?: string) {
  const iso = interviewInstant(interview);
  const clientZone = preferredTimezone || interview?.clientTimezone || interview?.client_timezone || viewerTimeZone();
  const talentZone = interview?.talentTimezone || interview?.talent_timezone || null;
  return formatForBothParties(iso, clientZone, talentZone, `${interview?.talentName || 'candidate'}'s time`);
}

function InterviewDetails({ interview, talent, preferredTimezone, onClose, onCancel, onReschedule }: { interview: Interview; talent: any; preferredTimezone?: string; onClose: () => void; onCancel: () => void; onReschedule: () => void }) {
  const trail = interviewTrail(interview.status, 'client', interview);
  const zone = preferredTimezone || interview.clientTimezone || interview.scheduledTimezone || viewerTimeZone();
  const instant = interviewInstant(interview);
  const name = interview.talentName || 'Candidate';
  const initials = name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase();
  const canModify = !isPastInterviewStatus(interview.status as string);
  return <div className="ci-modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><section className="ci-details-modal" role="dialog" aria-modal="true" aria-labelledby="ci-detail-title">
    <button className="ci-dialog-close" type="button" onClick={onClose} aria-label="Close interview details">×</button>
    <div className="ci-modal-kicker">INTERVIEW DETAILS</div>
    <div className="ci-detail-person"><span className="ci-avatar ci-avatar-large">{interview.talentAvatar || talent?.avatar ? <img src={interview.talentAvatar || talent?.avatar} alt="" /> : initials}</span><div><h2 id="ci-detail-title">{name}</h2><p>{roleForInterview(interview.title)}</p></div></div>
    <div className="ci-detail-summary"><div><span>DATE & TIME</span><strong>{instant ? formatInstantInZone(instant, zone) : 'To be confirmed'}</strong><small>{zone}{interview.durationMinutes ? ` · ${interview.durationMinutes} minutes` : ''}</small></div><div><span>STATUS</span><strong>{trail.label || String(interview.status).replace(/_/g, ' ')}</strong><small>{trail.detail}</small></div></div>
    {interview.notes && <div className="ci-detail-notes"><span>NOTES</span><p>{interview.notes}</p></div>}
    {interview.meetingLink && <a className="ci-join-button ci-detail-join" href={interview.meetingLink} target="_blank" rel="noreferrer">Open joining details ↗</a>}
    <div className="ci-detail-timeline"><h3>Request status</h3><div className="ci-detail-timeline-row"><span className={`ci-status-dot ci-status-${statusTone(normalizeInterviewStage(interview.status as string))}`}/><div><strong>{trail.label || 'Current status'}</strong><p>{trail.detail}</p></div></div><small>Request created {interview.createdAt ? new Date(interview.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'}</small></div>
    <div className="ci-modal-actions"><button className="ci-button-secondary" type="button" onClick={onClose}>Close</button>{canModify && (isOpenInterview(interview.status as string) || normalizeInterviewStage(interview.status as string) === 'confirmed') ? <><button className="ci-button-secondary" type="button" onClick={onReschedule}>Request new time</button><button className="ci-button-danger" type="button" onClick={onCancel}>Cancel interview</button></> : null}</div>
  </section></div>;
}
