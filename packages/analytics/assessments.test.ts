import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resultStanding, displayScore, assessmentPerformance, assessmentMetrics,
  matchesAssessmentFilters, sortAssessments, submissionCounts, popularAssessments,
  assessmentValues, EMPTY_ASSESSMENT_FILTERS, STANDING_LABELS
} from './assessments.ts';

const A = (id: string, over: any = {}) => ({
  id, title: id.toUpperCase(), status: 'published', role_targeted: 'Frontend',
  passing_score: 70, categories: ['c1'], created_at: '2026-01-01T00:00:00Z', ...over
});
const R = (assessmentId: string, over: any = {}) => ({
  id: 'r' + Math.random(), assessmentId, talentId: 't1', score: 80, passed: true,
  needsReview: false, submittedAt: '2026-02-01T00:00:00Z', ...over
});
const G = (assessmentId: string, over: any = {}) => ({ assessmentId, talentId: 't1', status: 'assigned', ...over });

// ─── Standing ───────────────────────────────────────────────────────────────

test('a standing is read from the record, never derived from the score', () => {
  assert.equal(resultStanding(R('a1', { passed: true })), 'passed');
  assert.equal(resultStanding(R('a1', { passed: false })), 'failed');
  // A score of 95 with no verdict is still not a pass.
  assert.equal(resultStanding(R('a1', { passed: null, needsReview: true, score: 95 })), 'awaiting_review');
});

test('no verdict and not flagged for review is reported as unscored, not failed', () => {
  assert.equal(resultStanding(R('a1', { passed: null, needsReview: false, score: null })), 'not_scored');
  assert.equal(resultStanding({} as any), 'not_scored');
});

test('every standing has a label', () => {
  for (const standing of ['passed', 'failed', 'awaiting_review', 'not_scored'] as const) {
    assert.ok(STANDING_LABELS[standing]?.length > 0, standing);
  }
});

test('a final score is shown as final, an auto score as provisional', () => {
  assert.deepEqual(displayScore(R('a1', { score: 80, needsReview: false })), { score: 80, provisional: false });
  assert.deepEqual(displayScore(R('a1', { score: null, autoScore: 40 })), { score: 40, provisional: true });
  assert.deepEqual(displayScore(R('a1', { score: 80, needsReview: true })), { score: 80, provisional: true });
});

test('no score at all is null, not zero', () => {
  assert.deepEqual(displayScore(R('a1', { score: null, autoScore: null })), { score: null, provisional: false });
});

test('a genuine zero is kept apart from a missing score', () => {
  assert.deepEqual(displayScore(R('a1', { score: 0, needsReview: false })), { score: 0, provisional: false });
});

// ─── Performance ────────────────────────────────────────────────────────────

test('an assessment nobody has sat reports nulls, not zeros', () => {
  const p = assessmentPerformance(A('a1'), [], []);
  assert.equal(p.averageScore, null);
  assert.equal(p.passRate, null);
  assert.equal(p.completionRate, null);
  assert.equal(p.passRateUnavailable, 'no_results');
  assert.equal(p.submitted, 0);
});

test('an assessment with no pass mark has no pass rate, and says why', () => {
  const results = [R('a1', { passed: null, needsReview: false })];
  const p = assessmentPerformance(A('a1', { passing_score: null }), results);
  assert.equal(p.passRate, null);
  assert.equal(p.passRateUnavailable, 'no_pass_mark');
});

test('a pass mark of zero is a real pass mark', () => {
  const p = assessmentPerformance(A('a1', { passing_score: 0 }), [R('a1', { passed: true })]);
  assert.equal(p.passRate, 100);
  assert.equal(p.passRateUnavailable, null);
});

test('the pass rate is measured against decided results only', () => {
  const results = [
    R('a1', { passed: true }), R('a1', { passed: false }),
    R('a1', { passed: null, needsReview: true })
  ];
  const p = assessmentPerformance(A('a1'), results);
  // Two decided, one of them a pass. The unmarked one does not drag it to 33.
  assert.equal(p.passRate, 50);
  assert.equal(p.awaitingReview, 1);
});

test('the average covers every scored result, provisional ones included', () => {
  const results = [R('a1', { score: 100 }), R('a1', { score: 50 }), R('a1', { score: null, autoScore: 0 })];
  assert.equal(assessmentPerformance(A('a1'), results).averageScore, 50);
});

test('results belonging to other assessments are not counted', () => {
  const p = assessmentPerformance(A('a1'), [R('a1'), R('a2'), R('a2')], [G('a1'), G('a2')]);
  assert.equal(p.submitted, 1);
  assert.equal(p.attempts, 1);
});

test('completion is submissions over assignments', () => {
  const p = assessmentPerformance(A('a1'), [R('a1')], [G('a1'), G('a1'), G('a1'), G('a1')]);
  assert.equal(p.completionRate, 25);
});

// ─── Metrics ────────────────────────────────────────────────────────────────

test('metrics count each status, and an assessment with no status is a draft', () => {
  const m = assessmentMetrics([
    A('a1', { status: 'draft' }), A('a2', { status: 'published' }), A('a3', { status: 'published' }),
    A('a4', { status: 'paused' }), A('a5', { status: 'archived' }), A('a6', { status: null })
  ], []);
  assert.equal(m.total, 6);
  assert.equal(m.draft, 2);
  assert.equal(m.published, 2);
  assert.equal(m.paused, 1);
  assert.equal(m.archived, 1);
  assert.equal(m.draft + m.published + m.paused + m.archived, m.total);
});

test('an empty system has no overall pass rate rather than a pass rate of zero', () => {
  assert.equal(assessmentMetrics([], []).overallPassRate, null);
  // And one where everything is still being marked.
  assert.equal(assessmentMetrics([A('a1')], [R('a1', { passed: null, needsReview: true })]).overallPassRate, null);
});

test('pending review counts submissions waiting for a person', () => {
  const m = assessmentMetrics([A('a1')], [
    R('a1', { passed: null, needsReview: true }), R('a1', { passed: null, needsReview: true }), R('a1')
  ]);
  assert.equal(m.pendingReview, 2);
  assert.equal(m.completed, 3);
});

// ─── Library ────────────────────────────────────────────────────────────────

test('archived assessments are hidden until asked for by name', () => {
  const archived = A('a1', { status: 'archived' });
  assert.equal(matchesAssessmentFilters(archived, EMPTY_ASSESSMENT_FILTERS), false);
  assert.equal(matchesAssessmentFilters(archived, { ...EMPTY_ASSESSMENT_FILTERS, status: 'archived' }), true);
  assert.equal(matchesAssessmentFilters(A('a2'), { ...EMPTY_ASSESSMENT_FILTERS, status: 'archived' }), false);
});

test('search covers title, description and target role', () => {
  const a = A('a1', { title: 'React basics', description: 'hooks and state', role_targeted: 'Frontend' });
  for (const term of ['react', 'HOOKS', 'frontend']) {
    assert.equal(matchesAssessmentFilters(a, { ...EMPTY_ASSESSMENT_FILTERS, search: term }), true, term);
  }
  assert.equal(matchesAssessmentFilters(a, { ...EMPTY_ASSESSMENT_FILTERS, search: 'django' }), false);
});

test('sorting by title does not modify the array it was given', () => {
  const rows = [A('b'), A('a')];
  const before = rows.map(r => r.id);
  sortAssessments(rows, 'title');
  assert.deepEqual(rows.map(r => r.id), before);
});

test('sorting by updated falls back to created when never updated', () => {
  const rows = [
    A('old', { created_at: '2026-01-01T00:00:00Z', updated_at: null }),
    A('new', { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-06-01T00:00:00Z' })
  ];
  assert.deepEqual(sortAssessments(rows, 'updated').map(r => r.id), ['new', 'old']);
});

test('an unparseable date sorts last rather than throwing', () => {
  const rows = [A('bad', { created_at: 'not a date' }), A('good', { created_at: '2026-01-01T00:00:00Z' })];
  assert.deepEqual(sortAssessments(rows, 'created').map(r => r.id), ['good', 'bad']);
});

test('submission counts key by assessment and ignore results with no assessment', () => {
  const counts = submissionCounts([R('a1'), R('a1'), R('a2'), R('', {})]);
  assert.deepEqual(counts, { a1: 2, a2: 1 });
});

test('popular lists only assessments with sittings, most first', () => {
  const assessments = [A('a1'), A('a2'), A('a3')];
  const results = [R('a2'), R('a2'), R('a2'), R('a1')];
  const popular = popularAssessments(assessments, results);
  assert.deepEqual(popular.map(p => p.assessment.id), ['a2', 'a1']);
  assert.equal(popular[0].submissions, 3);
});

test('popular is empty when nothing has been sat, rather than listing zeros', () => {
  assert.deepEqual(popularAssessments([A('a1'), A('a2')], []), []);
});

test('distinct values offers only options that exist, sorted, no blanks', () => {
  const rows = [A('a1', { role_targeted: 'Backend' }), A('a2', { role_targeted: 'Frontend' }),
                A('a3', { role_targeted: 'Backend' }), A('a4', { role_targeted: null })];
  assert.deepEqual(assessmentValues(rows, 'role_targeted'), ['Backend', 'Frontend']);
});
