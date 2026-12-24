import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { apiFetch } from '../lib/apiFetch';

/**
 * The offer operations centre.
 *
 * What was here: a stack of small cards, each showing a candidate name, a
 * dollar figure and four buttons. No counts, no filters, no search, no way
 * to see what an offer actually said, and the money was printed as
 * "$X per month" whatever the service line, so a project fee and an annual
 * salary both read as monthly rates.
 *
 * Two screens now. An overview that says what needs attention and lets an
 * operator find one offer among hundreds, and a full-page review workspace
 * that shows everything the client submitted in one place, so a decision
 * does not require opening three other modules.
 *
 * Approval and dispatch are two acts here, because they are two decisions.
 * The server refuses a send on an offer nobody approved, and refuses it
 * again if the terms moved after the approval.
 */

const NAVY = '#14213D';
const BLUE = '#1455C0';
const PALE = '#EFF6FF';
const CHARCOAL = '#334155';
const MUTED = '#64748B';
const LINE = '#E2E8F0';

const PAGE_SIZE = 25;

const SERVICE_LABELS: Record<string, string> = {
  placement: 'Direct hire',
  outsourcing: 'Outsourced',
  managed_workforce: 'Managed workforce',
  project: 'Project'
};

const TONE: Record<string, { bg: string; fg: string; border: string }> = {
  pending: { bg: '#F1F5F9', fg: '#475569', border: '#CBD5E1' },
  active: { bg: PALE, fg: BLUE, border: '#BFDBFE' },
  done: { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' },
  dead: { bg: '#FEF2F2', fg: '#991B1B', border: '#FECACA' }
};

/**
 * The six buckets an operator actually works from.
 *
 * Not the ten statuses the record holds. "Awaiting review" and "action
 * required" are both things on somebody's desk today; "declined or expired"
 * is three statuses that all mean the same thing operationally.
 */
const BUCKETS = [
  { key: 'review', label: 'Awaiting review', match: (o: any) => o.stage === 'submitted' },
  { key: 'client', label: 'With the client', match: (o: any) => o.stage === 'revision_requested' },
  { key: 'dispatch', label: 'Approved, not sent', match: (o: any) => o.stage === 'admin_approved' },
  { key: 'talent', label: 'With the candidate', match: (o: any) => o.stage === 'sent_to_talent' },
  { key: 'accepted', label: 'Accepted', match: (o: any) => o.stage === 'accepted' || o.stage === 'contract_active' },
  { key: 'closed', label: 'Declined or expired', match: (o: any) =>
      ['declined', 'admin_declined', 'expired', 'withdrawn'].includes(o.stage) }
] as const;

type BucketKey = typeof BUCKETS[number]['key'] | 'all';

function when(value?: string | null): string {
  if (!value) return '—';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '—';
  return at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function moneyOf(offer: any): string {
  const amount = offer?.amount || {};
  if (!amount.amount) return '—';
  return `${amount.currency} ${Number(amount.amount).toLocaleString()}`;
}

export default function OffersWorkspace({
  openOfferId,
  onOpenOffer
}: {
  /** From the URL, so an email link lands on the right offer. */
  openOfferId?: string | null;
  onOpenOffer?: (id: string | null) => void;
}) {
  const [offers, setOffers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [bucket, setBucket] = useState<BucketKey>('review');
  const [search, setSearch] = useState('');
  const [service, setService] = useState('all');
  const [since, setSince] = useState('');
  const [page, setPage] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await apiFetch('/api/offers');
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'The offer queue could not be loaded.');
      setOffers(Array.isArray(body.offers) ? body.offers : []);
    } catch (cause: any) {
      // A failed request is not an empty queue. Saying "no offers waiting"
      // when the read died is how an operator goes home.
      setError(cause?.message || 'The offer queue could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: offers.length };
    for (const entry of BUCKETS) result[entry.key] = offers.filter(entry.match).length;
    return result;
  }, [offers]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    const cutoff = since ? new Date(since).getTime() : null;
    const rule = BUCKETS.find(entry => entry.key === bucket);

    return offers.filter(offer => {
      if (rule && !rule.match(offer)) return false;
      if (service !== 'all' && offer.serviceLine !== service) return false;
      if (cutoff !== null) {
        const at = new Date(offer.submitted_at || offer.created_at || 0).getTime();
        if (!Number.isFinite(at) || at < cutoff) return false;
      }
      if (!term) return true;
      return [offer.offer_reference, offer.talentName, offer.clientName, offer.role_title, offer.reviewerName]
        .filter(Boolean)
        .some((value: string) => String(value).toLowerCase().includes(term));
    });
  }, [offers, bucket, service, since, search]);

  useEffect(() => { setPage(0); }, [bucket, service, since, search]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const shown = visible.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  if (openOfferId) {
    return (
      <OfferReview
        offerId={openOfferId}
        onBack={() => onOpenOffer?.(null)}
        onChanged={load}
      />
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Offer Queue</h1>
          <p className="page-subtitle">
            Offers from clients, through Kongila&rsquo;s approval to the candidate, and on to the
            contract. An accepted offer is where its contract is prepared.
          </p>
        </div>
        <button onClick={load} className="btn-secondary">
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div style={errorBox}>
          {error}{' '}
          <button type="button" onClick={load} style={inlineLink}>Try again</button>
        </div>
      )}

      <div style={metricRow}>
        {BUCKETS.map(entry => (
          <button
            key={entry.key}
            type="button"
            onClick={() => setBucket(entry.key)}
            aria-pressed={bucket === entry.key}
            style={{
              textAlign: 'left', cursor: 'pointer',
              background: bucket === entry.key ? PALE : '#FFF',
              border: `1px solid ${bucket === entry.key ? BLUE : LINE}`,
              borderRadius: 12, padding: '15px 17px'
            }}
          >
            <div style={{ fontSize: 23, fontWeight: 850, color: NAVY, lineHeight: 1.1 }}>
              {counts[entry.key] ?? 0}
            </div>
            <div style={{ ...microLabel, marginTop: 5 }}>{entry.label}</div>
          </button>
        ))}
      </div>

      <div style={controlRow}>
        <input
          type="search"
          value={search}
          onChange={event => setSearch(event.target.value)}
          placeholder="Reference, candidate, company, role or reviewer"
          style={{ ...input, flex: '1 1 260px', minWidth: 220 }}
        />
        <select value={service} onChange={e => setService(e.target.value)} style={{ ...input, width: 'auto' }}>
          <option value="all">All services</option>
          <option value="placement">Direct hire</option>
          <option value="outsourcing">Outsourced</option>
          <option value="managed_workforce">Managed workforce</option>
          <option value="project">Project</option>
        </select>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: MUTED }}>
          Submitted since
          <input type="date" value={since} onChange={e => setSince(e.target.value)} style={{ ...input, width: 'auto' }} />
        </label>
        <button
          type="button"
          onClick={() => setBucket('all')}
          style={{ ...quietButton, opacity: bucket === 'all' ? 0.5 : 1 }}
        >
          Show every offer ({counts.all})
        </button>
      </div>

      {loading && offers.length === 0 && !error && (
        <div style={emptyBox}>Loading the queue…</div>
      )}

      {!loading && offers.length === 0 && !error && (
        <div style={emptyBox}>
          <div style={{ fontWeight: 800, color: NAVY, marginBottom: 6 }}>No offers yet.</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.7, maxWidth: 480, margin: '0 auto' }}>
            An offer arrives here when a client submits one. You will be emailed the moment one does.
          </div>
        </div>
      )}

      {offers.length > 0 && shown.length === 0 && (
        <div style={emptyBox}>
          Nothing in {BUCKETS.find(entry => entry.key === bucket)?.label.toLowerCase() || 'this view'}
          {search || service !== 'all' || since ? ' matches those filters' : ''}.
        </div>
      )}

      {shown.length > 0 && (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table style={table}>
              <thead>
                <tr style={headRow}>
                  <th style={th}>Reference</th>
                  <th style={th}>Candidate</th>
                  <th style={th}>Client</th>
                  <th style={th}>Engagement</th>
                  <th style={th}>Service</th>
                  <th style={th}>Compensation</th>
                  <th style={th}>Submitted</th>
                  <th style={th}>Status</th>
                  <th style={th}>Reviewer</th>
                  <th style={{ ...th, textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(offer => {
                  const tone = TONE[offer.tone] || TONE.pending;
                  return (
                    <tr key={offer.id} style={{
                      borderTop: `1px solid ${LINE}`,
                      background: offer.isOverdue ? '#FFFBEB' : 'transparent'
                    }}>
                      <td style={td}>
                        <div style={{ fontWeight: 700, color: NAVY }}>
                          {offer.offer_reference || String(offer.id).slice(0, 8)}
                        </div>
                        {offer.isOverdue && (
                          <div style={{ fontSize: 11.5, color: '#B91C1C', fontWeight: 700, marginTop: 2 }}>
                            Overdue since {when(offer.talent_response_deadline)}
                          </div>
                        )}
                      </td>
                      <td style={td}>{offer.talentName}</td>
                      <td style={td}>{offer.clientName}</td>
                      <td style={td}>{offer.role_title}</td>
                      <td style={td}>{SERVICE_LABELS[offer.serviceLine] || offer.service_type || '—'}</td>
                      <td style={td}>
                        <div style={{ fontWeight: 700 }}>{moneyOf(offer)}</div>
                        <div style={{ fontSize: 11.5, color: MUTED }}>{offer.amount?.basis}</div>
                      </td>
                      <td style={td}>{when(offer.submitted_at || offer.created_at)}</td>
                      <td style={td}>
                        <span style={{
                          fontSize: 11.5, fontWeight: 800, padding: '4px 10px', borderRadius: 999,
                          background: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`,
                          whiteSpace: 'nowrap'
                        }}>
                          {offer.stageLabel}
                        </span>
                      </td>
                      <td style={td}>{offer.reviewerName || <span style={{ color: MUTED }}>Unassigned</span>}</td>
                      <td style={{ ...td, textAlign: 'right' }}>
                        {/* One action per row, and it says what it is. An
                            operator should not have to work out which of four
                            buttons applies to the status in the column
                            beside them. */}
                        <button
                          type="button"
                          onClick={() => onOpenOffer?.(String(offer.id))}
                          className={offer.stage === 'submitted' || offer.stage === 'admin_approved'
                            ? 'btn-primary' : 'btn-secondary'}
                          style={{ whiteSpace: 'nowrap' }}
                        >
                          {offer.stage === 'submitted' ? 'Review offer'
                            : offer.stage === 'admin_approved' ? 'Send to candidate'
                            : offer.stage === 'accepted' ? 'Prepare contract'
                            : 'Open'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {pageCount > 1 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 }}>
              <span style={{ fontSize: 13, color: MUTED }}>
                {page * PAGE_SIZE + 1}–{Math.min(visible.length, (page + 1) * PAGE_SIZE)} of {visible.length}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" onClick={() => setPage(p => Math.max(0, p - 1))}
                  disabled={page === 0} style={quietButton}>Previous</button>
                <button type="button" onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))}
                  disabled={page >= pageCount - 1} style={quietButton}>Next</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// The review workspace
// ═══════════════════════════════════════════════════════════════════════════

function OfferReview({ offerId, onBack, onChanged }: any) {
  const [offer, setOffer] = useState<any>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmSend, setConfirmSend] = useState(false);
  const [responseDays, setResponseDays] = useState(5);
  const [internalNote, setInternalNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [detail, history] = await Promise.all([
        apiFetch(`/api/offers?offerId=${encodeURIComponent(offerId)}`),
        apiFetch(`/api/offers/decide?offerId=${encodeURIComponent(offerId)}`)
      ]);
      const body = await detail.json().catch(() => ({}));
      if (!detail.ok) throw new Error(body?.error || 'That offer could not be loaded.');
      setOffer(body.offer);
      const historyBody = await history.json().catch(() => ({}));
      if (history.ok) setEvents(historyBody.events || []);
    } catch (cause: any) {
      setError(cause?.message || 'That offer could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [offerId]);

  useEffect(() => { void load(); }, [load]);

  const act = async (action: string, extra: Record<string, any> = {}) => {
    setBusy(action);
    setError('');
    try {
      const response = await apiFetch('/api/offers/decide', {
        method: 'POST',
        body: JSON.stringify({ offerId, action, internalNote: internalNote || null, ...extra })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'That decision was not saved.');
      setInternalNote('');
      setConfirmSend(false);
      await load();
      await onChanged();
    } catch (cause: any) {
      setError(cause?.message || 'That decision was not saved.');
    } finally {
      setBusy('');
    }
  };

  if (loading && !offer) {
    return (
      <div>
        <button type="button" onClick={onBack} style={backLink}>← Back to the queue</button>
        <div style={emptyBox}>Loading the offer…</div>
      </div>
    );
  }

  if (!offer) {
    return (
      <div>
        <button type="button" onClick={onBack} style={backLink}>← Back to the queue</button>
        <div style={errorBox}>{error || 'That offer could not be found.'}</div>
      </div>
    );
  }

  const tone = TONE[offer.tone] || TONE.pending;
  const amount = offer.amount || {};
  const canApprove = ['submitted', 'revision_requested'].includes(offer.stage);
  const canSend = offer.stage === 'admin_approved';
  const canReturn = ['submitted', 'admin_approved'].includes(offer.stage);
  const canDecline = ['submitted', 'admin_approved', 'revision_requested'].includes(offer.stage);
  const canWithdraw = !['declined', 'admin_declined', 'expired', 'withdrawn', 'accepted', 'contract_active']
    .includes(offer.stage);
  const canPrepareContract = offer.stage === 'accepted';

  /**
   * Open the contract from the accepted offer.
   *
   * The contract carries the offer's own terms: the annual salary for a
   * direct hire, the fee and milestones for a project, the seat count for a
   * managed workforce. Opening it here rather than re-keying it in the
   * Contracts module is the whole point of the handover.
   */
  const prepareContract = async () => {
    setBusy('contract');
    setError('');
    try {
      const response = await apiFetch('/api/contracts/uploads', {
        method: 'POST',
        body: JSON.stringify({ action: 'start', offerId })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'The contract was not opened.');
      const contractId = body?.contract?.id ? String(body.contract.id) : '';
      window.location.href = contractId
        ? `/?tab=contracts&contract=${encodeURIComponent(contractId)}`
        : '/?tab=contracts';
    } catch (cause: any) {
      setError(cause?.message || 'The contract was not opened.');
      setBusy('');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <button type="button" onClick={onBack} style={backLink}>← Back to the queue</button>

      <header style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 260 }}>
          <h1 style={{ margin: 0, color: NAVY, fontSize: 26, fontWeight: 850 }}>
            {offer.role_title || 'Offer'}
          </h1>
          <p style={{ margin: '7px 0 0', color: MUTED, fontSize: 13.5, lineHeight: 1.6 }}>
            {offer.offer_reference ? `${offer.offer_reference} · ` : ''}
            {offer.talentName} · {offer.clientName}
            {offer.serviceLine ? ` · ${SERVICE_LABELS[offer.serviceLine]}` : ''}
            {offer.submitted_at ? ` · submitted ${when(offer.submitted_at)}` : ''}
          </p>
          <p style={{ margin: '5px 0 0', color: MUTED, fontSize: 12.5 }}>
            Reviewer: {offer.reviewerName || 'unassigned'}
            {offer.approvedByName ? ` · approved by ${offer.approvedByName} on ${when(offer.approved_at)}` : ''}
            {offer.sentByName ? ` · sent by ${offer.sentByName} on ${when(offer.sent_to_talent_at)}` : ''}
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

      {error && <div style={errorBox}>{error}</div>}

      {/* ── What to do, at the top, where the decision is made ──────── */}
      <section style={{
        background: '#FFF', border: `1px solid ${canSend || canPrepareContract ? BLUE : LINE}`,
        borderRadius: 12, padding: 22
      }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: NAVY }}>
          {canApprove ? 'Your decision'
            : canSend ? 'Approved. Send it to the candidate.'
            : canPrepareContract ? 'Accepted. The contract is next.'
            : 'Where this offer stands'}
        </h2>
        <p style={{ margin: '0 0 18px', fontSize: 13.5, color: MUTED, lineHeight: 1.65, maxWidth: 640 }}>
          {offer.stageDetail}
        </p>

        {canPrepareContract && (
          <p style={{ margin: '0 0 16px', fontSize: 13, color: MUTED, lineHeight: 1.65, maxWidth: 620 }}>
            Opening the contract carries these terms across: the annual salary for a direct hire,
            the fee and milestones for a project, the seat count for a managed workforce. The
            candidate is not engaged until both sides have signed it.
          </p>
        )}

        {(canApprove || canSend || canReturn || canDecline) && (
          <label style={{ display: 'block', marginBottom: 16 }}>
            <span style={{ ...microLabel, display: 'block', marginBottom: 6 }}>
              Internal note (nobody outside Kongila sees this)
            </span>
            <textarea
              value={internalNote}
              onChange={event => setInternalNote(event.target.value)}
              style={{ ...input, width: '100%', minHeight: 70, resize: 'vertical' }}
              placeholder="Anything the next operator should know"
            />
          </label>
        )}

        {confirmSend ? (
          <div style={{ border: `1px solid ${LINE}`, borderRadius: 10, padding: 18, background: PALE }}>
            {/* The last chance to notice that the wrong candidate is about
                to receive the wrong terms. Everything material, once more,
                before it leaves Kongila. */}
            <div style={{ fontWeight: 800, color: NAVY, marginBottom: 12 }}>
              Check this before it goes out
            </div>
            <Facts rows={[
              ['Candidate', offer.talentName],
              ['Client', offer.clientName],
              ['Service', SERVICE_LABELS[offer.serviceLine] || offer.service_type],
              [amount.label || 'Compensation', amount.amount
                ? `${amount.currency} ${Number(amount.amount).toLocaleString()} ${amount.basis || ''}`.trim()
                : 'Not set'],
              // Approving an offer approves what the candidate takes home,
              // so the reviewer has to be shown it.
              // Typed as a tuple: a bare nested array widens to any[] and the
              // whole rows array stops matching [string, any][].
              ...(offer.takeHome ? [[offer.takeHome.label || 'Monthly take-home', offer.takeHome.amount
                ? `${offer.takeHome.currency} ${Number(offer.takeHome.amount).toLocaleString()} ${offer.takeHome.basis || ''}`.trim()
                : 'Not set'] as [string, any]] : []),
              ['Start date', when(offer.proposed_start_date)],
              ['Seats', offer.seats],
              ['Approved by', offer.approvedByName]
            ]} />

            <label style={{ display: 'block', margin: '16px 0' }}>
              <span style={{ ...microLabel, display: 'block', marginBottom: 6 }}>
                Days the candidate has to answer
              </span>
              <input
                type="number" min={1} max={30} value={responseDays}
                onChange={event => setResponseDays(Number(event.target.value))}
                style={{ ...input, width: 120 }}
              />
            </label>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="btn-primary" disabled={Boolean(busy)}
                onClick={() => act('send', { responseDays })}>
                {busy === 'send' ? 'Sending…' : 'Confirm and send'}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setConfirmSend(false)}>
                Not yet
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {canApprove && (
              <button type="button" className="btn-primary" disabled={Boolean(busy)}
                onClick={() => act('approve')}>
                {busy === 'approve' ? 'Approving…' : 'Approve terms'}
              </button>
            )}
            {canSend && (
              <button type="button" className="btn-primary" onClick={() => setConfirmSend(true)}>
                Send to candidate
              </button>
            )}
            {canReturn && (
              <button type="button" className="btn-secondary" disabled={Boolean(busy)}
                onClick={async () => {
                  const note = window.prompt('What needs changing? The client sees this.');
                  if (note?.trim()) await act('request_revision', { note: note.trim() });
                }}>
                Request clarification
              </button>
            )}
            {canDecline && (
              <button type="button" className="btn-secondary" disabled={Boolean(busy)}
                onClick={async () => {
                  const note = window.prompt('Why are you declining? The client sees this, and it stays on the record.');
                  if (note?.trim()) await act('decline', { note: note.trim() });
                }}>
                Decline offer
              </button>
            )}
            {canPrepareContract && (
              <button type="button" className="btn-primary" disabled={Boolean(busy)}
                onClick={prepareContract}>
                {busy === 'contract' ? 'Opening…' : 'Prepare the contract'}
              </button>
            )}
            {canWithdraw && !canApprove && !canSend && (
              <button type="button" style={quietDanger} disabled={Boolean(busy)}
                onClick={async () => {
                  const reason = window.prompt('Why is this being withdrawn? The candidate is told if they have it.');
                  if (reason !== null) await act('withdraw', { reason: reason || null });
                }}>
                Withdraw
              </button>
            )}
          </div>
        )}

        {canApprove && (
          <p style={{ margin: '16px 0 0', fontSize: 12.5, color: MUTED, lineHeight: 1.6, maxWidth: 620 }}>
            Approving records your name against these terms. It does not send anything — sending is a
            separate step, and if the terms change in between the offer comes back here for approval again.
          </p>
        )}
      </section>

      {/* ── What the client actually submitted ─────────────────────── */}
      <Card title="Client and candidate">
        <Facts rows={[
          ['Company', offer.clientName],
          ['Candidate', offer.talentName],
          ['Hiring request', offer.request?.payload?.title || offer.request?.title],
          ['Entry point', offer.entry_point]
        ]} />
      </Card>

      <Card title="Engagement">
        <Facts rows={[
          ['Job title', offer.role_title],
          ['Service', SERVICE_LABELS[offer.serviceLine] || offer.service_type],
          ['Department', offer.department],
          ['Reports to', offer.reporting_to],
          ['Work arrangement', offer.work_arrangement],
          ['Location', offer.work_location],
          ['Time zone', offer.time_zone],
          ['Working hours', offer.working_hours],
          ['Hours per week', offer.hours_per_week],
          ['Engagement type', offer.engagement_type]
        ]} />
        {offer.engagement_description && <Prose label="Description">{offer.engagement_description}</Prose>}
        {offer.responsibilities && <Prose label="Responsibilities">{offer.responsibilities}</Prose>}
        {offer.required_skills && <Prose label="Required skills">{offer.required_skills}</Prose>}
      </Card>

      <Card title="Compensation">
        <Facts rows={[
          [amount.label || 'Compensation', amount.amount
            ? `${amount.currency} ${Number(amount.amount).toLocaleString()} ${amount.basis || ''}`.trim()
            : null],
          [offer.takeHome?.label || 'Monthly take-home', offer.takeHome?.amount
            ? `${offer.takeHome.currency} ${Number(offer.takeHome.amount).toLocaleString()} ${offer.takeHome.basis || ''}`.trim()
            : null],
          ['Total value', offer.totalValue && offer.totalValue !== amount.amount
            ? `${amount.currency} ${Number(offer.totalValue).toLocaleString()}`
            : null],
          ['Currency', offer.currency],
          ['Payment frequency', offer.payment_period],
          ['Payment model', offer.payment_model],
          ['Start date', offer.proposed_start_date ? when(offer.proposed_start_date) : null],
          ['End date', offer.proposed_end_date ? when(offer.proposed_end_date) : null],
          ['Length', offer.contract_duration_type === 'fixed_term'
            ? `${offer.contract_months || '?'} months` : offer.contract_duration_type],
          ['Probation', offer.probation_months ? `${offer.probation_months} months` : null]
        ]} />
        {offer.benefits && <Prose label="Benefits">{offer.benefits}</Prose>}
      </Card>

      {offer.serviceLine === 'managed_workforce' && (
        <Card title="Team">
          <Facts rows={[
            ['Seats', offer.seats],
            ['Coverage', offer.coverage_requirements]
          ]} />
          {offer.supervision_expectations && <Prose label="Supervision">{offer.supervision_expectations}</Prose>}
        </Card>
      )}

      {offer.serviceLine === 'project' && (
        <Card title="Project and milestones">
          <Facts rows={[
            ['Project fee', offer.project_fee_usd
              ? `${offer.currency || 'USD'} ${Number(offer.project_fee_usd).toLocaleString()}` : null],
            ['Completion', offer.proposed_end_date ? when(offer.proposed_end_date) : null]
          ]} />
          {offer.scope_of_work && <Prose label="Scope of work">{offer.scope_of_work}</Prose>}
          {offer.deliverables && <Prose label="Deliverables">{offer.deliverables}</Prose>}
          <MilestoneCheck
            milestones={offer.milestones || []}
            fee={Number(offer.project_fee_usd) || 0}
            currency={offer.currency || 'USD'}
          />
        </Card>
      )}

      {(offer.special_instructions || offer.client_note_to_admin || offer.client_revision_note) && (
        <Card title="From the client">
          {offer.special_instructions && <Prose label="Special instructions">{offer.special_instructions}</Prose>}
          {offer.client_note_to_admin && <Prose label="Note to Kongila">{offer.client_note_to_admin}</Prose>}
          {offer.client_revision_note && <Prose label="What they changed">{offer.client_revision_note}</Prose>}
        </Card>
      )}

      {(offer.attachments || []).length > 0 && (
        <Card title={`Attachments (${offer.attachments.length})`}>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
            {offer.attachments.map((file: any) => (
              <li key={file.id} style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '10px 12px', border: `1px solid ${LINE}`, borderRadius: 8
              }}>
                <span style={{ fontSize: 13.5, color: CHARCOAL }}>{file.file_name}</span>
                {file.file_url && (
                  <a href={file.file_url} target="_blank" rel="noreferrer" style={inlineLink}>Open</a>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {offer.admin_note_internal && (
        <Card title="Internal notes">
          {/* Internal, and marked so. The client and candidate APIs strip
              this field; nothing here should read as something they can see. */}
          <Prose label="Kongila only">{offer.admin_note_internal}</Prose>
        </Card>
      )}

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
                    {event.from_status && event.to_status && (
                      <span style={{ fontWeight: 500, color: MUTED }}>
                        {' '}· {String(event.from_status).replace(/_/g, ' ')} → {String(event.to_status).replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>
                    {when(event.created_at)}
                    {event.actor_label ? ` · ${event.actor_label}` : ''}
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
    </div>
  );
}

/**
 * Whether the milestones add up to the fee.
 *
 * A reviewer should not have to do this arithmetic. A project whose
 * milestones allocate less than the fee becomes an invoice nobody can raise
 * for the difference, discovered months later.
 */
function MilestoneCheck({ milestones, fee, currency }: any) {
  if (milestones.length === 0) {
    return (
      <div style={{ ...warnBox, marginTop: 16 }}>
        This project offer has no milestones. There is no agreed delivery plan and no agreed payment
        points.
      </div>
    );
  }

  const allocated = milestones.reduce((total: number, row: any) => {
    if (Number(row.amount_usd) > 0) return total + Number(row.amount_usd);
    if (Number(row.percent) > 0) return total + (fee * Number(row.percent)) / 100;
    return total;
  }, 0);

  const gap = fee - allocated;
  const balanced = Math.abs(gap) <= 1;

  return (
    <>
      <ol style={{ margin: '16px 0 0', paddingLeft: 18, display: 'grid', gap: 8 }}>
        {milestones.map((row: any) => (
          <li key={row.id || row.sequence} style={{ fontSize: 13.5, color: CHARCOAL, lineHeight: 1.6 }}>
            <strong style={{ color: NAVY }}>{row.name}</strong>
            {row.due_date ? ` · due ${when(row.due_date)}` : ''}
            {row.amount_usd ? ` · ${currency} ${Number(row.amount_usd).toLocaleString()}` : ''}
            {!row.amount_usd && row.percent ? ` · ${row.percent}%` : ''}
            {row.description && <div style={{ color: MUTED, fontSize: 12.5 }}>{row.description}</div>}
          </li>
        ))}
      </ol>

      {fee > 0 && (
        <div style={{
          marginTop: 14, padding: '12px 14px', borderRadius: 8,
          background: balanced ? PALE : '#FFFBEB',
          border: `1px solid ${balanced ? '#BFDBFE' : '#FDE68A'}`,
          fontSize: 13, color: balanced ? BLUE : '#92400E'
        }}>
          {balanced
            ? `The milestones allocate the whole ${currency} ${fee.toLocaleString()} fee.`
            : gap > 0
              ? `${currency} ${gap.toLocaleString()} of the fee is not allocated to any milestone.`
              : `The milestones allocate ${currency} ${Math.abs(gap).toLocaleString()} more than the fee.`}
        </div>
      )}
    </>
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
    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 16 }}>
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

function Prose({ label, children }: any) {
  return (
    <div style={{ marginTop: 16 }}>
      <div style={microLabel}>{label}</div>
      <p style={{ margin: '5px 0 0', fontSize: 13.5, lineHeight: 1.7, color: CHARCOAL, whiteSpace: 'pre-wrap' }}>
        {children}
      </p>
    </div>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const microLabel: React.CSSProperties = {
  fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
  letterSpacing: '0.05em', color: MUTED
};

const metricRow: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))',
  gap: 10, marginBottom: 18
};

const controlRow: React.CSSProperties = {
  display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 18
};

const input: React.CSSProperties = {
  padding: '9px 12px', borderRadius: 8, border: '1px solid #CBD5E1',
  fontSize: 14, color: NAVY, background: '#FFF', boxSizing: 'border-box', fontFamily: 'inherit'
};

const table: React.CSSProperties = {
  width: '100%', borderCollapse: 'collapse', fontSize: 13.5, minWidth: 1020, background: '#FFF'
};
const headRow: React.CSSProperties = {
  textAlign: 'left', color: MUTED, fontSize: 11,
  textTransform: 'uppercase', letterSpacing: '0.05em'
};
const th: React.CSSProperties = { padding: '10px', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '13px 10px', verticalAlign: 'middle', color: CHARCOAL };

const emptyBox: React.CSSProperties = {
  padding: 40, textAlign: 'center', color: MUTED,
  border: '1px dashed #CBD5E1', borderRadius: 12, background: '#FFF'
};

const errorBox: React.CSSProperties = {
  padding: 14, borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA',
  color: '#991B1B', fontSize: 13.5, lineHeight: 1.6, marginBottom: 16
};

const warnBox: React.CSSProperties = {
  padding: 14, borderRadius: 8, background: '#FFFBEB', border: '1px solid #FDE68A',
  color: '#92400E', fontSize: 13.5, lineHeight: 1.6
};

const inlineLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0,
  color: BLUE, fontSize: 13, fontWeight: 700, cursor: 'pointer', textDecoration: 'none'
};

const backLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0, alignSelf: 'flex-start',
  color: BLUE, fontSize: 13, fontWeight: 700, cursor: 'pointer', marginBottom: 4
};

const quietButton: React.CSSProperties = {
  background: '#FFF', color: CHARCOAL, border: '1px solid #CBD5E1',
  padding: '9px 14px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer'
};

const quietDanger: React.CSSProperties = {
  background: '#FFF', color: '#991B1B', border: '1px solid #FECACA',
  padding: '10px 16px', borderRadius: 8, fontSize: 13.5, fontWeight: 700, cursor: 'pointer'
};
