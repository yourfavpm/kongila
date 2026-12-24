/**
 * The talent pipeline, read from what the records actually say.
 *
 * The tab this serves showed a flat list of every candidate with a search
 * box, five filter chips and six columns. Three things were wrong with it.
 *
 * Two of its five chips — `Pending` and `Review` — were filtering on
 * `vettingStatus` against values the platform does not use. The five real
 * statuses are Applied, Review, Vetted, Matched and Deployed
 * (`TALENT_STATUSES` in @kongila/workflows, which also owns the only legal
 * transitions between them). `Pending` has never been one of them, so that
 * chip always returned nothing. Worse, **Matched and Deployed had no chip at
 * all**: a candidate who had been placed with a client could not be reached
 * from the filter row at all.
 *
 * Nothing on the row said who owned the candidate, so the one question an
 * operator opens this screen to answer — is anybody working this person —
 * could only be answered by opening each profile in turn.
 *
 * And the list was ordered by whatever the API returned, which put the
 * candidate who applied this morning next to one who has been sitting in
 * screening since October with no way to tell them apart.
 *
 * ── On not inventing a score ────────────────────────────────────────────
 *
 * There is no "candidate health" here, and no readiness percentage, for the
 * same reason the client pipeline has no health score: a number nobody
 * agreed the weights for means whatever this file decided, and people act on
 * numbers. `candidateStanding` returns a standing with the reasons it was
 * reached, so an operator can check the reading rather than trust it.
 *
 * Note also what is NOT treated as a problem here. A candidate who has been
 * in screening a long time is reported with their age as a fact, not flagged
 * as breaching anything, because **the platform has no SLA configuration**:
 * there is no agreed target for how long vetting should take, and inventing
 * one here would put a red mark against candidates for missing a deadline
 * nobody set.
 *
 * Covered by talent.test.ts.
 */

import { csvDocument, csvFileName as csvFileNameFor } from './csv.ts';
import type { CsvColumn } from './csv.ts';

const lower = (value: unknown) => String(value ?? '').trim().toLowerCase();
const text = (value: unknown) => String(value ?? '').trim();
const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

// ─── Where a candidate stands ────────────────────────────────────────────────

export type TalentStandingKey =
  | 'rereview'
  | 'unowned'
  | 'screening'
  | 'available'
  | 'matched'
  | 'deployed'
  | 'inactive';

export interface TalentStanding {
  key: TalentStandingKey;
  label: string;
  /** Why this reading was reached, in the order it was reached. */
  reasons: string[];
  /** Lower sorts first. Somebody must act on the ones at the top. */
  rank: number;
  /** Whether this standing is waiting on someone at Kongila. */
  actionable: boolean;
}

/**
 * Order matters and is deliberate.
 *
 * A re-review flag outranks everything because a person set it by hand: it
 * is the only one of these a human explicitly asked for.
 *
 * An unowned candidate comes next, because nothing else about them improves
 * until somebody is accountable for them — a candidate with no manager is
 * not being worked, whatever stage they are sitting in.
 *
 * A candidate marked inactive sorts last and is not actionable. They are not
 * a pipeline problem; they left.
 */
export function candidateStanding(talent: any): TalentStanding {
  const reasons: string[] = [];
  const status = text(talent?.vettingStatus) || 'Applied';
  const accountStatus = lower(talent?.status);
  const unowned = !text(talent?.talentManagerId);
  const flagged = Boolean(talent?.requiresReReview);

  if (accountStatus === 'inactive') {
    reasons.push('Account is marked inactive.');
    return { key: 'inactive', label: 'Inactive', reasons, rank: 6, actionable: false };
  }

  if (flagged) {
    reasons.push('Flagged for re-review by an operator.');
    if (unowned) reasons.push('No talent manager assigned.');
    return { key: 'rereview', label: 'Flagged for re-review', reasons, rank: 0, actionable: true };
  }

  if (unowned) {
    reasons.push('No talent manager assigned — nobody is accountable for moving this candidate.');
    reasons.push(`Currently ${status}.`);
    return { key: 'unowned', label: 'No owner', reasons, rank: 1, actionable: true };
  }

  if (status === 'Deployed') {
    reasons.push('Placed with a client and working.');
    return { key: 'deployed', label: 'Deployed', reasons, rank: 5, actionable: false };
  }

  if (status === 'Matched') {
    reasons.push('Shortlisted or offered to a client, not yet started.');
    return { key: 'matched', label: 'With a client', reasons, rank: 4, actionable: false };
  }

  if (status === 'Vetted') {
    reasons.push('Vetting complete — available to put forward.');
    if (text(talent?.grade) && lower(talent?.grade) !== 'ungraded') {
      reasons.push(`Graded ${text(talent.grade)}.`);
    }
    return { key: 'available', label: 'Available', reasons, rank: 3, actionable: true };
  }

  reasons.push(`In vetting — ${status}.`);
  if (text(talent?.vettingStage)) reasons.push(`Current stage: ${text(talent.vettingStage)}.`);
  return { key: 'screening', label: 'In vetting', reasons, rank: 2, actionable: true };
}

export const TALENT_STANDINGS: Array<{ key: TalentStandingKey; label: string }> = [
  { key: 'rereview', label: 'Flagged for re-review' },
  { key: 'unowned', label: 'No owner' },
  { key: 'screening', label: 'In vetting' },
  { key: 'available', label: 'Available' },
  { key: 'matched', label: 'With a client' },
  { key: 'deployed', label: 'Deployed' },
  { key: 'inactive', label: 'Inactive' }
];

// ─── Vetting progress ────────────────────────────────────────────────────────

export interface StageProgress {
  /** Zero-based position in the pipeline, or null when the stage is unknown. */
  index: number | null;
  name: string;
  total: number;
  /** "Stage 3 of 7". Empty when the stage is not one the caller knows. */
  label: string;
}

/**
 * Where a candidate is in vetting.
 *
 * The stage list is supplied by the caller rather than written out here, so
 * this module stays free of a second copy of the pipeline that can drift out
 * of step with `VETTING_STAGES` in @kongila/matching-engine — and so the
 * tests can describe their own pipeline.
 *
 * An unrecognised stage returns index null rather than 0. A candidate whose
 * stage we cannot place is not at the beginning; we do not know where they
 * are, and saying "Stage 1 of 7" would be a guess presented as a fact.
 */
export function stageProgress(talent: any, stages: string[]): StageProgress {
  const name = text(talent?.vettingStage);
  const total = stages.length;
  const index = stages.findIndex(stage => lower(stage) === lower(name));
  if (index < 0) return { index: null, name, total, label: '' };
  return { index, name: stages[index], total, label: `Stage ${index + 1} of ${total}` };
}

/** Whole days between then and now. Negative and unparseable dates give null. */
export function daysSince(value: unknown, now: Date = new Date()): number | null {
  const parsed = Date.parse(String(value ?? ''));
  if (!Number.isFinite(parsed)) return null;
  const days = Math.floor((now.getTime() - parsed) / 86400000);
  return days < 0 ? null : days;
}

/**
 * Age in words, as a fact and nothing more.
 *
 * Deliberately carries no judgement: "94 days" and not "94 days — overdue",
 * because no target exists to be over.
 */
export function candidateAgeLabel(value: unknown, now: Date = new Date()): string {
  const days = daysSince(value, now);
  if (days === null) return 'Date unknown';
  if (days === 0) return 'Today';
  if (days === 1) return '1 day';
  return `${days} days`;
}

// ─── The tiles ───────────────────────────────────────────────────────────────

export interface TalentMetrics {
  total: number;
  flagged: number;
  unowned: number;
  screening: number;
  available: number;
  matched: number;
  deployed: number;
  inactive: number;
}

export function talentMetrics(talents: any[]): TalentMetrics {
  const counts: TalentMetrics = {
    total: 0, flagged: 0, unowned: 0, screening: 0,
    available: 0, matched: 0, deployed: 0, inactive: 0
  };
  for (const talent of talents || []) {
    counts.total += 1;
    const key = candidateStanding(talent).key;
    if (key === 'rereview') counts.flagged += 1;
    else if (key === 'unowned') counts.unowned += 1;
    else if (key === 'screening') counts.screening += 1;
    else if (key === 'available') counts.available += 1;
    else if (key === 'matched') counts.matched += 1;
    else if (key === 'deployed') counts.deployed += 1;
    else if (key === 'inactive') counts.inactive += 1;
  }
  return counts;
}

// ─── Filtering ───────────────────────────────────────────────────────────────

export interface TalentFilters {
  search: string;
  standing: string;
  status: string;
  stage: string;
  grade: string;
  country: string;
  manager: string;
}

export const EMPTY_TALENT_FILTERS: TalentFilters = {
  search: '', standing: '', status: '', stage: '', grade: '', country: '', manager: ''
};

export function hasTalentFilters(filters: TalentFilters): boolean {
  return Object.values(filters || {}).some(value => text(value) !== '');
}

/**
 * Search covers every field an operator is likely to be holding in their
 * head when they come looking: the name, the email, the role title, the
 * skills and tags, the country and the city.
 *
 * The box this replaces searched name, title and tags only — so looking for
 * a candidate by the email address in front of you found nothing, which
 * reads as "we do not have them".
 */
export function matchesTalentFilters(talent: any, filters: TalentFilters): boolean {
  const f = { ...EMPTY_TALENT_FILTERS, ...(filters || {}) };

  if (text(f.search)) {
    const needle = lower(f.search);
    const skills = [
      ...(Array.isArray(talent?.primarySkills) ? talent.primarySkills : []),
      ...(Array.isArray(talent?.secondarySkills) ? talent.secondarySkills : []),
      ...(Array.isArray(talent?.tags) ? talent.tags : [])
    ];
    const haystack = [
      talent?.name, talent?.email, talent?.title, talent?.primaryRoleCategory,
      talent?.seniorityLevel, talent?.country, talent?.city, talent?.managerName,
      ...skills
    ].map(lower).filter(Boolean);
    if (!haystack.some(value => value.includes(needle))) return false;
  }

  if (text(f.standing) && candidateStanding(talent).key !== f.standing) return false;
  if (text(f.status) && lower(talent?.vettingStatus) !== lower(f.status)) return false;
  if (text(f.stage) && lower(talent?.vettingStage) !== lower(f.stage)) return false;
  if (text(f.grade) && lower(talent?.grade) !== lower(f.grade)) return false;
  if (text(f.country) && lower(talent?.country) !== lower(f.country)) return false;

  if (text(f.manager)) {
    // A deliberate special case: "unassigned" is a real thing to filter for,
    // and it is not a manager id.
    if (f.manager === 'unassigned') return !text(talent?.talentManagerId);
    if (text(talent?.talentManagerId) !== f.manager) return false;
  }

  return true;
}

// ─── Sorting ─────────────────────────────────────────────────────────────────

export type TalentSort =
  | 'standing' | 'name' | 'newest' | 'oldest' | 'grade' | 'experience' | 'rate';

const GRADE_ORDER = ['A+', 'A', 'B+', 'B', 'C+', 'C', 'D'];

function gradeRank(grade: unknown): number {
  const index = GRADE_ORDER.findIndex(value => value.toLowerCase() === lower(grade));
  // Ungraded sorts after every graded candidate rather than before, because
  // "no grade yet" is not the top of the list.
  return index < 0 ? GRADE_ORDER.length : index;
}

export function sortTalents(talents: any[], key: TalentSort): any[] {
  const list = [...(talents || [])];
  const byName = (a: any, b: any) => text(a?.name).localeCompare(text(b?.name));
  // A missing date sorts last whichever direction is asked for: an unknown
  // date is not evidence of being new, and it is not evidence of being old.
  const time = (row: any) => Date.parse(String(row?.createdAt || row?.dateJoined || ''));

  switch (key) {
    case 'name':
      return list.sort(byName);
    case 'newest':
      return list.sort((a, b) => {
        const at = time(a), bt = time(b);
        if (!Number.isFinite(at) && !Number.isFinite(bt)) return byName(a, b);
        if (!Number.isFinite(at)) return 1;
        if (!Number.isFinite(bt)) return -1;
        return bt - at;
      });
    case 'oldest':
      return list.sort((a, b) => {
        const at = time(a), bt = time(b);
        if (!Number.isFinite(at) && !Number.isFinite(bt)) return byName(a, b);
        if (!Number.isFinite(at)) return 1;
        if (!Number.isFinite(bt)) return -1;
        return at - bt;
      });
    case 'grade':
      return list.sort((a, b) => gradeRank(a?.grade) - gradeRank(b?.grade) || byName(a, b));
    case 'experience':
      return list.sort((a, b) => num(b?.experienceYears) - num(a?.experienceYears) || byName(a, b));
    case 'rate':
      return list.sort((a, b) => num(b?.salaryExpectation) - num(a?.salaryExpectation) || byName(a, b));
    case 'standing':
    default:
      return list.sort((a, b) => {
        const ra = candidateStanding(a).rank, rb = candidateStanding(b).rank;
        if (ra !== rb) return ra - rb;
        // Within a standing, longest waiting first: the candidate at risk of
        // being forgotten goes above the one who applied this morning.
        const at = time(a), bt = time(b);
        if (!Number.isFinite(at) && !Number.isFinite(bt)) return byName(a, b);
        if (!Number.isFinite(at)) return 1;
        if (!Number.isFinite(bt)) return -1;
        return at - bt;
      });
  }
}

/** The values a field actually holds, for filter dropdowns that offer no dead options. */
export function distinctTalentValues(talents: any[], field: string): string[] {
  const seen = new Set<string>();
  for (const talent of talents || []) {
    const value = text((talent || {})[field]);
    if (value) seen.add(value);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

// ─── Export ──────────────────────────────────────────────────────────────────

const CSV_COLUMNS: Array<CsvColumn<any>> = [
  ['Name', t => t?.name],
  ['Email', t => t?.email],
  ['Title', t => t?.title],
  ['Standing', t => candidateStanding(t).label],
  ['Why', t => candidateStanding(t).reasons.join(' ')],
  ['Vetting status', t => t?.vettingStatus],
  ['Vetting stage', t => t?.vettingStage],
  ['Grade', t => t?.grade],
  ['Talent manager', t => t?.managerName || (text(t?.talentManagerId) ? t.talentManagerId : 'Unassigned')],
  ['Country', t => t?.country],
  ['Timezone', t => t?.timezone],
  ['Experience (years)', t => t?.experienceYears],
  ['Rate expectation', t => t?.salaryExpectation],
  ['Applied', t => t?.createdAt || t?.dateJoined]
];

export function talentsToCsv(talents: any[]): string {
  return csvDocument(CSV_COLUMNS, talents);
}

export function talentCsvFileName(now: Date = new Date()): string {
  return csvFileNameFor('talent', now);
}
