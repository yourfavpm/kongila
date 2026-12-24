import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  inRange, filterResults, scoreDistribution, performanceByAssessment, performanceByRole,
  questionPerformance, activityByDay, assignmentStanding, assignmentCounts,
  matchesAssignmentFilters, alreadyAssigned, resultDate,
  EMPTY_RANGE, EMPTY_ANALYTICS_FILTERS, EMPTY_ASSIGNMENT_FILTERS, ASSIGNMENT_STANDINGS
} from './assessmentAnalytics.ts';

const A = (id: string, over: any = {}) => ({
  id, title: id.toUpperCase(), status: 'published', role_targeted: 'Frontend', passing_score: 70, ...over
});
const R = (assessmentId: string, over: any = {}) => ({
  assessmentId, talentId: 't1', score: 80, passed: true, needsReview: false,
  submittedAt: '2026-03-10T12:00:00Z', ...over
});
const G = (over: any = {}) => ({ assessmentId: 'a1', talentId: 't1', status: 'assigned', ...over });
const NOW = new Date('2026-06-01T00:00:00Z');

// ─── Range ──────────────────────────────────────────────────────────────────

test('an unbounded range admits everything', () => {
  assert.equal(inRange(R('a1'), EMPTY_RANGE), true);
});

test('the end of the range includes the whole of its last day', () => {
  const late = R('a1', { submittedAt: '2026-03-10T23:59:00Z' });
  assert.equal(inRange(late, { from: '2026-03-01', to: '2026-03-10' }), true);
  assert.equal(inRange(late, { from: '2026-03-01', to: '2026-03-09' }), false);
});

test('a result with no date is only kept when the range is unbounded', () => {
  const undated = R('a1', { submittedAt: null, completedAt: null });
  assert.equal(inRange(undated, EMPTY_RANGE), true);
  assert.equal(inRange(undated, { from: '2026-01-01', to: '' }), false);
});

test('completion date stands in when there is no submission date', () => {
  assert.equal(resultDate(R('a1', { submittedAt: null, completedAt: '2026-03-10T00:00:00Z' })) !== null, true);
  assert.equal(resultDate(R('a1', { submittedAt: null, completedAt: 'nonsense' })), null);
});

test('filters combine range, assessment and role', () => {
  const assessments = [A('a1', { role_targeted: 'Frontend' }), A('a2', { role_targeted: 'Backend' })];
  const results = [R('a1'), R('a2'), R('a1', { submittedAt: '2025-01-01T00:00:00Z' })];
  assert.equal(filterResults(results, assessments, EMPTY_ANALYTICS_FILTERS).length, 3);
  assert.equal(filterResults(results, assessments, { ...EMPTY_ANALYTICS_FILTERS, assessmentId: 'a1' }).length, 2);
  assert.equal(filterResults(results, assessments, { ...EMPTY_ANALYTICS_FILTERS, role: 'Backend' }).length, 1);
  assert.equal(filterResults(results, assessments,
    { ...EMPTY_ANALYTICS_FILTERS, range: { from: '2026-01-01', to: '' } }).length, 2);
});

// ─── Distribution ───────────────────────────────────────────────────────────

test('no scores gives null, not five empty bands', () => {
  assert.equal(scoreDistribution([]), null);
  assert.equal(scoreDistribution([R('a1', { score: null, autoScore: null })]), null);
});

test('bands do not overlap and account for every score', () => {
  const scores = [0, 19, 20, 39, 40, 59, 60, 79, 80, 99, 100];
  const bands = scoreDistribution(scores.map(score => R('a1', { score })))!;
  assert.equal(bands.reduce((sum, b) => sum + b.count, 0), scores.length);
  assert.deepEqual(bands.map(b => b.count), [2, 2, 2, 2, 3]);
});

test('a perfect score lands in the top band, not outside every band', () => {
  const bands = scoreDistribution([R('a1', { score: 100 })])!;
  assert.equal(bands[bands.length - 1].count, 1);
  assert.equal(bands[bands.length - 1].label, '80–100');
});

test('a zero score is counted, and is distinct from no score', () => {
  assert.equal(scoreDistribution([R('a1', { score: 0 })])![0].count, 1);
});

// ─── Grouped ────────────────────────────────────────────────────────────────

test('performance by assessment lists only assessments with sittings', () => {
  const rows = performanceByAssessment([R('a1'), R('a1')], [A('a1'), A('a2')]);
  assert.deepEqual(rows.map(r => r.key), ['a1']);
  assert.equal(rows[0].submitted, 2);
});

test('an assessment with no pass mark reports why its pass rate is missing', () => {
  const rows = performanceByAssessment([R('a1', { passed: null })], [A('a1', { passing_score: null })]);
  assert.equal(rows[0].passRate, null);
  assert.equal(rows[0].passRateUnavailable, 'no_pass_mark');
});

test('a role mixing assessments with and without pass marks reports no rate', () => {
  const assessments = [A('a1', { role_targeted: 'Frontend', passing_score: 70 }),
                       A('a2', { role_targeted: 'Frontend', passing_score: null })];
  const rows = performanceByRole([R('a1'), R('a2', { passed: true })], assessments);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].passRate, null);
  assert.equal(rows[0].passRateUnavailable, 'no_pass_mark');
});

test('a role where every assessment has a pass mark does report a rate', () => {
  const assessments = [A('a1', { passing_score: 70 }), A('a2', { passing_score: 50 })];
  const rows = performanceByRole([R('a1', { passed: true }), R('a2', { passed: false })], assessments);
  assert.equal(rows[0].passRate, 50);
});

test('results whose assessment is unknown are grouped as unspecified, not dropped', () => {
  const rows = performanceByRole([R('gone')], []);
  assert.deepEqual(rows.map(r => r.key), ['Unspecified']);
  assert.equal(rows[0].submitted, 1);
});

// ─── Question level ─────────────────────────────────────────────────────────

const snap = (over: any = {}) => ({ id: 'q1', type: 'multiple_choice', question_text: 'What?', correct_answer: 'a', ...over });
const matches = (correct: unknown, given: unknown) => String(correct) === String(given);

test('a question reports how many answered it and how many were right', () => {
  const results = [R('a1'), R('a1'), R('a1')];
  const answers = [{ q1: 'a' }, { q1: 'b' }, { q1: 'a' }];
  let i = 0;
  const out = questionPerformance(results, () => [snap()], () => answers[i++], matches);
  assert.equal(out.questions[0].answered, 3);
  assert.equal(out.questions[0].correct, 2);
  assert.equal(out.questions[0].correctRate, 67);
});

test('a written question has no correct rate rather than a rate of zero', () => {
  const out = questionPerformance([R('a1')],
    () => [{ id: 'q2', type: 'long_answer', question_text: 'Explain.' }],
    () => ({ q2: 'Some prose.' }), matches);
  assert.equal(out.questions[0].answered, 1);
  assert.equal(out.questions[0].correct, null);
  assert.equal(out.questions[0].correctRate, null);
});

test('results with no stored answers are counted apart, not scored as wrong', () => {
  const out = questionPerformance([R('a1'), R('a1')], r => (r === null ? null : null), () => null, matches);
  assert.equal(out.questions.length, 0);
  assert.equal(out.resultsWithoutAnswers, 2);
});

test('a question nobody answered is not counted as answered', () => {
  const out = questionPerformance([R('a1')], () => [snap(), snap({ id: 'q2' })], () => ({ q1: 'a' }), matches);
  assert.deepEqual(out.questions.map(q => q.questionId), ['q1']);
});

test('hardest questions sort first, written ones last', () => {
  const results = [R('a1')];
  const out = questionPerformance(results,
    () => [snap({ id: 'easy', correct_answer: 'a' }), snap({ id: 'hard', correct_answer: 'z' }),
           { id: 'written', type: 'long_answer', question_text: 'Explain.' }],
    () => ({ easy: 'a', hard: 'a', written: 'prose' }), matches);
  assert.deepEqual(out.questions.map(q => q.questionId), ['hard', 'easy', 'written']);
});

// ─── Activity ───────────────────────────────────────────────────────────────

test('no submissions gives null rather than a flat line at zero', () => {
  assert.equal(activityByDay([]), null);
});

test('days inside the range with nothing are filled in as zero', () => {
  const points = activityByDay([
    R('a1', { submittedAt: '2026-03-01T10:00:00Z' }),
    R('a1', { submittedAt: '2026-03-04T10:00:00Z' })
  ])!;
  assert.deepEqual(points.map(p => p.date), ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04']);
  assert.deepEqual(points.map(p => p.submissions), [1, 0, 0, 1]);
});

test('a span longer than the cap reports only the days that have data', () => {
  const points = activityByDay([
    R('a1', { submittedAt: '2025-01-01T10:00:00Z' }),
    R('a1', { submittedAt: '2026-03-04T10:00:00Z' })
  ], 90)!;
  assert.deepEqual(points.map(p => p.date), ['2025-01-01', '2026-03-04']);
});

test('two submissions on one day count as two', () => {
  const points = activityByDay([
    R('a1', { submittedAt: '2026-03-01T01:00:00Z' }),
    R('a1', { submittedAt: '2026-03-01T23:00:00Z' })
  ])!;
  assert.deepEqual(points, [{ date: '2026-03-01', submissions: 2 }]);
});

// ─── Assignments ────────────────────────────────────────────────────────────

test('a past deadline reads as expired without waiting for a job to say so', () => {
  assert.equal(assignmentStanding(G({ deadline: '2026-01-01T00:00:00Z' }), NOW), 'expired');
  assert.equal(assignmentStanding(G({ deadline: '2027-01-01T00:00:00Z' }), NOW), 'assigned');
});

test('a submitted assignment is not expired by its deadline passing', () => {
  const late = G({ deadline: '2026-01-01T00:00:00Z', submittedAt: '2025-12-30T00:00:00Z' });
  assert.equal(assignmentStanding(late, NOW), 'submitted');
});

test('cancelled and marked are read from the record and never overridden', () => {
  assert.equal(assignmentStanding(G({ status: 'cancelled', deadline: '2026-01-01T00:00:00Z' }), NOW), 'cancelled');
  assert.equal(assignmentStanding(G({ status: 'marked', deadline: '2026-01-01T00:00:00Z' }), NOW), 'marked');
});

test('counts cover every standing, including the empty ones', () => {
  const counts = assignmentCounts([G(), G({ status: 'cancelled' })], NOW);
  assert.deepEqual(Object.keys(counts).sort(), [...ASSIGNMENT_STANDINGS].sort());
  assert.equal(counts.assigned, 1);
  assert.equal(counts.cancelled, 1);
  assert.equal(counts.marked, 0);
});

test('counts add up to the number of assignments', () => {
  const rows = [G(), G({ status: 'in_progress' }), G({ status: 'marked' }), G({ deadline: '2020-01-01T00:00:00Z' })];
  const counts = assignmentCounts(rows, NOW);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), rows.length);
});

test('assignment search reads the candidate and the assessment', () => {
  const f = { ...EMPTY_ASSIGNMENT_FILTERS, search: 'chidi' };
  assert.equal(matchesAssignmentFilters(G(), f, 'Chidi Okeke', 'React basics', NOW), true);
  assert.equal(matchesAssignmentFilters(G(), f, 'Ada Nwosu', 'React basics', NOW), false);
  const byTitle = { ...EMPTY_ASSIGNMENT_FILTERS, search: 'react' };
  assert.equal(matchesAssignmentFilters(G(), byTitle, 'Ada Nwosu', 'React basics', NOW), true);
});

test('an open assignment blocks a second one for the same pair', () => {
  assert.equal(alreadyAssigned([G()], 't1', 'a1', NOW), true);
  assert.equal(alreadyAssigned([G()], 't2', 'a1', NOW), false);
  assert.equal(alreadyAssigned([G()], 't1', 'a2', NOW), false);
});

test('a cancelled or expired assignment does not block reassignment', () => {
  assert.equal(alreadyAssigned([G({ status: 'cancelled' })], 't1', 'a1', NOW), false);
  assert.equal(alreadyAssigned([G({ deadline: '2020-01-01T00:00:00Z' })], 't1', 'a1', NOW), false);
});

test('an already-sat assignment still blocks, so a retake is deliberate', () => {
  assert.equal(alreadyAssigned([G({ status: 'marked' })], 't1', 'a1', NOW), true);
});
