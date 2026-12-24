/**
 * The Assessment Analytics workspace.
 *
 * Everything here is computed from submitted results. Where the data does not
 * support a figure, the figure is null and the reason is named, so the screen
 * can say "no submissions in this range" instead of drawing a chart of
 * zeros — which reads as "everybody scored nothing".
 *
 * Question-level performance needs the per-question marks a submission
 * carries. Results recorded before answers were stored have none, so they are
 * excluded from that section and counted separately rather than silently
 * dragging every question's difficulty toward zero.
 *
 * Nothing here talks to a database.
 */

import {
  type AssessmentRow, type ResultRow, type AssignmentRow,
  resultStanding, displayScore
} from './assessments.ts';

function num(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function time(value: unknown): number | null {
  const at = Date.parse(String(value ?? ''));
  return Number.isNaN(at) ? null : at;
}

// ─── Range ──────────────────────────────────────────────────────────────────

export interface DateRange {
  /** ISO date, inclusive. Empty means unbounded. */
  from: string;
  /** ISO date, inclusive to the end of that day. Empty means unbounded. */
  to: string;
}

export const EMPTY_RANGE: DateRange = { from: '', to: '' };

/** When a result counts as having happened: submission, else completion. */
export function resultDate(result: ResultRow): number | null {
  return time(result?.submittedAt) ?? time(result?.completedAt);
}

export function inRange(result: ResultRow, range: DateRange): boolean {
  const at = resultDate(result);
  if (at === null) return !range?.from && !range?.to;

  const from = range?.from ? time(range.from) : null;
  if (from !== null && at < from) return false;

  if (range?.to) {
    const to = time(range.to);
    // Inclusive to the end of the named day, otherwise "to the 5th" silently
    // excludes everything submitted on the 5th.
    if (to !== null && at > to + 24 * 60 * 60 * 1000 - 1) return false;
  }
  return true;
}

export interface AnalyticsFilters {
  range: DateRange;
  assessmentId: string;
  role: string;
}

export const EMPTY_ANALYTICS_FILTERS: AnalyticsFilters = {
  range: EMPTY_RANGE, assessmentId: '', role: ''
};

export function filterResults(
  results: ResultRow[],
  assessments: AssessmentRow[],
  filters: AnalyticsFilters
): ResultRow[] {
  const f = { ...EMPTY_ANALYTICS_FILTERS, ...(filters || {}) };
  const byId = new Map((assessments || []).map(a => [String(a.id), a]));

  return (results || []).filter(result => {
    if (!inRange(result, f.range || EMPTY_RANGE)) return false;
    const id = String(result?.assessmentId ?? '');
    if (f.assessmentId && id !== f.assessmentId) return false;
    if (f.role) {
      const assessment = byId.get(id);
      if (String(assessment?.role_targeted ?? '') !== f.role) return false;
    }
    return true;
  });
}

// ─── Score distribution ─────────────────────────────────────────────────────

export interface Band {
  label: string;
  from: number;
  to: number;
  count: number;
}

export const BAND_EDGES = [0, 20, 40, 60, 80, 100];

/**
 * Scores in bands of twenty.
 *
 * Returns null when nothing has a score, rather than five empty bands: an
 * all-zero histogram and a histogram of people who scored zero look the same
 * on a chart and mean opposite things.
 */
export function scoreDistribution(results: ResultRow[]): Band[] | null {
  const scores = (results || [])
    .map(r => displayScore(r).score)
    .filter((s): s is number => s !== null);
  if (scores.length === 0) return null;

  const bands: Band[] = [];
  for (let i = 0; i < BAND_EDGES.length - 1; i += 1) {
    const from = BAND_EDGES[i];
    const to = BAND_EDGES[i + 1];
    const last = i === BAND_EDGES.length - 2;
    bands.push({
      label: last ? `${from}–${to}` : `${from}–${to - 1}`,
      from,
      to: last ? to : to - 1,
      // The top band is closed at both ends so a perfect score lands in it.
      count: scores.filter(s => s >= from && (last ? s <= to : s < to)).length
    });
  }
  return bands;
}

// ─── Grouped performance ────────────────────────────────────────────────────

export interface GroupPerformance {
  key: string;
  label: string;
  submitted: number;
  averageScore: number | null;
  passRate: number | null;
  passRateUnavailable: 'no_pass_mark' | 'no_results' | null;
}

function summarise(
  key: string,
  label: string,
  results: ResultRow[],
  hasPassMark: boolean
): GroupPerformance {
  const scores = results.map(r => displayScore(r).score).filter((s): s is number => s !== null);
  const standings = results.map(resultStanding);
  const passed = standings.filter(s => s === 'passed').length;
  const decided = passed + standings.filter(s => s === 'failed').length;

  let passRate: number | null = null;
  let passRateUnavailable: GroupPerformance['passRateUnavailable'] = null;
  if (!hasPassMark) passRateUnavailable = 'no_pass_mark';
  else if (decided === 0) passRateUnavailable = 'no_results';
  else passRate = Math.round((passed / decided) * 100);

  return {
    key,
    label,
    submitted: results.length,
    averageScore: scores.length === 0 ? null : Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
    passRate,
    passRateUnavailable
  };
}

/** Performance per assessment, busiest first. Only assessments with sittings. */
export function performanceByAssessment(
  results: ResultRow[],
  assessments: AssessmentRow[]
): GroupPerformance[] {
  const byId = new Map((assessments || []).map(a => [String(a.id), a]));
  const grouped = new Map<string, ResultRow[]>();
  for (const result of results || []) {
    const id = String(result?.assessmentId ?? '');
    if (!id) continue;
    const list = grouped.get(id);
    if (list) list.push(result);
    else grouped.set(id, [result]);
  }

  return [...grouped.entries()]
    .map(([id, rows]) => {
      const assessment = byId.get(id);
      return summarise(
        id,
        String(assessment?.title ?? id),
        rows,
        num(assessment?.passing_score) !== null
      );
    })
    .sort((a, b) => b.submitted - a.submitted || a.label.localeCompare(b.label));
}

/**
 * Performance per target role.
 *
 * A role's pass rate is only reported when every assessment contributing to
 * it has a pass mark. Mixing assessments that have one with assessments that
 * do not produces a rate measured over an unknown denominator.
 */
export function performanceByRole(
  results: ResultRow[],
  assessments: AssessmentRow[]
): GroupPerformance[] {
  const byId = new Map((assessments || []).map(a => [String(a.id), a]));
  const grouped = new Map<string, { rows: ResultRow[]; everyHasPassMark: boolean }>();

  for (const result of results || []) {
    const assessment = byId.get(String(result?.assessmentId ?? ''));
    const role = String(assessment?.role_targeted ?? '').trim() || 'Unspecified';
    const hasPassMark = num(assessment?.passing_score) !== null;
    const entry = grouped.get(role);
    if (entry) {
      entry.rows.push(result);
      entry.everyHasPassMark = entry.everyHasPassMark && hasPassMark;
    } else {
      grouped.set(role, { rows: [result], everyHasPassMark: hasPassMark });
    }
  }

  return [...grouped.entries()]
    .map(([role, entry]) => summarise(role, role, entry.rows, entry.everyHasPassMark))
    .sort((a, b) => b.submitted - a.submitted || a.label.localeCompare(b.label));
}

// ─── Question-level ─────────────────────────────────────────────────────────

export interface QuestionPerformance {
  questionId: string;
  text: string;
  type: string;
  /** Submissions that actually contained an answer to this question. */
  answered: number;
  /** Of those, how many were fully correct. Objective questions only. */
  correct: number | null;
  /** null for written questions, which have no machine verdict. */
  correctRate: number | null;
}

export interface QuestionAnalytics {
  questions: QuestionPerformance[];
  /** Results with no stored answers, which no question could be measured from. */
  resultsWithoutAnswers: number;
}

/**
 * How each question performed.
 *
 * Correctness is only computed where the submission stored both the answer
 * and the key, which means results that carry a question snapshot. A written
 * question has no machine verdict, so correctRate is null; a screen showing
 * "—" there is accurate and a screen showing 0% is not.
 */
export function questionPerformance(
  results: ResultRow[],
  snapshotOf: (result: ResultRow) => { id: string; type: string; question_text: string; correct_answer?: unknown }[] | null,
  answersOf: (result: ResultRow) => Record<string, unknown> | null,
  isCorrect: (correct: unknown, given: unknown) => boolean
): QuestionAnalytics {
  const stats = new Map<string, QuestionPerformance>();
  let withoutAnswers = 0;

  for (const result of results || []) {
    const snapshot = snapshotOf(result);
    const answers = answersOf(result);
    if (!snapshot || snapshot.length === 0 || !answers) {
      withoutAnswers += 1;
      continue;
    }

    for (const question of snapshot) {
      const id = String(question?.id ?? '');
      if (!id) continue;
      const given = answers[id];
      if (given === undefined) continue;

      const objective = 'correct_answer' in question;
      let entry = stats.get(id);
      if (!entry) {
        entry = {
          questionId: id,
          text: String(question.question_text ?? ''),
          type: String(question.type ?? ''),
          answered: 0,
          correct: objective ? 0 : null,
          correctRate: null
        };
        stats.set(id, entry);
      }
      entry.answered += 1;
      if (objective && entry.correct !== null && isCorrect(question.correct_answer, given)) {
        entry.correct += 1;
      }
    }
  }

  const questions = [...stats.values()].map(entry => ({
    ...entry,
    correctRate: entry.correct === null || entry.answered === 0
      ? null
      : Math.round((entry.correct / entry.answered) * 100)
  }));

  // Hardest first, so the questions worth looking at are at the top. Written
  // questions have no rate and sort after the ones that do.
  questions.sort((a, b) => {
    if (a.correctRate === null && b.correctRate === null) return b.answered - a.answered;
    if (a.correctRate === null) return 1;
    if (b.correctRate === null) return -1;
    return a.correctRate - b.correctRate;
  });

  return { questions, resultsWithoutAnswers: withoutAnswers };
}

// ─── Activity over time ─────────────────────────────────────────────────────

export interface ActivityPoint {
  /** ISO date, YYYY-MM-DD. */
  date: string;
  submissions: number;
}

/**
 * Submissions per day across the range the data covers.
 *
 * Days with nothing are included as zero — here a zero is a real measurement,
 * because the range is bounded by days that do have submissions. Returns null
 * when nothing has been submitted at all.
 */
export function activityByDay(results: ResultRow[], maxDays = 90): ActivityPoint[] | null {
  const days = (results || [])
    .map(resultDate)
    .filter((at): at is number => at !== null)
    .map(at => new Date(at).toISOString().slice(0, 10));
  if (days.length === 0) return null;

  const counts = new Map<string, number>();
  for (const day of days) counts.set(day, (counts.get(day) ?? 0) + 1);

  const sorted = [...counts.keys()].sort();
  const first = Date.parse(sorted[0] + 'T00:00:00Z');
  const last = Date.parse(sorted[sorted.length - 1] + 'T00:00:00Z');
  const span = Math.round((last - first) / (24 * 60 * 60 * 1000)) + 1;

  // A long history is reported by its days rather than padded into thousands
  // of points no chart can draw.
  if (span > maxDays) {
    return sorted.map(date => ({ date, submissions: counts.get(date) ?? 0 }));
  }

  const points: ActivityPoint[] = [];
  for (let i = 0; i < span; i += 1) {
    const date = new Date(first + i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    points.push({ date, submissions: counts.get(date) ?? 0 });
  }
  return points;
}

// ─── Assignments ────────────────────────────────────────────────────────────

export type AssignmentStanding = 'assigned' | 'in_progress' | 'submitted' | 'marked' | 'expired' | 'cancelled';

export const ASSIGNMENT_STANDINGS: AssignmentStanding[] =
  ['assigned', 'in_progress', 'submitted', 'marked', 'expired', 'cancelled'];

/**
 * Where an assignment stands.
 *
 * A deadline that has passed on an unsubmitted assignment reads as expired
 * whether or not a job has got round to writing that status, so the screen
 * does not depend on a cron having run.
 */
export function assignmentStanding(assignment: AssignmentRow, now: Date = new Date()): AssignmentStanding {
  const status = String(assignment?.status ?? 'assigned');
  if (status === 'cancelled') return 'cancelled';
  if (status === 'marked') return 'marked';
  if (status === 'submitted' || assignment?.submittedAt) return 'submitted';
  if (status === 'expired') return 'expired';

  const deadline = time(assignment?.deadline);
  if (deadline !== null && deadline < now.getTime()) return 'expired';

  return status === 'in_progress' ? 'in_progress' : 'assigned';
}

export interface AssignmentFilters {
  search: string;
  assessmentId: string;
  standing: string;
}

export const EMPTY_ASSIGNMENT_FILTERS: AssignmentFilters = { search: '', assessmentId: '', standing: '' };

export function matchesAssignmentFilters(
  assignment: AssignmentRow,
  filters: AssignmentFilters,
  talentName: string,
  assessmentTitle: string,
  now: Date = new Date()
): boolean {
  const f = { ...EMPTY_ASSIGNMENT_FILTERS, ...(filters || {}) };
  if (f.assessmentId && String(assignment?.assessmentId ?? '') !== f.assessmentId) return false;
  if (f.standing && assignmentStanding(assignment, now) !== f.standing) return false;

  const search = f.search.trim().toLowerCase();
  if (search) {
    const haystack = `${talentName} ${assessmentTitle}`.toLowerCase();
    if (!haystack.includes(search)) return false;
  }
  return true;
}

/** Counts by standing, every standing present even at zero. */
export function assignmentCounts(
  assignments: AssignmentRow[],
  now: Date = new Date()
): Record<AssignmentStanding, number> {
  const counts = Object.fromEntries(ASSIGNMENT_STANDINGS.map(s => [s, 0])) as Record<AssignmentStanding, number>;
  for (const assignment of assignments || []) counts[assignmentStanding(assignment, now)] += 1;
  return counts;
}

/**
 * Whether this candidate already has this assessment open.
 *
 * An assignment that was cancelled or expired does not block a reassignment;
 * one that is open, in progress or already sat does. Without this the admin
 * screen produced a second row every time an operator clicked assign twice,
 * and the candidate saw the same assessment listed repeatedly.
 */
export function alreadyAssigned(
  assignments: AssignmentRow[],
  talentId: string,
  assessmentId: string,
  now: Date = new Date()
): boolean {
  return (assignments || []).some(assignment => {
    if (String(assignment?.talentId ?? '') !== String(talentId)) return false;
    if (String(assignment?.assessmentId ?? '') !== String(assessmentId)) return false;
    const standing = assignmentStanding(assignment, now);
    return standing !== 'cancelled' && standing !== 'expired';
  });
}
