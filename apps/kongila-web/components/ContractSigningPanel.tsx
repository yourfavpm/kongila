import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/apiFetch';
import { uploadFile, CONTRACT_FILE_TYPES, fileSizeLabel } from '../lib/uploadFile';

/**
 * A party's own contract: download it, sign it, send it back.
 *
 * Identical work for a client and for a candidate, so it is one component.
 * The server decides which document this person is entitled to, so nothing
 * here chooses — asking the browser which party it is would make the answer
 * the browser's to give.
 *
 * Three states worth distinguishing, and the screen says which plainly
 * rather than showing a status word: it is waiting for you, it is with
 * Kongila, or it is done.
 */
export default function ContractSigningPanel({
  contractId,
  roleTitle,
  onReturned
}: {
  contractId: string;
  roleTitle?: string | null;
  onReturned?: () => void;
}) {
  const [detail, setDetail] = useState<any | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  const load = async () => {
    try {
      const response = await apiFetch(
        `/api/contracts/signing?contractId=${encodeURIComponent(contractId)}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Your contract could not be loaded.');
      setDetail(body);
      setError('');
    } catch (cause: any) {
      setError(cause?.message || 'Your contract could not be loaded.');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [contractId]);

  const mine = (detail?.documents || [])[0];
  const state = mine?.state || null;

  const submit = async (file: File) => {
    setBusy(true);
    setError('');
    setDone('');
    try {
      const uploaded = await uploadFile('contract_signed', file);
      const response = await apiFetch('/api/contracts/signing', {
        method: 'POST',
        body: JSON.stringify({
          contractId,
          fileUrl: uploaded.url,
          fileName: uploaded.name,
          fileSize: uploaded.size
        })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Your signed contract was not uploaded.');
      setDone('Your signed contract is in. Kongila will check it and confirm.');
      await load();
      onReturned?.();
    } catch (cause: any) {
      setError(cause?.message || 'Your signed contract was not uploaded.');
    } finally {
      setBusy(false);
    }
  };

  if (error && !detail) {
    return (
      <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', borderRadius: 14, padding: '16px 18px', fontSize: 13.5 }}>
        {error}
      </div>
    );
  }

  if (!detail) {
    return <div style={{ fontSize: 13.5, color: '#64748B' }}>Loading your contract…</div>;
  }

  if (!mine) {
    return (
      <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 14, padding: '18px 20px', fontSize: 13.5, color: '#475569' }}>
        No contract has been sent to you for this engagement yet. You will get an email the moment
        one is.
      </div>
    );
  }

  const waitingOnYou = state === 'sent' || state === 'rejected';
  const withKongila = state === 'returned';
  const complete = state === 'approved';

  const tone = complete
    ? { bg: 'rgba(16,185,129,0.08)', border: 'rgba(16,185,129,0.35)', fg: '#065F46' }
    : waitingOnYou
      ? { bg: 'rgba(20,85,192,0.06)', border: 'rgba(20,85,192,0.3)', fg: '#1455C0' }
      : { bg: '#F8FAFC', border: '#E2E8F0', fg: '#475569' };

  return (
    <div style={{ background: tone.bg, border: `1px solid ${tone.border}`, borderRadius: 16, padding: '20px 22px' }}>
      <div style={{ fontSize: 16, fontWeight: 800, color: tone.fg }}>
        {complete ? 'Your contract is complete'
          : waitingOnYou ? 'Your contract is ready to sign'
          : withKongila ? 'Your signed contract is with Kongila'
          : 'Your contract'}
        {roleTitle || detail.roleTitle ? ` — ${roleTitle || detail.roleTitle}` : ''}
      </div>

      <p style={{ margin: '7px 0 0', fontSize: 13.5, color: '#475569', lineHeight: 1.6, maxWidth: 560 }}>
        {complete
          ? 'Both sides have signed and it is in force. Your copy is below whenever you need it.'
          : waitingOnYou
            ? 'Download it, read it in full, sign it, then upload the signed copy here.'
            : withKongila
              ? 'We have your signed copy and are checking it. You will hear from us shortly.'
              : 'This contract has not been sent to you yet.'}
      </p>

      {state === 'rejected' && mine.rejectionReason && (
        <div style={{ marginTop: 12, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.28)', borderRadius: 10, padding: '11px 13px', fontSize: 13, color: '#991B1B', lineHeight: 1.55 }}>
          <strong>Your previous copy could not be accepted.</strong><br />{mine.rejectionReason}
        </div>
      )}

      {error && (
        <div role="alert" style={{ marginTop: 12, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.28)', borderRadius: 10, padding: '11px 13px', fontSize: 13, color: '#991B1B' }}>
          {error}
        </div>
      )}

      {done && (
        <div role="status" style={{ marginTop: 12, background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.3)', borderRadius: 10, padding: '11px 13px', fontSize: 13, color: '#065F46' }}>
          {done}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        {mine.issuedDownloadUrl && (
          <a
            href={mine.issuedDownloadUrl}
            target="_blank"
            rel="noreferrer"
            style={{
              background: '#1455C0', color: '#fff', border: 0, borderRadius: 10,
              padding: '11px 18px', fontWeight: 800, fontSize: 13, cursor: 'pointer',
              textDecoration: 'none', display: 'inline-flex', alignItems: 'center'
            }}
          >
            Download the contract
          </a>
        )}

        {mine.canReturn && (
          <label style={{
            background: '#10B981', color: '#fff', borderRadius: 10, padding: '11px 18px',
            fontWeight: 800, fontSize: 13, cursor: busy ? 'wait' : 'pointer',
            display: 'inline-flex', alignItems: 'center', margin: 0
          }}>
            {busy ? 'Uploading…' : state === 'rejected' ? 'Upload another signed copy' : 'Upload your signed copy'}
            <input
              type="file"
              accept={CONTRACT_FILE_TYPES}
              disabled={busy}
              style={{ display: 'none' }}
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void submit(file);
              }}
            />
          </label>
        )}

        {mine.signedDownloadUrl && (
          <a href={mine.signedDownloadUrl} target="_blank" rel="noreferrer"
            style={{ fontSize: 12.5, color: '#1455C0', fontWeight: 700 }}>
            See the copy you sent
          </a>
        )}
      </div>

      <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 12, lineHeight: 1.6 }}>
        {mine.issuedFileName && <>Sent to you: {mine.issuedFileName}
          {mine.issuedFileSize ? ` (${fileSizeLabel(mine.issuedFileSize)})` : ''}<br /></>}
        {mine.signedFileName && <>You returned: {mine.signedFileName}<br /></>}
        PDF or Word, up to 25MB.
      </div>
    </div>
  );
}
