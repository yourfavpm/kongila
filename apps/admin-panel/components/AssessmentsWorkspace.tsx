import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  ACCENT, SURFACE, SOFT, LINE, INK, SUBTLE, FAINT, WARN, DANGER,
  surface, input, quietButton, inlineLink, tableStyle, th, td, muted,
  WorkspaceHeader, MetricRow, FilterBar, FilterSelect, ErrorBanner, EmptyState,
  TableSkeleton, TableShell, TableFooter, StandingPill, NotSet, type Tone
} from './workspace/kit';
import {
  assessmentMetrics, assessmentPerformance, resultStanding, displayScore,
  matchesAssessmentFilters, sortAssessments, submissionCounts, popularAssessments,
  distinctValues, EMPTY_ASSESSMENT_FILTERS, STANDING_LABELS,
  scoreDistribution, performanceByAssessment, performanceByRole, activityByDay,
  filterResults, assignmentStanding, assignmentCounts, matchesAssignmentFilters,
  EMPTY_ANALYTICS_FILTERS, EMPTY_ASSIGNMENT_FILTERS, ASSIGNMENT_STANDINGS,
  paginate, pageSummary, readFilters, queryHasFilters,
  type AssessmentRow, type ResultRow, type AssignmentRow
} from '@kongila/analytics';
import {
  availableActions, publishBlockers, editMode, QUESTION_TYPES, isObjective,
  matchesBankFilters, sortBank, usageIndex, bankCounts, EMPTY_BANK_FILTERS
} from '@kongila/workflows';

/**
 * Skill Assessments.
 *
 * The module manages assessments and reports how they perform. It is not a
 * second review queue: a submission is evaluated inside the candidate's
 * vetting record, where the person marking it can see the rest of what is
 * known about them. The results here are historical and analytical, and every
 * row links across to the vetting record rather than opening a marking form.
 *
 * What the old screen did, for the record. It was a grid of cards with no
 * search, no filter, no sort and no paging; the Archive button was
 * `onClick={() => {}}` and only appeared on published assessments; there was
 * no Duplicate, Preview, Publish, Pause or Restore at all; and the full
 * results table sat underneath every card, so an operator scrolled past the
 * entire library to reach it. The table coloured scores against 70% when an
 * assessment had no passing score set — a line nobody had drawn, applied to
 * candidates as though somebody had.
 */

const PANELS = ['overview', 'library', 'bank', 'assignments', 'analytics'] as const;
type Panel = (typeof PANELS)[number];

const PANEL_LABELS: Record<Panel, string> = {
  overview: 'Overview',
  library: 'Assessment library',
  bank: 'Question bank',
  assignments: 'Assignments',
  analytics: 'Analytics'
};

const STATUS_TONES: Record<string, Tone> = {
  draft:     { fg: SUBTLE, bg: SOFT,                   border: LINE },
  published: { fg: '#065F46', bg: 'rgba(6,95,70,0.08)',  border: 'rgba(6,95,70,0.2)' },
  paused:    { fg: WARN,   bg: 'rgba(180,83,9,0.08)',  border: 'rgba(180,83,9,0.2)' },
  archived:  { fg: FAINT,  bg: 'transparent',          border: LINE }
};

const STANDING_TONES: Record<string, Tone> = {
  passed:          { fg: '#065F46', bg: 'rgba(6,95,70,0.08)',  border: 'rgba(6,95,70,0.2)' },
  failed:          { fg: DANGER,    bg: 'rgba(185,28,28,0.07)', border: 'rgba(185,28,28,0.2)' },
  awaiting_review: { fg: WARN,      bg: 'rgba(180,83,9,0.08)',  border: 'rgba(180,83,9,0.2)' },
  not_scored:      { fg: FAINT,     bg: 'transparent',          border: LINE }
};

const TYPE_LABELS: Record<string, string> = {
  multiple_choice: 'Multiple choice',
  multiple_select: 'Multiple select',
  true_false: 'True or false',
  short_answer: 'Short answer',
  long_answer: 'Long answer',
  scenario: 'Scenario',
  file_upload: 'Practical upload'
};

const PAGE_SIZE = 12;

function formatDate(value: unknown): string {
  const at = Date.parse(String(value ?? ''));
  if (Number.isNaN(at)) return '';
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A percentage, or the reason there isn't one. Never a zero standing in for absent. */
function Percent({ value, absent = '—' }: { value: number | null; absent?: string }) {
  if (value === null) return <NotSet>{absent}</NotSet>;
  return <span style={{ fontWeight: 700 }}>{value}%</span>;
}

export interface AssessmentsWorkspaceProps {
  assessments: AssessmentRow[];
  categories: any[];
  questions: any[];
  results: ResultRow[];
  assignments: AssignmentRow[];
  talents: any[];
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  /** 'assessments.author'. Without it the screen is read-only. */
  canAuthor?: boolean;
  /** 'talent.assess'. Allows withdrawing an assignment. */
  canAssign?: boolean;
  saving?: boolean;
  onCreate?: () => void;
  onEdit?: (assessment: AssessmentRow) => void;
  onPreview?: (assessment: AssessmentRow) => void;
  onStatus?: (assessment: AssessmentRow, action: string) => Promise<any> | void;
  onManage?: (action: string, payload: Record<string, any>) => Promise<any> | void;
  onEditQuestion?: (question: any) => void;
  onCreateQuestion?: () => void;
  /** Opens the candidate's vetting record, where a submission is evaluated. */
  onOpenVetting?: (talentId: string, resultId?: string) => void;
  urlQuery?: Record<string, unknown>;
  onQueryConsumed?: () => void;
}

export default function AssessmentsWorkspace(props: AssessmentsWorkspaceProps) {
  const {
    assessments = [], categories = [], questions = [], results = [], assignments = [],
    talents = [], loading, error, onRetry, canAuthor, canAssign, saving,
    onCreate, onEdit, onPreview, onStatus, onManage, onEditQuestion, onCreateQuestion,
    onOpenVetting, urlQuery, onQueryConsumed
  } = props;

  const [panel, setPanel] = useState<Panel>('overview');
  const [filters, setFilters] = useState(EMPTY_ASSESSMENT_FILTERS);
  const [sort, setSort] = useState<'title' | 'created' | 'updated' | 'submissions'>('updated');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);

  const [bankFilters, setBankFilters] = useState(EMPTY_BANK_FILTERS);
  const [bankSort, setBankSort] = useState<'text' | 'type' | 'difficulty' | 'usage'>('text');
  const [bankPage, setBankPage] = useState(1);

  const [assignmentFilters, setAssignmentFilters] = useState(EMPTY_ASSIGNMENT_FILTERS);
  const [assignmentPage, setAssignmentPage] = useState(1);

  const [analyticsFilters, setAnalyticsFilters] = useState(EMPTY_ANALYTICS_FILTERS);
  const [notice, setNotice] = useState<string>('');
  const [blockers, setBlockers] = useState<{ message: string; step: number }[]>([]);

  // A link from the dashboard arrives with its filter in the URL. Without
  // this the link navigated here and showed everything, which reads as the
  // filter having been ignored.
  //
  // Guarded on queryHasFilters, not on the query being non-empty. The query
  // always carries `tab`, so "non-empty" is true on every mount: the screen
  // would call onQueryConsumed immediately, that replaces the URL, the new
  // router.query is a fresh object, the effect runs again. A render loop on
  // a screen that was handed no filter at all.
  useEffect(() => {
    const query = (urlQuery || {}) as Record<string, unknown>;
    const raw = query.panel;
    const wanted = Array.isArray(raw) ? raw[0] : raw;
    const hasPanel = typeof wanted === 'string' && (PANELS as readonly string[]).includes(wanted);
    const hasFilters = queryHasFilters(EMPTY_ASSESSMENT_FILTERS, query);
    if (!hasPanel && !hasFilters) return;

    if (hasPanel) setPanel(wanted as Panel);
    if (hasFilters) {
      setFilters(readFilters(EMPTY_ASSESSMENT_FILTERS, query));
      setPage(1);
    }
    onQueryConsumed?.();
  }, [urlQuery, onQueryConsumed]);

  const counts = useMemo(() => submissionCounts(results), [results]);
  const metrics = useMemo(
    () => assessmentMetrics(assessments, results, assignments),
    [assessments, results, assignments]
  );
  const talentName = useCallback((id: unknown) => {
    const talent = talents.find((t: any) => String(t?.id) === String(id));
    return String(talent?.name || talent?.full_name || id || 'Unknown candidate');
  }, [talents]);
  const titleOf = useCallback((id: unknown) => {
    const found = assessments.find(a => String(a?.id) === String(id));
    return String(found?.title || id || 'Unknown assessment');
  }, [assessments]);

  const act = useCallback(async (fn: () => Promise<any> | void, success: string) => {
    setBlockers([]);
    setNotice('');
    try {
      const outcome: any = await fn();
      if (outcome && outcome.blockers && outcome.blockers.length) {
        setBlockers(outcome.blockers);
        setNotice('');
        return;
      }
      if (outcome && outcome.error) { setNotice(outcome.error); return; }
      setNotice(success);
    } catch (problem: any) {
      setNotice(problem?.message || 'That did not go through.');
    }
  }, []);

  // ─── Overview ─────────────────────────────────────────────────────────────

  const overviewMetrics = [
    { key: 'total', label: 'Assessments', value: metrics.total },
    { key: 'published', label: 'Published', value: metrics.published },
    { key: 'draft', label: 'Draft', value: metrics.draft },
    { key: 'archived', label: 'Archived', value: metrics.archived },
    { key: 'attempts', label: 'Assigned', value: metrics.attempts, readOnly: true },
    { key: 'completed', label: 'Submitted', value: metrics.completed, readOnly: true },
    {
      key: 'pendingReview', label: 'Awaiting review', value: metrics.pendingReview,
      warn: metrics.pendingReview > 0,
      hint: metrics.pendingReview > 0 ? 'Marked in the candidate\u2019s vetting record' : undefined,
      readOnly: true
    },
    {
      key: 'passRate', label: 'Pass rate',
      value: metrics.overallPassRate === null ? '—' : `${metrics.overallPassRate}%`,
      hint: metrics.overallPassRate === null ? 'Nothing decided yet' : undefined,
      readOnly: true
    }
  ];

  const popular = useMemo(() => popularAssessments(assessments, results, 5), [assessments, results]);
  const activity = useMemo(() => activityByDay(results), [results]);

  function Overview() {
    return (
      <div style={{ display: 'grid', gap: 22 }}>
        <MetricRow
          metrics={overviewMetrics}
          activeKey={filters.status}
          onPick={key => {
            if (['published', 'draft', 'archived'].includes(key)) {
              setFilters({ ...EMPTY_ASSESSMENT_FILTERS, status: key });
              setPanel('library');
              setPage(1);
            } else if (key === 'total') {
              setFilters(EMPTY_ASSESSMENT_FILTERS);
              setPanel('library');
            }
          }}
        />

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.6fr) minmax(0,1fr)', gap: 22 }}>
          <section style={{ ...surface, padding: 20 }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: SUBTLE, letterSpacing: 0.3, marginBottom: 14 }}>
              SUBMISSIONS OVER TIME
            </h3>
            {activity === null ? (
              <p style={{ fontSize: 13, color: FAINT, margin: 0 }}>
                No assessment has been submitted yet. This fills in once candidates start sitting them.
              </p>
            ) : (
              <Sparkline points={activity} />
            )}
          </section>

          <section style={{ ...surface, padding: 20 }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: SUBTLE, letterSpacing: 0.3, marginBottom: 14 }}>
              MOST SAT
            </h3>
            {popular.length === 0 ? (
              <p style={{ fontSize: 13, color: FAINT, margin: 0 }}>
                Nothing has been sat yet, so there is nothing to rank.
              </p>
            ) : (
              <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 10 }}>
                {popular.map(({ assessment, submissions }) => (
                  <li key={String(assessment.id)} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <button
                      type="button"
                      onClick={() => { setSelected(String(assessment.id)); setPanel('library'); }}
                      style={{ ...inlineLink, textAlign: 'left', fontSize: 13 }}
                    >
                      {assessment.title}
                    </button>
                    <span style={{ fontSize: 12, color: FAINT, whiteSpace: 'nowrap' }}>
                      {submissions} sitting{submissions === 1 ? '' : 's'}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    );
  }

  // ─── Library ──────────────────────────────────────────────────────────────

  const visible = useMemo(() => {
    const matching = assessments.filter(a => matchesAssessmentFilters(a, filters));
    return sortAssessments(matching, sort, counts);
  }, [assessments, filters, sort, counts]);

  const paged = useMemo(() => paginate(visible, page, PAGE_SIZE), [visible, page]);

  function Library() {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <FilterBar>
          <input
            value={filters.search}
            onChange={e => { setFilters({ ...filters, search: e.target.value }); setPage(1); }}
            placeholder="Search assessments"
            aria-label="Search assessments"
            style={{ ...input, flex: '1 1 240px', maxWidth: 320 }}
          />
          <FilterSelect
            label="Any role" value={filters.role}
            onChange={v => { setFilters({ ...filters, role: v }); setPage(1); }}
            options={distinctValues(assessments, 'role_targeted')}
            hideWhenSingle
          />
          <FilterSelect
            label="Any status" value={filters.status}
            onChange={v => { setFilters({ ...filters, status: v }); setPage(1); }}
            options={[
              { value: 'draft', label: 'Draft' },
              { value: 'published', label: 'Published' },
              { value: 'paused', label: 'Paused' },
              { value: 'archived', label: 'Archived' }
            ]}
          />
          <FilterSelect
            label="Sort: recently updated" value={sort === 'updated' ? '' : sort}
            onChange={v => setSort((v || 'updated') as any)}
            options={[
              { value: 'title', label: 'Sort: title' },
              { value: 'created', label: 'Sort: newest' },
              { value: 'submissions', label: 'Sort: most sat' }
            ]}
            maxWidth={210}
          />
        </FilterBar>

        {visible.length === 0 ? (
          <EmptyState
            title={assessments.length === 0 ? 'No assessments yet' : 'Nothing matches those filters'}
            body={assessments.length === 0
              ? 'An assessment is a set of sections drawn from the question bank. Create one to start.'
              : 'Clear the filters to see the rest of the library.'}
            action={assessments.length === 0
              ? (canAuthor ? { label: 'Create an assessment', onClick: () => onCreate?.() } : undefined)
              : { label: 'Clear filters', onClick: () => { setFilters(EMPTY_ASSESSMENT_FILTERS); setPage(1); } }}
          />
        ) : (
          <>
            <TableShell
              minWidth={1120}
              headers={['Assessment', 'Target role', 'Sections', 'Questions', 'Pass mark', 'Sittings', 'Average', 'Status', '']}
            >
              {paged.rows.map(assessment => {
                const id = String(assessment.id);
                const chosen = (assessment.categories || []).map(String);
                const questionCount = questions.filter(q => chosen.includes(String(q?.category_id))).length;
                const performance = assessmentPerformance(assessment, results, assignments);
                const status = String(assessment.status || 'draft');
                return (
                  <tr key={id} style={{ borderTop: `1px solid ${LINE}` }}>
                    <td style={td}>
                      <button type="button" onClick={() => setSelected(id)} style={{ ...inlineLink, fontWeight: 650 }}>
                        {assessment.title || 'Untitled assessment'}
                      </button>
                      {assessment.description && (
                        <div style={muted}>{String(assessment.description).slice(0, 90)}</div>
                      )}
                    </td>
                    <td style={td}>{assessment.role_targeted || <NotSet />}</td>
                    <td style={td}>{chosen.length}</td>
                    <td style={td}>{questionCount}</td>
                    <td style={td}>
                      {assessment.passing_score === null || assessment.passing_score === undefined
                        ? <NotSet />
                        : `${assessment.passing_score}%`}
                    </td>
                    <td style={td}>{performance.submitted}</td>
                    <td style={td}><Percent value={performance.averageScore} /></td>
                    <td style={td}>
                      <StandingPill label={status} tone={STATUS_TONES[status] || STATUS_TONES.draft} />
                    </td>
                    <td style={{ ...td, textAlign: 'right' }}>
                      <button type="button" onClick={() => setSelected(id)} style={quietButton}>Open</button>
                    </td>
                  </tr>
                );
              })}
            </TableShell>
            <TableFooter
              summary={pageSummary(visible.length, paged.page, PAGE_SIZE, 'assessment')}
              page={paged.page}
              pageCount={paged.pageCount}
              onPage={setPage}
            />
          </>
        )}
      </div>
    );
  }

  // ─── Detail ───────────────────────────────────────────────────────────────

  const current = useMemo(
    () => assessments.find(a => String(a.id) === selected) || null,
    [assessments, selected]
  );

  function Detail({ assessment }: { assessment: AssessmentRow }) {
    const id = String(assessment.id);
    const chosen = (assessment.categories || []).map(String);
    const mine = questions.filter(q => chosen.includes(String(q?.category_id)));
    const performance = assessmentPerformance(assessment, results, assignments);
    const faults = publishBlockers(assessment, categories, questions);
    const status = String(assessment.status || 'draft');
    const actions = availableActions(status);
    const submissions = results.filter(r => String(r?.assessmentId) === id);
    const totalMarks = mine.reduce((sum, q: any) => sum + (Number(q?.max_score) || 10), 0);

    return (
      <div style={{ ...surface, padding: 24, display: 'grid', gap: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
          <div>
            <button type="button" onClick={() => setSelected(null)} style={{ ...inlineLink, fontSize: 12, marginBottom: 6 }}>
              ← Back to the library
            </button>
            <h2 style={{ fontSize: 19, fontWeight: 700, color: INK, margin: 0 }}>
              {assessment.title || 'Untitled assessment'}
            </h2>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
              <StandingPill label={status} tone={STATUS_TONES[status] || STATUS_TONES.draft} />
              {assessment.role_targeted && <span style={{ fontSize: 12, color: SUBTLE }}>{assessment.role_targeted}</span>}
              {Number(assessment.version) > 1 && (
                <span style={{ fontSize: 12, color: FAINT }}>Version {assessment.version}</span>
              )}
            </div>
          </div>
          {canAuthor && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => onPreview?.(assessment)} style={quietButton}>Preview</button>
              <button type="button" onClick={() => onEdit?.(assessment)} style={quietButton} disabled={saving}>
                {editMode(performance.submitted) === 'version' ? 'Edit (new version)' : 'Edit'}
              </button>
              <button
                type="button" disabled={saving}
                onClick={() => act(() => onManage?.('duplicate', { id }) as any, 'Duplicated.')}
                style={quietButton}
              >
                Duplicate
              </button>
              {actions.map(action => (
                <button
                  key={action}
                  type="button"
                  disabled={saving || (action === 'publish' && faults.length > 0)}
                  title={action === 'publish' && faults.length > 0
                    ? `${faults.length} thing${faults.length === 1 ? '' : 's'} to fix first`
                    : undefined}
                  onClick={() => act(() => onStatus?.(assessment, action) as any, `${action}ed.`)}
                  style={action === 'publish'
                    ? { ...quietButton, background: ACCENT, color: '#fff', borderColor: ACCENT }
                    : quietButton}
                >
                  {action[0].toUpperCase() + action.slice(1)}
                </button>
              ))}
            </div>
          )}
        </div>

        {status !== 'published' && faults.length > 0 && (
          <div style={{
            border: `1px solid rgba(180,83,9,0.25)`, background: 'rgba(180,83,9,0.06)',
            borderRadius: 10, padding: '14px 16px'
          }}>
            <strong style={{ fontSize: 13, color: WARN }}>
              {faults.length} thing{faults.length === 1 ? '' : 's'} to fix before this can be published
            </strong>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13, color: INK }}>
              {faults.map((fault, at) => (
                <li key={`${fault.code}-${at}`} style={{ marginBottom: 3 }}>
                  {fault.message}{' '}
                  <span style={{ color: FAINT, fontSize: 11.5 }}>(step {fault.step})</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 1, background: LINE, border: `1px solid ${LINE}`, borderRadius: 10, overflow: 'hidden' }}>
          {[
            ['Sections', String(chosen.length)],
            ['Questions', String(mine.length)],
            ['Marks available', String(totalMarks)],
            ['Time limit', assessment.total_time_limit_minutes ? `${assessment.total_time_limit_minutes} min` : '—'],
            ['Pass mark', assessment.passing_score == null ? '—' : `${assessment.passing_score}%`],
            ['Sittings', String(performance.submitted)]
          ].map(([label, value]) => (
            <div key={label} style={{ background: SURFACE, padding: '12px 14px' }}>
              <div style={{ fontSize: 11, color: FAINT, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
              <div style={{ fontSize: 17, fontWeight: 700, color: INK, marginTop: 3 }}>{value}</div>
            </div>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px,1fr))', gap: 16 }}>
          <Figure label="Average score" value={performance.averageScore} absent="Nothing scored yet" />
          <Figure
            label="Pass rate"
            value={performance.passRate}
            absent={performance.passRateUnavailable === 'no_pass_mark'
              ? 'No pass mark set'
              : 'Nothing decided yet'}
          />
          <Figure label="Completion" value={performance.completionRate} absent="Nothing assigned yet" />
        </div>

        <section>
          <h3 style={{ fontSize: 13, fontWeight: 700, color: SUBTLE, letterSpacing: 0.3, marginBottom: 10 }}>
            SECTIONS AND QUESTIONS
          </h3>
          {chosen.length === 0 ? (
            <p style={{ fontSize: 13, color: FAINT }}>No sections on this assessment yet.</p>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {chosen.map(categoryId => {
                const category = categories.find((c: any) => String(c?.id) === categoryId);
                const inSection = questions.filter(q => String(q?.category_id) === categoryId);
                const override = (assessment.category_overrides || [])
                  .find((o: any) => String(o?.categoryId) === categoryId);
                const limit = override?.timeLimitMinutes ?? category?.time_limit_minutes;
                return (
                  <div key={categoryId} style={{ border: `1px solid ${LINE}`, borderRadius: 10, padding: '12px 14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <strong style={{ fontSize: 13.5, color: INK }}>
                        {category?.name || <NotSet>Section no longer exists</NotSet>}
                      </strong>
                      <span style={{ fontSize: 12, color: FAINT }}>
                        {inSection.length} question{inSection.length === 1 ? '' : 's'}
                        {limit ? ` · ${limit} min` : ' · no time limit'}
                      </span>
                    </div>
                    {inSection.length > 0 && (
                      <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5, color: SUBTLE }}>
                        {inSection.slice(0, 4).map((q: any) => (
                          <li key={String(q.id)} style={{ marginBottom: 2 }}>
                            {String(q.question_text || '').slice(0, 80)}
                            <span style={{ color: FAINT }}> · {TYPE_LABELS[String(q.type)] || q.type}</span>
                          </li>
                        ))}
                        {inSection.length > 4 && (
                          <li style={{ color: FAINT }}>and {inSection.length - 4} more</li>
                        )}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section>
          <h3 style={{ fontSize: 13, fontWeight: 700, color: SUBTLE, letterSpacing: 0.3, marginBottom: 10 }}>
            SITTINGS
          </h3>
          {submissions.length === 0 ? (
            <p style={{ fontSize: 13, color: FAINT }}>Nobody has sat this assessment yet.</p>
          ) : (
            <table style={tableStyle}>
              <thead>
                <tr>{['Candidate', 'Submitted', 'Score', 'Outcome', ''].map(h => <th key={h} style={th}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {submissions.slice(0, 10).map((result, at) => {
                  const standing = resultStanding(result);
                  const shown = displayScore(result);
                  return (
                    <tr key={String(result.id || at)} style={{ borderTop: `1px solid ${LINE}` }}>
                      <td style={td}>{talentName(result.talentId)}</td>
                      <td style={td}>{formatDate(result.submittedAt || result.completedAt) || <NotSet />}</td>
                      <td style={td}>
                        <Percent value={shown.score} />
                        {shown.provisional && shown.score !== null && (
                          <span style={{ fontSize: 11, color: WARN, marginLeft: 6 }}>provisional</span>
                        )}
                      </td>
                      <td style={td}>
                        <StandingPill label={STANDING_LABELS[standing]} tone={STANDING_TONES[standing]} />
                      </td>
                      <td style={{ ...td, textAlign: 'right' }}>
                        <button
                          type="button"
                          onClick={() => onOpenVetting?.(String(result.talentId), String(result.id || ''))}
                          style={quietButton}
                        >
                          {standing === 'awaiting_review' ? 'Mark in vetting' : 'Open in vetting'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {submissions.length > 10 && (
            <p style={{ ...muted, marginTop: 8 }}>
              Showing 10 of {submissions.length}. The rest are in Analytics.
            </p>
          )}
        </section>

        <section>
          <h3 style={{ fontSize: 13, fontWeight: 700, color: SUBTLE, letterSpacing: 0.3, marginBottom: 10 }}>
            HISTORY
          </h3>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: SUBTLE }}>
            <li>Created {formatDate(assessment.created_at) || 'at an unrecorded time'}
              {(assessment as any).created_by ? ` by ${(assessment as any).created_by}` : ''}</li>
            {assessment.published_at && <li>Published on or before {formatDate(assessment.published_at)}</li>}
            {(assessment as any).archived_at && <li>Archived {formatDate((assessment as any).archived_at)}</li>}
            {assessment.updated_at && <li>Last edited {formatDate(assessment.updated_at)}
              {(assessment as any).updated_by ? ` by ${(assessment as any).updated_by}` : ''}</li>}
            {(assessment as any).derived_from && (
              <li>
                Came from{' '}
                <button type="button" style={inlineLink}
                  onClick={() => setSelected(String((assessment as any).derived_from))}>
                  {titleOf((assessment as any).derived_from)}
                </button>
              </li>
            )}
          </ul>
          <p style={{ ...muted, marginTop: 8 }}>
            Every change to this assessment is in the audit trail with who made it.
          </p>
        </section>
      </div>
    );
  }

  // ─── Question bank ────────────────────────────────────────────────────────

  const bankUsage = useMemo(() => usageIndex(questions, assessments), [questions, assessments]);
  const bankVisible = useMemo(() => {
    const matching = questions.filter(q => matchesBankFilters(q, bankFilters));
    return sortBank(matching, bankSort, bankUsage);
  }, [questions, bankFilters, bankSort, bankUsage]);
  const bankPaged = useMemo(() => paginate(bankVisible, bankPage, PAGE_SIZE), [bankVisible, bankPage]);
  const typeCounts = useMemo(() => bankCounts(questions), [questions]);

  function Bank() {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <p style={{ fontSize: 13, color: SUBTLE, margin: 0, maxWidth: 680 }}>
          Questions are shared. A question belongs to a section, and any assessment that uses that
          section gets it. Editing one that an assessment has already been sat on creates a
          replacement instead of changing it, so existing results stay readable.
        </p>

        <FilterBar>
          <input
            value={bankFilters.search}
            onChange={e => { setBankFilters({ ...bankFilters, search: e.target.value }); setBankPage(1); }}
            placeholder="Search questions"
            aria-label="Search questions"
            style={{ ...input, flex: '1 1 240px', maxWidth: 320 }}
          />
          <FilterSelect
            label="Any section" value={bankFilters.categoryId}
            onChange={v => { setBankFilters({ ...bankFilters, categoryId: v }); setBankPage(1); }}
            options={categories.map((c: any) => ({ value: String(c.id), label: String(c.name || c.id) }))}
          />
          <FilterSelect
            label="Any type" value={bankFilters.type}
            onChange={v => { setBankFilters({ ...bankFilters, type: v }); setBankPage(1); }}
            options={QUESTION_TYPES.map(t => ({
              value: t,
              label: `${TYPE_LABELS[t] || t} (${typeCounts[t] ?? 0})`
            }))}
            maxWidth={230}
          />
          <FilterSelect
            label="Active questions" value={bankFilters.state === 'active' ? '' : bankFilters.state}
            onChange={v => { setBankFilters({ ...bankFilters, state: v || 'active' }); setBankPage(1); }}
            options={[{ value: 'archived', label: 'Archived questions' }, { value: 'all', label: 'All questions' }]}
            maxWidth={200}
          />
          {canAuthor && (
            <button type="button" onClick={() => onCreateQuestion?.()}
              style={{ ...quietButton, marginLeft: 'auto', borderColor: ACCENT, color: ACCENT }}>
              + Question
            </button>
          )}
        </FilterBar>

        {bankVisible.length === 0 ? (
          <EmptyState
            title={questions.length === 0 ? 'The question bank is empty' : 'Nothing matches those filters'}
            body={questions.length === 0
              ? 'Questions live here and are reused across assessments. Add one to start.'
              : 'Clear the filters to see the rest of the bank.'}
            action={questions.length > 0
              ? { label: 'Clear filters', onClick: () => { setBankFilters(EMPTY_BANK_FILTERS); setBankPage(1); } }
              : (canAuthor ? { label: 'Add a question', onClick: () => onCreateQuestion?.() } : undefined)}
          />
        ) : (
          <>
            <TableShell minWidth={1000} headers={['Question', 'Section', 'Type', 'Marks', 'Used on', '']}>
              {bankPaged.rows.map((question: any) => {
                const id = String(question.id);
                const usage = bankUsage[id] || { assessments: [], liveCount: 0 };
                const category = categories.find((c: any) => String(c?.id) === String(question.category_id));
                return (
                  <tr key={id} style={{ borderTop: `1px solid ${LINE}`, opacity: question.archived ? 0.6 : 1 }}>
                    <td style={td}>
                      <div style={{ fontWeight: 600 }}>{String(question.question_text || '').slice(0, 110)}</div>
                      {question.archived && <div style={muted}>Archived · still on the assessments that use it</div>}
                    </td>
                    <td style={td}>{category?.name || <NotSet>Section missing</NotSet>}</td>
                    <td style={td}>
                      {TYPE_LABELS[String(question.type)] || question.type}
                      {!isObjective(question.type) && <div style={muted}>Marked by a person</div>}
                    </td>
                    <td style={td}>{question.max_score ?? 10}</td>
                    <td style={td}>
                      {usage.assessments.length === 0 ? <NotSet>Not used</NotSet> : (
                        <>
                          {usage.assessments.length} assessment{usage.assessments.length === 1 ? '' : 's'}
                          {usage.liveCount > 0 && (
                            <div style={{ ...muted, color: WARN }}>{usage.liveCount} published</div>
                          )}
                        </>
                      )}
                    </td>
                    <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {canAuthor && (
                        <>
                          <button type="button" onClick={() => onEditQuestion?.(question)} style={quietButton}>
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => act(
                              () => onManage?.('archive-question', { id, archived: !question.archived }) as any,
                              question.archived ? 'Restored.' : 'Archived.'
                            )}
                            style={{ ...quietButton, marginLeft: 6 }}
                          >
                            {question.archived ? 'Restore' : 'Archive'}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </TableShell>
            <TableFooter
              summary={pageSummary(bankVisible.length, bankPaged.page, PAGE_SIZE, 'question')}
              page={bankPaged.page} pageCount={bankPaged.pageCount} onPage={setBankPage}
            />
          </>
        )}
      </div>
    );
  }

  // ─── Assignments ──────────────────────────────────────────────────────────

  const assignmentVisible = useMemo(() => assignments.filter(a => matchesAssignmentFilters(
    a, assignmentFilters, talentName(a?.talentId), titleOf(a?.assessmentId)
  )), [assignments, assignmentFilters, talentName, titleOf]);
  const assignmentPaged = useMemo(
    () => paginate(assignmentVisible, assignmentPage, PAGE_SIZE),
    [assignmentVisible, assignmentPage]
  );
  const standingCounts = useMemo(() => assignmentCounts(assignments), [assignments]);

  function Assignments() {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <MetricRow
          metrics={ASSIGNMENT_STANDINGS.map(standing => ({
            key: standing,
            label: standing.replace('_', ' '),
            value: standingCounts[standing],
            warn: standing === 'expired' && standingCounts.expired > 0
          }))}
          activeKey={assignmentFilters.standing}
          onPick={key => {
            setAssignmentFilters({
              ...assignmentFilters,
              standing: assignmentFilters.standing === key ? '' : key
            });
            setAssignmentPage(1);
          }}
          minWidth={120}
        />

        <FilterBar>
          <input
            value={assignmentFilters.search}
            onChange={e => { setAssignmentFilters({ ...assignmentFilters, search: e.target.value }); setAssignmentPage(1); }}
            placeholder="Search candidate or assessment"
            aria-label="Search assignments"
            style={{ ...input, flex: '1 1 260px', maxWidth: 340 }}
          />
          <FilterSelect
            label="Any assessment" value={assignmentFilters.assessmentId}
            onChange={v => { setAssignmentFilters({ ...assignmentFilters, assessmentId: v }); setAssignmentPage(1); }}
            options={assessments.map(a => ({ value: String(a.id), label: String(a.title || a.id) }))}
            maxWidth={240}
          />
        </FilterBar>

        {assignmentVisible.length === 0 ? (
          <EmptyState
            title={assignments.length === 0 ? 'Nothing assigned yet' : 'Nothing matches those filters'}
            body={assignments.length === 0
              ? 'An assessment is assigned from a candidate\u2019s vetting record, at the stage that calls for it.'
              : 'Clear the filters to see the rest.'}
            action={assignments.length > 0
              ? { label: 'Clear filters', onClick: () => { setAssignmentFilters(EMPTY_ASSIGNMENT_FILTERS); setAssignmentPage(1); } }
              : undefined}
          />
        ) : (
          <>
            <TableShell minWidth={1050} headers={['Candidate', 'Assessment', 'Assigned', 'Due', 'Status', 'Score', '']}>
              {assignmentPaged.rows.map((assignment: any, at: number) => {
                const standing = assignmentStanding(assignment);
                const result = results.find(r =>
                  String(r?.talentId) === String(assignment?.talentId)
                  && String(r?.assessmentId) === String(assignment?.assessmentId));
                const shown = result ? displayScore(result) : { score: null, provisional: false };
                return (
                  <tr key={String(assignment.id || at)} style={{ borderTop: `1px solid ${LINE}` }}>
                    <td style={td}>
                      <button type="button" style={inlineLink}
                        onClick={() => onOpenVetting?.(String(assignment.talentId))}>
                        {talentName(assignment.talentId)}
                      </button>
                    </td>
                    <td style={td}>{titleOf(assignment.assessmentId)}</td>
                    <td style={td}>{formatDate(assignment.assignedAt) || <NotSet />}</td>
                    <td style={td}>
                      {assignment.deadline
                        ? <span style={standing === 'expired' ? { color: WARN, fontWeight: 600 } : undefined}>
                            {formatDate(assignment.deadline)}
                          </span>
                        : <NotSet>No deadline</NotSet>}
                    </td>
                    <td style={td}>
                      <StandingPill
                        label={standing.replace('_', ' ')}
                        tone={standing === 'expired' ? STANDING_TONES.awaiting_review
                          : standing === 'marked' ? STANDING_TONES.passed
                          : STATUS_TONES.draft}
                      />
                    </td>
                    <td style={td}><Percent value={shown.score} /></td>
                    <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button type="button" style={quietButton}
                        onClick={() => onOpenVetting?.(String(assignment.talentId), String(result?.id || ''))}>
                        Open vetting
                      </button>
                      {canAssign && (standing === 'assigned' || standing === 'in_progress') && (
                        <button
                          type="button" disabled={saving}
                          onClick={() => act(
                            () => onManage?.('cancel-assignment', { id: String(assignment.id) }) as any,
                            'Withdrawn.'
                          )}
                          style={{ ...quietButton, marginLeft: 6 }}
                        >
                          Withdraw
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </TableShell>
            <TableFooter
              summary={pageSummary(assignmentVisible.length, assignmentPaged.page, PAGE_SIZE, 'assignment')}
              page={assignmentPaged.page} pageCount={assignmentPaged.pageCount} onPage={setAssignmentPage}
            />
          </>
        )}
      </div>
    );
  }

  // ─── Analytics ────────────────────────────────────────────────────────────

  const analysed = useMemo(
    () => filterResults(results, assessments, analyticsFilters),
    [results, assessments, analyticsFilters]
  );
  const distribution = useMemo(() => scoreDistribution(analysed), [analysed]);
  const byAssessment = useMemo(() => performanceByAssessment(analysed, assessments), [analysed, assessments]);
  const byRole = useMemo(() => performanceByRole(analysed, assessments), [analysed, assessments]);

  function Analytics() {
    return (
      <div style={{ display: 'grid', gap: 20 }}>
        <FilterBar>
          <label style={{ fontSize: 12, color: SUBTLE, display: 'flex', alignItems: 'center', gap: 6 }}>
            From
            <input
              type="date" value={analyticsFilters.range.from}
              onChange={e => setAnalyticsFilters({
                ...analyticsFilters, range: { ...analyticsFilters.range, from: e.target.value }
              })}
              style={{ ...input, width: 'auto' }}
            />
          </label>
          <label style={{ fontSize: 12, color: SUBTLE, display: 'flex', alignItems: 'center', gap: 6 }}>
            To
            <input
              type="date" value={analyticsFilters.range.to}
              onChange={e => setAnalyticsFilters({
                ...analyticsFilters, range: { ...analyticsFilters.range, to: e.target.value }
              })}
              style={{ ...input, width: 'auto' }}
            />
          </label>
          <FilterSelect
            label="Any assessment" value={analyticsFilters.assessmentId}
            onChange={v => setAnalyticsFilters({ ...analyticsFilters, assessmentId: v })}
            options={assessments.map(a => ({ value: String(a.id), label: String(a.title || a.id) }))}
            maxWidth={240}
          />
          <FilterSelect
            label="Any role" value={analyticsFilters.role}
            onChange={v => setAnalyticsFilters({ ...analyticsFilters, role: v })}
            options={distinctValues(assessments, 'role_targeted')}
          />
          <span style={{ fontSize: 12, color: FAINT, marginLeft: 'auto' }}>
            {analysed.length} sitting{analysed.length === 1 ? '' : 's'} in view
          </span>
        </FilterBar>

        {analysed.length === 0 ? (
          <EmptyState
            title="No sittings in this range"
            body={results.length === 0
              ? 'Nothing has been submitted yet, so there is nothing to analyse.'
              : 'Widen the range or clear the filters to see the sittings that exist.'}
            action={results.length > 0
              ? { label: 'Clear filters', onClick: () => setAnalyticsFilters(EMPTY_ANALYTICS_FILTERS) }
              : undefined}
          />
        ) : (
          <>
            <section style={{ ...surface, padding: 20 }}>
              <h3 style={{ fontSize: 13, fontWeight: 700, color: SUBTLE, letterSpacing: 0.3, marginBottom: 14 }}>
                SCORE DISTRIBUTION
              </h3>
              {distribution === null ? (
                <p style={{ fontSize: 13, color: FAINT, margin: 0 }}>
                  None of these sittings has a score yet.
                </p>
              ) : (
                <Histogram bands={distribution} />
              )}
            </section>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px,1fr))', gap: 20 }}>
              <GroupTable title="BY ASSESSMENT" rows={byAssessment} />
              <GroupTable title="BY TARGET ROLE" rows={byRole} />
            </div>
          </>
        )}
      </div>
    );
  }

  // ─── Frame ────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div>
        <WorkspaceHeader title="Skill Assessments" subtitle="Loading the library…" />
        <TableSkeleton />
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <WorkspaceHeader
        title="Skill Assessments"
        subtitle="Build and manage assessments, and see how they perform. Submissions are evaluated in the candidate’s vetting record."
        actions={canAuthor ? (
          <button
            type="button" onClick={() => onCreate?.()}
            style={{ ...quietButton, background: ACCENT, color: '#fff', borderColor: ACCENT, height: 38, padding: '0 16px' }}
          >
            + Create assessment
          </button>
        ) : undefined}
      />

      {error && <ErrorBanner message={error} onRetry={onRetry} />}

      {notice && (
        <div style={{
          border: `1px solid ${LINE}`, background: SOFT, borderRadius: 10,
          padding: '10px 14px', fontSize: 13, color: INK,
          display: 'flex', justifyContent: 'space-between', gap: 12
        }}>
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} style={{ ...inlineLink, fontSize: 12 }}>Dismiss</button>
        </div>
      )}

      {blockers.length > 0 && (
        <div style={{
          border: '1px solid rgba(180,83,9,0.25)', background: 'rgba(180,83,9,0.06)',
          borderRadius: 10, padding: '14px 16px'
        }}>
          <strong style={{ fontSize: 13, color: WARN }}>That assessment is not ready to publish</strong>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13, color: INK }}>
            {blockers.map((blocker, at) => <li key={at}>{blocker.message}</li>)}
          </ul>
        </div>
      )}

      <nav style={{ display: 'flex', gap: 4, borderBottom: `1px solid ${LINE}`, flexWrap: 'wrap' }}>
        {PANELS.map(key => (
          <button
            key={key}
            type="button"
            onClick={() => { setPanel(key); setSelected(null); }}
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              padding: '10px 14px', fontSize: 13.5,
              fontWeight: panel === key ? 700 : 500,
              color: panel === key ? ACCENT : SUBTLE,
              borderBottom: `2px solid ${panel === key ? ACCENT : 'transparent'}`,
              marginBottom: -1
            }}
            aria-current={panel === key ? 'page' : undefined}
          >
            {PANEL_LABELS[key]}
          </button>
        ))}
      </nav>

      {/*
        Called as functions, not rendered as <Overview />.

        These are defined inside this component, so a JSX element would give
        React a brand new component type on every render. React unmounts the
        old type and mounts the new one, which throws away the subtree's DOM
        and its focus: typing one character into a search box would blur it,
        and the next character would go nowhere. Calling them returns the
        same JSX with no component boundary, so the inputs keep their focus.

        None of them calls a hook, which is what makes this safe.
      */}
      {panel === 'overview' && Overview()}
      {panel === 'library' && (current ? Detail({ assessment: current }) : Library())}
      {panel === 'bank' && Bank()}
      {panel === 'assignments' && Assignments()}
      {panel === 'analytics' && Analytics()}
    </div>
  );
}

// ─── Small pieces ───────────────────────────────────────────────────────────

function Figure({ label, value, absent }: { label: string; value: number | null; absent: string }) {
  return (
    <div style={{ border: `1px solid ${LINE}`, borderRadius: 10, padding: '14px 16px' }}>
      <div style={{ fontSize: 11, color: FAINT, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
      {value === null
        ? <div style={{ fontSize: 13, color: FAINT, marginTop: 6 }}>{absent}</div>
        : <div style={{ fontSize: 24, fontWeight: 700, color: INK, marginTop: 4 }}>{value}%</div>}
    </div>
  );
}

/** Submissions per day. Solid fill, no gradient. */
function Sparkline({ points }: { points: { date: string; submissions: number }[] }) {
  const peak = Math.max(1, ...points.map(p => p.submissions));
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 90 }}>
        {points.map(point => (
          <div
            key={point.date}
            title={`${point.date}: ${point.submissions} submission${point.submissions === 1 ? '' : 's'}`}
            style={{
              flex: 1, minWidth: 2,
              height: `${Math.max(2, (point.submissions / peak) * 100)}%`,
              background: point.submissions === 0 ? LINE : ACCENT,
              borderRadius: 2
            }}
          />
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 11, color: FAINT }}>
        <span>{points[0]?.date}</span>
        <span>peak {peak} in a day</span>
        <span>{points[points.length - 1]?.date}</span>
      </div>
    </div>
  );
}

function Histogram({ bands }: { bands: { label: string; count: number }[] }) {
  const peak = Math.max(1, ...bands.map(b => b.count));
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {bands.map(band => (
        <div key={band.label} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 12, color: SUBTLE, width: 58, textAlign: 'right' }}>{band.label}</span>
          <div style={{ flex: 1, background: SOFT, borderRadius: 4, height: 18, overflow: 'hidden' }}>
            <div style={{ width: `${(band.count / peak) * 100}%`, height: '100%', background: ACCENT }} />
          </div>
          <span style={{ fontSize: 12, color: INK, width: 32, fontWeight: 600 }}>{band.count}</span>
        </div>
      ))}
    </div>
  );
}

function GroupTable({ title, rows }: {
  title: string;
  rows: { key: string; label: string; submitted: number; averageScore: number | null; passRate: number | null; passRateUnavailable: string | null }[];
}) {
  return (
    <section style={{ ...surface, padding: 20 }}>
      <h3 style={{ fontSize: 13, fontWeight: 700, color: SUBTLE, letterSpacing: 0.3, marginBottom: 12 }}>{title}</h3>
      <table style={tableStyle}>
        <thead>
          <tr>{['', 'Sittings', 'Average', 'Pass rate'].map(h => <th key={h} style={th}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.key} style={{ borderTop: `1px solid ${LINE}` }}>
              <td style={td}>{row.label}</td>
              <td style={td}>{row.submitted}</td>
              <td style={td}><Percent value={row.averageScore} /></td>
              <td style={td}>
                {row.passRate === null
                  ? <NotSet>{row.passRateUnavailable === 'no_pass_mark' ? 'No pass mark' : 'Nothing decided'}</NotSet>
                  : <span style={{ fontWeight: 700 }}>{row.passRate}%</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
