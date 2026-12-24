/**
 * Interviews, admin side.
 *
 * What this replaces: a page of summary tiles, a "waiting on you" card and
 * one long table of every interview ever held, with the action buttons —
 * Join, Mark as held, Did not happen, Approve, Reject — packed into the
 * last column at 10px.
 *
 * Three things were missing from it rather than merely cramped.
 *
 * **Recording an evaluation was a window.prompt.** The service has
 * `recordInterviewEvaluation`, the route has `action: 'evaluate'`, and the
 * database constrains the answer to Proceed to Hire, No Fit or Hold. The
 * interface asked for it as free text in a browser dialog, so the one field
 * with a fixed set of values was the one typed by hand.
 *
 * **Generating a joining room was unreachable.** `ensureInterviewMeetingLink`
 * and `action: 'generate_link'` both exist. Nothing in the portal called
 * them, so a confirmed interview with no link stayed that way.
 *
 * **Nothing said which interviews had already happened and were waiting on
 * a decision.** That is the question this screen is opened to answer and it
 * had no answer: a held interview sat in the same table as everything else.
 *
 * The lanes, the attention groups and the one action per state come from
 * `interviewBoard.ts`, which reads the stage table in `interviews.ts` rather
 * than deciding any of it here.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  placeInterview, interviewMetrics, attentionGroups, nextAction, meetingState,
  interviewTime, sortInterviews, matchesInterviewFilters, hasInterviewFilters,
  EMPTY_INTERVIEW_FILTERS, describeInterviewStage
} from '@kongila/workflows';
import type { InterviewFilters, InterviewSort } from '@kongila/workflows';
import { paginate, pageSummary, readFilters, queryHasFilters } from '@kongila/analytics';
import { formatInstantInZone, viewerTimeZone } from '@kongila/utils';
import { apiFetch } from '../lib/apiFetch';
import {
  WorkspaceHeader, MetricRow, FilterBar, FilterSelect, ErrorBanner, EmptyState,
  TableSkeleton, TableFooter, StandingPill, NotSet,
  input, quietButton, inlineLink, surface, ACCENT, INK, SUBTLE, FAINT, LINE, WARN, DANGER
} from './workspace/kit';
import type { Tone } from './workspace/kit';

const PAGE_SIZE = 20;

const LANE_TONE: Record<string, Tone> = {
  attention: { fg: '#9A3412', bg: '#FFF7ED', border: '#FDBA74' },
  upcoming: { fg: '#1D4ED8', bg: '#EFF6FF', border: '#BFDBFE' },
  evaluation: { fg: '#6D28D9', bg: '#F5F3FF', border: '#DDD6FE' },
  completed: { fg: '#047857', bg: '#ECFDF5', border: '#A7F3D0' },
  closed: { fg: '#475569', bg: '#F1F5F9', border: '#CBD5E1' }
};

/** The three the database permits, and nothing else. */
const RECOMMENDATIONS = ['Proceed to Hire', 'No Fit', 'Hold'] as const;

export default function InterviewsWorkspace({
  interviews,
  loading,
  error,
  onReload,
  onSendToTalent,
  onDecline,
  onApproveReschedule,
  onRejectReschedule,
  permissions = [],
  urlQuery,
  onQueryConsumed
}: {
  interviews: any[];
  loading?: boolean;
  error?: string | null;
  onReload: () => void | Promise<void>;
  onSendToTalent: (interview: any) => void;
  onDecline: (interview: any) => void;
  onApproveReschedule: (interview: any) => void;
  onRejectReschedule: (interview: any) => void;
  permissions?: string[];
  urlQuery?: Record<string, unknown>;
  onQueryConsumed?: () => void;
}) {
  const [filters, setFilters] = useState<InterviewFilters>(
    () => readFilters(EMPTY_INTERVIEW_FILTERS, (urlQuery || {}) as any)
  );
  const [sort, setSort] = useState<InterviewSort>('board');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /** The one open form. Only ever one, so two cannot disagree. */
  const [form, setForm] = useState<
    { kind: 'held' | 'missed' | 'evaluate'; interview: any } | null
  >(null);

  useEffect(() => {
    if (onQueryConsumed && queryHasFilters(EMPTY_INTERVIEW_FILTERS, (urlQuery || {}) as any)) {
      onQueryConsumed();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { setPage(0); }, [filters, sort]);

  const zone = viewerTimeZone();
  const metrics = useMemo(() => interviewMetrics(interviews), [interviews]);
  const groups = useMemo(() => attentionGroups(interviews), [interviews]);
  const clients = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of interviews || []) {
      const id = String(i?.clientId || i?.client_id || '');
      if (id && !seen.has(id)) seen.set(id, i?.clientName || i?.client_name || id);
    }
    return [...seen].map(([value, label]) => ({ value, label }));
  }, [interviews]);

  const visible = useMemo(
    () => sortInterviews((interviews || []).filter(i => matchesInterviewFilters(i, filters)), sort),
    [interviews, filters, sort]
  );
  const paged = paginate(visible, page, PAGE_SIZE);
  const patch = (next: Partial<InterviewFilters>) => setFilters(c => ({ ...c, ...next }));

  /**
   * Every write goes to the route that owns it, and the screen shows what
   * the server said rather than what was hoped for.
   */
  const post = async (body: any, success: string) => {
    setBusy(body.interviewId);
    setProblem(null);
    setNotice(null);
    try {
      const response = await apiFetch('/api/interviews/schedule', {
        method: 'POST',
        body: JSON.stringify(body)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `That was not saved (${response.status}).`);
      setNotice(success);
      setForm(null);
      await onReload();
    } catch (cause: any) {
      setProblem(cause?.message || 'That did not save.');
    } finally {
      setBusy(null);
    }
  };

  const can = (permission: string) => permissions.length === 0 || permissions.includes(permission);

  return (
    <div>
      <WorkspaceHeader
        title="Interviews"
        subtitle={metrics.today > 0
          ? `${metrics.today} ${metrics.today === 1 ? 'interview' : 'interviews'} today. Ordered so what needs doing comes first.`
          : 'Ordered so what needs doing comes first.'}
        actions={<button type="button" onClick={() => void onReload()} style={quietButton}>Refresh</button>}
      />

      {error && <ErrorBanner message={error} onRetry={() => void onReload()} />}
      {problem && <ErrorBanner message={problem} onRetry={() => setProblem(null)} retryLabel="Dismiss" />}
      {notice && (
        <div role="status" style={{
          margin: '0 0 16px', padding: '11px 14px', borderRadius: 10,
          border: '1px solid #A7F3D0', background: '#ECFDF5', color: '#047857', fontSize: 13
        }}>
          {notice}
        </div>
      )}

      <MetricRow
        activeKey={hasInterviewFilters(filters) ? filters.lane || '' : 'all'}
        onPick={key => (key === 'all'
          ? setFilters(EMPTY_INTERVIEW_FILTERS)
          : patch({ lane: filters.lane === key ? '' : key }))}
        minWidth={160}
        metrics={[
          { key: 'all', label: 'All interviews', value: metrics.total,
            hint: metrics.today > 0 ? `${metrics.today} today` : undefined },
          { key: 'attention', label: 'Needs attention', value: metrics.attention,
            warn: metrics.attention > 0, hint: 'Waiting on somebody here' },
          { key: 'upcoming', label: 'Upcoming', value: metrics.upcoming,
            hint: 'Agreed or in flight' },
          { key: 'evaluation', label: 'Awaiting evaluation', value: metrics.evaluation,
            warn: metrics.evaluation > 0, hint: 'Held, no decision yet' },
          { key: 'completed', label: 'Completed', value: metrics.completed },
          { key: 'closed', label: 'Closed', value: metrics.closed }
        ]}
      />

      {/* The attention lane, split by the job rather than served as one
          list of everything that is late. */}
      {groups.length > 0 && !hasInterviewFilters(filters) && (
        <div style={{ ...surface, padding: '16px 18px', marginBottom: 18 }}>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: INK, marginBottom: 12 }}>
            Needs attention
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {groups.map(group => (
              <div key={group.key} style={{
                display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
                padding: '11px 13px', borderRadius: 10, border: `1px solid ${LINE}`
              }}>
                <span style={{
                  minWidth: 34, textAlign: 'center', fontSize: 17, fontWeight: 800, color: WARN
                }}>
                  {group.interviews.length}
                </span>
                <div style={{ flex: '1 1 320px', minWidth: 240 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: INK }}>{group.label}</div>
                  <div style={{ fontSize: 12, color: SUBTLE, marginTop: 2, lineHeight: 1.5 }}>
                    {group.detail}
                  </div>
                </div>
                <button type="button" style={quietButton}
                  onClick={() => patch({ lane: 'attention', stage: groupStage(group.key) })}>
                  Show these
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <FilterBar>
        <input
          value={filters.search}
          onChange={e => patch({ search: e.target.value })}
          placeholder="Candidate, client, role…"
          aria-label="Search interviews"
          style={{ ...input, flex: '1 1 240px', minWidth: 200 }}
        />
        <FilterSelect label="Any lane" value={filters.lane}
          onChange={value => patch({ lane: value })}
          options={[
            { value: 'attention', label: 'Needs attention' },
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'evaluation', label: 'Awaiting evaluation' },
            { value: 'completed', label: 'Completed' },
            { value: 'closed', label: 'Closed' }
          ]} />
        <FilterSelect label="Any client" value={filters.client} hideWhenSingle
          onChange={value => patch({ client: value })} options={clients} maxWidth={200} />
        <select value={sort} onChange={e => setSort(e.target.value as InterviewSort)}
          aria-label="Sort" style={{ ...input, width: 'auto' }}>
          <option value="board">Needs doing first</option>
          <option value="soonest">Soonest first</option>
          <option value="latest">Most recent first</option>
          <option value="candidate">Candidate name</option>
        </select>
        {hasInterviewFilters(filters) && (
          <button type="button" onClick={() => setFilters(EMPTY_INTERVIEW_FILTERS)} style={quietButton}>
            Clear filters
          </button>
        )}
      </FilterBar>

      {loading && (interviews || []).length === 0 && !error ? (
        <TableSkeleton rows={5} columns={[260, 170, 140, 120, 150]} />
      ) : (interviews || []).length === 0 ? (
        <EmptyState
          title="No interviews yet"
          body="An interview appears here once a client asks for one, or operations arranges a vetting call."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          title="Nothing matches those filters"
          body="Widen the search, or clear the filters to see every interview again."
          action={{ label: 'Clear filters', onClick: () => setFilters(EMPTY_INTERVIEW_FILTERS) }}
        />
      ) : (
        <>
          <div style={{ display: 'grid', gap: 10 }}>
            {paged.rows.map(interview => (
              <InterviewCard
                key={interview.id}
                interview={interview}
                zone={zone}
                busy={busy === interview.id}
                can={can}
                onPrimary={() => runPrimary(interview)}
                onSend={() => onSendToTalent(interview)}
                onDecline={() => onDecline(interview)}
                onApproveReschedule={() => onApproveReschedule(interview)}
                onRejectReschedule={() => onRejectReschedule(interview)}
                onMissed={() => setForm({ kind: 'missed', interview })}
                onEvaluate={() => setForm({ kind: 'evaluate', interview })}
                onGenerateLink={() => void post(
                  { action: 'generate_link', interviewId: interview.id },
                  'A joining room was created and both sides can see it.'
                )}
              />
            ))}
          </div>

          <TableFooter
            summary={pageSummary(paged, (interviews || []).length)}
            page={paged.page}
            pageCount={paged.pageCount}
            onPage={setPage}
          />
        </>
      )}

      {form && (
        <ActionDialog
          form={form}
          busy={busy === form.interview.id}
          onClose={() => setForm(null)}
          onHeld={note => void post(
            { action: 'complete', interviewId: form.interview.id, held: true, note: note || undefined },
            'Recorded as held. It is now waiting on an evaluation.'
          )}
          onMissed={(attendanceStatus, note) => void post(
            {
              action: 'complete', interviewId: form.interview.id, held: false,
              attendanceStatus, note: note || undefined
            },
            'Recorded as not held.'
          )}
          onEvaluate={(recommendation, notes) => void post(
            { action: 'evaluate', interviewId: form.interview.id, recommendation, notes: notes || undefined },
            'Evaluation recorded.'
          )}
        />
      )}
    </div>
  );

  function runPrimary(interview: any) {
    const action = nextAction(interview);
    if (!action) return;
    if (action.key === 'send') return onSendToTalent(interview);
    if (action.key === 'held') return setForm({ kind: 'held', interview });
    if (action.key === 'evaluate') return setForm({ kind: 'evaluate', interview });
    if (action.key === 'join') {
      const link = meetingState(interview).link;
      if (link) window.open(link, '_blank', 'noopener');
    }
  }
}

/** Which stage each attention group stands for, so "Show these" filters to it. */
function groupStage(key: string): string {
  if (key === 'requests') return '';
  if (key === 'unconfirmed') return 'confirmed';
  if (key === 'no_show') return 'no_show';
  return '';
}

function InterviewCard({
  interview, zone, busy, can,
  onPrimary, onSend, onDecline, onApproveReschedule, onRejectReschedule,
  onMissed, onEvaluate, onGenerateLink
}: any) {
  const placed = placeInterview(interview);
  const stage = describeInterviewStage(placed.stage, 'client');
  const tone = LANE_TONE[placed.lane];
  const action = nextAction(interview);
  const meeting = meetingState(interview);
  const at = interviewTime(interview);
  const rescheduleWanted = Boolean(interview?.rescheduleRequested);

  return (
    <div style={{ ...surface, padding: '15px 17px' }}>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {/* Who and what. */}
        <div style={{ flex: '1 1 320px', minWidth: 260 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14.5, fontWeight: 800, color: INK }}>
              {interview.talentName || interview.talent_name || 'Candidate'}
            </span>
            <StandingPill label={stage.label} reasons={[placed.reason]} tone={tone} />
          </div>
          <div style={{ fontSize: 12.5, color: SUBTLE, marginTop: 4 }}>
            {interview.title || 'Interview'}
            {(interview.clientName || interview.client_name)
              ? ` · ${interview.clientName || interview.client_name}`
              : ''}
          </div>
          <div style={{ fontSize: 12, color: FAINT, marginTop: 5 }}>
            {at !== null
              ? formatInstantInZone(new Date(at).toISOString(), zone)
              : <NotSet>No time set</NotSet>}
            {interview.durationMinutes ? ` · ${interview.durationMinutes} min` : ''}
            {interview.interviewType ? ` · ${interview.interviewType}` : ''}
          </div>
        </div>

        {/* The room, said honestly. */}
        <div style={{ flex: '0 1 220px', minWidth: 180 }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', color: SUBTLE }}>
            Joining
          </div>
          <div style={{ fontSize: 12.5, color: INK, marginTop: 3 }}>
            {meeting.link
              ? <a href={meeting.link} target="_blank" rel="noreferrer" style={{ color: ACCENT, fontWeight: 600 }}>
                  {meeting.label}
                </a>
              : <span style={{ color: meeting.state === 'missing' ? WARN : FAINT }}>{meeting.label}</span>}
          </div>
          {/* A room exists. Whether anybody joined it is not something this
              platform can know — see the note in interviewBoard.ts. */}
          {meeting.state === 'ready' && (
            <div style={{ fontSize: 11, color: FAINT, marginTop: 3 }}>Attendance not confirmed</div>
          )}
          {meeting.state === 'missing' && can('interviews.manage') && (
            <button type="button" onClick={onGenerateLink} disabled={busy}
              style={{ ...inlineLink, fontSize: 12, marginTop: 4 }}>
              {busy ? 'Creating…' : 'Create a room'}
            </button>
          )}
        </div>

        {/* One primary action, and the rest kept apart from it. */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {action && can('interviews.manage') && (
            <button type="button" onClick={onPrimary} disabled={busy} style={{
              padding: '8px 15px', borderRadius: 9, border: 'none', cursor: busy ? 'wait' : 'pointer',
              background: action.tone === 'primary' ? ACCENT : 'transparent',
              color: action.tone === 'primary' ? '#fff' : ACCENT,
              boxShadow: action.tone === 'primary' ? 'none' : `inset 0 0 0 1px ${LINE}`,
              fontSize: 13, fontWeight: 700
            }}>
              {action.label}
            </button>
          )}
          {placed.stage === 'confirmed' && at !== null && at < Date.now() && can('interviews.manage') && (
            <button type="button" onClick={onMissed} disabled={busy} style={quietButton}>
              Did not happen
            </button>
          )}
          {(placed.stage === 'client_requested' || placed.stage === 'admin_reviewing') && can('interviews.manage') && (
            <button type="button" onClick={onDecline} disabled={busy}
              style={{ ...quietButton, color: DANGER, borderColor: '#FCA5A5' }}>
              Decline
            </button>
          )}
          {placed.lane === 'completed' && can('interviews.manage') && (
            <button type="button" onClick={onEvaluate} disabled={busy} style={quietButton}>
              Update evaluation
            </button>
          )}
        </div>
      </div>

      {/* A reschedule the candidate asked for, with its answer in place. */}
      {rescheduleWanted && (
        <div style={{
          marginTop: 12, padding: '10px 12px', borderRadius: 9,
          border: '1px solid #FDE68A', background: '#FFFBEB',
          display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center'
        }}>
          <div style={{ flex: '1 1 300px', fontSize: 12.5, color: '#92400E' }}>
            A move was asked for
            {interview.proposedNewDate ? `: ${interview.proposedNewDate} ${interview.proposedNewTime || ''}` : ''}
            {interview.rescheduleReason ? ` — ${interview.rescheduleReason}` : ''}
          </div>
          {interview.rescheduleRequestedBy === 'talent' && interview.clientId ? (
            <span style={{ fontSize: 11.5, fontWeight: 700, color: '#92400E' }}>
              With the client to answer
            </span>
          ) : can('interviews.manage') && (
            <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={onApproveReschedule} disabled={busy} style={quietButton}>Approve</button>
              <button type="button" onClick={onRejectReschedule} disabled={busy}
                style={{ ...quietButton, color: DANGER, borderColor: '#FCA5A5' }}>Reject</button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The forms that used to be `window.prompt`.
 *
 * The recommendation is a choice of three because the database permits
 * three — `interviews_admin_outcome_check`. Typing it by hand into a
 * browser dialog meant the one field with a fixed set of values was the one
 * most likely to be rejected.
 */
function ActionDialog({ form, busy, onClose, onHeld, onMissed, onEvaluate }: any) {
  const [note, setNote] = useState('');
  const [recommendation, setRecommendation] = useState<string>(RECOMMENDATIONS[0]);
  const [attendance, setAttendance] = useState('candidate_no_show');

  const titles: Record<string, string> = {
    held: 'Mark as held',
    missed: 'Record that it did not happen',
    evaluate: 'Record the evaluation'
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={titles[form.kind]} style={{
      position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 1300,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        ...surface, padding: 24, width: '100%', maxWidth: 520, maxHeight: '86vh', overflowY: 'auto'
      }}>
        <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: INK }}>{titles[form.kind]}</h3>
        <p style={{ margin: '6px 0 18px', fontSize: 12.5, color: SUBTLE, lineHeight: 1.6 }}>
          {form.interview.talentName || 'The candidate'} · {form.interview.title || 'Interview'}
        </p>

        {form.kind === 'held' && (
          <p style={{
            margin: '0 0 14px', padding: '10px 12px', borderRadius: 9,
            border: `1px solid ${LINE}`, fontSize: 12.5, color: SUBTLE, lineHeight: 1.6
          }}>
            This records that you confirmed it took place. Kongila has no automatic
            attendance signal — a joining room says a room exists, not that anybody
            used it — so your confirmation is the record.
          </p>
        )}

        {form.kind === 'missed' && (
          <>
            <Label>What happened</Label>
            <select value={attendance} onChange={e => setAttendance(e.target.value)}
              style={{ ...input, width: '100%', marginBottom: 14 }}>
              <option value="candidate_no_show">The candidate did not attend</option>
              <option value="interviewer_no_show">The interviewer did not attend</option>
              <option value="both_no_show">Neither side attended</option>
              <option value="unknown">Not known</option>
            </select>
          </>
        )}

        {form.kind === 'evaluate' && (
          <>
            <Label>Recommendation</Label>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
              {RECOMMENDATIONS.map(option => (
                <button key={option} type="button" onClick={() => setRecommendation(option)}
                  style={{
                    padding: '8px 14px', borderRadius: 9, fontSize: 13, fontWeight: 700,
                    cursor: 'pointer',
                    border: `1px solid ${recommendation === option ? ACCENT : LINE}`,
                    background: recommendation === option ? 'var(--kongila-blue-glow)' : 'transparent',
                    color: recommendation === option ? ACCENT : INK
                  }}>
                  {option}
                </button>
              ))}
            </div>
          </>
        )}

        <Label>{form.kind === 'evaluate' ? 'Notes' : 'Note'} (optional)</Label>
        <textarea value={note} onChange={e => setNote(e.target.value)} rows={4}
          style={{ ...input, width: '100%', fontFamily: 'inherit', resize: 'vertical' }} />

        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <button type="button" disabled={busy} style={{
            flex: 1, padding: '11px 16px', borderRadius: 10, border: 'none',
            background: ACCENT, color: '#fff', fontSize: 13.5, fontWeight: 700,
            cursor: busy ? 'wait' : 'pointer'
          }} onClick={() => {
            if (form.kind === 'held') onHeld(note.trim());
            else if (form.kind === 'missed') onMissed(attendance, note.trim());
            else onEvaluate(recommendation, note.trim());
          }}>
            {busy ? 'Saving…' : titles[form.kind]}
          </button>
          <button type="button" onClick={onClose} disabled={busy} style={quietButton}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <label style={{
      display: 'block', fontSize: 11, fontWeight: 800, textTransform: 'uppercase',
      letterSpacing: '0.06em', color: SUBTLE, marginBottom: 6
    }}>
      {children}
    </label>
  );
}
