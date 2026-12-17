import { useMemo, useState } from 'react';
import {
  REMOTE_READINESS_ITEMS,
  readRemoteReadiness,
  reviewProblem,
  type ItemVerdict,
  type RemoteReadinessItemKey,
  type RemoteReadinessItemReview,
  type RemoteReadinessRecord
} from '@kongila/matching-engine';

/**
 * Stage 4, as operations sees it.
 *
 * Ask, then mark. Nothing can be uploaded until the ask happens, so the panel
 * opens on a single button for a candidate nobody has asked yet.
 *
 * Marking is per item, with a reason required on anything inadequate, because
 * the candidate is shown that reason verbatim and "please re-upload" tells
 * them nothing. The score is required to approve: stage 4 feeds the composite
 * grade, and `validatePipelineShape` refuses a scored stage passed without
 * one — better to be stopped here, with the photographs still on screen, than
 * three clicks later.
 *
 * Approving does not move the stage. It records the evidence and the score;
 * passing stage 4 stays in the pipeline control, which validates the pipeline
 * as a whole. Two writers to the pipeline is how it drifted the first time.
 */

type Props = {
  talentId: string;
  talentName?: string;
  /** The record as it came off the talent row, already signed by /api/db. */
  value: unknown;
  /** Called with the updated record so the page can refresh its copy. */
  onSaved?: (record: RemoteReadinessRecord, scoreToRecord?: number) => void;
  /** Your app's authenticated fetch. */
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
};

export default function RemoteReadinessReview({
  talentId, talentName, value, onSaved, apiFetch
}: Props) {
  const record = useMemo(() => readRemoteReadiness(value), [value]);

  const [items, setItems] = useState<Partial<Record<RemoteReadinessItemKey, RemoteReadinessItemReview>>>(
    () => ({ ...(record.review?.items || {}) })
  );
  const [score, setScore] = useState<string>(
    record.review?.score != null ? String(record.review.score) : ''
  );
  const [summary, setSummary] = useState(record.review?.summary || '');
  const [requestNote, setRequestNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/api/vetting/remote-readiness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ talentId, ...body })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'That could not be saved.');
      onSaved?.(data.remoteReadiness, data.scoreToRecord);
      return true;
    } catch (err: any) {
      setError(err?.message || 'That could not be saved.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const setVerdict = (key: RemoteReadinessItemKey, verdict: ItemVerdict) =>
    setItems(prev => ({ ...prev, [key]: { ...prev[key], verdict } }));

  const setItemNote = (key: RemoteReadinessItemKey, note: string) =>
    setItems(prev => ({ ...prev, [key]: { verdict: prev[key]?.verdict as ItemVerdict, note } }));

  // ── Nobody has asked yet ───────────────────────────────────────────────────
  if (record.status === 'not_requested') {
    return (
      <div style={S.wrap}>
        <p style={S.muted}>
          {talentName || 'This candidate'} has not been asked for remote readiness evidence.
          Asking sends them the four photographs to take and opens their upload card.
        </p>
        <textarea
          value={requestNote}
          onChange={e => setRequestNote(e.target.value)}
          rows={2}
          placeholder="Anything to add to the standard instructions. Optional."
          style={S.textarea}
        />
        {error && <p style={S.error} role="alert">{error}</p>}
        <button
          type="button"
          disabled={busy}
          onClick={() => post({ action: 'request', note: requestNote })}
          style={{ ...S.primary, ...(busy ? S.busy : null) }}
        >
          {busy ? 'Asking…' : 'Ask for evidence'}
        </button>
      </div>
    );
  }

  // ── Asked, nothing back yet ────────────────────────────────────────────────
  if (record.status === 'requested') {
    const got = Object.keys(record.uploads || {}).length;
    return (
      <div style={S.wrap}>
        <p style={S.muted}>
          Asked on {date(record.requestedAt)} by {record.requestedBy || 'operations'}.
          {' '}{got} of {REMOTE_READINESS_ITEMS.length} photographs are in.
        </p>
        {got > 0 && <Gallery record={record} />}
        <p style={S.muted}>There is nothing to mark until all four have arrived.</p>
      </div>
    );
  }

  // ── Submitted, or back for another round ───────────────────────────────────
  const draft = { decision: 'approve' as const, items, score: Number(score), summary };
  const approveProblem = reviewProblem(record, draft);
  const changesProblem = reviewProblem(record, { ...draft, decision: 'request_changes' });

  return (
    <div style={S.wrap}>
      <p style={S.muted}>
        Submitted {date(record.submittedAt)}.
        {record.status === 'approved' && record.review?.score != null && (
          <> Approved at {record.review.score} by {record.review.reviewedBy}.</>
        )}
      </p>

      {record.candidateNote && (
        <p style={S.note}><strong>From the candidate: </strong>{record.candidateNote}</p>
      )}

      <ol style={S.list}>
        {REMOTE_READINESS_ITEMS.map(item => {
          const upload = record.uploads?.[item.key];
          const mark = items[item.key];
          return (
            <li key={item.key} style={S.item}>
              <div style={S.itemGrid}>
                {upload?.url ? (
                  <a href={upload.url} target="_blank" rel="noopener noreferrer">
                    <img src={upload.url} alt={`${item.label} submitted`} style={S.thumb} />
                  </a>
                ) : (
                  <div style={S.noFile}>Not uploaded</div>
                )}

                <div style={S.itemBody}>
                  <strong style={S.itemLabel}>{item.label}</strong>
                  <p style={S.looksFor}>{item.looksFor}</p>

                  <div style={S.verdictRow}>
                    <button
                      type="button"
                      onClick={() => setVerdict(item.key, 'adequate')}
                      style={{ ...S.verdict, ...(mark?.verdict === 'adequate' ? S.verdictYes : null) }}
                    >
                      Adequate
                    </button>
                    <button
                      type="button"
                      onClick={() => setVerdict(item.key, 'inadequate')}
                      style={{ ...S.verdict, ...(mark?.verdict === 'inadequate' ? S.verdictNo : null) }}
                    >
                      Not adequate
                    </button>
                  </div>

                  {mark?.verdict === 'inadequate' && (
                    <textarea
                      value={mark.note || ''}
                      onChange={e => setItemNote(item.key, e.target.value)}
                      rows={2}
                      placeholder="What is wrong, in a sentence. The candidate reads this."
                      style={S.textarea}
                    />
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <div style={S.footer}>
        <label style={S.scoreLabel}>
          Score out of 100
          <input
            type="number"
            min={0}
            max={100}
            value={score}
            onChange={e => setScore(e.target.value)}
            style={S.scoreInput}
          />
        </label>
        <textarea
          value={summary}
          onChange={e => setSummary(e.target.value)}
          rows={2}
          placeholder="A note for the record, and for the candidate if you send it back. Optional."
          style={S.textarea}
        />
      </div>

      {error && <p style={S.error} role="alert">{error}</p>}
      {approveProblem && changesProblem && <p style={S.hint}>{approveProblem}</p>}

      <div style={S.actions}>
        <button
          type="button"
          disabled={busy || !!approveProblem}
          title={approveProblem || ''}
          onClick={() => post({ action: 'review', decision: 'approve', items, score: Number(score), summary })}
          style={{ ...S.primary, ...(busy || approveProblem ? S.disabled : null) }}
        >
          Approve
        </button>
        <button
          type="button"
          disabled={busy || !!changesProblem}
          title={changesProblem || ''}
          onClick={() => post({ action: 'review', decision: 'request_changes', items, summary })}
          style={{ ...S.secondary, ...(busy || changesProblem ? S.disabled : null) }}
        >
          Send back for changes
        </button>
      </div>

      <p style={S.muted}>
        Approving records the score here. Moving the stage to passed is still done in the pipeline
        above, which checks the stages against each other.
      </p>
    </div>
  );
}

function Gallery({ record }: { record: RemoteReadinessRecord }) {
  return (
    <div style={S.gallery}>
      {REMOTE_READINESS_ITEMS.map(item => {
        const upload = record.uploads?.[item.key];
        if (!upload?.url) return null;
        return (
          <a key={item.key} href={upload.url} target="_blank" rel="noopener noreferrer" title={item.label}>
            <img src={upload.url} alt={item.label} style={S.thumbSmall} />
          </a>
        );
      })}
    </div>
  );
}

function date(value?: string) {
  if (!value) return 'an unknown date';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? 'an unknown date' : d.toLocaleDateString();
}

const S: Record<string, React.CSSProperties> = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 14 },
  muted: { margin: 0, color: '#64748B', fontSize: 14, lineHeight: 1.6 },
  note: { margin: 0, fontSize: 14, background: '#F8FAFC', padding: '10px 12px', borderRadius: 8, lineHeight: 1.6 },
  hint: { margin: 0, fontSize: 13, color: '#92400E' },
  error: { margin: 0, padding: '10px 14px', borderRadius: 8, background: '#FEE2E2', color: '#991B1B', fontSize: 14 },
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 },
  item: { border: '1px solid #E2E8F0', borderRadius: 12, padding: 14 },
  itemGrid: { display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' },
  itemBody: { display: 'flex', flexDirection: 'column', gap: 8, flex: '1 1 260px' },
  itemLabel: { fontSize: 15 },
  looksFor: { margin: 0, fontSize: 13, color: '#64748B', lineHeight: 1.5 },
  thumb: { width: 180, height: 130, objectFit: 'cover', borderRadius: 8, border: '1px solid #E2E8F0' },
  thumbSmall: { width: 96, height: 72, objectFit: 'cover', borderRadius: 6, border: '1px solid #E2E8F0' },
  noFile: { width: 180, height: 130, display: 'grid', placeItems: 'center', borderRadius: 8, background: '#F1F5F9', color: '#94A3B8', fontSize: 13 },
  gallery: { display: 'flex', gap: 8, flexWrap: 'wrap' },
  verdictRow: { display: 'flex', gap: 8 },
  verdict: { padding: '6px 14px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', color: '#475569' },
  verdictYes: { borderColor: '#16A34A', background: '#DCFCE7', color: '#166534' },
  verdictNo: { borderColor: '#DC2626', background: '#FEE2E2', color: '#991B1B' },
  footer: { display: 'flex', flexDirection: 'column', gap: 10 },
  scoreLabel: { display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, fontWeight: 600, color: '#334155' },
  scoreInput: { width: 90, padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 14 },
  textarea: { width: '100%', padding: 10, borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 14, fontFamily: 'inherit', resize: 'vertical' },
  actions: { display: 'flex', gap: 10, flexWrap: 'wrap' },
  primary: { padding: '10px 18px', borderRadius: 8, border: 'none', background: '#004AAD', color: '#fff', fontSize: 14, fontWeight: 600, cursor: 'pointer' },
  secondary: { padding: '10px 18px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', color: '#334155', fontSize: 14, fontWeight: 600, cursor: 'pointer' },
  busy: { opacity: 0.6, cursor: 'wait' },
  disabled: { opacity: 0.5, cursor: 'not-allowed' }
};
