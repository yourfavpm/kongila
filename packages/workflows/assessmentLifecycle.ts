/**
 * The life of an assessment: draft, published, paused, archived.
 *
 * The admin API validated a publish inline, in two places — once in the POST
 * branch and again in PUT — with the two copies already drifting apart. None
 * of it was tested, and the UI could not ask "would this publish?" without
 * attempting the publish. The rules live here now, as data in and a verdict
 * out, so the builder's review step and the server's refusal are the same
 * sentence.
 *
 * Nothing here talks to a database.
 */

export type AssessmentStatus = 'draft' | 'published' | 'paused' | 'archived';

export const ASSESSMENT_STATUSES: AssessmentStatus[] = ['draft', 'published', 'paused', 'archived'];

/** Question types the product supports. Objective ones are machine-marked. */
export const OBJECTIVE_TYPES = ['multiple_choice', 'multiple_select', 'true_false'] as const;
export const SUBJECTIVE_TYPES = ['short_answer', 'long_answer', 'scenario', 'file_upload'] as const;
export const QUESTION_TYPES = [...OBJECTIVE_TYPES, ...SUBJECTIVE_TYPES] as const;

export type QuestionType = (typeof QUESTION_TYPES)[number];

/** Whether a machine can mark this type, which decides if a key is required. */
export function isObjective(type: unknown): boolean {
  return (OBJECTIVE_TYPES as readonly string[]).includes(String(type));
}

export interface LifecycleQuestion {
  id: string;
  category_id?: string | null;
  type?: string | null;
  question_text?: string | null;
  correct_answer?: unknown;
  scoring_weight?: number | null;
  max_score?: number | null;
  archived?: boolean | null;
}

export interface LifecycleCategory {
  id: string;
  name?: string | null;
  time_limit_minutes?: number | null;
}

export interface LifecycleAssessment {
  id?: string;
  title?: string | null;
  status?: string | null;
  categories?: unknown[] | null;
  category_overrides?: { categoryId?: string; timeLimitMinutes?: number | null }[] | null;
  passing_score?: number | null;
  total_time_limit_minutes?: number | null;
}

// ─── What stops a publish ───────────────────────────────────────────────────

export interface Blocker {
  /** Machine-readable, so the builder can jump to the step that fixes it. */
  code:
    | 'no_title'
    | 'no_categories'
    | 'missing_category'
    | 'empty_category'
    | 'no_time_limit'
    | 'no_pass_mark'
    | 'pass_mark_range'
    | 'question_no_type'
    | 'question_bad_type'
    | 'question_no_text'
    | 'question_no_weight'
    | 'question_no_key';
  /** The step of the builder that fixes it: 1 details, 2 categories, 3 questions. */
  step: 1 | 2 | 3;
  message: string;
}

/**
 * Everything wrong with an assessment, not just the first thing.
 *
 * The API returned on the first failure, so an operator fixing a half-built
 * assessment learned about one problem per attempt. A review screen needs
 * the whole list at once.
 *
 * An archived question still counts if the assessment uses it: archiving a
 * question takes it out of the bank for new assessments, it does not quietly
 * remove it from a paper that already contains it.
 */
export function publishBlockers(
  assessment: LifecycleAssessment,
  categories: LifecycleCategory[],
  questions: LifecycleQuestion[]
): Blocker[] {
  const blockers: Blocker[] = [];
  const title = String(assessment?.title ?? '').trim();
  if (!title) {
    blockers.push({ code: 'no_title', step: 1, message: 'The assessment needs a title.' });
  }

  const pass = assessment?.passing_score;
  // Number(null) is 0 and finite. A missing pass mark is not a pass mark of
  // zero, and treating it as one is how every candidate passed.
  if (pass === null || pass === undefined || String(pass).trim() === '') {
    blockers.push({ code: 'no_pass_mark', step: 1, message: 'Set a passing score before publishing.' });
  } else if (!Number.isFinite(Number(pass)) || Number(pass) < 0 || Number(pass) > 100) {
    blockers.push({
      code: 'pass_mark_range', step: 1,
      message: `The passing score must be between 0 and 100. It is currently ${String(pass)}.`
    });
  }

  const chosen = (assessment?.categories || []).map(c => String(c)).filter(Boolean);
  if (chosen.length === 0) {
    blockers.push({ code: 'no_categories', step: 2, message: 'Add at least one section.' });
    return blockers;
  }

  const byId = new Map(categories.map(c => [String(c.id), c]));

  for (const categoryId of chosen) {
    const category = byId.get(categoryId);
    if (!category) {
      blockers.push({
        code: 'missing_category', step: 2,
        message: `A section on this assessment no longer exists (${categoryId}).`
      });
      continue;
    }

    const name = category.name || categoryId;
    const override = (assessment?.category_overrides || []).find(o => String(o?.categoryId) === categoryId);
    const limit = override?.timeLimitMinutes ?? category.time_limit_minutes;
    if (!limit || Number(limit) <= 0) {
      blockers.push({ code: 'no_time_limit', step: 2, message: `"${name}" needs a time limit.` });
    }

    const inCategory = questions.filter(q => String(q?.category_id) === categoryId);
    if (inCategory.length === 0) {
      blockers.push({ code: 'empty_category', step: 2, message: `"${name}" has no questions.` });
      continue;
    }

    for (const question of inCategory) {
      const label = String(question.question_text ?? '').trim();
      const shown = label ? `"${label.slice(0, 40)}${label.length > 40 ? '…' : ''}"` : `a question in "${name}"`;

      if (!label) {
        blockers.push({ code: 'question_no_text', step: 3, message: `A question in "${name}" has no text.` });
      }
      if (!question.type) {
        blockers.push({ code: 'question_no_type', step: 3, message: `${shown} has no question type.` });
      } else if (!(QUESTION_TYPES as readonly string[]).includes(String(question.type))) {
        blockers.push({
          code: 'question_bad_type', step: 3,
          message: `${shown} has an unknown type (${String(question.type)}).`
        });
      }
      const weight = Number(question.scoring_weight);
      if (!Number.isFinite(weight) || weight <= 0) {
        blockers.push({ code: 'question_no_weight', step: 3, message: `${shown} has no scoring weight.` });
      }
      // Only the machine-marked types need a key. Asking for one on a written
      // answer was what pushed people to store a model answer in
      // correct_answer, where the marker then compared it literally.
      if (isObjective(question.type) && isBlankKey(question.correct_answer)) {
        blockers.push({ code: 'question_no_key', step: 3, message: `${shown} has no correct answer set.` });
      }
    }
  }

  return blockers;
}

function isBlankKey(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  return String(value).trim() === '';
}

/** Whether this assessment could be published right now. */
export function canPublish(
  assessment: LifecycleAssessment,
  categories: LifecycleCategory[],
  questions: LifecycleQuestion[]
): boolean {
  return publishBlockers(assessment, categories, questions).length === 0;
}

// ─── Moving between statuses ────────────────────────────────────────────────

export type LifecycleAction = 'publish' | 'pause' | 'resume' | 'archive' | 'restore';

/**
 * Where an action leaves the assessment, or null if the action does not
 * apply from here.
 *
 * Restore returns an assessment to draft rather than to published. An
 * archived assessment has usually been archived because something about it
 * was wrong; putting it straight back in front of candidates on one click is
 * not a recovery, it is a repeat.
 */
export function nextStatus(from: unknown, action: LifecycleAction): AssessmentStatus | null {
  const status = String(from ?? 'draft') as AssessmentStatus;
  switch (action) {
    case 'publish':
      return status === 'draft' || status === 'paused' ? 'published' : null;
    case 'pause':
      return status === 'published' ? 'paused' : null;
    case 'resume':
      return status === 'paused' ? 'published' : null;
    case 'archive':
      return status === 'archived' ? null : 'archived';
    case 'restore':
      return status === 'archived' ? 'draft' : null;
    default:
      return null;
  }
}

/** The actions an operator may take from here, in the order to show them. */
export function availableActions(from: unknown): LifecycleAction[] {
  const all: LifecycleAction[] = ['publish', 'resume', 'pause', 'archive', 'restore'];
  return all.filter(action => nextStatus(from, action) !== null);
}

// ─── Editing something candidates have already sat ──────────────────────────

export type EditMode = 'direct' | 'version';

/**
 * Whether an edit may be applied in place, or has to become a new version.
 *
 * Changing a paper underneath a result makes the result unreadable: the score
 * was earned against questions that no longer exist. So once anything has
 * been submitted, an edit forks.
 *
 * The old screen offered a fork and promised it would archive the original.
 * It did not — it opened a blank draft and left the original published, so
 * both versions were live and candidates kept being assigned the old one.
 */
export function editMode(submissionCount: unknown): EditMode {
  // An unknown count forks. Number(null) is 0, so a count that failed to load
  // would otherwise read as "nobody has sat it" and the edit would land on
  // top of real results. When we cannot tell, we do not overwrite.
  const count = countOrNull(submissionCount);
  return count === null || count > 0 ? 'version' : 'direct';
}

/**
 * A submission count, or null when the value is not a real count.
 *
 * Number(null) is 0 and Number(undefined) is NaN, so a count that failed to
 * load reads as zero under a bare Number() check. Every decision that turns
 * on "has anyone sat this" goes through here instead.
 */
export function countOrNull(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? count : null;
}

/** The title a new version takes. v2 of "Frontend" is "Frontend (v2)". */
export function versionTitle(title: unknown, existingTitles: unknown[] = []): string {
  const base = String(title ?? '').trim().replace(/\s*\(v\d+\)\s*$/i, '') || 'Untitled assessment';
  const taken = new Set(existingTitles.map(t => String(t ?? '').trim().toLowerCase()));
  let version = 2;
  while (taken.has(`${base} (v${version})`.toLowerCase())) version += 1;
  return `${base} (v${version})`;
}

/** The title a duplicate takes, avoiding a name already in use. */
export function duplicateTitle(title: unknown, existingTitles: unknown[] = []): string {
  const base = String(title ?? '').trim() || 'Untitled assessment';
  const taken = new Set(existingTitles.map(t => String(t ?? '').trim().toLowerCase()));
  if (!taken.has(`${base} (copy)`.toLowerCase())) return `${base} (copy)`;
  let n = 2;
  while (taken.has(`${base} (copy ${n})`.toLowerCase())) n += 1;
  return `${base} (copy ${n})`;
}

/**
 * Whether an assessment may be deleted outright.
 *
 * Never, once anything has been submitted against it. A result whose paper
 * has been deleted cannot be read, defended or appealed. Archive is the
 * operation that exists for this; deletion is not a tidier archive.
 */
export function canDelete(submissionCount: unknown): boolean {
  // Same rule as editMode: an unknown count is not a zero count.
  return countOrNull(submissionCount) === 0;
}
