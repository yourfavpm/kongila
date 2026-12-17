// ─────────────────────────────────────────────────────────────────────────────
// Remote Readiness evidence: what is asked for, and what state it is in.
//
// Stage 4 produces the `remoteReadiness` score, which is 10 of the 100 points
// in the composite grade. Until now the stage expected an operator to have
// seen the candidate's internet, hardware, power and workspace, and nothing
// in either portal asked for any of it — the admin card read those values if
// they happened to be present, and they never were.
//
// So the stage now has a body: an operator asks for four photographs, the
// candidate uploads them, and an operator marks each one and records the
// score. The four are fixed rather than written per candidate, because the
// point of the stage is to compare candidates against the same bar, and a
// request typed fresh each time is a different bar every time.
//
// This file imports nothing, so it runs under `node --test` and the tests can
// describe their own records.
// ─────────────────────────────────────────────────────────────────────────────

export type RemoteReadinessItemKey = 'workspace' | 'device' | 'power' | 'internet';

export interface RemoteReadinessItemSpec {
  key: RemoteReadinessItemKey;
  /** What an operator calls it. */
  label: string;
  /** What the candidate is asked to photograph, in their own terms. */
  instruction: string;
  /** Why it is asked for, shown to the operator reviewing. */
  looksFor: string;
}

export const REMOTE_READINESS_ITEMS: RemoteReadinessItemSpec[] = [
  {
    key: 'workspace',
    label: 'Workspace',
    instruction:
      'A photo of where you work from. Include the desk and chair, taken from far enough back that we can see the room around it.',
    looksFor: 'A dedicated space, somewhere quiet enough for calls, a surface and seat that will hold up over a working day.'
  },
  {
    key: 'device',
    label: 'Computer',
    instruction:
      'A photo of the computer you will work on, switched on. Include the screen so the make and model are readable.',
    looksFor: 'A machine capable of the role. Check the screen size and condition, not just that a laptop exists.'
  },
  {
    key: 'power',
    label: 'Power backup',
    instruction:
      'A photo of your backup power — inverter, generator, UPS or power bank. If you have none, upload a photo of your socket and tell us in the notes.',
    looksFor: 'Something that keeps them working through an outage. Capacity matters more than presence.'
  },
  {
    key: 'internet',
    label: 'Internet',
    instruction:
      'A photo of your router or modem, or a screenshot of a speed test taken where you work.',
    looksFor: 'A connection that holds a video call. Read it alongside the LibreSpeed report on this stage.'
  }
];

export const REMOTE_READINESS_ITEM_KEYS: RemoteReadinessItemKey[] =
  REMOTE_READINESS_ITEMS.map(item => item.key);

export type RemoteReadinessStatus =
  /** Nobody has asked for anything yet. */
  | 'not_requested'
  /** An operator has asked; the candidate has not finished uploading. */
  | 'requested'
  /** All four are in and nobody has reviewed them. */
  | 'submitted'
  /** Reviewed and sent back for specific reasons. The candidate may upload again. */
  | 'changes_requested'
  /** Reviewed and accepted. */
  | 'approved';

export type ItemVerdict = 'adequate' | 'inadequate';

export interface RemoteReadinessUpload {
  /** Storage URL of the uploaded file. */
  url: string;
  fileName?: string;
  uploadedAt: string;
}

export interface RemoteReadinessItemReview {
  verdict: ItemVerdict;
  /** Required when the verdict is inadequate: the candidate is shown this. */
  note?: string;
}

export interface RemoteReadinessRecord {
  status: RemoteReadinessStatus;
  requestedAt?: string;
  requestedBy?: string;
  /** Anything the operator wants to add to the standard instructions. */
  requestNote?: string;
  candidateNote?: string;
  submittedAt?: string;
  uploads?: Partial<Record<RemoteReadinessItemKey, RemoteReadinessUpload>>;
  review?: {
    items?: Partial<Record<RemoteReadinessItemKey, RemoteReadinessItemReview>>;
    score?: number;
    summary?: string;
    reviewedAt?: string;
    reviewedBy?: string;
  };
  /** Each round of request → submit → review, oldest first. */
  history?: Array<{
    at: string;
    event: 'requested' | 'submitted' | 'changes_requested' | 'approved';
    by?: string;
    note?: string;
  }>;
}

export const EMPTY_REMOTE_READINESS: RemoteReadinessRecord = { status: 'not_requested' };

/** The record as it should be read, whatever shape the column holds. */
export function readRemoteReadiness(value: unknown): RemoteReadinessRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...EMPTY_REMOTE_READINESS };
  }
  const raw = value as Record<string, any>;
  const status: RemoteReadinessStatus =
    raw.status === 'requested' || raw.status === 'submitted'
    || raw.status === 'changes_requested' || raw.status === 'approved'
      ? raw.status
      : 'not_requested';
  return { ...raw, status } as RemoteReadinessRecord;
}

/** Which items are still missing a file. */
export function missingUploads(record: RemoteReadinessRecord): RemoteReadinessItemKey[] {
  const uploads = record.uploads || {};
  return REMOTE_READINESS_ITEM_KEYS.filter(key => !uploads[key]?.url);
}

/**
 * May the candidate upload right now?
 *
 * Only when somebody has asked. A candidate uploading evidence nobody
 * requested leaves an operator reviewing files against no decision, and it
 * is the one way a stage can be moved without an operator touching it.
 */
export function candidateMayUpload(record: RemoteReadinessRecord): boolean {
  return record.status === 'requested' || record.status === 'changes_requested';
}

/** Null when the submission may be accepted, or the reason it may not. */
export function submissionProblem(record: RemoteReadinessRecord): string | null {
  if (!candidateMayUpload(record)) {
    return record.status === 'approved'
      ? 'Your remote readiness evidence has already been accepted.'
      : record.status === 'submitted'
        ? 'Your evidence is with the team for review.'
        : 'Nothing has been requested from you yet.';
  }
  const missing = missingUploads(record);
  if (missing.length) {
    const labels = missing
      .map(key => REMOTE_READINESS_ITEMS.find(i => i.key === key)?.label || key)
      .join(', ');
    return `Still to upload: ${labels}.`;
  }
  return null;
}

export interface ReviewInput {
  decision: 'approve' | 'request_changes';
  items?: Partial<Record<RemoteReadinessItemKey, RemoteReadinessItemReview>>;
  score?: unknown;
  summary?: string;
}

/**
 * Null when the review may be saved, or the reason it may not.
 *
 * The score is required on approval because stage 4 is a scored stage, and
 * `validatePipelineShape` refuses a scored stage passed without one. Letting
 * an operator approve with no score here would only move the refusal to a
 * later screen, with the evidence no longer in front of them.
 */
export function reviewProblem(record: RemoteReadinessRecord, input: ReviewInput): string | null {
  if (record.status !== 'submitted' && record.status !== 'changes_requested') {
    return 'There is nothing submitted to review.';
  }
  if (input.decision !== 'approve' && input.decision !== 'request_changes') {
    return 'Approve the evidence or ask for changes.';
  }

  const items = input.items || {};
  for (const key of REMOTE_READINESS_ITEM_KEYS) {
    const verdict = items[key]?.verdict;
    if (verdict !== 'adequate' && verdict !== 'inadequate') {
      const label = REMOTE_READINESS_ITEMS.find(i => i.key === key)?.label || key;
      return `Mark ${label} as adequate or not.`;
    }
    if (verdict === 'inadequate' && !String(items[key]?.note || '').trim()) {
      const label = REMOTE_READINESS_ITEMS.find(i => i.key === key)?.label || key;
      return `Say what is wrong with the ${label} photo — the candidate is shown this.`;
    }
  }

  if (input.decision === 'request_changes') {
    const anyInadequate = REMOTE_READINESS_ITEM_KEYS.some(
      key => items[key]?.verdict === 'inadequate'
    );
    if (!anyInadequate) {
      return 'Mark at least one item inadequate, or approve instead.';
    }
    return null;
  }

  // Approving.
  const score = Number(input.score);
  if (!Number.isFinite(score)) return 'Enter a score out of 100 before approving.';
  if (score < 0 || score > 100) return 'The score must be between 0 and 100.';

  return null;
}

/** The record after a review is applied. Pure: the caller stores the result. */
export function applyReview(
  record: RemoteReadinessRecord,
  input: ReviewInput,
  by: string,
  at: string
): RemoteReadinessRecord {
  const approved = input.decision === 'approve';
  const event = approved ? 'approved' : 'changes_requested';

  return {
    ...record,
    status: approved ? 'approved' : 'changes_requested',
    review: {
      items: input.items || {},
      score: approved ? Number(input.score) : undefined,
      summary: String(input.summary || '').trim() || undefined,
      reviewedAt: at,
      reviewedBy: by
    },
    history: [...(record.history || []), { at, event, by, note: input.summary }]
  };
}
