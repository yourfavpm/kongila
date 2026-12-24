import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { apiFetch } from '../lib/apiFetch';

/**
 * Offers.
 *
 * Where an offer has got to, who it is waiting on, and what the client has to
 * do about it. Until now a client found this out by going back to Matched
 * Talents and reading a status chip on a candidate card, which says nothing
 * about why an offer has been sitting with Kongila for three days.
 *
 * The statuses shown here are the ones the record actually holds. Nothing
 * reads "sent to the candidate" until somebody at Kongila has sent it, which
 * matters because a client who believes a candidate has an offer stops
 * chasing it.
 */

const NAVY = '#14213D';
const BLUE = '#1455C0';
const PALE = '#EFF6FF';
const CHARCOAL = '#334155';
const MUTED = '#64748B';
const LINE = '#E2E8F0';

type Filter = 'all' | 'action' | 'open' | 'closed';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'action', label: 'Needs you' },
  { key: 'open', label: 'In progress' },
  { key: 'closed', label: 'Closed' },
  { key: 'all', label: 'All' }
];

const TONE: Record<string, { bg: string; fg: string; border: string }> = {
  pending: { bg: '#F1F5F9', fg: '#475569', border: '#CBD5E1' },
  active: { bg: PALE, fg: BLUE, border: '#BFDBFE' },
  done: { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' },
  dead: { bg: '#FEF2F2', fg: '#991B1B', border: '#FECACA' }
};

const SERVICE_LABELS: Record<string, string> = {
  placement: 'Direct hire',
  outsourcing: 'Outsourced',
  managed_workforce: 'Managed workforce',
  project: 'Project'
};

/** Waiting on the client is the only thing that is theirs to act on. */
const needsClient = (offer: any) =>
  offer?.waitingOn === 'client' && offer?.stage !== 'draft';

const isClosed = (offer: any) =>
  ['declined', 'admin_declined', 'expired', 'withdrawn'].includes(String(offer?.stage));

function when(value?: string | null): string {
  if (!value) return '—';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '—';
  return at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ClientOffersPanel({
  onCreateOffer,
  onOpenDraft
}: {
  /** Back to Matched Talents, where an offer actually starts. */
  onCreateOffer?: () => void;
  onOpenDraft?: (offer: any) => void;
}) {
  const [offers, setOffers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('action');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await apiFetch('/api/offers');
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Your offers could not be loaded.');
      setOffers(Array.isArray(body.offers) ? body.offers : []);
    } catch (cause: any) {
      // Never an empty state on a failure. "You have no offers" when the
      // request died is a lie the client will act on.
      setError(cause?.message || 'Your offers could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => ({
    action: offers.filter(needsClient).length,
    open: offers.filter(offer => !isClosed(offer) && !needsClient(offer)).length,
    closed: offers.filter(isClosed).length,
    all: offers.length
  }), [offers]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return offers.filter(offer => {
      if (filter === 'action' && !needsClient(offer)) return false;
      if (filter === 'open' && (isClosed(offer) || needsClient(offer))) return false;
      if (filter === 'closed' && !isClosed(offer)) return false;
      if (!term) return true;
      return [offer.role_title, offer.talent?.full_name, offer.offer_reference]
        .filter(Boolean)
        .some((value: string) => String(value).toLowerCase().includes(term));
    });
  }, [offers, filter, search]);

  const open = offers.find(offer => String(offer.id) === openId) || null;

  if (open) {
    return <OfferDetail offer={open} onBack={() => setOpenId(null)} onChanged={load} onOpenDraft={onOpenDraft} />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <header>
        <h1 style={{ margin: 0, color: NAVY, fontSize: 28, fontWeight: 850 }}>Offers</h1>
        <p style={{ margin: '8px 0 0', color: MUTED, fontSize: 14, lineHeight: 1.65, maxWidth: 680 }}>
          Every offer you have made, where it has got to, and what it is waiting on. Your Kongila
          team reviews each one before the candidate sees it.
        </p>
      </header>

      {error && (
        <div style={errorBox}>
          {error}{' '}
          <button type="button" onClick={load} style={inlineLink}>Try again</button>
        </div>
      )}

      {loading && offers.length === 0 && !error && (
        <div style={emptyBox}>Loading your offers…</div>
      )}

      {!loading && offers.length === 0 && !error && (
        <div style={emptyBox}>
          <div style={{ fontWeight: 800, color: NAVY, marginBottom: 8, fontSize: 15 }}>
            You have not made an offer yet.
          </div>
          <p style={{ fontSize: 13.5, lineHeight: 1.7, maxWidth: 520, margin: '0 auto', color: MUTED }}>
            An offer starts from a candidate you have interviewed. Open Matched Talents, find the
            person, and the Send Offer action is on their card once the interview is marked complete.
          </p>
          {onCreateOffer && (
            <button type="button" onClick={onCreateOffer} style={{ ...primaryButton, marginTop: 18 }}>
              Go to Matched Talents
            </button>
          )}
        </div>
      )}

      {offers.length > 0 && (
        <>
          {counts.action > 0 && (
            <div style={actionBanner}>
              <strong>
                {counts.action === 1
                  ? 'One offer is waiting on you.'
                  : `${counts.action} offers are waiting on you.`}
              </strong>{' '}
              Your Kongila team has asked for a change before these can go to the candidate.
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {FILTERS.map(entry => (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => setFilter(entry.key)}
                  aria-pressed={filter === entry.key}
                  style={{
                    border: `1px solid ${filter === entry.key ? BLUE : LINE}`,
                    background: filter === entry.key ? PALE : '#FFF',
                    color: filter === entry.key ? BLUE : CHARCOAL,
                    borderRadius: 9, padding: '8px 14px',
                    fontWeight: 700, fontSize: 13, cursor: 'pointer'
                  }}
                >
                  {entry.label} ({counts[entry.key]})
                </button>
              ))}
            </div>
            <input
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search by candidate, role or reference"
              style={{ ...input, flex: '1 1 220px', minWidth: 200 }}
            />
          </div>

          {visible.length === 0 ? (
            <div style={emptyBox}>Nothing here.</div>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {visible.map(offer => (
                <OfferRow key={offer.id} offer={offer} onOpen={() => setOpenId(String(offer.id))} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function OfferRow({ offer, onOpen }: any) {
  const tone = TONE[offer.tone] || TONE.pending;
  const amount = offer.amount || {};

  return (
    <button
      type="button"
      onClick={onOpen}
      style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        gap: 16, flexWrap: 'wrap', width: '100%', textAlign: 'left',
        padding: '16px 18px', border: `1px solid ${needsClient(offer) ? '#FDE68A' : LINE}`,
        background: needsClient(offer) ? '#FFFBEB' : '#FFF',
        borderRadius: 11, cursor: 'pointer'
      }}
    >
      <div style={{ minWidth: 220, flex: '1 1 260px' }}>
        <div style={{ fontWeight: 800, color: NAVY, fontSize: 14.5 }}>
          {offer.role_title || 'Untitled offer'}
        </div>
        <div style={{ fontSize: 12.5, color: MUTED, marginTop: 4, lineHeight: 1.5 }}>
          {offer.talent?.full_name || 'Candidate'}
          {offer.serviceLine ? ` · ${SERVICE_LABELS[offer.serviceLine]}` : ''}
          {offer.offer_reference ? ` · ${offer.offer_reference}` : ''}
        </div>
      </div>

      <div style={{ minWidth: 130 }}>
        <div style={microLabel}>{amount.label || 'Compensation'}</div>
        <div style={{ fontSize: 14, fontWeight: 700, color: NAVY, marginTop: 2 }}>
          {amount.amount
            ? `${amount.currency} ${Number(amount.amount).toLocaleString()}`
            : '—'}
        </div>
      </div>

      <div style={{ minWidth: 110 }}>
        <div style={microLabel}>Submitted</div>
        <div style={{ fontSize: 13.5, color: CHARCOAL, marginTop: 2 }}>
          {when(offer.submitted_at || offer.created_at)}
        </div>
      </div>

      <span style={{
        fontSize: 11.5, fontWeight: 800, padding: '5px 12px', borderRadius: 999,
        background: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`,
        whiteSpace: 'nowrap'
      }}>
        {offer.stageLabel}
      </span>
    </button>
  );
}

// ─── One offer ──────────────────────────────────────────────────────────────

function OfferDetail({ offer, onBack, onChanged, onOpenDraft }: any) {
  const [events, setEvents] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const tone = TONE[offer.tone] || TONE.pending;
  const amount = offer.amount || {};

  useEffect(() => {
    (async () => {
      try {
        const response = await apiFetch(`/api/offers/history?offerId=${encodeURIComponent(String(offer.id))}`);
        const body = await response.json().catch(() => ({}));
        if (response.ok) setEvents(body.events || []);
      } catch { /* The history is context, not the page. */ }
    })();
  }, [offer.id]);

  const withdraw = async () => {
    const reason = window.prompt('Why are you withdrawing this offer? The candidate will be told if they already have it.');
    if (reason === null) return;
    setBusy(true);
    setProblem('');
    try {
      const response = await apiFetch('/api/offers', {
        method: 'POST',
        body: JSON.stringify({ action: 'withdraw', offerId: offer.id, reason: reason || null })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'The offer was not withdrawn.');
      await onChanged();
      onBack();
    } catch (cause: any) {
      setProblem(cause?.message || 'The offer was not withdrawn.');
    } finally {
      setBusy(false);
    }
  };

  const canWithdraw = !isClosed(offer) && offer.stage !== 'accepted' && offer.stage !== 'contract_active';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <button type="button" onClick={onBack} style={backLink}>← Back to offers</button>

      <header style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 240 }}>
          <h1 style={{ margin: 0, color: NAVY, fontSize: 26, fontWeight: 850 }}>
            {offer.role_title || 'Untitled offer'}
          </h1>
          <p style={{ margin: '7px 0 0', color: MUTED, fontSize: 13.5 }}>
            {offer.offer_reference ? `${offer.offer_reference} · ` : ''}
            {offer.talent?.full_name || 'Candidate'}
            {offer.serviceLine ? ` · ${SERVICE_LABELS[offer.serviceLine]}` : ''}
          </p>
        </div>
        <span style={{
          fontSize: 12, fontWeight: 800, padding: '7px 14px', borderRadius: 999,
          background: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`,
          alignSelf: 'flex-start', whiteSpace: 'nowrap'
        }}>
          {offer.stageLabel}
        </span>
      </header>

      <div style={{
        padding: 18, borderRadius: 11,
        background: offer.waitingOn === 'client' ? '#FFFBEB' : PALE,
        border: `1px solid ${offer.waitingOn === 'client' ? '#FDE68A' : '#BFDBFE'}`
      }}>
        <div style={{
          fontSize: 13.5, lineHeight: 1.7,
          color: offer.waitingOn === 'client' ? '#92400E' : BLUE
        }}>
          {offer.stageDetail}
        </div>

        {offer.admin_review_note && (
          <div style={{
            marginTop: 14, padding: 14, borderRadius: 8,
            background: '#FFF', border: `1px solid ${LINE}`
          }}>
            <div style={microLabel}>From your Kongila team</div>
            <p style={{ margin: '6px 0 0', fontSize: 13.5, lineHeight: 1.7, color: CHARCOAL }}>
              {offer.admin_review_note}
            </p>
          </div>
        )}

        {offer.waitingOn === 'client' && onOpenDraft && (
          <button
            type="button"
            onClick={() => onOpenDraft(offer)}
            style={{ ...primaryButton, marginTop: 14 }}
          >
            {offer.stage === 'draft' ? 'Finish this offer' : 'Update and resubmit'}
          </button>
        )}
      </div>

      {problem && <div style={errorBox}>{problem}</div>}

      <Card title="Terms">
        <Facts rows={[
          [amount.label || 'Compensation', amount.amount
            ? `${amount.currency} ${Number(amount.amount).toLocaleString()} ${amount.basis || ''}`.trim()
            : null],
          // Direct hire only. takeHome is null on the lines where Kongila
          // pays the candidate and payroll works the net out from the rate.
          [offer.takeHome?.label || 'Monthly take-home', offer.takeHome?.amount
            ? `${offer.takeHome.currency} ${Number(offer.takeHome.amount).toLocaleString()} ${offer.takeHome.basis || ''}`.trim()
            : null],
          ['Total value', offer.totalValue && offer.totalValue !== amount.amount
            ? `${amount.currency} ${Number(offer.totalValue).toLocaleString()}`
            : null],
          ['Seats', offer.seats],
          ['Start date', offer.proposed_start_date ? when(offer.proposed_start_date) : null],
          ['End date', offer.proposed_end_date ? when(offer.proposed_end_date) : null],
          ['Payment frequency', offer.payment_period],
          ['Work arrangement', offer.work_arrangement],
          ['Location', offer.work_location],
          ['Reports to', offer.reporting_to],
          ['Probation', offer.probation_months ? `${offer.probation_months} months` : null]
        ]} />
      </Card>

      <Card title="Progress">
        <Timeline offer={offer} />
      </Card>

      {events.length > 0 && (
        <Card title="History">
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>
            {events.map((event: any) => (
              <li key={event.id} style={{ display: 'flex', gap: 12 }}>
                <span style={{
                  width: 8, height: 8, borderRadius: '50%', background: '#CBD5E1',
                  marginTop: 6, flexShrink: 0
                }} />
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: NAVY, textTransform: 'capitalize' }}>
                    {String(event.event || '').replace(/[._]/g, ' ')}
                  </div>
                  <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>
                    {when(event.created_at)}
                    {event.actor_kind === 'admin' ? ' · Kongila' : ''}
                  </div>
                  {event.note && (
                    <p style={{ margin: '5px 0 0', fontSize: 13, lineHeight: 1.6, color: CHARCOAL }}>
                      {event.note}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {canWithdraw && (
        <div>
          <button type="button" onClick={withdraw} disabled={busy} style={quietDanger}>
            {busy ? 'Withdrawing…' : 'Withdraw this offer'}
          </button>
          <p style={{ margin: '8px 0 0', fontSize: 12.5, color: MUTED, lineHeight: 1.6 }}>
            {offer.stage === 'sent_to_talent'
              ? 'The candidate has this offer. Withdrawing it tells them it is no longer open.'
              : 'This offer has not reached the candidate, so nobody outside Kongila will be told.'}
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * The happy path, with where this offer has got to.
 *
 * Only steps that have actually happened are marked done. A status is not
 * shown before the event behind it, which is the whole reason a client could
 * not previously tell whether a candidate had been sent anything.
 */
function Timeline({ offer }: any) {
  const steps = [
    { key: 'submitted', label: 'Submitted to Kongila', at: offer.submitted_at },
    { key: 'admin_approved', label: 'Approved by Kongila', at: offer.approved_at },
    { key: 'sent_to_talent', label: 'Sent to the candidate', at: offer.sent_to_talent_at },
    { key: 'accepted', label: 'Answered', at: offer.accepted_at || offer.declined_at }
  ];

  const reached = (key: string) => {
    const order = ['submitted', 'admin_approved', 'sent_to_talent', 'accepted'];
    const here = order.indexOf(String(offer.stage));
    const mine = order.indexOf(key);
    if (offer.stage === 'contract_active') return true;
    return here >= 0 && mine >= 0 && mine <= here;
  };

  return (
    <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 14 }}>
      {steps.map(step => {
        const done = reached(step.key) || Boolean(step.at);
        return (
          <li key={step.key} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <span style={{
              width: 18, height: 18, borderRadius: '50%', flexShrink: 0, marginTop: 1,
              background: done ? BLUE : '#FFF',
              border: `2px solid ${done ? BLUE : '#CBD5E1'}`,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              color: '#FFF', fontSize: 10, fontWeight: 900
            }}>
              {done ? '✓' : ''}
            </span>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: done ? NAVY : MUTED }}>
                {step.label}
              </div>
              {step.at && (
                <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>{when(step.at)}</div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ─── Pieces ─────────────────────────────────────────────────────────────────

function Card({ title, children }: any) {
  return (
    <section style={{ background: '#FFF', border: `1px solid ${LINE}`, borderRadius: 12, padding: 22 }}>
      <h2 style={{ margin: '0 0 16px', fontSize: 15.5, fontWeight: 800, color: NAVY }}>{title}</h2>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: [string, any][] }) {
  const shown = rows.filter(([, value]) => value !== null && value !== undefined && value !== '');
  if (shown.length === 0) return <p style={{ fontSize: 13.5, color: MUTED, margin: 0 }}>Nothing recorded.</p>;

  return (
    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 16 }}>
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt style={microLabel}>{label}</dt>
          <dd style={{ margin: '3px 0 0', fontSize: 14, fontWeight: 600, color: NAVY, textTransform: 'capitalize' }}>
            {String(value).replace(/_/g, ' ')}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const microLabel: React.CSSProperties = {
  fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
  letterSpacing: '0.05em', color: MUTED
};

const input: React.CSSProperties = {
  padding: '9px 12px', borderRadius: 8, border: '1px solid #CBD5E1',
  fontSize: 14, color: NAVY, background: '#FFF', boxSizing: 'border-box'
};

const emptyBox: React.CSSProperties = {
  padding: 40, textAlign: 'center', color: MUTED,
  border: '1px dashed #CBD5E1', borderRadius: 12, background: '#FFF'
};

const errorBox: React.CSSProperties = {
  padding: 14, borderRadius: 8, background: '#FEF2F2',
  border: '1px solid #FECACA', color: '#991B1B', fontSize: 13.5, lineHeight: 1.6
};

const actionBanner: React.CSSProperties = {
  padding: 16, borderRadius: 10, background: '#FFFBEB',
  border: '1px solid #FDE68A', color: '#92400E', fontSize: 13.5, lineHeight: 1.65
};

const primaryButton: React.CSSProperties = {
  background: BLUE, color: '#FFF', border: 'none', padding: '11px 20px',
  borderRadius: 8, fontSize: 14, fontWeight: 700, cursor: 'pointer'
};

const inlineLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0,
  color: BLUE, fontSize: 13, fontWeight: 700, cursor: 'pointer'
};

const backLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0, alignSelf: 'flex-start',
  color: BLUE, fontSize: 13, fontWeight: 700, cursor: 'pointer'
};

const quietDanger: React.CSSProperties = {
  background: '#FFF', color: '#991B1B', border: '1px solid #FECACA',
  padding: '10px 18px', borderRadius: 8, fontSize: 13.5, fontWeight: 700, cursor: 'pointer'
};
