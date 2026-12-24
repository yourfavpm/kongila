/**
 * The reusable question bank.
 *
 * Questions belong to categories, categories are shared, and an assessment
 * picks categories. So editing one question can change the paper under every
 * assessment that uses its category — including ones candidates have already
 * sat, whose scores were earned against the old wording and the old key.
 *
 * Nothing stopped that. There was no way to see which assessments a question
 * was on before changing it, and no record of what a candidate was actually
 * asked. A result read back after an edit showed the new question beside the
 * old answer.
 *
 * Two things fix it, and both live here: usage, so an operator can see what
 * an edit would touch before making it, and a snapshot taken at submission,
 * so a result carries the paper as it was sat.
 *
 * Nothing here talks to a database.
 */

import { isObjective, QUESTION_TYPES, countOrNull } from './assessmentLifecycle.ts';

export interface BankQuestion {
  id: string;
  category_id?: string | null;
  type?: string | null;
  question_text?: string | null;
  options?: unknown;
  correct_answer?: unknown;
  expected_answer?: string | null;
  scoring_weight?: number | null;
  max_score?: number | null;
  difficulty?: string | null;
  explanation?: string | null;
  archived?: boolean | null;
}

export interface BankAssessment {
  id: string;
  title?: string | null;
  status?: string | null;
  categories?: unknown[] | null;
}

// ─── Where a question is used ───────────────────────────────────────────────

export interface QuestionUsage {
  /** Assessments whose categories include this question's category. */
  assessments: { id: string; title: string; status: string }[];
  /** Of those, the ones candidates can currently be assigned. */
  liveCount: number;
}

/**
 * The assessments a question appears on.
 *
 * An operator about to edit a question needs to know this first. "Used on 3
 * assessments, 2 of them live" is the difference between a safe correction
 * and rewriting a paper under a candidate.
 */
export function questionUsage(question: BankQuestion, assessments: BankAssessment[]): QuestionUsage {
  const categoryId = String(question?.category_id ?? '');
  if (!categoryId) return { assessments: [], liveCount: 0 };

  const used = (assessments || [])
    .filter(a => (a?.categories || []).map(c => String(c)).includes(categoryId))
    .map(a => ({
      id: String(a.id),
      title: String(a.title ?? 'Untitled assessment'),
      status: String(a.status ?? 'draft')
    }));

  return { assessments: used, liveCount: used.filter(a => a.status === 'published').length };
}

/** Usage for every question at once, keyed by question id. */
export function usageIndex(
  questions: BankQuestion[],
  assessments: BankAssessment[]
): Record<string, QuestionUsage> {
  // One pass over the assessments rather than one per question: a bank of a
  // few hundred questions against a few dozen assessments is otherwise a
  // few thousand array scans every time the screen renders.
  const byCategory = new Map<string, { id: string; title: string; status: string }[]>();
  for (const assessment of assessments || []) {
    const entry = {
      id: String(assessment.id),
      title: String(assessment.title ?? 'Untitled assessment'),
      status: String(assessment.status ?? 'draft')
    };
    for (const category of assessment?.categories || []) {
      const key = String(category);
      const list = byCategory.get(key);
      if (list) list.push(entry);
      else byCategory.set(key, [entry]);
    }
  }

  const index: Record<string, QuestionUsage> = {};
  for (const question of questions || []) {
    const used = byCategory.get(String(question?.category_id ?? '')) || [];
    index[String(question.id)] = {
      assessments: used,
      liveCount: used.filter(a => a.status === 'published').length
    };
  }
  return index;
}

/**
 * Whether editing this question in place is safe.
 *
 * Safe means no result was ever recorded against an assessment that uses it.
 * Otherwise the edit should produce a new question and leave the original
 * for the papers that already cite it.
 */
export function editIsSafe(
  question: BankQuestion,
  assessments: BankAssessment[],
  submissionCountByAssessment: Record<string, number>
): boolean {
  const usage = questionUsage(question, assessments);
  // countOrNull, not Number(): a count that failed to load is unknown, and
  // unknown is not zero. Number(null) is 0, which would read as "nobody has
  // sat it" and wave the edit through.
  return usage.assessments.every(a => countOrNull(submissionCountByAssessment?.[a.id]) === 0);
}

// ─── The snapshot a result carries ──────────────────────────────────────────

export interface QuestionSnapshot {
  id: string;
  type: string;
  /**
   * The category the question came from.
   *
   * The scorer filters a question set down to the categories the
   * assessment picked, because the bank is shared. A snapshot that left
   * this out was filtered down to nothing, so there were no marks to earn
   * and every marked paper scored zero.
   */
  category_id: string | null;
  question_text: string;
  options: unknown;
  scoring_weight: number;
  max_score: number;
  /** Only for machine-marked questions. A written answer has no key. */
  correct_answer?: unknown;
  /** Guidance the marker sees. Never shown to a candidate. */
  expected_answer?: string | null;
}

/**
 * The paper as it was sat, frozen at submission.
 *
 * Stored on the result, so a score stays readable after the bank moves on.
 * Everything a marker or an appeal needs is here: the wording, the options,
 * what each question was worth, and the key.
 */
export function snapshotQuestions(questions: BankQuestion[]): QuestionSnapshot[] {
  return (questions || [])
    .filter(q => q && q.id)
    .map(q => {
      const weight = Number(q.scoring_weight);
      const max = Number(q.max_score);
      const snapshot: QuestionSnapshot = {
        id: String(q.id),
        type: String(q.type ?? ''),
        category_id: q.category_id == null ? null : String(q.category_id),
        question_text: String(q.question_text ?? ''),
        options: q.options ?? null,
        // The same fallbacks the scorer applies, resolved once here so the
        // snapshot and the score cannot disagree later.
        scoring_weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
        max_score: Number.isFinite(max) && max > 0 ? max : 10
      };
      if (isObjective(q.type)) snapshot.correct_answer = q.correct_answer ?? null;
      if (q.expected_answer) snapshot.expected_answer = String(q.expected_answer);
      return snapshot;
    });
}

/**
 * The questions to show when reading an old result.
 *
 * Prefers the snapshot. Falls back to the live bank for results recorded
 * before snapshots existed, and says which it used, because a marker reading
 * a pre-snapshot result should know the wording may have moved since.
 */
export function questionsForResult(
  snapshot: unknown,
  liveQuestions: BankQuestion[]
): { questions: QuestionSnapshot[]; fromSnapshot: boolean } {
  if (Array.isArray(snapshot) && snapshot.length > 0) {
    return { questions: snapshot as QuestionSnapshot[], fromSnapshot: true };
  }
  return { questions: snapshotQuestions(liveQuestions), fromSnapshot: false };
}

// ─── Browsing the bank ──────────────────────────────────────────────────────

export interface BankFilters {
  search: string;
  categoryId: string;
  type: string;
  difficulty: string;
  /** 'active' hides archived questions, 'archived' shows only those. */
  state: string;
}

export const EMPTY_BANK_FILTERS: BankFilters = {
  search: '', categoryId: '', type: '', difficulty: '', state: 'active'
};

export function matchesBankFilters(question: BankQuestion, filters: BankFilters): boolean {
  const f = { ...EMPTY_BANK_FILTERS, ...(filters || {}) };

  const archived = question?.archived === true;
  if (f.state === 'active' && archived) return false;
  if (f.state === 'archived' && !archived) return false;

  if (f.categoryId && String(question?.category_id ?? '') !== f.categoryId) return false;
  if (f.type && String(question?.type ?? '') !== f.type) return false;
  if (f.difficulty && String(question?.difficulty ?? '') !== f.difficulty) return false;

  const search = f.search.trim().toLowerCase();
  if (search) {
    const haystack = [question?.question_text, question?.expected_answer, question?.explanation]
      .map(v => String(v ?? '').toLowerCase());
    if (!haystack.some(h => h.includes(search))) return false;
  }

  return true;
}

export type BankSort = 'text' | 'type' | 'difficulty' | 'usage';

export function sortBank(
  questions: BankQuestion[],
  sort: BankSort,
  index: Record<string, QuestionUsage> = {}
): BankQuestion[] {
  const rows = [...(questions || [])];
  const text = (q: BankQuestion) => String(q?.question_text ?? '').toLowerCase();
  switch (sort) {
    case 'type':
      return rows.sort((a, b) => String(a?.type ?? '').localeCompare(String(b?.type ?? '')) || text(a).localeCompare(text(b)));
    case 'difficulty': {
      const order = ['easy', 'medium', 'hard'];
      const rank = (q: BankQuestion) => {
        const at = order.indexOf(String(q?.difficulty ?? '').toLowerCase());
        return at === -1 ? order.length : at;
      };
      return rows.sort((a, b) => rank(a) - rank(b) || text(a).localeCompare(text(b)));
    }
    case 'usage':
      return rows.sort((a, b) => {
        const au = index[String(a?.id)]?.assessments.length ?? 0;
        const bu = index[String(b?.id)]?.assessments.length ?? 0;
        return bu - au || text(a).localeCompare(text(b));
      });
    default:
      return rows.sort((a, b) => text(a).localeCompare(text(b)));
  }
}

/** Counts for the chips above the bank. Every type, including the empty ones. */
export function bankCounts(questions: BankQuestion[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const type of QUESTION_TYPES) counts[type] = 0;
  for (const question of questions || []) {
    if (question?.archived === true) continue;
    const type = String(question?.type ?? '');
    if (type in counts) counts[type] += 1;
  }
  return counts;
}
