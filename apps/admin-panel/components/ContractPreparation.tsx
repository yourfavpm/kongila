import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/apiFetch';
import { uploadFile, CONTRACT_FILE_TYPES, fileSizeLabel } from '../lib/uploadFile';

/**
 * Preparing a contract, by upload.
 *
 * Two rows, one per party, each showing the one thing that matters: where
 * that party's document has got to, and the single next step. An operator
 * opening this three weeks later should not have to read a status column and
 * work out what it implies.
 *
 * Attach, send, then wait. The party downloads it, signs it and uploads the
 * signed copy; the operator checks that copy and approves it. When both are
 * approved the contract is executed and moves to the Contracts table, which
 * is the only thing that happens automatically here.
 */

const TONES: Record<string, { bg: string; fg: string; border: string }> = {
  awaiting_upload: { bg: '#F8FAFC', fg: '#475569', border: '#E2E8F0' },
  ready_to_send: { bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' },
  sent: { bg: '#FFFBEB', fg: '#92400E', border: '#FDE68A' },
  returned: { bg: '#F5F3FF', fg: '#6D28D9', border: '#DDD6FE' },
  approved: { bg: '#ECFDF5', fg: '#065F46', border: '#A7F3D0' },
  rejected: { bg: '#FEF2F2', fg: '#991B1B', border: '#FECACA' },
  void: { bg: '#F1F5F9', fg: '#475569', border: '#CBD5E1' }
};

export default function ContractPreparation({
  contractId,
  offerId,
  roleTitle,
  onExecuted,
  onClose,
  onLoaded
}: {
  contractId?: string | null;
  offerId?: string | null;
  roleTitle?: string | null;
  onExecuted?: (contractId: string) => void;
  onClose?: () => void;
  /**
   * The documents, each time they are read.
   *
   * The workspace header offers preview and download, and the signed URLs
   * those need are only issued by this fetch. Handing them up beats the
   * page making the same authenticated call a second time to build two
   * links.
   */
  onLoaded?: (detail: any) => void;
}) {
  const [id, setId] = useState<string | null>(contractId || null);
  const [detail, setDetail] = useState<any | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const load = async (target: string) => {
    try {
      const response = await apiFetch(`/api/contracts/uploads?contractId=${encodeURIComponent(target)}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'That contract could not be loaded.');
      setDetail(body);
      onLoaded?.(body);
      setError('');
      if (body.warnings?.length) setNotice(body.warnings);
    } catch (cause: any) {
      setError(cause?.message || 'That contract could not be loaded.');
    }
  };

  /** Opens the flow for an accepted offer, or picks up the one already open. */
  const start = async () => {
    if (!offerId) return;
    setBusy('start');
    try {
      const response = await apiFetch('/api/contracts/uploads', {
        method: 'POST',
        body: JSON.stringify({ action: 'start', offerId })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'The contract could not be opened.');
      setId(String(body.contract.id));
      await load(String(body.contract.id));
    } catch (cause: any) {
      setError(cause?.message || 'The contract could not be opened.');
    } finally {
      setBusy('');
    }
  };

  useEffect(() => {
    if (id) void load(id);
    else if (offerId) void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, offerId]);

  const act = async (payload: Record<string, any>, failure: string, key: string) => {
    setBusy(key);
    setError('');
    setNotice([]);
    try {
      const response = await apiFetch('/api/contracts/uploads', {
        method: 'POST',
        body: JSON.stringify({ ...payload, contractId: id })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || failure);
      if (id) await load(id);
      if (body.warnings?.length) setNotice(body.warnings);
      if (body.executed && id) {
        setNotice(lines => [
          'Both copies are approved. This contract is now in force and has moved to Contracts.',
          ...lines
        ]);
        onExecuted?.(id);
      }
      return body;
    } catch (cause: any) {
      setError(cause?.message || failure);
      return null;
    } finally {
      setBusy('');
    }
  };

  const attach = async (audience: 'client' | 'talent', file: File) => {
    setBusy(`upload-${audience}`);
    setError('');
    try {
      const uploaded = await uploadFile('contract_issued', file);
      await act({
        action: 'attach',
        audience,
        fileUrl: uploaded.url,
        fileName: uploaded.name,
        fileSize: uploaded.size
      }, 'That file was not attached.', `upload-${audience}`);
    } catch (cause: any) {
      setError(cause?.message || 'That file was not attached.');
      setBusy('');
    }
  };

  const reject = async (audience: 'client' | 'talent') => {
    const done = await act(
      { action: 'reject', audience, reason: rejectReason.trim() },
      'That copy was not sent back.',
      `reject-${audience}`
    );
    if (done) {
      setRejecting(null);
      setRejectReason('');
    }
  };

  const label = (audience: string) => (audience === 'talent' ? 'Candidate' : 'Client');

  const row = (audience: 'client' | 'talent') => {
    const document = (detail?.documents || []).find((entry: any) => entry.audience === audience);
    const state = document?.state || 'awaiting_upload';
    const tone = TONES[state] || TONES.awaiting_upload;
    const working = busy.endsWith(audience);

    return (
      <div key={audience} style={{
        border: `1px solid ${tone.border}`, background: tone.bg,
        borderRadius: 12, padding: '14px 16px', marginBottom: 12
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{ minWidth: 220, flex: 1 }}>
            <div style={{ fontSize: 13.5, fontWeight: 800, color: tone.fg }}>
              {label(audience)} contract
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3, lineHeight: 1.55 }}>
              {document?.stateLabel || 'No contract attached'}
              {document?.daysWithParty != null && document.daysWithParty >= 1
                ? ` · ${document.daysWithParty} day${document.daysWithParty === 1 ? '' : 's'} with them`
                : ''}
            </div>

            {document?.issuedFileName && (
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 6 }}>
                Sent: {document.issuedFileName}
                {document.issuedFileSize ? ` (${fileSizeLabel(document.issuedFileSize)})` : ''}
                {document.issuedDownloadUrl && (
                  <>
                    {' · '}
                    <a href={document.issuedDownloadUrl} target="_blank" rel="noreferrer"
                      style={{ color: 'var(--kongila-blue)', fontWeight: 600 }}>download</a>
                  </>
                )}
              </div>
            )}

            {document?.signedFileName && (
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4 }}>
                Returned: {document.signedFileName}
                {document.signedDownloadUrl && (
                  <>
                    {' · '}
                    <a href={document.signedDownloadUrl} target="_blank" rel="noreferrer"
                      style={{ color: 'var(--kongila-blue)', fontWeight: 600 }}>open the signed copy</a>
                  </>
                )}
              </div>
            )}

            {document?.rejectionReason && (
              <div style={{ fontSize: 11.5, color: '#991B1B', marginTop: 6 }}>
                Sent back: {document.rejectionReason}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {(state === 'awaiting_upload' || state === 'ready_to_send' || state === 'sent') && (
              <label className="btn-secondary" style={{
                fontSize: 12, height: 32, padding: '0 14px', borderRadius: 8,
                display: 'inline-flex', alignItems: 'center', cursor: working ? 'wait' : 'pointer', margin: 0
              }}>
                {working && busy.startsWith('upload') ? 'Uploading…'
                  : state === 'awaiting_upload' ? 'Attach the contract' : 'Replace the file'}
                <input
                  type="file"
                  accept={CONTRACT_FILE_TYPES}
                  disabled={Boolean(busy)}
                  style={{ display: 'none' }}
                  onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void attach(audience, file);
                  }}
                />
              </label>
            )}

            {state === 'ready_to_send' && (
              <button type="button" className="btn-primary" disabled={Boolean(busy)}
                onClick={() => act({ action: 'send', audience }, 'That contract was not sent.', `send-${audience}`)}
                style={{ fontSize: 12, height: 32, padding: '0 14px', borderRadius: 8 }}>
                {busy === `send-${audience}` ? 'Sending…' : `Send to the ${audience === 'talent' ? 'candidate' : 'client'}`}
              </button>
            )}

            {(state === 'sent' || state === 'rejected') && (
              <button type="button" className="btn-secondary" disabled={Boolean(busy)}
                onClick={() => act({ action: 'send', audience }, 'The reminder was not sent.', `send-${audience}`)}
                style={{ fontSize: 12, height: 32, padding: '0 14px', borderRadius: 8 }}>
                {busy === `send-${audience}` ? 'Sending…' : 'Chase it'}
              </button>
            )}

            {state === 'returned' && (
              <>
                <button type="button" className="btn-primary" disabled={Boolean(busy)}
                  onClick={() => act({ action: 'approve', audience }, 'That copy was not approved.', `approve-${audience}`)}
                  style={{ fontSize: 12, height: 32, padding: '0 14px', borderRadius: 8 }}>
                  {busy === `approve-${audience}` ? 'Approving…' : 'Approve'}
                </button>
                <button type="button" className="btn-secondary" disabled={Boolean(busy)}
                  onClick={() => { setRejecting(audience); setRejectReason(''); }}
                  style={{ fontSize: 12, height: 32, padding: '0 14px', borderRadius: 8, color: '#B91C1C', borderColor: '#FCA5A5' }}>
                  Send it back
                </button>
              </>
            )}
          </div>
        </div>

        {rejecting === audience && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${tone.border}` }}>
            <label className="form-label" style={{ fontSize: 11.5 }}>
              What is wrong with it? They are shown this.
            </label>
            <textarea
              rows={2}
              value={rejectReason}
              onChange={event => setRejectReason(event.target.value)}
              placeholder="The last page is missing, so the signature block is not there."
              className="kongila-input"
              style={{ width: '100%', padding: 10, borderRadius: 8, fontSize: 12.5 }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" className="btn-primary" disabled={!rejectReason.trim() || Boolean(busy)}
                onClick={() => reject(audience)}
                style={{ fontSize: 12, height: 30, padding: '0 14px', borderRadius: 8 }}>
                Send it back
              </button>
              <button type="button" className="btn-secondary" onClick={() => setRejecting(null)}
                style={{ fontSize: 12, height: 30, padding: '0 14px', borderRadius: 8 }}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 800 }}>
            Contract{roleTitle || detail?.roleTitle ? ` — ${roleTitle || detail?.roleTitle}` : ''}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3, lineHeight: 1.55, maxWidth: 520 }}>
            Upload each party's contract and send it. They download it, sign it and upload the
            signed copy; you check it and approve. When both are approved the contract is in force.
          </div>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} className="btn-secondary"
            style={{ fontSize: 12, height: 30, padding: '0 12px', borderRadius: 8 }}>Close</button>
        )}
      </div>

      {error && (
        <div role="alert" style={{ background: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA', borderRadius: 10, padding: 12, marginBottom: 12, fontSize: 12.5 }}>
          {error}
        </div>
      )}

      {notice.length > 0 && (
        <div role="status" style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', color: '#075985', borderRadius: 10, padding: '11px 13px', marginBottom: 12, fontSize: 12.5, lineHeight: 1.6 }}>
          {notice.map((line, index) => <div key={index}>{line}</div>)}
        </div>
      )}

      {!id && !error && (
        <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
          {busy === 'start' ? 'Opening the contract…' : 'No contract has been opened for this offer yet.'}
        </p>
      )}

      {id && !detail && !error && <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Loading…</p>}

      {detail && (
        <>
          {row('client')}
          {row('talent')}

          <div style={{
            fontSize: 12.5, lineHeight: 1.6, padding: '11px 13px', borderRadius: 10,
            background: detail.executed ? '#ECFDF5' : 'var(--bg-secondary)',
            border: `1px solid ${detail.executed ? '#A7F3D0' : 'var(--border-glass)'}`,
            color: detail.executed ? '#065F46' : 'var(--text-secondary)'
          }}>
            {detail.executed
              ? 'Both parties have signed and both copies are approved. This contract is in force and can be invoiced.'
              : detail.outstanding
                ? `Waiting on: ${detail.outstanding}.`
                : 'Nothing outstanding.'}
          </div>
        </>
      )}
    </div>
  );
}
