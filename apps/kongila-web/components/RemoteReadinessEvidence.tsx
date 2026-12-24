import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/apiFetch';
import { uploadFile } from '../lib/uploadFile';
import {
  REMOTE_READINESS_ITEMS,
  candidateMayUpload,
  missingUploads,
  type RemoteReadinessItemKey,
  type RemoteReadinessRecord
} from '@kongila/matching-engine';

/**
 * Stage 4, as the candidate sees it.
 *
 * Four photographs, uploaded one at a time. Each is sent the moment it is
 * chosen rather than collected and submitted together: people do this on a
 * phone, one photo per trip across the room, and a form that loses the first
 * three because the fourth has not arrived is a form they abandon.
 *
 * The component holds no opinion about whether the candidate may upload — it
 * asks `candidateMayUpload`, which is the same function the server checks
 * with. A disabled button here is a courtesy; the refusal happens on the
 * server either way.
 */

const ACCEPT = 'image/png,image/jpeg,image/webp,image/heic,.heic';

type Props = {
  /** Called after a successful upload so the parent can refresh its own copy. */
  onChange?: (record: RemoteReadinessRecord) => void;
};

export default function RemoteReadinessEvidence({ onChange }: Props) {
  const [record, setRecord] = useState<RemoteReadinessRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<RemoteReadinessItemKey | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const inputs = useRef<Partial<Record<RemoteReadinessItemKey, HTMLInputElement | null>>>({});

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/vetting/remote-readiness');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || 'That could not be loaded.');
      setRecord(body.remoteReadiness || null);
      setNote(body.remoteReadiness?.candidateNote || '');
    } catch (err: any) {
      setError(err?.message || 'That could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const send = useCallback(async (
    uploads: Partial<Record<RemoteReadinessItemKey, { url: string; fileName?: string }>>,
    withNote?: string
  ) => {
    const res = await apiFetch('/api/vetting/remote-readiness', {
      method: 'POST',
      body: JSON.stringify({ uploads, note: withNote })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error || 'That could not be saved.');
    setRecord(body.remoteReadiness);
    onChange?.(body.remoteReadiness);
  }, [onChange]);

  const choose = useCallback(async (key: RemoteReadinessItemKey, file?: File | null) => {
    if (!file) return;
    setError('');
    setBusyKey(key);
    try {
      const uploaded = await uploadFile('remote_readiness_evidence', file);
      await send({ [key]: { url: uploaded.url, fileName: uploaded.name } });
    } catch (err: any) {
      setError(err?.message || 'That photo could not be uploaded.');
    } finally {
      setBusyKey(null);
      const input = inputs.current[key];
      if (input) input.value = '';
    }
  }, [send]);

  if (loading) return <p style={S.muted}>Loading your remote readiness check…</p>;
  if (!record) return <p style={S.muted}>{error || 'Nothing to show yet.'}</p>;

  const mayUpload = candidateMayUpload(record);
  const remaining = missingUploads(record);
  const review = record.review?.items || {};

  return (
    <div style={S.wrap}>
      <header style={S.header}>
        <h3 style={S.title}>Remote readiness</h3>
        <StatusPill status={record.status} />
      </header>

      <Intro record={record} />

      {error && <p style={S.error} role="alert">{error}</p>}

      <ol style={S.list}>
        {REMOTE_READINESS_ITEMS.map(item => {
          const upload = record.uploads?.[item.key];
          const verdict = review[item.key];
          const rejected = verdict?.verdict === 'inadequate';
          const busy = busyKey === item.key;

          return (
            <li key={item.key} style={{ ...S.item, ...(rejected ? S.itemRejected : null) }}>
              <div style={S.itemHead}>
                <strong style={S.itemLabel}>{item.label}</strong>
                {upload && !rejected && <span style={S.done}>Uploaded</span>}
                {rejected && <span style={S.again}>Send again</span>}
              </div>

              <p style={S.instruction}>{item.instruction}</p>

              {rejected && verdict?.note && (
                <p style={S.feedback}>
                  <strong>What we need: </strong>{verdict.note}
                </p>
              )}

              {upload?.url && (
                <a href={upload.url} target="_blank" rel="noopener noreferrer" style={S.thumbLink}>
                  <img src={upload.url} alt={`${item.label} as uploaded`} style={S.thumb} />
                </a>
              )}

              {mayUpload && (
                <label style={{ ...S.button, ...(busy ? S.buttonBusy : null) }}>
                  {busy ? 'Uploading…' : upload ? 'Replace this photo' : 'Choose a photo'}
                  <input
                    ref={el => { inputs.current[item.key] = el; }}
                    type="file"
                    accept={ACCEPT}
                    disabled={busy}
                    onChange={e => choose(item.key, e.target.files?.[0])}
                    style={S.hiddenInput}
                  />
                </label>
              )}
            </li>
          );
        })}
      </ol>

      {mayUpload && (
        <div style={S.noteBlock}>
          <label htmlFor="rr-note" style={S.noteLabel}>
            Anything we should know? Optional.
          </label>
          <textarea
            id="rr-note"
            value={note}
            onChange={e => setNote(e.target.value)}
            onBlur={() => { if (note !== (record.candidateNote || '')) send({}, note).catch(() => {}); }}
            rows={3}
            style={S.textarea}
            placeholder="For example: the generator is shared with the flat downstairs, so I also have a UPS."
          />
        </div>
      )}

      {mayUpload && remaining.length > 0 && (
        <p style={S.muted}>
          {remaining.length} of {REMOTE_READINESS_ITEMS.length} still to upload. They send as you
          choose them, so you can come back and finish later.
        </p>
      )}
    </div>
  );
}

function Intro({ record }: { record: RemoteReadinessRecord }) {
  if (record.status === 'not_requested') {
    return (
      <p style={S.muted}>
        Nothing is needed from you yet. When the team reaches this stage they will ask for a few
        photographs of your working setup, and they will appear here.
      </p>
    );
  }
  if (record.status === 'submitted') {
    return (
      <p style={S.muted}>
        Everything is in and with the team. We will let you know if anything needs another look.
      </p>
    );
  }
  if (record.status === 'approved') {
    return <p style={S.approved}>Your setup has been accepted. Nothing further is needed here.</p>;
  }
  if (record.status === 'changes_requested') {
    return (
      <>
        <p style={S.muted}>
          Thank you for sending those. One or more need replacing before we can move on — only
          the items marked below.
        </p>
        {record.review?.summary && <p style={S.feedback}>{record.review.summary}</p>}
      </>
    );
  }
  return (
    <>
      <p style={S.muted}>
        We need four photographs of where and what you work with. Photos from your phone are fine —
        we are checking that the setup holds up over a working day, not the photography.
      </p>
      {record.requestNote && (
        <p style={S.feedback}><strong>From the team: </strong>{record.requestNote}</p>
      )}
    </>
  );
}

function StatusPill({ status }: { status: RemoteReadinessRecord['status'] }) {
  const map: Record<string, { label: string; bg: string; fg: string }> = {
    not_requested: { label: 'Not started', bg: '#F1F5F9', fg: '#475569' },
    requested: { label: 'Needs your photos', bg: '#FEF3C7', fg: '#92400E' },
    submitted: { label: 'With the team', bg: '#DBEAFE', fg: '#1E40AF' },
    changes_requested: { label: 'Needs another look', bg: '#FEE2E2', fg: '#991B1B' },
    approved: { label: 'Accepted', bg: '#DCFCE7', fg: '#166534' }
  };
  const pill = map[status] || map.not_requested;
  return <span style={{ ...S.pill, background: pill.bg, color: pill.fg }}>{pill.label}</span>;
}

const S: Record<string, React.CSSProperties> = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 16 },
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  title: { margin: 0, fontSize: 18, fontWeight: 700 },
  pill: { padding: '4px 12px', borderRadius: 999, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' },
  muted: { margin: 0, color: '#64748B', fontSize: 14, lineHeight: 1.6 },
  approved: { margin: 0, color: '#166534', fontSize: 14, fontWeight: 600 },
  error: { margin: 0, padding: '10px 14px', borderRadius: 8, background: '#FEE2E2', color: '#991B1B', fontSize: 14 },
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 14 },
  item: { border: '1px solid #E2E8F0', borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 },
  itemRejected: { borderColor: '#FCA5A5', background: '#FFF8F8' },
  itemHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  itemLabel: { fontSize: 15 },
  done: { fontSize: 12, fontWeight: 600, color: '#166534' },
  again: { fontSize: 12, fontWeight: 600, color: '#991B1B' },
  instruction: { margin: 0, fontSize: 14, color: '#475569', lineHeight: 1.6 },
  feedback: { margin: 0, fontSize: 14, color: '#92400E', background: '#FFFBEB', padding: '10px 12px', borderRadius: 8, lineHeight: 1.6 },
  thumbLink: { display: 'block', width: 'fit-content' },
  thumb: { maxWidth: 220, maxHeight: 160, borderRadius: 8, border: '1px solid #E2E8F0', objectFit: 'cover' },
  button: { display: 'inline-block', width: 'fit-content', padding: '9px 16px', borderRadius: 8, background: '#004AAD', color: '#fff', fontSize: 14, fontWeight: 600, cursor: 'pointer' },
  buttonBusy: { opacity: 0.6, cursor: 'wait' },
  hiddenInput: { display: 'none' },
  noteBlock: { display: 'flex', flexDirection: 'column', gap: 6 },
  noteLabel: { fontSize: 14, fontWeight: 600, color: '#334155' },
  textarea: { width: '100%', padding: 12, borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 14, fontFamily: 'inherit', resize: 'vertical' }
};
