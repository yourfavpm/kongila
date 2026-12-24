import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  publishBlockers, canPublish, nextStatus, availableActions,
  editMode, versionTitle, duplicateTitle, canDelete, isObjective,
  QUESTION_TYPES, ASSESSMENT_STATUSES
} from './assessmentLifecycle.ts';

const cat = (id: string, over: any = {}) => ({ id, name: id.toUpperCase(), time_limit_minutes: 15, ...over });
const q = (id: string, categoryId: string, over: any = {}) => ({
  id, category_id: categoryId, type: 'multiple_choice', question_text: 'What?',
  correct_answer: 'a', scoring_weight: 1, max_score: 10, ...over
});
const good = {
  title: 'Frontend', categories: ['c1'], passing_score: 70, category_overrides: []
};

test('a complete assessment has nothing blocking it', () => {
  assert.deepEqual(publishBlockers(good, [cat('c1')], [q('q1', 'c1')]), []);
  assert.equal(canPublish(good, [cat('c1')], [q('q1', 'c1')]), true);
});

test('every problem is reported, not just the first', () => {
  const blockers = publishBlockers(
    { title: '', categories: ['c1'], passing_score: null },
    [cat('c1', { time_limit_minutes: 0 })],
    [q('q1', 'c1', { scoring_weight: 0, correct_answer: '' })]
  );
  const codes = blockers.map(b => b.code).sort();
  assert.deepEqual(codes, ['no_pass_mark', 'no_time_limit', 'no_title', 'question_no_key', 'question_no_weight']);
});

test('a missing pass mark is not a pass mark of zero', () => {
  for (const pass of [null, undefined, '']) {
    const blockers = publishBlockers({ ...good, passing_score: pass as any }, [cat('c1')], [q('q1', 'c1')]);
    assert.deepEqual(blockers.map(b => b.code), ['no_pass_mark'], `pass=${String(pass)}`);
  }
  // Zero is a real, if generous, pass mark. It is not the same as unset.
  assert.deepEqual(publishBlockers({ ...good, passing_score: 0 }, [cat('c1')], [q('q1', 'c1')]), []);
});

test('a pass mark outside 0-100 is refused', () => {
  for (const pass of [-1, 101, 1000]) {
    const codes = publishBlockers({ ...good, passing_score: pass }, [cat('c1')], [q('q1', 'c1')]).map(b => b.code);
    assert.deepEqual(codes, ['pass_mark_range'], `pass=${pass}`);
  }
});

test('an assessment with no sections stops there rather than listing section faults', () => {
  const blockers = publishBlockers({ ...good, categories: [] }, [], []);
  assert.deepEqual(blockers.map(b => b.code), ['no_categories']);
});

test('an empty section blocks, and does not then complain about its questions', () => {
  const blockers = publishBlockers(good, [cat('c1')], []);
  assert.deepEqual(blockers.map(b => b.code), ['empty_category']);
});

test('a section the assessment references but which no longer exists is named', () => {
  const blockers = publishBlockers(good, [], [q('q1', 'c1')]);
  assert.deepEqual(blockers.map(b => b.code), ['missing_category']);
  assert.match(blockers[0].message, /c1/);
});

test('an override supplies a time limit the category lacks', () => {
  const assessment = { ...good, category_overrides: [{ categoryId: 'c1', timeLimitMinutes: 20 }] };
  assert.deepEqual(publishBlockers(assessment, [cat('c1', { time_limit_minutes: null })], [q('q1', 'c1')]), []);
});

test('only machine-marked questions need an answer key', () => {
  // A written answer with no key is fine; it is marked by a person.
  const written = q('q1', 'c1', { type: 'long_answer', correct_answer: null });
  assert.deepEqual(publishBlockers(good, [cat('c1')], [written]), []);

  // Every objective type does need one.
  for (const type of ['multiple_choice', 'multiple_select', 'true_false']) {
    const codes = publishBlockers(good, [cat('c1')], [q('q1', 'c1', { type, correct_answer: null })]).map(b => b.code);
    assert.deepEqual(codes, ['question_no_key'], type);
  }
});

test('an empty array is a blank key, a populated one is not', () => {
  const empty = q('q1', 'c1', { type: 'multiple_select', correct_answer: [] });
  assert.deepEqual(publishBlockers(good, [cat('c1')], [empty]).map(b => b.code), ['question_no_key']);
  const filled = q('q1', 'c1', { type: 'multiple_select', correct_answer: ['a', 'b'] });
  assert.deepEqual(publishBlockers(good, [cat('c1')], [filled]), []);
});

test('an unknown question type is refused by name', () => {
  const blockers = publishBlockers(good, [cat('c1')], [q('q1', 'c1', { type: 'telepathy' })]);
  assert.deepEqual(blockers.map(b => b.code), ['question_bad_type']);
  assert.match(blockers[0].message, /telepathy/);
});

test('an archived question still counts on a paper that already uses it', () => {
  const archived = q('q1', 'c1', { archived: true, correct_answer: null });
  assert.deepEqual(publishBlockers(good, [cat('c1')], [archived]).map(b => b.code), ['question_no_key']);
});

test('every blocker names the builder step that fixes it', () => {
  const blockers = publishBlockers(
    { title: '', categories: ['c1'], passing_score: null },
    [cat('c1', { time_limit_minutes: 0 })],
    [q('q1', 'c1', { correct_answer: '' })]
  );
  for (const blocker of blockers) {
    assert.ok([1, 2, 3].includes(blocker.step), `${blocker.code} has step ${blocker.step}`);
    assert.ok(blocker.message.trim().length > 0, `${blocker.code} has no message`);
  }
});

test('isObjective splits the two families with nothing left over', () => {
  const objective = QUESTION_TYPES.filter(isObjective);
  const subjective = QUESTION_TYPES.filter(t => !isObjective(t));
  assert.deepEqual(objective, ['multiple_choice', 'multiple_select', 'true_false']);
  assert.deepEqual(subjective, ['short_answer', 'long_answer', 'scenario', 'file_upload']);
  assert.equal(objective.length + subjective.length, QUESTION_TYPES.length);
  assert.equal(isObjective('telepathy'), false);
});

// ─── Status ─────────────────────────────────────────────────────────────────

test('a draft publishes, a published one does not publish again', () => {
  assert.equal(nextStatus('draft', 'publish'), 'published');
  assert.equal(nextStatus('published', 'publish'), null);
  assert.equal(nextStatus('archived', 'publish'), null);
});

test('pause and resume are only available from the status they apply to', () => {
  assert.equal(nextStatus('published', 'pause'), 'paused');
  assert.equal(nextStatus('draft', 'pause'), null);
  assert.equal(nextStatus('paused', 'resume'), 'published');
  assert.equal(nextStatus('published', 'resume'), null);
});

test('a paused assessment publishes again without going back to draft', () => {
  assert.equal(nextStatus('paused', 'publish'), 'published');
});

test('anything but an archived assessment can be archived, including a draft', () => {
  assert.equal(nextStatus('draft', 'archive'), 'archived');
  assert.equal(nextStatus('published', 'archive'), 'archived');
  assert.equal(nextStatus('paused', 'archive'), 'archived');
  assert.equal(nextStatus('archived', 'archive'), null);
});

test('restore returns to draft, never straight to published', () => {
  assert.equal(nextStatus('archived', 'restore'), 'draft');
  assert.equal(nextStatus('draft', 'restore'), null);
});

test('an assessment with no status is treated as a draft', () => {
  assert.equal(nextStatus(null, 'publish'), 'published');
  assert.equal(nextStatus(undefined, 'archive'), 'archived');
});

test('availableActions agrees with nextStatus for every status', () => {
  for (const status of ASSESSMENT_STATUSES) {
    for (const action of availableActions(status)) {
      assert.notEqual(nextStatus(status, action), null, `${status} -> ${action}`);
    }
  }
  assert.deepEqual(availableActions('draft'), ['publish', 'archive']);
  assert.deepEqual(availableActions('published'), ['pause', 'archive']);
  assert.deepEqual(availableActions('paused'), ['publish', 'resume', 'archive']);
  assert.deepEqual(availableActions('archived'), ['restore']);
});

// ─── Editing and copying ────────────────────────────────────────────────────

test('an assessment nobody has sat is edited in place', () => {
  assert.equal(editMode(0), 'direct');
  assert.equal(editMode('0'), 'direct');
});

test('a count that did not load forks rather than editing in place', () => {
  // Number(null) is 0. Read as a count that would mean "nobody has sat it",
  // and the edit would land on top of real results.
  for (const unknown of [null, undefined, '', NaN, 'many', -1]) {
    assert.equal(editMode(unknown as any), 'version', String(unknown));
    assert.equal(canDelete(unknown as any), false, String(unknown));
  }
});

test('an assessment with a submission forks instead', () => {
  assert.equal(editMode(1), 'version');
  assert.equal(editMode(94), 'version');
});

test('a version number steps past the ones already taken', () => {
  assert.equal(versionTitle('Frontend'), 'Frontend (v2)');
  assert.equal(versionTitle('Frontend', ['Frontend (v2)']), 'Frontend (v3)');
  assert.equal(versionTitle('Frontend (v2)', ['Frontend (v2)']), 'Frontend (v3)');
  assert.equal(versionTitle(''), 'Untitled assessment (v2)');
});

test('a duplicate avoids a name already in use', () => {
  assert.equal(duplicateTitle('Frontend'), 'Frontend (copy)');
  assert.equal(duplicateTitle('Frontend', ['Frontend (copy)']), 'Frontend (copy 2)');
  assert.equal(duplicateTitle('Frontend', ['Frontend (copy)', 'Frontend (copy 2)']), 'Frontend (copy 3)');
});

test('title matching ignores case, so a copy is not created twice', () => {
  assert.equal(duplicateTitle('Frontend', ['frontend (COPY)']), 'Frontend (copy 2)');
});

test('an assessment with results cannot be deleted', () => {
  assert.equal(canDelete(0), true);
  assert.equal(canDelete(1), false);
  assert.equal(canDelete('0'), true);
});
