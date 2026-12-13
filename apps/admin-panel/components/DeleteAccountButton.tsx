import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/apiFetch';

/**
 * Delete an account, and everything about the person.
 *
 * Shown only to a super admin (checked again on the server). Opens a dialog
 * that says what will go for this kind of account and asks for the email
 * typed back before the delete button works, because nothing brings an
 * account back.
 */

type Kind = 'client' | 'talent' | 'operator';

let sessionRole: Promise<string | null> | null = null;
function currentRole(): Promise<string | null> {
  if (!sessionRole) {
    sessionRole = apiFetch('/api/session')
      .then(res => (res.ok ? res.json() : null))
      .then(body => (body?.role ? String(body.role) : null))
      .catch(() => null);
  }
  return sessionRole;
}

const WHAT_GOES: Record<Kind, string[]> = {
  talent: [
    'Their login, profile, CV, photo and every uploaded document',
    'Vetting results, assessments, matches, interviews and offers',
    'Their contracts (both parties\' copies), invoices raised on them, and payouts',
    'Their messages, support tickets and notifications'
  ],
  client: [
    'Their login, profile, messages, support tickets and notifications',
    'If they are the only member of their company: the company and all its requests, matches, interviews, offers, contracts, invoices and payments',
    'If the company has other members: the company stays, and its records pass to the primary contact or another member'
  ],
  operator: [
    'Their login, roles, notifications and the messages they sent',
    'Clients, candidates and engagements they managed stay, with them removed as manager or supervisor'
  ]
};

export default function DeleteAccountButton({
  userId,
  email,
  name,
  kind,
  onDeleted,
  compact = false
}: {
  userId: string;
  email: string;
  name?: string | null;
  kind: Kind;
  onDeleted?: (result: any) => void;
  compact?: boolean;
}) {
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    currentRole().then(role => {
      if (active) setAllowed(String(role || '').toLowerCase().replace(/\s+/g, '_') === 'super_admin');
    });
    return () => { active = false; };
  }, []);

  if (!allowed || !userId || !email) return null;

  const matches = typed.trim().toLowerCase() === String(email).trim().toLowerCase();
  const who = name || email;

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({ action: 'deleteAccount', userId, confirmEmail: typed.trim() })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || `The account was not deleted (${response.status}).`);
      setOpen(false);
      setTyped('');
      if (body?.warnings?.length) alert(body.warnings.join('\n'));
      onDeleted?.(body);
    } catch (cause: any) {
      setError(cause?.message || 'The account was not deleted.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => { setOpen(true); setTyped(''); setError(''); }}
        style={{
          fontSize: compact ? '11px' : '12px', fontWeight: 700,
          padding: compact ? '4px 10px' : '6px 14px', borderRadius: compact ? '6px' : '8px',
          border: '1px solid #DC2626', background: 'transparent', color: '#DC2626', cursor: 'pointer'
        }}
      >
        Delete account
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}
          onClick={() => !busy && setOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{ width: '100%', maxWidth: '520px', background: 'var(--bg-secondary, #FFFFFF)', color: 'var(--text-primary, #1A2340)', borderRadius: '14px', padding: '24px', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}
          >
            <h2 id="delete-account-title" style={{ margin: '0 0 6px', fontSize: '18px', fontWeight: 800 }}>
              Delete {who}'s account?
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: '13px', color: 'var(--text-secondary, #475569)' }}>
              This cannot be undone. The following is removed for good:
            </p>
            <ul style={{ margin: '0 0 16px', paddingLeft: '18px', fontSize: '13px', lineHeight: 1.6 }}>
              {WHAT_GOES[kind].map(line => <li key={line}>{line}</li>)}
            </ul>
            <p style={{ margin: '0 0 16px', fontSize: '12px', color: 'var(--text-muted, #64748B)' }}>
              The audit log keeps a record that actions happened, with this person's name and email removed.
            </p>
            <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '6px' }}>
              Type <span style={{ fontFamily: 'monospace' }}>{email}</span> to confirm
            </label>
            <input
              value={typed}
              onChange={e => setTyped(e.target.value)}
              autoFocus
              autoComplete="off"
              disabled={busy}
              style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-glass, #CBD5E1)', background: 'var(--bg-tertiary, #F8FAFC)', color: 'inherit', fontSize: '13px', marginBottom: '14px' }}
            />
            {error && <p role="alert" style={{ margin: '0 0 12px', color: '#B91C1C', fontSize: '13px' }}>{error}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button type="button" className="btn-secondary" onClick={() => setOpen(false)} disabled={busy}
                style={{ padding: '8px 16px', borderRadius: '8px', fontSize: '13px' }}>
                Cancel
              </button>
              <button type="button" onClick={run} disabled={!matches || busy}
                style={{
                  padding: '8px 16px', borderRadius: '8px', fontSize: '13px', fontWeight: 700, border: 'none',
                  background: matches && !busy ? '#DC2626' : '#FCA5A5', color: '#FFFFFF',
                  cursor: matches && !busy ? 'pointer' : 'not-allowed'
                }}>
                {busy ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
