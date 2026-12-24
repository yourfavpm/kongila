/**
 * Interviews, admin side.
 *
 * A drop-in for InterviewManagementWorkspace: same props, same handlers,
 * every capability it had. What changes is where the reading comes from and
 * how the screen is built.
 *
 * **The lanes are not decided here.** `interviewBoard.ts` places each
 * interview, and it does so by asking the stage table in `interviews.ts`
 * who a stage is waiting on, rather than listing stage names in the
 * component. So `talent_countered` is not in the attention queue — the
 * stage table puts it with the client, because the time on the table came
 * from the candidate and operations answering on the client's behalf would
 * be deciding the client's own interview for them. That is a rule with a
 * reason, in one place, with tests on it.
 *
 * **The attention queue is split by the job.** One banner saying "19 items
 * need operational attention" is a number; "6 requests to review, 11 did
 * these happen, 2 no-shows to resolve" is a morning's work in order.
 *
 * **A joining room is never reported as attendance.** Kongila builds a
 * Jitsi room from the interview id against MEETING_ROOM_HOST, which
 * defaults to the public meet.jit.si. That instance emits no webhooks and
 * exposes no attendance API, so a link means a room exists and nothing
 * more — not even once its time has passed. Whether an interview happened
 * is something a person states, and the card says "Attendance not
 * confirmed" until one does.
 *
 * It also uses components/workspace/kit, so this screen matches the client
 * pipeline, the talent pipeline and hiring requests instead of carrying a
 * fourth private set of colours.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  placeInterview, interviewMetrics, attentionGroups, nextAction, meetingState,
  interviewTime, sortInterviews, matchesInterviewFilters, hasInterviewFilters,
  EMPTY_INTERVIEW_FILTERS, describeInterviewStage, normalizeInterviewStage,
  awaitingAttendanceRecord
} from '@kongila/workflows';
import type { InterviewFilters, InterviewSort } from '@kongila/workflows';
import { paginate, pageSummary, readFilters, queryHasFilters } from '@kongila/analytics';
import { formatInstantInZone, viewerTimeZone } from '@kongila/utils';
import {
  WorkspaceHeader, MetricRow, FilterBar, FilterSelect, ErrorBanner, EmptyState,
  TableSkeleton, TableFooter, StandingPill, NotSet,
  input, quietButton, surface, ACCENT, INK, SUBTLE, FAINT, LINE, WARN, DANGER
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

/** The three interviews_admin_outcome_check permits, and nothing else. */
const RECOMMENDATIONS = ['Proceed to Hire', 'No Fit', 'Hold'];

const NO_SHOW_REASONS = [
  { value: 'candidate_no_show', label: 'The candidate did not attend' },
  { value: 'interviewer_no_show', label: 'The interviewer did not attend' },
  { value: 'both_no_show', label: 'Neither side attended' },
  { value: 'unknown', label: 'Could not be established' }
];

type FormKind = 'decline' | 'cancel' | 'held' | 'no-show' | 'evaluation';

export interface InterviewsWorkspaceProps {
  interviews: any[];
  saving?: boolean;
  loading?: boolean;
  error?: string | null;
  onReload?: () => void | Promise<void>;
  onSend: (row: any) => void;
  onDecline: (row: any, reason: string) => void;
  onAttendance: (row: any, held: boolean, note: string, attendanceStatus?: string) => void;
  onEvaluate: (row: any, recommendation: string, notes: string) => void;
  onGenerateLink: (row: any) => void;
  onCancel: (row: any, reason: string) => void;
  onApproveReschedule: (row: any) => void;
  onRejectReschedule: (row: any) => void;
  /** So a link from the dashboard can arrive carrying a filter. */
  urlQuery?: Record<string, unknown>;
  onQueryConsumed?: () => void;
}

/** Shown in the reader's own zone, preferring the one the interview was set in. */
function whenLabel(row: any): string {
  const at = interviewTime(row);
  if (at === null) return 'Time not set';
  const zone = row?.scheduledTimezone || row?.scheduled_timezone
    || row?.clientTimezone || viewerTimeZone();
  try {
    return formatInstantInZone(new Date(at).toISOString(), zone);
  } catch {
    return new Date(at).toLocaleString();
  }
}

function initials(name: unknown): string {
  return String(name || '?').trim().split(/\s+/).slice(0, 2)
    .map(part => part[0] || '').join('').toUpperCase() || '?';
}

export default function InterviewsWorkspace({
  interviews,
  saving,
  loading,
  error,
  onReload,
  onSend,
  onDecline,
  onAttendance,
  onEvaluate,
  onGenerateLink,
  onCancel,
  onApproveReschedule,
  onRejectReschedule,
  urlQuery,
  onQueryConsumed
}: InterviewsWorkspaceProps) {
  const [filters, setFilters] = useState<InterviewFilters>(
    () => readFilters(EMPTY_INTERVIEW_FILTERS, (urlQuery || {}) as any)
  );
  const [sort, setSort] = useState<InterviewSort>('board');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState<{ kind: FormKind; row: any } | null>(null);

  useEffect(() => {
    if (onQueryConsumed && queryHasFilters(EMPTY_INTERVIEW_FILTERS, (urlQuery || {}) as any)) {
      onQueryConsumed();
    }
    // Once, on arrival. Re-running would fight the clear it performs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { setPage(0); }, [filters, sort]);

  const rows = interviews || [];
  const metrics = useMemo(() => interviewMetrics(rows), [rows]);
  const groups = useMemo(() => attentionGroups(rows), [rows]);

  const clients = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of rows) {
      const id = String(row?.clientId || row?.client_id || '');
      if (id && !seen.has(id)) seen.set(id, row?.clientName || row?.client_name || id);
    }
    return [...seen].map(([value, label]) => ({ value, label }));
  }, [rows]);

  const visible = useMemo(
    () => sortInterviews(rows.filter(row => matchesInterviewFilters(row, filters)), sort),
    [rows, filters, sort]
  );
  const paged = paginate(visible, page, PAGE_SIZE);
  const patch = (next: Partial<InterviewFilters>) => setFilters(c => ({ ...c, ...next }));

  const openForm = (kind: FormKind, row: any) => setForm({ kind, row });

  /** The buttons for one record, in the states that permit them. */
  const actionsFor = (row: any) => {
    const stage = normalizeInterviewStage(row?.status);
    const at = interviewTime(row);
    const elapsed = at !== null && at <= Date.now();
    const meeting = meetingState(row);
    const live = ['client_requested', 'admin_reviewing', 'sent_to_talent', 'talent_countered', 'confirmed']
      .includes(stage);

    return (
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {['client_requested', 'admin_reviewing'].includes(stage) && (
          <>
            <Button tone="primary" disabled={saving} onClick={() => onSend(row)}>
              Review &amp; send to candidate
            </Button>
            <Button tone="danger" disabled={saving} onClick={() => openForm('decline', row)}>
              Decline request
            </Button>
          </>
        )}

        {row?.rescheduleRequested && (
          <>
            <Button tone="primary" disabled={saving} onClick={() => onApproveReschedule(row)}>
              Review new time
            </Button>
            <Button disabled={saving} onClick={() => onRejectReschedule(row)}>Keep current time</Button>
          </>
        )}

        {stage === 'confirmed' && elapsed && (
          <>
            <Button tone="primary" disabled={saving} onClick={() => openForm('held', row)}>
              Confirm held
            </Button>
            <Button disabled={saving} onClick={() => openForm('no-show', row)}>Record no-show</Button>
          </>
        )}

        {stage === 'confirmed' && !elapsed && meeting.link && (
          <Button disabled={saving} onClick={() => window.open(meeting.link as string, '_blank', 'noopener')}>
            Join
          </Button>
        )}

        {stage === 'held' && (
          <Button tone="primary" disabled={saving} onClick={() => openForm('evaluation', row)}>
            Record evaluation
          </Button>
        )}

        {stage === 'completed' && (
          <Button disabled={saving} onClick={() => openForm('evaluation', row)}>Review evaluation</Button>
        )}

        {stage === 'confirmed' && meeting.state === 'missing' && (
          <Button disabled={saving} onClick={() => onGenerateLink(row)}>Generate Jitsi room</Button>
        )}

        {live && (
          <Button tone="danger" disabled={saving} onClick={() => openForm('cancel', row)}>
            Cancel interview
          </Button>
        )}
      </div>
    );
  };

  return (
    <div>
      <WorkspaceHeader
        title="Interview management"
        subtitle={metrics.today > 0
          ? `${metrics.today} ${metrics.today === 1 ? 'interview' : 'interviews'} today. Ordered so what needs doing comes first.`
          : 'Coordinate conversations, resolve outstanding actions and keep every decision with its interview.'}
        actions={onReload
          ? <button type="button" onClick={() => void onReload()} style={quietButton}>Refresh</button>
          : undefined}
      />

      {error && <ErrorBanner message={error} onRetry={onReload ? () => void onReload() : undefined} />}

      {/* Each tile is the filter for what it counts. */}
      <MetricRow
        activeKey={hasInterviewFilters(filters) ? filters.lane || '' : 'all'}
        onPick={key => (key === 'all'
          ? setFilters(EMPTY_INTERVIEW_FILTERS)
          : patch({ lane: filters.lane === key ? '' : key, stage: '' }))}
        minWidth={158}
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

      {/* The attention lane, split by what you would actually do about it. */}
      {groups.length > 0 && (
        <div style={{ ...surface, padding: '15px 17px', marginBottom: 18 }}>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: INK, marginBottom: 11 }}>
            Needs attention
          </div>
          <div style={{ display: 'grid', gap: 9 }}>
            {groups.map(group => (
              <div key={group.key} style={{
                display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
                padding: '10px 13px', borderRadius: 10, border: `1px solid ${LINE}`
              }}>
                <span style={{ minWidth: 32, textAlign: 'center', fontSize: 17, fontWeight: 800, color: WARN }}>
                  {group.interviews.length}
                </span>
                <div style={{ flex: '1 1 320px', minWidth: 230 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: INK }}>{group.label}</div>
                  <div style={{ fontSize: 12, color: SUBTLE, marginTop: 2, lineHeight: 1.5 }}>
                    {group.detail}
                  </div>
                </div>
                <button type="button" style={quietButton}
                  onClick={() => setFilters({
                    ...EMPTY_INTERVIEW_FILTERS, lane: 'attention', stage: groupStage(group.key)
                  })}>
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
          placeholder="Candidate, client, role or request"
          aria-label="Search interviews"
          style={{ ...input, flex: '1 1 250px', minWidth: 200 }}
        />
        <FilterSelect label="Any lane" value={filters.lane}
          onChange={value => patch({ lane: value, stage: '' })}
          options={[
            { value: 'attention', label: 'Needs attention' },
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'evaluation', label: 'Held · evaluation' },
            { value: 'completed', label: 'Completed' },
            { value: 'closed', label: 'Closed' }
          ]} />
        <FilterSelect label="Any client" value={filters.client} hideWhenSingle
          onChange={value => patch({ client: value })} options={clients} maxWidth={210} />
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

      {loading && rows.length === 0 && !error ? (
        <TableSkeleton rows={4} columns={[250, 170, 140, 130]} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No interviews yet"
          body="An interview appears here once a client asks for one, or operations arranges a vetting call."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          title="No interviews in this view"
          body="Try a different filter or search term."
          action={{ label: 'Reset filters', onClick: () => setFilters(EMPTY_INTERVIEW_FILTERS) }}
        />
      ) : (
        <>
          <div style={{ display: 'grid', gap: 10 }}>
            {paged.rows.map(row => (
              <InterviewCard
                key={row.id}
                row={row}
                onOpen={() => setSelected(row)}
                actions={actionsFor(row)}
              />
            ))}
          </div>
          <TableFooter
            summary={pageSummary(paged, rows.length)}
            page={paged.page}
            pageCount={paged.pageCount}
            onPage={setPage}
          />
        </>
      )}

      {selected && (
        <DetailPanel
          row={selected}
          onClose={() => setSelected(null)}
          actions={actionsFor(selected)}
        />
      )}

      {form && (
        <ActionDialog
          kind={form.kind}
          row={form.row}
          saving={saving}
          onClose={() => setForm(null)}
          onSubmit={(note, recommendation, attendanceStatus) => {
            const { kind, row } = form;
            if (kind === 'decline') onDecline(row, note);
            else if (kind === 'cancel') onCancel(row, note);
            else if (kind === 'held') onAttendance(row, true, note);
            else if (kind === 'no-show') onAttendance(row, false, note, attendanceStatus);
            else onEvaluate(row, recommendation, note);
            setForm(null);
          }}
        />
      )}
    </div>
  );
}

/** Which stage each attention group narrows to, so "Show these" lands on it. */
function groupStage(key: string): string {
  if (key === 'unconfirmed') return 'confirmed';
  if (key === 'no_show') return 'no_show';
  return '';
}

function Button({ children, tone, disabled, onClick }: {
  children: React.ReactNode;
  tone?: 'primary' | 'danger';
  disabled?: boolean;
  onClick: () => void;
}) {
  const base: React.CSSProperties = {
    padding: '8px 14px', borderRadius: 9, fontSize: 12.5, fontWeight: 700,
    cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.55 : 1,
    // Never let two adjacent buttons read as one control.
    whiteSpace: 'nowrap'
  };
  if (tone === 'primary') {
    return <button type="button" disabled={disabled} onClick={onClick}
      style={{ ...base, border: 'none', background: ACCENT, color: '#fff' }}>{children}</button>;
  }
  if (tone === 'danger') {
    return <button type="button" disabled={disabled} onClick={onClick}
      style={{ ...base, border: `1px solid #FCA5A5`, background: 'transparent', color: DANGER }}>{children}</button>;
  }
  return <button type="button" disabled={disabled} onClick={onClick}
    style={{ ...base, border: `1px solid ${LINE}`, background: 'var(--bg-secondary)', color: INK }}>{children}</button>;
}

function StatusPill({ row }: { row: any }) {
  const placed = placeInterview(row);
  return (
    <StandingPill
      label={describeInterviewStage(placed.stage, 'client').label}
      reasons={[placed.reason]}
      tone={LANE_TONE[placed.lane] || LANE_TONE.closed}
    />
  );
}

function InterviewCard({ row, onOpen, actions }: { row: any; onOpen: () => void; actions: React.ReactNode }) {
  const meeting = meetingState(row);
  const history = Array.isArray(row?.evaluationHistory) ? row.evaluationHistory : [];

  return (
    <article style={{ ...surface, padding: '15px 17px' }}>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {row?.talentAvatar
          ? <img src={row.talentAvatar} alt="" style={avatarStyle} />
          : <span aria-hidden style={{ ...avatarStyle, display: 'inline-flex', alignItems: 'center',
              justifyContent: 'center', background: 'var(--bg-tertiary)', color: SUBTLE,
              fontSize: 13, fontWeight: 800 }}>{initials(row?.talentName)}</span>}

        <div style={{ flex: '1 1 300px', minWidth: 240 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14.5, fontWeight: 800, color: INK }}>
              {row?.talentName || 'Candidate'}
            </span>
            <StatusPill row={row} />
          </div>
          <div style={{ fontSize: 12.5, color: SUBTLE, marginTop: 3 }}>
            {row?.title || 'Interview'}{row?.clientName ? ` · ${row.clientName}` : ''}
          </div>
        </div>

        <div style={{ display: 'grid', gap: 2, minWidth: 190 }}>
          <Field label="Date &amp; time" value={whenLabel(row)} />
        </div>
        <div style={{ display: 'grid', gap: 2, minWidth: 90 }}>
          <Field label="Duration" value={row?.durationMinutes ? `${row.durationMinutes} min` : 'Not set'} />
        </div>
        <div style={{ display: 'grid', gap: 2, minWidth: 90 }}>
          <Field label="Format" value={String(row?.interviewType || 'Video').replace('_', ' ')} />
        </div>
      </div>

      {row?.notes && (
        <p style={{ margin: '12px 0 0', fontSize: 12.5, color: SUBTLE, lineHeight: 1.6, fontStyle: 'italic' }}>
          “{row.notes}”
        </p>
      )}

      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
        {meeting.link
          ? <a href={meeting.link} target="_blank" rel="noreferrer"
              style={{ fontSize: 12.5, fontWeight: 700, color: ACCENT, textDecoration: 'none' }}>
              ↗ Open joining room
            </a>
          : <span style={{ fontSize: 12.5, color: meeting.state === 'missing' ? WARN : FAINT }}>
              {meeting.label}
            </span>}

        {/* A room is not attendance. But an interview that has not happened
            yet has no attendance to be unconfirmed about either, so the
            question is only asked once its time has passed. */}
        {meeting.state === 'awaiting_record' && (
          <span style={{ fontSize: 11.5, color: WARN, fontWeight: 600 }}>
            Did this happen?
          </span>
        )}
        {row?.attendanceStatus && (
          <span style={{ fontSize: 11.5, color: SUBTLE }}>
            Attendance <strong style={{ color: INK }}>
              {String(row.attendanceStatus).replace(/_/g, ' ')}
            </strong>
            {row?.attendanceConfirmedBy ? ` · ${row.attendanceConfirmedBy}` : ''}
          </span>
        )}
        {row?.adminOutcome && (
          <span style={{ fontSize: 11.5, color: SUBTLE }}>
            Latest evaluation <strong style={{ color: INK }}>{row.adminOutcome}</strong>
            {history.length > 1 ? ` · ${history.length} revisions` : ''}
          </span>
        )}
      </div>

      <footer style={{
        display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center',
        marginTop: 13, paddingTop: 13, borderTop: `1px solid ${LINE}`
      }}>
        <button type="button" onClick={onOpen} style={quietButton}>View details</button>
        {actions}
      </footer>
    </article>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <>
      <span style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: SUBTLE }}>
        {label}
      </span>
      <strong style={{ fontSize: 12.5, fontWeight: 700, color: INK }}>{value}</strong>
    </>
  );
}

/**
 * The record in full, with its history.
 *
 * Only events the row actually carries are listed. An interview with no
 * `revealedToTalentAt` does not get a greyed-out "Invitation sent" step:
 * a timeline that shows what did not happen is a timeline nobody trusts.
 */
function DetailPanel({ row, onClose, actions }: { row: any; onClose: () => void; actions: React.ReactNode }) {
  const meeting = meetingState(row);
  const history = Array.isArray(row?.evaluationHistory) ? row.evaluationHistory : [];
  const when = (value: unknown) => {
    const parsed = Date.parse(String(value ?? ''));
    return Number.isFinite(parsed) ? new Date(parsed).toLocaleString() : 'Timestamp unavailable';
  };

  const events: Array<{ title: string; detail: string }> = [
    { title: 'Interview request created', detail: when(row?.createdAt) }
  ];
  if (row?.revealedToTalentAt) {
    events.push({ title: 'Invitation sent to candidate', detail: when(row.revealedToTalentAt) });
  }

  /*
   * The candidate's answer.
   *
   * This was missing, so an interview the candidate had accepted showed a
   * history ending at "invitation sent" — the step that actually put it in
   * the diary was the one the record did not mention.
   *
   * `talent_responded_at` is written from now on. Rows answered before that
   * column existed carry no timestamp, so the event is still listed and
   * says the time was not recorded, rather than being dropped or given a
   * date derived from something else.
   */
  const stage = normalizeInterviewStage(row?.status);
  const answered = ['confirmed', 'held', 'completed', 'no_show'].includes(stage);
  if (answered || stage === 'talent_declined' || stage === 'talent_countered') {
    const title = stage === 'talent_declined'
      ? 'Candidate declined the invitation'
      : stage === 'talent_countered'
        ? 'Candidate proposed another time'
        : 'Candidate accepted the invitation';
    events.push({
      title,
      detail: row?.talentRespondedAt
        ? when(row.talentRespondedAt)
        : 'Time not recorded'
    });
  }

  if (row?.rescheduleRequestedAt) {
    events.push({
      title: row?.rescheduleRequestedBy === 'talent'
        ? 'Candidate asked to move it'
        : 'A move was requested',
      detail: `${when(row.rescheduleRequestedAt)}${row?.rescheduleReason ? ` — ${row.rescheduleReason}` : ''}`
    });
  }
  if (row?.attendanceConfirmedAt) {
    events.push({
      title: row.attendanceStatus === 'manually_confirmed'
        ? 'Attendance confirmed by operations'
        : `Attendance: ${String(row.attendanceStatus || 'unknown').replace(/_/g, ' ')}`,
      detail: `${when(row.attendanceConfirmedAt)}${row.attendanceConfirmedBy ? ` · ${row.attendanceConfirmedBy}` : ''}`
    });
  }
  for (const entry of history) {
    events.push({
      title: `Evaluation: ${entry?.recommendation || 'recorded'}`,
      detail: `${when(entry?.submittedAt)}${entry?.submittedBy ? ` · ${entry.submittedBy}` : ''}${entry?.notes ? ` — ${entry.notes}` : ''}`
    });
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Interview record"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 1300,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20
      }}>
      <section style={{ ...surface, padding: 26, width: '100%', maxWidth: 640, maxHeight: '88vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start' }}>
          <div>
            <div style={{ fontSize: 10, letterSpacing: '0.12em', fontWeight: 800, color: SUBTLE }}>
              INTERVIEW RECORD
            </div>
            <h2 style={{ margin: '6px 0 2px', fontSize: 19, fontWeight: 800, color: INK }}>
              {row?.talentName || 'Candidate'}
            </h2>
            <p style={{ margin: 0, fontSize: 12.5, color: SUBTLE }}>
              {row?.title || 'Interview'}{row?.clientName ? ` · ${row.clientName}` : ''}
            </p>
          </div>
          <button type="button" aria-label="Close interview details" onClick={onClose}
            style={{ ...quietButton, padding: '4px 10px', fontSize: 16, lineHeight: 1.2 }}>×</button>
        </div>

        <div style={{
          display: 'grid', gap: 12, marginTop: 20,
          gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))'
        }}>
          <div><Field label="Current status" value={<StatusPill row={row} />} /></div>
          <div><Field label="Scheduled time" value={whenLabel(row)} /></div>
          <div><Field label="Duration" value={row?.durationMinutes ? `${row.durationMinutes} minutes` : 'Not specified'} /></div>
          <div><Field label="Interview format" value={String(row?.interviewType || 'Video').replace('_', ' ')} /></div>
          <div><Field label="Request reference" value={row?.requestId || <NotSet>Not linked to a client request</NotSet>} /></div>
          {/* Shown when there is an answer, or when the question is live.
              A future interview is not missing a confirmation. */}
          {(row?.attendanceStatus || awaitingAttendanceRecord(row)) && (
            <div><Field label="Attendance" value={row?.attendanceStatus
              ? String(row.attendanceStatus).replace(/_/g, ' ')
              : <span style={{ color: WARN }}>Not recorded yet</span>} /></div>
          )}
        </div>

        <h3 style={{ margin: '22px 0 10px', fontSize: 13, fontWeight: 800, color: INK }}>Recorded history</h3>
        <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 10 }}>
          {events.map((event, index) => (
            <li key={index} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <span aria-hidden style={{
                width: 7, height: 7, borderRadius: '50%', background: ACCENT, marginTop: 6, flexShrink: 0
              }} />
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: INK }}>{event.title}</div>
                <div style={{ fontSize: 11.5, color: SUBTLE, marginTop: 1 }}>{event.detail}</div>
              </div>
            </li>
          ))}
        </ol>

        <div style={{ marginTop: 20, padding: '12px 14px', borderRadius: 10, border: `1px solid ${LINE}` }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: SUBTLE }}>
            Joining room
          </div>
          {meeting.link
            ? <a href={meeting.link} target="_blank" rel="noreferrer"
                style={{ fontSize: 13, fontWeight: 700, color: ACCENT, textDecoration: 'none' }}>
                Open meeting link ↗
              </a>
            : <p style={{ margin: '4px 0 0', fontSize: 12.5, color: SUBTLE }}>
                No meeting link is saved on this record.
              </p>}
          {meeting.state === 'ready' && (
            <p style={{ margin: '6px 0 0', fontSize: 11.5, color: FAINT, lineHeight: 1.55 }}>
              A room exists. Kongila has no attendance signal from it, so whether the
              interview took place is recorded by an operator.
            </p>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 20 }}>
          {actions}
          <button type="button" onClick={onClose} style={quietButton}>Close details</button>
        </div>
      </section>
    </div>
  );
}

/**
 * The confirmation and evaluation forms.
 *
 * Decline and cancel require a reason, because both are told to the client
 * and the candidate, and "no reason given" is not something to send.
 */
function ActionDialog({ kind, row, saving, onClose, onSubmit }: {
  kind: FormKind;
  row: any;
  saving?: boolean;
  onClose: () => void;
  onSubmit: (note: string, recommendation: string, attendanceStatus: string) => void;
}) {
  const [note, setNote] = useState('');
  const [recommendation, setRecommendation] = useState(RECOMMENDATIONS[0]);
  const [attendanceStatus, setAttendanceStatus] = useState(NO_SHOW_REASONS[0].value);

  const titles: Record<FormKind, string> = {
    decline: 'Decline this request',
    cancel: 'Cancel this interview',
    held: 'Confirm the interview was held',
    'no-show': 'Record that it did not happen',
    evaluation: 'Record the evaluation'
  };
  const reasonRequired = kind === 'decline' || kind === 'cancel';
  const blocked = Boolean(saving) || (reasonRequired && !note.trim());

  return (
    <div role="dialog" aria-modal="true" aria-label={titles[kind]}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 1400,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20
      }}>
      <section style={{ ...surface, padding: 24, width: '100%', maxWidth: 480, maxHeight: '88vh', overflowY: 'auto' }}>
        <div style={{ fontSize: 10, letterSpacing: '0.12em', fontWeight: 800, color: SUBTLE }}>
          {kind === 'evaluation' ? 'INTERVIEW EVALUATION' : 'CONFIRM ACTION'}
        </div>
        <h2 style={{ margin: '6px 0 4px', fontSize: 18, fontWeight: 800, color: INK }}>{titles[kind]}</h2>
        <p style={{ margin: '0 0 18px', fontSize: 12, color: SUBTLE }}>
          {row?.talentName || 'The candidate'} · {row?.title || 'Interview'}
        </p>

        {kind === 'held' && (
          <p style={{
            margin: '0 0 14px', padding: '10px 12px', borderRadius: 9,
            border: `1px solid ${LINE}`, fontSize: 12, color: SUBTLE, lineHeight: 1.6
          }}>
            This records that you confirmed it took place. There is no automatic
            attendance signal — a joining room says a room exists, not that anybody
            used it — so your confirmation is the record.
          </p>
        )}

        {kind === 'evaluation' && (
          <>
            <Label>Recommendation</Label>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
              {RECOMMENDATIONS.map(option => (
                <button key={option} type="button" onClick={() => setRecommendation(option)}
                  style={{
                    padding: '8px 14px', borderRadius: 9, fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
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

        {kind === 'no-show' && (
          <>
            <Label>Attendance result</Label>
            <select value={attendanceStatus} onChange={e => setAttendanceStatus(e.target.value)}
              style={{ ...input, width: '100%', marginBottom: 14 }}>
              {NO_SHOW_REASONS.map(reason => (
                <option key={reason.value} value={reason.value}>{reason.label}</option>
              ))}
            </select>
          </>
        )}

        <Label>
          {kind === 'decline' ? 'Reason' : kind === 'cancel' ? 'Cancellation reason'
            : kind === 'evaluation' ? 'Internal evaluation notes' : 'Notes'}
          {reasonRequired && <em style={{ color: WARN, fontStyle: 'normal' }}> · required</em>}
        </Label>
        <textarea value={note} onChange={e => setNote(e.target.value)} rows={4}
          placeholder={reasonRequired ? 'Both sides are told, so say why.' : 'Optional'}
          style={{ ...input, width: '100%', fontFamily: 'inherit', resize: 'vertical' }} />

        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <button type="button" onClick={onClose} disabled={saving} style={quietButton}>Go back</button>
          <button type="button" disabled={blocked}
            onClick={() => onSubmit(note.trim(), recommendation, attendanceStatus)}
            style={{
              flex: 1, padding: '11px 16px', borderRadius: 10, border: 'none',
              background: reasonRequired ? DANGER : ACCENT, color: '#fff',
              fontSize: 13, fontWeight: 700,
              cursor: blocked ? 'not-allowed' : 'pointer', opacity: blocked ? 0.55 : 1
            }}>
            {saving ? 'Saving…' : titles[kind]}
          </button>
        </div>
      </section>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <label style={{
      display: 'block', fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase',
      letterSpacing: '0.06em', color: SUBTLE, marginBottom: 6
    }}>
      {children}
    </label>
  );
}

const avatarStyle: React.CSSProperties = {
  width: 40, height: 40, borderRadius: '50%', objectFit: 'cover', flexShrink: 0
};
