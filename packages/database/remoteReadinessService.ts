/**
 * Remote Readiness evidence (vetting stage 4).
 *
 * Three moves, each by a different party:
 *
 *   - An operator asks. Nothing can be uploaded until they do, because
 *     evidence arriving against no request leaves a reviewer marking files
 *     with no decision attached, and it is the one route by which a stage
 *     could progress without an operator touching it.
 *   - The candidate uploads four photographs. The files go through
 *     /api/uploads, which builds the path from the session, so a candidate
 *     cannot write into another candidate's folder — but the URL still
 *     arrives here in a request body, so it is checked against the folder
 *     they own before it is stored.
 *   - An operator marks each item and either approves with a score or sends
 *     it back naming what is wrong.
 *
 * The score is not applied to the pipeline here. Approving records the score
 * on the record and notifies; moving stage 4 to passed stays with
 * `updateVettingPipeline`, which validates the pipeline as a whole. Two
 * writers to the pipeline is how the earlier drift happened.
 */

import { getSupabaseClient, isUndefinedColumn, requirePermission } from './index';
import type { RequestActor as Actor } from './scope';
import { recordAudit } from './audit';
import { notifyUsers, talentPortalUrl } from './notify';
import { storedFileProblem } from './storagePaths';
import { signStoredFileUrls } from './signedUrls';
import {
  REMOTE_READINESS_ITEMS,
  REMOTE_READINESS_ITEM_KEYS,
  readRemoteReadiness,
  candidateMayUpload,
  submissionProblem,
  reviewProblem,
  applyReview,
  type RemoteReadinessRecord,
  type RemoteReadinessItemKey,
  type ReviewInput
} from '@kongila/matching-engine';

export interface RemoteReadinessResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
  warnings?: string[];
}

function fail(status: number, error: string): RemoteReadinessResult {
  return { ok: false, status, error };
}

const COLUMN_MISSING =
  'Remote readiness is not set up on this database yet. Run the 2026-12-15 migration.';

async function loadProfile(talentId: string) {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('talent_profiles')
    .select('id, user_id, full_name, remote_readiness, vetting_stage')
    .eq('id', talentId)
    .maybeSingle();
  if (error && isUndefinedColumn(error)) return { missingColumn: true, row: null };
  return { missingColumn: false, row: data };
}

async function saveRecord(talentId: string, record: RemoteReadinessRecord) {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('talent_profiles')
    .update({ remote_readiness: record })
    .eq('id', talentId);
  if (error && isUndefinedColumn(error)) return COLUMN_MISSING;
  if (error) return 'That could not be saved. Try again.';
  return null;
}

// ─── 1. An operator asks ─────────────────────────────────────────────────────

export async function requestRemoteReadinessEvidence(
  actor: Actor,
  input: { talentId: string; note?: string }
): Promise<RemoteReadinessResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  const refused = requirePermission(actor, 'talent.vet');
  if (refused) return fail(refused.status, refused.error);

  const talentId = String(input.talentId || '').trim();
  if (!talentId) return fail(400, 'Which candidate?');

  const { missingColumn, row } = await loadProfile(talentId);
  if (missingColumn) return fail(500, COLUMN_MISSING);
  if (!row) return fail(404, 'That candidate was not found.');

  const current = readRemoteReadiness(row.remote_readiness);
  if (current.status === 'approved') {
    return fail(409, 'This candidate has already been approved at this stage.');
  }

  const now = new Date().toISOString();
  const note = String(input.note || '').trim();

  const record: RemoteReadinessRecord = {
    ...current,
    status: 'requested',
    requestedAt: now,
    requestedBy: actor.email || actor.userId,
    requestNote: note || undefined,
    // A re-request after changes were asked for keeps the uploads already
    // accepted, so the candidate replaces only what was marked inadequate.
    history: [...(current.history || []), { at: now, event: 'requested', by: actor.email || actor.userId, note: note || undefined }]
  };

  const problem = await saveRecord(talentId, record);
  if (problem) return fail(500, problem);

  const warnings: string[] = [];
  if (row.user_id) {
    const sent = await notifyUsers(String(row.user_id), 'remote_readiness_requested', {
      recipientName: row.full_name,
      note: note || undefined,
      actionUrl: talentPortalUrl('/?tab=vetting')
    });
    warnings.push(...(sent.warnings || []));
  }

  await recordAudit(actor, {
    action: 'Request Remote Readiness Evidence',
    details: `Asked ${row.full_name || talentId} for remote readiness evidence${note ? `: ${note}` : '.'}`,
    entityType: 'talent_profile',
    entityId: talentId
  });

  return { ok: true, status: 200, data: { remoteReadiness: record }, warnings };
}

// ─── 2. The candidate uploads ────────────────────────────────────────────────

export async function submitRemoteReadinessEvidence(
  actor: Actor,
  input: {
    uploads: Partial<Record<RemoteReadinessItemKey, { url: string; fileName?: string }>>;
    note?: string;
  }
): Promise<RemoteReadinessResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'talent') return fail(403, 'Only a candidate uploads their own evidence.');
  if (!actor.talentProfileId) return fail(409, 'Finish your profile before this stage.');

  const talentId = actor.talentProfileId;
  const { missingColumn, row } = await loadProfile(talentId);
  if (missingColumn) return fail(500, COLUMN_MISSING);
  if (!row) return fail(404, 'Your profile was not found.');

  const current = readRemoteReadiness(row.remote_readiness);
  if (!candidateMayUpload(current)) {
    return fail(409, submissionProblem(current) || 'You cannot upload right now.');
  }

  // Every URL must sit in this candidate's own folder. The upload route
  // already builds the path from the session, but the URL comes back through
  // the browser, and a URL in a request body is a claim, not a fact.
  const owned = [{
    bucket: 'documents',
    prefixes: [`${actor.talentProfileId}/remote-readiness`, `${actor.userId}/remote-readiness`]
  }];

  const uploads = { ...(current.uploads || {}) };
  const now = new Date().toISOString();

  for (const key of REMOTE_READINESS_ITEM_KEYS) {
    const incoming = input.uploads?.[key];
    if (!incoming?.url) continue;

    const problem = storedFileProblem(incoming.url, owned);
    if (problem) {
      const label = REMOTE_READINESS_ITEMS.find(i => i.key === key)?.label || key;
      return fail(400, `${label}: ${problem}`);
    }

    uploads[key] = {
      url: incoming.url,
      fileName: incoming.fileName ? String(incoming.fileName).slice(0, 200) : undefined,
      uploadedAt: now
    };
  }

  const candidateNote = String(input.note || '').trim();
  const draft: RemoteReadinessRecord = {
    ...current,
    uploads,
    candidateNote: candidateNote || current.candidateNote
  };

  const incomplete = submissionProblem({ ...draft, status: current.status });
  if (incomplete) {
    // Saved as a part-finished upload rather than refused: a candidate on a
    // phone will upload one photo at a time, and losing the first three
    // because the fourth has not arrived is the kind of thing that makes
    // people give up on the stage.
    const saveProblem = await saveRecord(talentId, draft);
    if (saveProblem) return fail(500, saveProblem);
    return {
      ok: true,
      status: 200,
      data: {
        remoteReadiness: await signRemoteReadinessUrls(draft),
        complete: false,
        remaining: incomplete
      }
    };
  }

  const record: RemoteReadinessRecord = {
    ...draft,
    status: 'submitted',
    submittedAt: now,
    history: [...(draft.history || []), { at: now, event: 'submitted' }]
  };

  const saveProblem = await saveRecord(talentId, record);
  if (saveProblem) return fail(500, saveProblem);

  return {
    ok: true,
    status: 200,
    data: { remoteReadiness: await signRemoteReadinessUrls(record), complete: true }
  };
}

/**
 * The candidate's own record, for their stage card.
 *
 * The stored URLs are the canonical public form of a private object, which
 * does not open in a browser. /api/db swaps those for signed links on the way
 * out; this route does not go through /api/db, so it signs its own — without
 * it the candidate uploads a photo and then cannot see what they sent.
 */
export async function getOwnRemoteReadiness(actor: Actor): Promise<RemoteReadinessResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'talent' || !actor.talentProfileId) {
    return fail(403, 'Not available for this account.');
  }
  const { missingColumn, row } = await loadProfile(actor.talentProfileId);
  if (missingColumn) return { ok: true, status: 200, data: { remoteReadiness: readRemoteReadiness(null) } };
  if (!row) return fail(404, 'Your profile was not found.');

  const record = readRemoteReadiness(row.remote_readiness);
  const signed = await signRemoteReadinessUrls(record);
  return { ok: true, status: 200, data: { remoteReadiness: signed } };
}

/** The same record with every stored URL swapped for a short-lived signed one. */
export async function signRemoteReadinessUrls(
  record: RemoteReadinessRecord
): Promise<RemoteReadinessRecord> {
  if (!record?.uploads) return record;
  try {
    const supabase = getSupabaseClient();
    return await signStoredFileUrls(record, supabase);
  } catch {
    // A link that cannot be signed is better returned unsigned than losing
    // the whole card: the status, the verdicts and the notes still read.
    return record;
  }
}

// ─── 3. An operator reviews ──────────────────────────────────────────────────

export async function reviewRemoteReadinessEvidence(
  actor: Actor,
  input: { talentId: string } & ReviewInput
): Promise<RemoteReadinessResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  const refused = requirePermission(actor, 'talent.vet');
  if (refused) return fail(refused.status, refused.error);

  const talentId = String(input.talentId || '').trim();
  if (!talentId) return fail(400, 'Which candidate?');

  const { missingColumn, row } = await loadProfile(talentId);
  if (missingColumn) return fail(500, COLUMN_MISSING);
  if (!row) return fail(404, 'That candidate was not found.');

  const current = readRemoteReadiness(row.remote_readiness);
  const problem = reviewProblem(current, input);
  if (problem) return fail(400, problem);

  const now = new Date().toISOString();
  const record = applyReview(current, input, actor.email || actor.userId, now);

  const saveProblem = await saveRecord(talentId, record);
  if (saveProblem) return fail(500, saveProblem);

  const warnings: string[] = [];
  if (input.decision === 'request_changes' && row.user_id) {
    const reasons = REMOTE_READINESS_ITEM_KEYS
      .filter(key => input.items?.[key]?.verdict === 'inadequate')
      .map(key => {
        const label = REMOTE_READINESS_ITEMS.find(i => i.key === key)?.label || key;
        return `  • ${label}: ${input.items?.[key]?.note || ''}`.trimEnd();
      })
      .join('\n');

    const sent = await notifyUsers(String(row.user_id), 'remote_readiness_changes_requested', {
      recipientName: row.full_name,
      feedback: [reasons, String(input.summary || '').trim()].filter(Boolean).join('\n\n'),
      actionUrl: talentPortalUrl('/?tab=vetting')
    });
    warnings.push(...(sent.warnings || []));
  }

  await recordAudit(actor, {
    action: input.decision === 'approve'
      ? 'Approve Remote Readiness Evidence'
      : 'Return Remote Readiness Evidence',
    details: input.decision === 'approve'
      ? `Approved remote readiness for ${row.full_name || talentId} with a score of ${Number(input.score)}.`
      : `Returned remote readiness to ${row.full_name || talentId} for changes.`,
    entityType: 'talent_profile',
    entityId: talentId
  });

  return {
    ok: true,
    status: 200,
    data: {
      remoteReadiness: record,
      // The caller still records the score on the pipeline through
      // /api/vetting, which validates the pipeline as a whole.
      scoreToRecord: input.decision === 'approve' ? Number(input.score) : undefined
    },
    warnings
  };
}
