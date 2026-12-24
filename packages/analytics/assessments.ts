/**
 * The Skill Assessments workspace: the figures across the top, the library
 * filters, and the performance of an assessment once people have sat it.
 *
 * Two rules run through all of it.
 *
 * A figure that cannot be computed is null, never zero. "No submissions yet"
 * and "an average of zero" are different facts and the screen has to be able
 * to tell them apart; the old results table printed 0% for both and coloured
 * it red.
 *
 * Nothing invents a threshold. An assessment with no passing score has no
 * pass rate, so passRate is null rather than measured against a default of
 * 70 — which is what the old table did, inventing a line nobody set and
 * marking candidates against it.
 *
 * Nothing here talks to a database.
 */

/**
 * A number, or null when the value is not one.
 *
 * Number(null) is 0 and Number(undefined) is NaN, so a figure that failed to
 * load reads as zero under a bare Number() check — which is how "nobody has
 * sat this" came to be displayed as a score of 0%. Every figure here goes
 * through this first.
 *
 * Deliberately a local copy rather than an import from @kongila/workflows:
 * this package declares no dependencies and has none, and four lines is a
 * cheaper price than an undeclared edge between two packages.
 */
function countOrNull(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const count = Number(value);
  return Number.isFinite(count) ? count : null;
}

export interface AssessmentRow {
  id: string;
  title?: string | null;
  description?: string | null;
  role_targeted?: string | null;
  status?: string | null;
  categories?: unknown[] | null;
  passing_score?: number | null;
  total_time_limit_minutes?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  published_at?: string | null;
  difficulty?: string | null;
  /** Set when an edit forked a paper candidates had already sat. */
  version?: number | null;
  /** Per-section time limits that override the section's own. */
  category_overrides?: { categoryId?: string; timeLimitMinutes?: number | null }[] | null;
}

export interface ResultRow {
  id?: string;
  talentId?: string | null;
  assessmentId?: string | null;
  score?: number | null;
  autoScore?: number | null;
  passed?: boolean | null;
  needsReview?: boolean | null;
  submittedAt?: string | null;
  completedAt?: string | null;
  reviewedAt?: string | null;
}

export interface AssignmentRow {
  id?: string;
  talentId?: string | null;
  assessmentId?: string | null;
  status?: string | null;
  assignedAt?: string | null;
  submittedAt?: string | null;
  deadline?: string | null;
}

// ─── Where a result stands ──────────────────────────────────────────────────

export type ResultStanding = 'passed' | 'failed' | 'awaiting_review' | 'not_scored';

/**
 * The outcome of one submission.
 *
 * `passed` is only ever read from the record. It is never derived by
 * comparing a score to a threshold here, because a half-marked assessment
 * has a real score and no outcome, and calling that one a fail on the
 * objective half alone is how a candidate gets rejected on a paper nobody
 * finished marking.
 */
export function resultStanding(result: ResultRow): ResultStanding {
  if (result?.passed === true) return 'passed';
  if (result?.passed === false) return 'failed';
  if (result?.needsReview === true) return 'awaiting_review';
  // No verdict and not flagged for review: the record is incomplete. Say so
  // rather than guessing which of the two it was.
  return 'not_scored';
}

export const STANDING_LABELS: Record<ResultStanding, string> = {
  passed: 'Passed',
  failed: 'Failed',
  awaiting_review: 'Awaiting review',
  not_scored: 'Not scored'
};

/** The score to show, and whether it is the whole story. */
export function displayScore(result: ResultRow): { score: number | null; provisional: boolean } {
  const final = countOrNull(result?.score);
  if (final !== null) return { score: final, provisional: result?.needsReview === true };
  const auto = countOrNull(result?.autoScore);
  // An auto score with written answers still to mark is provisional: it is
  // the machine-marked half and will move.
  if (auto !== null) return { score: auto, provisional: true };
  return { score: null, provisional: false };
}

// ─── One assessment's performance ───────────────────────────────────────────

export interface AssessmentPerformance {
  attempts: number;
  submitted: number;
  awaitingReview: number;
  /** null when nothing has been scored. */
  averageScore: number | null;
  /** null when nothing has been scored, or no pass mark is set. */
  passRate: number | null;
  /** null when nothing has been assigned. */
  completionRate: number | null;
  passed: number;
  failed: number;
  /** Why passRate is null, for a screen that has to explain itself. */
  passRateUnavailable: 'no_pass_mark' | 'no_results' | null;
}

export function assessmentPerformance(
  assessment: AssessmentRow,
  results: ResultRow[],
  assignments: AssignmentRow[] = []
): AssessmentPerformance {
  const id = String(assessment?.id ?? '');
  const mine = (results || []).filter(r => String(r?.assessmentId ?? '') === id);
  const assigned = (assignments || []).filter(a => String(a?.assessmentId ?? '') === id);

  const scored = mine.map(displayScore).map(d => d.score).filter((s): s is number => s !== null);
  const passed = mine.filter(r => resultStanding(r) === 'passed').length;
  const failed = mine.filter(r => resultStanding(r) === 'failed').length;
  const awaiting = mine.filter(r => resultStanding(r) === 'awaiting_review').length;

  const hasPassMark = countOrNull(assessment?.passing_score) !== null;
  const decided = passed + failed;

  let passRate: number | null = null;
  let passRateUnavailable: AssessmentPerformance['passRateUnavailable'] = null;
  if (!hasPassMark) passRateUnavailable = 'no_pass_mark';
  else if (decided === 0) passRateUnavailable = 'no_results';
  else passRate = Math.round((passed / decided) * 100);

  return {
    attempts: assigned.length || mine.length,
    submitted: mine.length,
    awaitingReview: awaiting,
    averageScore: scored.length === 0 ? null : Math.round(scored.reduce((a, b) => a + b, 0) / scored.length),
    passRate,
    passRateUnavailable,
    completionRate: assigned.length === 0 ? null : Math.round((mine.length / assigned.length) * 100),
    passed,
    failed
  };
}

// ─── The figures across the top ─────────────────────────────────────────────

export interface AssessmentMetrics {
  total: number;
  draft: number;
  published: number;
  paused: number;
  archived: number;
  attempts: number;
  completed: number;
  pendingReview: number;
  /** null when nothing anywhere has been decided. */
  overallPassRate: number | null;
}

export function assessmentMetrics(
  assessments: AssessmentRow[],
  results: ResultRow[],
  assignments: AssignmentRow[] = []
): AssessmentMetrics {
  const rows = assessments || [];
  const status = (a: AssessmentRow) => String(a?.status ?? 'draft');

  const standings = (results || []).map(resultStanding);
  const passed = standings.filter(s => s === 'passed').length;
  const failed = standings.filter(s => s === 'failed').length;
  const decided = passed + failed;

  return {
    total: rows.length,
    draft: rows.filter(a => status(a) === 'draft').length,
    published: rows.filter(a => status(a) === 'published').length,
    paused: rows.filter(a => status(a) === 'paused').length,
    archived: rows.filter(a => status(a) === 'archived').length,
    attempts: (assignments || []).length,
    completed: (results || []).length,
    pendingReview: standings.filter(s => s === 'awaiting_review').length,
    overallPassRate: decided === 0 ? null : Math.round((passed / decided) * 100)
  };
}

// ─── The library ────────────────────────────────────────────────────────────

export interface AssessmentFilters {
  search: string;
  role: string;
  status: string;
  difficulty: string;
}

export const EMPTY_ASSESSMENT_FILTERS: AssessmentFilters = {
  search: '', role: '', status: '', difficulty: ''
};

/**
 * Archived assessments are hidden unless asked for by name.
 *
 * An archived paper is kept for the results that cite it, not to be browsed
 * beside the live ones.
 */
export function matchesAssessmentFilters(assessment: AssessmentRow, filters: AssessmentFilters): boolean {
  const f = { ...EMPTY_ASSESSMENT_FILTERS, ...(filters || {}) };
  const status = String(assessment?.status ?? 'draft');

  if (f.status) {
    if (status !== f.status) return false;
  } else if (status === 'archived') {
    return false;
  }

  if (f.role && String(assessment?.role_targeted ?? '') !== f.role) return false;
  if (f.difficulty && String(assessment?.difficulty ?? '') !== f.difficulty) return false;

  const search = f.search.trim().toLowerCase();
  if (search) {
    const haystack = [assessment?.title, assessment?.description, assessment?.role_targeted]
      .map(v => String(v ?? '').toLowerCase());
    if (!haystack.some(h => h.includes(search))) return false;
  }

  return true;
}

export type AssessmentSort = 'title' | 'created' | 'updated' | 'submissions' | 'usage';

export function sortAssessments(
  assessments: AssessmentRow[],
  sort: AssessmentSort,
  counts: Record<string, number> = {}
): AssessmentRow[] {
  const rows = [...(assessments || [])];
  const title = (a: AssessmentRow) => String(a?.title ?? '').toLowerCase();
  const time = (value: unknown) => {
    const at = Date.parse(String(value ?? ''));
    return Number.isNaN(at) ? 0 : at;
  };

  switch (sort) {
    case 'created':
      return rows.sort((a, b) => time(b?.created_at) - time(a?.created_at) || title(a).localeCompare(title(b)));
    case 'updated':
      return rows.sort((a, b) =>
        time(b?.updated_at ?? b?.created_at) - time(a?.updated_at ?? a?.created_at)
        || title(a).localeCompare(title(b)));
    case 'submissions':
    case 'usage':
      return rows.sort((a, b) =>
        (counts[String(b?.id)] ?? 0) - (counts[String(a?.id)] ?? 0) || title(a).localeCompare(title(b)));
    default:
      return rows.sort((a, b) => title(a).localeCompare(title(b)));
  }
}

/** Submissions per assessment, for sorting and for the library rows. */
export function submissionCounts(results: ResultRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const result of results || []) {
    const id = String(result?.assessmentId ?? '');
    if (!id) continue;
    counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

/** The assessments people actually use, most-sat first. Only ones with sittings. */
export function popularAssessments(
  assessments: AssessmentRow[],
  results: ResultRow[],
  limit = 5
): { assessment: AssessmentRow; submissions: number }[] {
  const counts = submissionCounts(results);
  return (assessments || [])
    .map(assessment => ({ assessment, submissions: counts[String(assessment?.id)] ?? 0 }))
    .filter(row => row.submissions > 0)
    .sort((a, b) => b.submissions - a.submissions
      || String(a.assessment?.title ?? '').localeCompare(String(b.assessment?.title ?? '')))
    .slice(0, Math.max(0, limit));
}

/** The distinct values present, for a filter dropdown that offers only real options. */
export function assessmentValues(assessments: AssessmentRow[], field: keyof AssessmentRow): string[] {
  const seen = new Set<string>();
  for (const assessment of assessments || []) {
    const value = String(assessment?.[field] ?? '').trim();
    if (value) seen.add(value);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}
