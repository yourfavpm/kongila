/**
 * What has happened to a hiring request.
 *
 * `audit_logs` has `entity` and `entity_id` columns and the request routes
 * never wrote either of them: the request id went into the free-text
 * `details` field, so "show me this request's history" could only be
 * answered with a LIKE against prose. That is why the detail page has no
 * timeline.
 *
 * The routes write the columns now. This reads them, and falls back to the
 * old free-text match so requests that predate the fix still have a history
 * rather than appearing to have been created and never touched.
 *
 * Not everything worth showing is an audit row. A candidate being submitted,
 * an interview being scheduled, an offer going out: each of those already
 * has its own timestamped record, and re-logging them would mean two sources
 * that drift. They are read from their own tables and merged in.
 */

import { getSupabaseClient } from './index';
import type { RequestActor as Actor } from './scope';

export interface ActivityEvent {
  id: string;
  at: string;
  /** 'status', 'assignment', 'candidates', 'interview', 'offer', 'note', 'other' */
  kind: string;
  title: string;
  detail?: string | null;
  /** Who did it, where that was recorded. */
  actor?: string | null;
}

export interface ActivityResult {
  ok: boolean;
  status: number;
  error?: string;
  data?: { events: ActivityEvent[] };
  warnings?: string[];
}

function fail(status: number, error: string): ActivityResult {
  return { ok: false, status, error };
}

/** What an audit row is about, from the action it recorded. */
function kindOf(action: string): string {
  const text = String(action || '').toLowerCase();
  if (text.includes('status') || text.includes('opened')) return 'status';
  if (text.includes('assign') || text.includes('manager')) return 'assignment';
  if (text.includes('candidate') || text.includes('match') || text.includes('submit')) return 'candidates';
  if (text.includes('interview')) return 'interview';
  if (text.includes('offer')) return 'offer';
  if (text.includes('note')) return 'note';
  return 'other';
}

/**
 * The request's history, newest first.
 *
 * Scoped to one request and to operators. A client sees their own request's
 * progress through the client portal, which is a different and deliberately
 * smaller view: an internal note or a reassignment is not their business.
 */
export async function requestActivity(
  actor: Actor,
  requestId: string,
  options: { payloadId?: string | null } = {}
): Promise<ActivityResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Not authorised.');
  if (!requestId) return fail(400, 'Which request?');

  const supabase = getSupabaseClient();
  const warnings: string[] = [];
  const ids = [...new Set([String(requestId), String(options.payloadId || '')].filter(Boolean))];

  const [scoped, legacy, matches, interviews, offers] = await Promise.all([
    supabase.from('audit_logs').select('*')
      .eq('entity_type', 'request').in('entity_id', ids)
      .order('timestamp', { ascending: false }).limit(200),
    // Rows written before the columns were filled in. ilike rather than a
    // join because there is nothing to join on.
    supabase.from('audit_logs').select('*')
      .is('entity_id', null).ilike('details', `%${String(requestId)}%`)
      .order('timestamp', { ascending: false }).limit(200),
    /**
     * select('*') on all three, deliberately.
     *
     * Naming columns here couples this read to migrations it has no reason
     * to care about: `matches` has never had a submitted_at, and
     * offer_reference and submitted_at on `offers` arrive with the
     * 2026-12-17 migration. Postgres fails the whole statement on the first
     * unknown column, so naming them would make a request's history 500 on
     * any database that is one migration behind. The fields are read
     * defensively below instead.
     */
    supabase.from('matches').select('*').in('request_id', ids),
    supabase.from('interviews').select('*').in('request_id', ids),
    supabase.from('offers').select('*').in('request_id', ids)
  ]);

  if (scoped.error) {
    /**
     * The history is context, not the page.
     *
     * A request that cannot show its past is still a request an operator can
     * work, and the free-text scan below usually still finds the older rows.
     * 42703 is a missing column, which on this table means a database that
     * predates entity_type; saying so is more use than "could not be read".
     */
    warnings.push(String(scoped.error.code) === '42703'
      ? 'Older history only: this database has no entity_type column on audit_logs.'
      : `Some history could not be read: ${scoped.error.message}`);
  }

  const events: ActivityEvent[] = [];
  const seen = new Set<string>();

  for (const row of [...(scoped.data || []), ...(legacy.data || [])]) {
    if (seen.has(String(row.id))) continue;
    seen.add(String(row.id));
    events.push({
      id: String(row.id),
      at: row.timestamp,
      kind: kindOf(row.action),
      title: String(row.action || 'Updated'),
      detail: row.details || null,
      actor: row.actor || null
    });
  }

  // ── Records that keep their own time ────────────────────────────────
  //
  // Read rather than re-logged. Two writes for one fact is two facts that
  // disagree by the end of the quarter.

  /**
   * Candidates reaching the client.
   *
   * A match exists from the moment the matching engine proposes somebody;
   * it reaches the client when it leaves 'proposed'. There is no
   * submitted_at column on matches, so the moment is the row's own
   * created_at and the fact is its status.
   *
   * One line for the batch, because a shortlist of eight is one thing that
   * happened, not eight.
   */
  const submitted = (matches.data || []).filter((row: any) =>
    String(row?.status || 'proposed').toLowerCase() !== 'proposed');

  if (submitted.length > 0) {
    const at = submitted
      .map((row: any) => row.submitted_at || row.created_at)
      .filter(Boolean)
      .sort()
      .reverse()[0];
    if (at) {
      events.push({
        id: `matches:${requestId}`,
        at,
        kind: 'candidates',
        title: `${submitted.length} candidate${submitted.length === 1 ? '' : 's'} submitted to the client`,
        detail: null,
        actor: null
      });
    }
  }

  for (const interview of interviews.data || []) {
    const at = interview.scheduled_time || interview.scheduled_at || interview.created_at;
    if (!at) continue;
    events.push({
      id: `interview:${interview.id}`,
      at,
      kind: 'interview',
      title: `Interview ${String(interview.status || 'scheduled').replace(/_/g, ' ')}`,
      detail: null,
      actor: null
    });
  }

  for (const offer of offers.data || []) {
    // Every field read with a fallback, because this row's shape depends on
    // which migrations the database has had.
    const points: Array<[string | null, string]> = [
      [offer.submitted_at || offer.created_at || null, 'Offer submitted for review'],
      [offer.sent_to_talent_at || null, 'Offer sent to the candidate'],
      [offer.accepted_at || null, 'Offer accepted']
    ];
    for (const [at, title] of points) {
      if (!at) continue;
      events.push({
        id: `offer:${offer.id}:${title}`,
        at,
        kind: 'offer',
        title,
        detail: offer.offer_reference || offer.role_title || null, // both optional
        actor: null
      });
    }
  }

  events.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  return { ok: true, status: 200, data: { events }, warnings };
}

/**
 * When each request last changed stage, for a whole list in one query.
 *
 * The board needs "time in this stage" on every card, and a lookup per card
 * is a board that takes a second per request to paint. One query for the
 * page, grouped here.
 *
 * Requests with no recorded change are simply absent from the map; the
 * caller falls back to the date the request was raised, which is the honest
 * answer for something that has never moved.
 */
export async function stageSinceByRequest(
  requestIds: string[]
): Promise<Map<string, string>> {
  const ids = [...new Set(requestIds.map(String).filter(Boolean))];
  const byRequest = new Map<string, string>();
  if (ids.length === 0) return byRequest;

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('audit_logs')
    .select('entity_id, timestamp, action')
    .eq('entity_type', 'request')
    .in('entity_id', ids)
    .order('timestamp', { ascending: false })
    .limit(2000);

  if (error) {
    console.warn('[requests] stage history could not be read:', error.message);
    return byRequest;
  }

  for (const row of data || []) {
    const key = String(row.entity_id || '');
    if (!key || byRequest.has(key)) continue;
    // Ordered newest first, so the first status row seen for a request is
    // the most recent one.
    if (kindOf(row.action) !== 'status') continue;
    byRequest.set(key, row.timestamp);
  }

  return byRequest;
}

/**
 * The last thing that happened on each request, for the list's Last activity
 * column. Same one-query rule as above.
 */
export async function lastActivityByRequest(
  requestIds: string[]
): Promise<Map<string, string>> {
  const ids = [...new Set(requestIds.map(String).filter(Boolean))];
  const byRequest = new Map<string, string>();
  if (ids.length === 0) return byRequest;

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('audit_logs')
    .select('entity_id, timestamp')
    .eq('entity_type', 'request')
    .in('entity_id', ids)
    .order('timestamp', { ascending: false })
    .limit(2000);

  if (error) {
    console.warn('[requests] last activity could not be read:', error.message);
    return byRequest;
  }

  for (const row of data || []) {
    const key = String(row.entity_id || '');
    if (key && !byRequest.has(key)) byRequest.set(key, row.timestamp);
  }

  return byRequest;
}
