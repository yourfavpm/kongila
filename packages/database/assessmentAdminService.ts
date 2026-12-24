/**
 * Authoring assessments: the library, the builder and the question bank.
 *
 * This existed only inside apps/admin-panel/pages/api/assessments.ts, which
 * took `body.data` and handed it to Supabase. That route had no audit entry
 * on any write, validated a publish with two copies of the same rules that
 * had already drifted apart, and returned on the first fault it found, so an
 * operator fixing a half-built assessment learned about one problem per
 * attempt.
 *
 * Worse, it accepted whatever columns the browser sent. A screen bug that put
 * the wrong field in the payload wrote it, and `status` was among them: the
 * browser could publish by sending a string, with none of the validation the
 * publish path ran.
 *
 * So the rules moved to @kongila/workflows, where they are tested, and the
 * writes moved here, where they are audited and the columns are named one by
 * one rather than spread from a request body.
 */

import { getSupabaseClient } from './index';
import type { RequestActor as Actor } from './scope';
import {
  publishBlockers, nextStatus, editMode, versionTitle, duplicateTitle,
  canDelete, countOrNull, QUESTION_TYPES, isObjective,
  type LifecycleAction
} from '@kongila/workflows';
import { recordAudit } from './audit';

export interface AdminResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  /** Publish faults, when a publish was refused for being incomplete. */
  blockers?: { code: string; step: number; message: string }[];
  data?: T;
}

function fail(status: number, error: string, blockers?: AdminResult['blockers']): AdminResult {
  return blockers ? { ok: false, status, error, blockers } : { ok: false, status, error };
}

function nowIso(): string {
  return new Date().toISOString();
}

function actorName(actor: Actor): string {
  return String((actor as any)?.email || (actor as any)?.userId || 'unknown');
}

/** A trimmed string, or null. Keeps '' out of the database as a value. */
function text(value: unknown): string | null {
  const trimmed = String(value ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

// ─── Loading what the rules need ────────────────────────────────────────────

/**
 * The categories and questions an assessment is built from.
 *
 * The publish rules need both, and they need the questions with their keys,
 * which is why this is server side and the browser never receives it.
 */
async function loadForValidation(categoryIds: unknown[]): Promise<{
  categories: any[];
  questions: any[];
  error?: string;
}> {
  const supabase = getSupabaseClient();
  const ids = (categoryIds || []).map(c => String(c)).filter(Boolean);
  if (ids.length === 0) return { categories: [], questions: [] };

  const [cats, qs] = await Promise.all([
    supabase.from('assessment_categories').select('*').in('id', ids),
    supabase.from('assessment_questions').select('*').in('category_id', ids)
  ]);
  if (cats.error) return { categories: [], questions: [], error: cats.error.message };
  if (qs.error) return { categories: [], questions: [], error: qs.error.message };
  return { categories: cats.data || [], questions: qs.data || [] };
}

/** How many results exist against an assessment. Null if the count failed. */
async function submissionCount(assessmentId: string): Promise<number | null> {
  const supabase = getSupabaseClient();
  const { count, error } = await supabase
    .from('skill_assessment_results')
    .select('id', { count: 'exact', head: true })
    .eq('assessmentId', assessmentId);
  // Deliberately null rather than 0 on failure. Every caller treats null as
  // "assume it has been sat", which is the safe direction.
  return error ? null : (count ?? 0);
}

async function loadAssessment(id: string): Promise<{ assessment: any | null; error?: string }> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.from('assessments').select('*').eq('id', id).maybeSingle();
  if (error) return { assessment: null, error: error.message };
  return { assessment: data };
}

async function existingTitles(): Promise<string[]> {
  const supabase = getSupabaseClient();
  const { data } = await supabase.from('assessments').select('title');
  return (data || []).map((row: any) => String(row?.title ?? ''));
}

// ─── Guards ─────────────────────────────────────────────────────────────────

function mustAuthor(actor: Actor): AdminResult | null {
  if (!actor) return fail(401, 'Not authenticated.');
  if ((actor as any).kind !== 'admin') return fail(403, 'Only operations authors assessments.');
  return null;
}

// ─── The assessment ─────────────────────────────────────────────────────────

export interface AssessmentInput {
  title?: unknown;
  description?: unknown;
  role_targeted?: unknown;
  difficulty?: unknown;
  instructions?: unknown;
  total_time_limit_minutes?: unknown;
  passing_score?: unknown;
  categories?: unknown[];
  category_overrides?: unknown[];
}

/**
 * The columns an assessment write may set, named one at a time.
 *
 * Spreading a request body was how `status` became settable from the browser.
 * Status moves through changeAssessmentStatus and nowhere else.
 */
function assessmentColumns(input: AssessmentInput): Record<string, any> {
  const passing = countOrNull(input.passing_score);
  const duration = countOrNull(input.total_time_limit_minutes);
  return {
    title: text(input.title),
    description: text(input.description),
    role_targeted: text(input.role_targeted),
    difficulty: text(input.difficulty),
    instructions: text(input.instructions),
    total_time_limit_minutes: duration,
    // null, not 0. A missing pass mark is not a pass mark of zero; storing a
    // zero here is what let everybody pass.
    passing_score: passing,
    categories: Array.isArray(input.categories) ? input.categories.map(c => String(c)) : [],
    category_overrides: Array.isArray(input.category_overrides) ? input.category_overrides : []
  };
}

export async function createAssessment(actor: Actor, input: AssessmentInput): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;

  const title = text(input?.title);
  if (!title) return fail(400, 'An assessment needs a title.');

  const supabase = getSupabaseClient();
  const row = {
    ...assessmentColumns(input || {}),
    // A new assessment is always a draft. It becomes published through
    // changeAssessmentStatus, which is the only path that validates.
    status: 'draft',
    version: 1,
    created_at: nowIso(),
    updated_at: nowIso(),
    created_by: actorName(actor),
    updated_by: actorName(actor)
  };

  const { data, error } = await supabase.from('assessments').insert([row]).select().single();
  if (error) return fail(500, error.message);

  await recordAudit(actor, {
    action: 'Create Assessment',
    details: `Created draft assessment "${title}".`,
    entityType: 'assessment',
    entityId: String(data.id)
  });

  return { ok: true, status: 201, data };
}

/**
 * Editing an assessment.
 *
 * An assessment nobody has sat is edited in place. Once anything has been
 * submitted the edit forks into a new draft version, because changing the
 * paper under a result makes the result unreadable — the score was earned
 * against questions that no longer exist.
 *
 * The old screen offered that fork and said it would archive the original.
 * It did not: it opened a blank draft and left the original published, so
 * both versions were live and candidates kept being assigned the old one.
 * Here the original is paused, which stops new assignments without hiding it
 * from the results that cite it.
 */
export async function updateAssessment(
  actor: Actor,
  id: string,
  input: AssessmentInput
): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;
  if (!id) return fail(400, 'Which assessment?');

  const { assessment, error: loadError } = await loadAssessment(id);
  if (loadError) return fail(500, loadError);
  if (!assessment) return fail(404, 'That assessment no longer exists.');

  const count = await submissionCount(id);
  const supabase = getSupabaseClient();

  if (editMode(count) === 'version') {
    const titles = await existingTitles();
    const forkTitle = versionTitle(input?.title ?? assessment.title, titles);
    const row = {
      ...assessmentColumns({ ...input, title: forkTitle }),
      status: 'draft',
      version: (countOrNull(assessment.version) ?? 1) + 1,
      derived_from: id,
      created_at: nowIso(),
      updated_at: nowIso(),
      created_by: actorName(actor),
      updated_by: actorName(actor)
    };

    const { data, error } = await supabase.from('assessments').insert([row]).select().single();
    if (error) return fail(500, error.message);

    // Stop the original going out to anyone new. Not archived: results cite
    // it, and the library should still show where they came from.
    if (String(assessment.status) === 'published') {
      await supabase.from('assessments')
        .update({ status: 'paused', updated_at: nowIso(), updated_by: actorName(actor) })
        .eq('id', id);
    }

    await recordAudit(actor, {
      action: 'Version Assessment',
      details: `"${assessment.title}" has ${count === null ? 'submissions' : count + ' submission(s)'}`
        + `, so the edit created "${forkTitle}"`
        + (String(assessment.status) === 'published' ? ' and paused the original.' : '.'),
      entityType: 'assessment',
      entityId: String(data.id)
    });

    return { ok: true, status: 201, data: { ...data, versionedFrom: id } };
  }

  const { data, error } = await supabase.from('assessments')
    .update({ ...assessmentColumns(input || {}), updated_at: nowIso(), updated_by: actorName(actor) })
    .eq('id', id).select().single();
  if (error) return fail(500, error.message);

  await recordAudit(actor, {
    action: 'Edit Assessment',
    details: `Edited "${data.title}". Nobody has sat it, so it was changed in place.`,
    entityType: 'assessment',
    entityId: id
  });

  return { ok: true, status: 200, data };
}

/**
 * Publishing, pausing, resuming, archiving, restoring.
 *
 * Publishing is the only one that validates, and it validates here rather
 * than in the browser, because a disabled button is not a rule.
 */
export async function changeAssessmentStatus(
  actor: Actor,
  id: string,
  action: LifecycleAction
): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;
  if (!id) return fail(400, 'Which assessment?');

  const { assessment, error: loadError } = await loadAssessment(id);
  if (loadError) return fail(500, loadError);
  if (!assessment) return fail(404, 'That assessment no longer exists.');

  const target = nextStatus(assessment.status, action);
  if (!target) {
    return fail(409, `An assessment that is ${assessment.status || 'a draft'} cannot be ${action}d.`);
  }

  if (target === 'published') {
    const { categories, questions, error } = await loadForValidation(assessment.categories || []);
    if (error) return fail(500, error);
    const blockers = publishBlockers(assessment, categories, questions);
    if (blockers.length > 0) {
      return fail(
        400,
        blockers.length === 1
          ? blockers[0].message
          : `This assessment is not ready to publish: ${blockers.length} things need attention.`,
        blockers
      );
    }
  }

  const patch: Record<string, any> = {
    status: target,
    updated_at: nowIso(),
    updated_by: actorName(actor)
  };
  if (target === 'published' && !assessment.published_at) patch.published_at = nowIso();
  if (target === 'archived') patch.archived_at = nowIso();
  if (target === 'draft') patch.archived_at = null;

  const supabase = getSupabaseClient();
  const { data, error } = await supabase.from('assessments')
    .update(patch).eq('id', id).select().single();
  if (error) return fail(500, error.message);

  const verbs: Record<LifecycleAction, string> = {
    publish: 'Publish', pause: 'Pause', resume: 'Resume', archive: 'Archive', restore: 'Restore'
  };
  await recordAudit(actor, {
    action: `${verbs[action]} Assessment`,
    details: `"${assessment.title || id}" moved from ${assessment.status || 'draft'} to ${target}.`,
    entityType: 'assessment',
    entityId: id
  });

  return { ok: true, status: 200, data };
}

/** A copy, as a draft, under a name not already taken. */
export async function duplicateAssessment(actor: Actor, id: string): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;
  if (!id) return fail(400, 'Which assessment?');

  const { assessment, error: loadError } = await loadAssessment(id);
  if (loadError) return fail(500, loadError);
  if (!assessment) return fail(404, 'That assessment no longer exists.');

  const title = duplicateTitle(assessment.title, await existingTitles());
  const supabase = getSupabaseClient();
  const row = {
    ...assessmentColumns({ ...assessment, title }),
    status: 'draft',
    version: 1,
    derived_from: id,
    created_at: nowIso(),
    updated_at: nowIso(),
    created_by: actorName(actor),
    updated_by: actorName(actor)
  };

  const { data, error } = await supabase.from('assessments').insert([row]).select().single();
  if (error) return fail(500, error.message);

  await recordAudit(actor, {
    action: 'Duplicate Assessment',
    details: `Copied "${assessment.title || id}" to "${title}".`,
    entityType: 'assessment',
    entityId: String(data.id)
  });

  return { ok: true, status: 201, data };
}

/**
 * Deleting an assessment, which is only ever allowed when nothing has been
 * submitted against it.
 *
 * A result whose paper has been deleted cannot be read, defended or appealed.
 * Archive exists for everything else; this is not a tidier archive.
 */
export async function deleteAssessment(actor: Actor, id: string): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;
  if (!id) return fail(400, 'Which assessment?');

  const { assessment, error: loadError } = await loadAssessment(id);
  if (loadError) return fail(500, loadError);
  if (!assessment) return fail(404, 'That assessment no longer exists.');

  const count = await submissionCount(id);
  if (!canDelete(count)) {
    return fail(409, count === null
      ? 'Could not confirm whether anyone has sat this assessment, so it was not deleted. Archive it instead.'
      : `${count} candidate(s) have sat this assessment, so it cannot be deleted. Archive it instead.`);
  }

  const supabase = getSupabaseClient();
  const { error } = await supabase.from('assessments').delete().eq('id', id);
  if (error) return fail(500, error.message);

  await recordAudit(actor, {
    action: 'Delete Assessment',
    details: `Deleted "${assessment.title || id}". It had no submissions.`,
    entityType: 'assessment',
    entityId: id
  });

  return { ok: true, status: 200, data: { id } };
}

// ─── Categories ─────────────────────────────────────────────────────────────

export async function saveCategory(
  actor: Actor,
  input: { id?: string; name?: unknown; description?: unknown; time_limit_minutes?: unknown; tags?: unknown }
): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;

  const name = text(input?.name);
  if (!name) return fail(400, 'A section needs a name.');

  const supabase = getSupabaseClient();
  const columns = {
    name,
    description: text(input?.description),
    time_limit_minutes: countOrNull(input?.time_limit_minutes),
    tags: Array.isArray(input?.tags) ? input.tags : [],
    updated_at: nowIso()
  };

  if (input?.id) {
    const { data, error } = await supabase.from('assessment_categories')
      .update(columns).eq('id', input.id).select().single();
    if (error) return fail(500, error.message);
    await recordAudit(actor, {
      action: 'Edit Assessment Section',
      details: `Edited section "${name}".`,
      entityType: 'assessment_category',
      entityId: String(input.id)
    });
    return { ok: true, status: 200, data };
  }

  const { data, error } = await supabase.from('assessment_categories')
    .insert([{ ...columns, archived: false, created_at: nowIso(), created_by: actorName(actor) }])
    .select().single();
  if (error) return fail(500, error.message);
  await recordAudit(actor, {
    action: 'Create Assessment Section',
    details: `Created section "${name}".`,
    entityType: 'assessment_category',
    entityId: String(data.id)
  });
  return { ok: true, status: 201, data };
}

export async function archiveCategory(
  actor: Actor,
  id: string,
  archived: boolean
): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;
  if (!id) return fail(400, 'Which section?');

  const supabase = getSupabaseClient();
  const { data, error } = await supabase.from('assessment_categories')
    .update({ archived: archived === true, updated_at: nowIso() })
    .eq('id', id).select().single();
  if (error) return fail(500, error.message);

  await recordAudit(actor, {
    action: archived ? 'Archive Assessment Section' : 'Restore Assessment Section',
    details: `Section "${data?.name || id}" ${archived ? 'archived' : 'restored'}.`,
    entityType: 'assessment_category',
    entityId: id
  });
  return { ok: true, status: 200, data };
}

// ─── Questions ──────────────────────────────────────────────────────────────

export interface QuestionInput {
  id?: string;
  category_id?: unknown;
  type?: unknown;
  question_text?: unknown;
  options?: unknown;
  correct_answer?: unknown;
  expected_answer?: unknown;
  explanation?: unknown;
  difficulty?: unknown;
  scoring_weight?: unknown;
  max_score?: unknown;
}

function questionColumns(input: QuestionInput): Record<string, any> {
  const weight = countOrNull(input.scoring_weight);
  const max = countOrNull(input.max_score);
  const objective = isObjective(input.type);
  return {
    category_id: text(input.category_id),
    type: text(input.type),
    question_text: text(input.question_text),
    options: Array.isArray(input.options) ? input.options : null,
    // A written question has no key. Storing one anyway is what led markers
    // to compare a candidate's prose against a model answer literally.
    correct_answer: objective ? (input.correct_answer ?? null) : null,
    expected_answer: text(input.expected_answer),
    explanation: text(input.explanation),
    difficulty: text(input.difficulty),
    scoring_weight: weight !== null && weight > 0 ? weight : 1,
    max_score: max !== null && max > 0 ? max : 10,
    updated_at: nowIso()
  };
}

/**
 * Creating or editing a bank question.
 *
 * An edit to a question already used by an assessment somebody has sat does
 * not land in place. It creates a new question and leaves the original for
 * the papers that cite it, because a result's score was earned against the
 * wording and key as they stood.
 */
export async function saveQuestion(actor: Actor, input: QuestionInput): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;

  const questionText = text(input?.question_text);
  if (!questionText) return fail(400, 'A question needs its text.');
  const type = text(input?.type);
  if (!type) return fail(400, 'A question needs a type.');
  if (!(QUESTION_TYPES as readonly string[]).includes(type)) {
    return fail(400, `"${type}" is not a question type this product supports.`);
  }
  if (!text(input?.category_id)) return fail(400, 'A question needs a section.');

  const supabase = getSupabaseClient();
  const columns = questionColumns(input);

  if (!input?.id) {
    const { data, error } = await supabase.from('assessment_questions')
      .insert([{ ...columns, archived: false, created_at: nowIso() }]).select().single();
    if (error) return fail(500, error.message);
    await recordAudit(actor, {
      action: 'Create Question',
      details: `Added a ${type} question to section ${columns.category_id}.`,
      entityType: 'assessment_question',
      entityId: String(data.id)
    });
    return { ok: true, status: 201, data };
  }

  // Would this edit reach a paper somebody has already sat?
  const { data: existing } = await supabase.from('assessment_questions')
    .select('*').eq('id', input.id).maybeSingle();
  if (!existing) return fail(404, 'That question no longer exists.');

  const { data: users } = await supabase.from('assessments')
    .select('id, title, status, categories');
  const usedBy = (users || []).filter((a: any) =>
    (a?.categories || []).map((c: any) => String(c)).includes(String(existing.category_id)));

  let sat = false;
  for (const assessment of usedBy) {
    const count = await submissionCount(String(assessment.id));
    // Unknown is not zero. If the count did not load, assume it has been sat.
    if (count === null || count > 0) { sat = true; break; }
  }

  if (sat) {
    const { data, error } = await supabase.from('assessment_questions')
      .insert([{ ...columns, archived: false, created_at: nowIso() }]).select().single();
    if (error) return fail(500, error.message);
    // The original leaves the picker but stays on the papers that cite it.
    await supabase.from('assessment_questions')
      .update({ archived: true, updated_at: nowIso() }).eq('id', input.id);

    await recordAudit(actor, {
      action: 'Replace Question',
      details: `A question in section ${existing.category_id} is used by an assessment that has been sat,`
        + ` so the edit created a replacement and archived the original.`,
      entityType: 'assessment_question',
      entityId: String(data.id)
    });
    return { ok: true, status: 201, data: { ...data, replaced: input.id } };
  }

  const { data, error } = await supabase.from('assessment_questions')
    .update(columns).eq('id', input.id).select().single();
  if (error) return fail(500, error.message);

  await recordAudit(actor, {
    action: 'Edit Question',
    details: `Edited a ${type} question in section ${columns.category_id}. No submissions depend on it.`,
    entityType: 'assessment_question',
    entityId: String(input.id)
  });
  return { ok: true, status: 200, data };
}

export async function archiveQuestion(actor: Actor, id: string, archived: boolean): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;
  if (!id) return fail(400, 'Which question?');

  const supabase = getSupabaseClient();
  const { data, error } = await supabase.from('assessment_questions')
    .update({ archived: archived === true, updated_at: nowIso() })
    .eq('id', id).select().single();
  if (error) return fail(500, error.message);

  await recordAudit(actor, {
    action: archived ? 'Archive Question' : 'Restore Question',
    details: `Question ${id} ${archived ? 'archived' : 'restored'}.`
      + (archived ? ' It stays on the assessments that already use it.' : ''),
    entityType: 'assessment_question',
    entityId: id
  });
  return { ok: true, status: 200, data };
}

// ─── Assignments ────────────────────────────────────────────────────────────

/**
 * Withdrawing an assignment before it is sat.
 *
 * Marked cancelled rather than deleted: the row is the record that it was
 * ever assigned, and a candidate who was asked to sit something and then
 * stood down is a fact worth keeping.
 */
export async function cancelAssignment(actor: Actor, id: string, reason?: unknown): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;
  if (!id) return fail(400, 'Which assignment?');

  const supabase = getSupabaseClient();
  const { data: existing } = await supabase.from('talent_skill_assessments')
    .select('*').eq('id', id).maybeSingle();
  if (!existing) return fail(404, 'That assignment no longer exists.');
  if (existing.status === 'submitted' || existing.status === 'marked') {
    return fail(409, 'That assessment has already been sat, so the assignment cannot be withdrawn.');
  }

  const { data, error } = await supabase.from('talent_skill_assessments')
    .update({ status: 'cancelled', cancelledAt: nowIso(), cancelledBy: actorName(actor) })
    .eq('id', id).select().single();
  if (error) return fail(500, error.message);

  await recordAudit(actor, {
    action: 'Withdraw Assessment Assignment',
    details: `Withdrew assessment ${existing.assessmentId} from candidate ${existing.talentId}.`
      + (text(reason) ? ` Reason: ${text(reason)}` : ''),
    entityType: 'talent_skill_assessment',
    entityId: id
  });
  return { ok: true, status: 200, data };
}

// ─── Read-only helper for the builder's review step ─────────────────────────

/**
 * What would stop this assessment publishing, without attempting to publish.
 *
 * Reads only. The builder's review step calls it so an operator sees every
 * fault at once instead of discovering them one failed publish at a time.
 */
export async function assessmentReadiness(actor: Actor, id: string): Promise<AdminResult> {
  const refused = mustAuthor(actor);
  if (refused) return refused;

  const { assessment, error } = await loadAssessment(id);
  if (error) return fail(500, error);
  if (!assessment) return fail(404, 'That assessment no longer exists.');

  const loaded = await loadForValidation(assessment.categories || []);
  if (loaded.error) return fail(500, loaded.error);

  const blockers = publishBlockers(assessment, loaded.categories, loaded.questions);
  const count = await submissionCount(id);

  return {
    ok: true,
    status: 200,
    data: {
      blockers,
      canPublish: blockers.length === 0,
      questionCount: loaded.questions.length,
      categoryCount: loaded.categories.length,
      totalMarks: loaded.questions.reduce((sum: number, q: any) => sum + (countOrNull(q?.max_score) ?? 10), 0),
      submissions: count,
      editMode: editMode(count)
    }
  };
}
