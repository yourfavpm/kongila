import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  questionUsage, usageIndex, editIsSafe, snapshotQuestions, questionsForResult,
  matchesBankFilters, sortBank, bankCounts, EMPTY_BANK_FILTERS
} from './questionBank.ts';
import { QUESTION_TYPES } from './assessmentLifecycle.ts';

const q = (id: string, over: any = {}) => ({
  id, category_id: 'c1', type: 'multiple_choice', question_text: 'What is two plus two?',
  options: ['3', '4'], correct_answer: '4', scoring_weight: 2, max_score: 10, ...over
});
const a = (id: string, categories: string[], status = 'published', title = id.toUpperCase()) =>
  ({ id, title, status, categories });

test('usage lists the assessments a question appears on', () => {
  const usage = questionUsage(q('q1'), [a('a1', ['c1']), a('a2', ['c2']), a('a3', ['c1', 'c2'])]);
  assert.deepEqual(usage.assessments.map(x => x.id), ['a1', 'a3']);
});

test('live count is the published ones only', () => {
  const usage = questionUsage(q('q1'), [
    a('a1', ['c1'], 'published'), a('a2', ['c1'], 'draft'), a('a3', ['c1'], 'archived')
  ]);
  assert.equal(usage.assessments.length, 3);
  assert.equal(usage.liveCount, 1);
});

test('a question with no category is used nowhere', () => {
  assert.deepEqual(questionUsage(q('q1', { category_id: null }), [a('a1', ['c1'])]),
    { assessments: [], liveCount: 0 });
});

test('usageIndex agrees with questionUsage for every question', () => {
  const questions = [q('q1'), q('q2', { category_id: 'c2' }), q('q3', { category_id: 'c9' })];
  const assessments = [a('a1', ['c1']), a('a2', ['c1', 'c2']), a('a3', ['c2'], 'draft')];
  const index = usageIndex(questions, assessments);
  for (const question of questions) {
    assert.deepEqual(index[question.id], questionUsage(question, assessments), question.id);
  }
  assert.deepEqual(index.q3, { assessments: [], liveCount: 0 });
});

test('an edit is safe only when no assessment using it has submissions', () => {
  const assessments = [a('a1', ['c1']), a('a2', ['c1'])];
  assert.equal(editIsSafe(q('q1'), assessments, { a1: 0, a2: 0 }), true);
  assert.equal(editIsSafe(q('q1'), assessments, { a1: 0, a2: 3 }), false);
});

test('an assessment whose count is missing is not assumed to be zero', () => {
  const assessments = [a('a1', ['c1'])];
  assert.equal(editIsSafe(q('q1'), assessments, {}), false);
  assert.equal(editIsSafe(q('q1'), assessments, { a1: null as any }), false);
});

test('a question used nowhere is always safe to edit', () => {
  assert.equal(editIsSafe(q('q1', { category_id: 'c9' }), [a('a1', ['c1'])], { a1: 10 }), true);
});

// ─── Snapshots ──────────────────────────────────────────────────────────────

test('a snapshot carries the wording, the options and what it was worth', () => {
  const [snap] = snapshotQuestions([q('q1')]);
  assert.equal(snap.question_text, 'What is two plus two?');
  assert.deepEqual(snap.options, ['3', '4']);
  assert.equal(snap.scoring_weight, 2);
  assert.equal(snap.max_score, 10);
});

test('a snapshot keeps the key for machine-marked questions only', () => {
  const [objective] = snapshotQuestions([q('q1', { type: 'multiple_choice' })]);
  assert.equal(objective.correct_answer, '4');
  const [written] = snapshotQuestions([q('q2', { type: 'long_answer', correct_answer: 'model' })]);
  assert.equal('correct_answer' in written, false);
});

test('a snapshot resolves the same fallbacks the scorer uses', () => {
  const [snap] = snapshotQuestions([q('q1', { scoring_weight: null, max_score: 0 })]);
  assert.equal(snap.scoring_weight, 1);
  assert.equal(snap.max_score, 10);
});

test('marker guidance rides along, and is absent when there is none', () => {
  const [withIt] = snapshotQuestions([q('q1', { expected_answer: 'Mentions closures.' })]);
  assert.equal(withIt.expected_answer, 'Mentions closures.');
  assert.equal('expected_answer' in snapshotQuestions([q('q2')])[0], false);
});

test('a question with no id is left out rather than snapshotted blank', () => {
  assert.equal(snapshotQuestions([q('q1'), { id: '' } as any, null as any]).length, 1);
});

test('a result with a snapshot reads from it, not from the live bank', () => {
  const live = [q('q1', { question_text: 'Rewritten since.' })];
  const stored = snapshotQuestions([q('q1', { question_text: 'As it was sat.' })]);
  const read = questionsForResult(stored, live);
  assert.equal(read.fromSnapshot, true);
  assert.equal(read.questions[0].question_text, 'As it was sat.');
});

test('a result recorded before snapshots falls back, and says so', () => {
  const live = [q('q1')];
  for (const empty of [null, undefined, [], 'not an array']) {
    const read = questionsForResult(empty, live);
    assert.equal(read.fromSnapshot, false, String(empty));
    assert.equal(read.questions.length, 1);
  }
});

// ─── Browsing ───────────────────────────────────────────────────────────────

test('the default filters hide archived questions and nothing else', () => {
  assert.equal(matchesBankFilters(q('q1'), EMPTY_BANK_FILTERS), true);
  assert.equal(matchesBankFilters(q('q1', { archived: true }), EMPTY_BANK_FILTERS), false);
  assert.equal(matchesBankFilters(q('q1', { archived: true }), { ...EMPTY_BANK_FILTERS, state: 'archived' }), true);
  assert.equal(matchesBankFilters(q('q1'), { ...EMPTY_BANK_FILTERS, state: 'archived' }), false);
  assert.equal(matchesBankFilters(q('q1', { archived: true }), { ...EMPTY_BANK_FILTERS, state: '' }), true);
});

test('search reads the question, the marker guidance and the explanation', () => {
  const question = q('q1', { expected_answer: 'closures', explanation: 'tests scope' });
  for (const term of ['two plus', 'CLOSURES', 'scope']) {
    assert.equal(matchesBankFilters(question, { ...EMPTY_BANK_FILTERS, search: term }), true, term);
  }
  assert.equal(matchesBankFilters(question, { ...EMPTY_BANK_FILTERS, search: 'recursion' }), false);
});

test('category, type and difficulty filter exactly', () => {
  assert.equal(matchesBankFilters(q('q1'), { ...EMPTY_BANK_FILTERS, categoryId: 'c1' }), true);
  assert.equal(matchesBankFilters(q('q1'), { ...EMPTY_BANK_FILTERS, categoryId: 'c2' }), false);
  assert.equal(matchesBankFilters(q('q1'), { ...EMPTY_BANK_FILTERS, type: 'long_answer' }), false);
  assert.equal(matchesBankFilters(q('q1', { difficulty: 'hard' }), { ...EMPTY_BANK_FILTERS, difficulty: 'hard' }), true);
});

test('sorting by usage puts the most-used first', () => {
  const questions = [q('q1'), q('q2', { category_id: 'c2' }), q('q3', { category_id: 'c3' })];
  const assessments = [a('a1', ['c2']), a('a2', ['c2']), a('a3', ['c1'])];
  const sorted = sortBank(questions, 'usage', usageIndex(questions, assessments));
  assert.deepEqual(sorted.map(x => x.id), ['q2', 'q1', 'q3']);
});

test('sorting by difficulty runs easy to hard, with unset last', () => {
  const questions = [
    q('q1', { difficulty: 'hard' }), q('q2', { difficulty: null }),
    q('q3', { difficulty: 'easy' }), q('q4', { difficulty: 'medium' })
  ];
  assert.deepEqual(sortBank(questions, 'difficulty').map(x => x.id), ['q3', 'q4', 'q1', 'q2']);
});

test('sorting does not modify the array it was given', () => {
  const questions = [q('b'), q('a')];
  const before = questions.map(x => x.id);
  sortBank(questions, 'text');
  assert.deepEqual(questions.map(x => x.id), before);
});

test('counts cover every type, including the ones with nothing in them', () => {
  const counts = bankCounts([q('q1'), q('q2'), q('q3', { type: 'long_answer' })]);
  assert.deepEqual(Object.keys(counts).sort(), [...QUESTION_TYPES].sort());
  assert.equal(counts.multiple_choice, 2);
  assert.equal(counts.long_answer, 1);
  assert.equal(counts.scenario, 0);
});

test('archived questions are not counted', () => {
  assert.equal(bankCounts([q('q1'), q('q2', { archived: true })]).multiple_choice, 1);
});

test('a snapshot carries the category the question came from', () => {
  // Without this the scorer filtered the whole paper away and every marked
  // submission came back 0%.
  const [snap] = snapshotQuestions([
    { id: 'q1', type: 'multiple_choice', category_id: 'cat_1', question_text: 'Pick one', correct_answer: 'a' } as any
  ]);
  assert.equal(snap.category_id, 'cat_1');
});

test('a question with no category snapshots as null, not the string undefined', () => {
  const [snap] = snapshotQuestions([{ id: 'q1', type: 'short_text', question_text: 'Why?' } as any]);
  assert.equal(snap.category_id, null);
});
