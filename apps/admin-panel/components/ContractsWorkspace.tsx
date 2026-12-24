import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import {
  CONTRACT_STATES,
  describeContractState,
  LIFECYCLE_STEPS,
  type ContractState
} from '@kongila/workflows';

import { apiFetch } from '../lib/apiFetch';
import ContractPreparation from './ContractPreparation';
import InvoiceBuilder from './InvoiceBuilder';
import EngagementActivationModal from './EngagementActivationModal';

/**
 * Contracts.
 *
 * What this replaces: a table of executed contracts that expanded the
 * selected one underneath itself, calling two API routes — generate and
 * templates — that were withdrawn on 1 December when contracts became
 * uploaded files. The screen in front of the working system was pointing at
 * the system it replaced.
 *
 * Meanwhile the thing an operator actually needed was mounted inline inside
 * the Offer Queue, so "where has that contract got to" meant finding the
 * offer it came from.
 *
 * This is one page for the whole of it. Everything from an accepted offer
 * with nothing attached through to an ended engagement, in one list, with
 * the state derived rather than read off contracts.status — which is
 * 'pending' for everything from "nothing attached" to "waiting on one
 * signature" and told an operator nothing.
 *
 * Opening a contract is a page, not an expansion. The id goes in the query
 * string, so the back button works, a link can be sent to a colleague, and
 * a refresh lands where you were.
 *
 * The two panels inside it are the components that already existed —
 * ContractPreparation for the documents, InvoiceBuilder for the invoice —
 * given a full-width page to live on rather than a strip under a table.
 */

const STATE_TONES: Record<string, { bg: string; fg: string; border: string }> = {
  preparation: { bg: '#F8FAFC', fg: '#475569', border: '#E2E8F0' },
  awaiting_signatures: { bg: '#FFFBEB', fg: '#92400E', border: '#FDE68A' },
  partially_executed: { bg: '#FFF7ED', fg: '#9A3412', border: '#FED7AA' },
  pending_review: { bg: '#F5F3FF', fg: '#6D28D9', border: '#DDD6FE' },
  ready_for_invoice: { bg: '#ECFDF5', fg: '#065F46', border: '#A7F3D0' },
  invoiced: { bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' },
  active: { bg: '#ECFDF5', fg: '#047857', border: '#6EE7B7' },
  ended: { bg: '#F1F5F9', fg: '#475569', border: '#CBD5E1' },
  terminated: { bg: '#FEF2F2', fg: '#991B1B', border: '#FECACA' }
};

/** The metrics across the top. Only states an operator acts on. */
const METRICS: { key: string; label: string }[] = [
  { key: 'all', label: 'All contracts' },
  { key: 'preparation', label: 'Awaiting preparation' },
  { key: 'awaiting_signatures', label: 'Awaiting signatures' },
  { key: 'pending_review', label: 'Pending your review' },
  { key: 'ready_for_invoice', label: 'Ready for invoice' },
  { key: 'active', label: 'Active' }
];

const FILTERS: { key: string; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  ...CONTRACT_STATES.map(state => ({ key: state, label: describeContractState(state) }))
];

/** Rows per page. The server returns up to 500; this is what a screen shows. */
const PAGE_SIZE = 25;

const STEP_LABELS: Record<string, string> = {
  preparation: 'Preparation',
  awaiting_signatures: 'Documents sent',
  partially_executed: 'Partly executed',
  pending_review: 'Admin approval',
  ready_for_invoice: 'Ready to invoice',
  invoiced: 'Invoiced',
  active: 'Active'
};

function when(value?: string | null): string {
  if (!value) return '—';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '—';
  return at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Date and time, for a history where the order and the gap both matter. */
function whenExact(value?: string | null): string {
  if (!value) return '—';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '—';
  return at.toLocaleString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

function money(amount?: number | null, currency?: string | null): string {
  if (amount == null || String(amount).trim() === '') return '—';
  const value = Number(amount);
  if (!Number.isFinite(value)) return '—';
  return `${currency || ''} ${value.toLocaleString()}`.trim();
}

export default function ContractsWorkspace({
  permissions = [],
  requests = [],
  offers = []
}: {
  permissions?: string[];
  // Only for the activation modal, which reads the original intake to
  // prefill the engagement. It works without them, with less filled in.
  requests?: any[];
  offers?: any[];
}) {
  const [rows, setRows] = useState<any[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({ all: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);

  const [filter, setFilter] = useState('open');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);

  // The contract being managed, in the query string: the back button works,
  // the page can be linked to, and a refresh lands where you were.
  //
  // Read from the router rather than from window.location. The Offer Queue
  // switches the tab and pushes the contract id in the same breath, so a
  // component reading the URL once on mount would read it before the push
  // had landed and show the list instead of the contract.
  const router = useRouter();
  const openId = typeof router.query.contract === 'string' ? router.query.contract : null;
  const invoicingId = typeof router.query.invoice === 'string' ? router.query.invoice : null;

  const go = useCallback((next: { contract?: string | null; invoice?: string | null }) => {
    const query: Record<string, string> = { tab: 'contracts' };
    const contract = 'contract' in next ? next.contract : openId;
    const invoice = 'invoice' in next ? next.invoice : invoicingId;
    if (contract) query.contract = contract;
    if (invoice) query.invoice = invoice;
    void router.push({ pathname: '/', query }, undefined, { shallow: true, scroll: false });
  }, [router, openId, invoicingId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await apiFetch('/api/contracts/uploads?view=all');
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Contracts could not be loaded.');
      setRows(body.contracts || []);
      setCounts(body.counts || { all: 0 });
      setWarnings(body.warnings || []);
    } catch (cause: any) {
      setError(cause?.message || 'Contracts could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter(row => {
      if (filter === 'open') {
        if (row.state === 'ended' || row.state === 'terminated') return false;
      } else if (filter !== 'all' && row.state !== filter) {
        return false;
      }
      if (!term) return true;
      return [row.reference, row.clientName, row.talentName, row.roleTitle, row.serviceType]
        .filter(Boolean)
        .some((value: string) => String(value).toLowerCase().includes(term));
    });
  }, [rows, filter, search]);

  // A filter or a search puts you back at the first page: staying on page
  // four of a list that now has one page shows nothing and reads as broken.
  useEffect(() => { setPage(0); }, [filter, search]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const pageRows = visible.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  const openContract = rows.find(row => String(row.id) === String(openId)) || null;

  // ── The invoice workspace ──────────────────────────────────────────────
  if (invoicingId) {
    const contract = rows.find(row => String(row.id) === String(invoicingId));
    return (
      <div>
        <button
          type="button"
          onClick={() => go({ contract: invoicingId, invoice: null })}
          style={backLink}
        >
          ← Back to contract
        </button>
        <h2 style={pageTitle}>
          Invoice {contract?.clientName ? `for ${contract.clientName}` : ''}
        </h2>
        <p style={pageSub}>
          {contract?.roleTitle || 'Engagement'}
          {contract?.reference ? ` · ${contract.reference}` : ''}
        </p>
        {/* The existing builder, full width. Its fields, its totals, its
            branded preview and its API: nothing about how an invoice is
            written changes here, only how much room it has. */}
        <InvoiceBuilder
          layout="page"
          contractId={String(invoicingId)}
          onClose={() => go({ contract: invoicingId, invoice: null })}
          onSaved={() => { void load(); }}
        />
      </div>
    );
  }

  // ── One contract ───────────────────────────────────────────────────────
  if (openId) {
    return (
      <ContractWorkspacePage
        contract={openContract}
        loading={loading}
        requests={requests}
        offers={offers}
        onBack={() => go({ contract: null })}
        onInvoice={() => go({ contract: null, invoice: openId })}
        onChanged={load}
      />
    );
  }

  // ── The list ───────────────────────────────────────────────────────────
  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <h2 style={pageTitle}>Contracts</h2>
        <p style={pageSub}>
          Contract preparation, document execution, approvals and invoicing across every
          service engagement.
        </p>
      </div>

      {warnings.map((warning, index) => (
        <div key={index} style={noticeBox}>{warning}</div>
      ))}
      {error && <div style={{ ...noticeBox, ...errorTone }}>{error}</div>}

      <div style={metricRow}>
        {METRICS.map(metric => {
          const count = metric.key === 'all' ? (counts.all || 0) : (counts[metric.key] || 0);
          const selected = filter === metric.key;
          return (
            <button
              key={metric.key}
              type="button"
              onClick={() => setFilter(metric.key)}
              style={{
                ...metricCard,
                borderColor: selected ? '#1455C0' : 'var(--border-glass)',
                background: selected ? 'var(--kongila-blue-glow, #EFF6FF)' : 'transparent'
              }}
            >
              <div style={metricValue}>{count}</div>
              <div style={metricLabel}>{metric.label}</div>
            </button>
          );
        })}
      </div>

      <div style={controlRow}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {FILTERS.map(option => (
            <button
              key={option.key}
              type="button"
              onClick={() => setFilter(option.key)}
              style={{
                ...chip,
                background: filter === option.key ? '#0F172A' : 'transparent',
                color: filter === option.key ? '#FFF' : 'var(--text-secondary)',
                borderColor: filter === option.key ? '#0F172A' : 'var(--border-glass)'
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={search}
          onChange={event => setSearch(event.target.value)}
          placeholder="Search reference, client, candidate or role"
          className="form-input"
          style={{ minWidth: 280, fontSize: 13 }}
        />
      </div>

      {loading && rows.length === 0 && (
        <div style={emptyBox}>Loading contracts…</div>
      )}

      {!loading && visible.length === 0 && (
        <div style={emptyBox}>
          {rows.length === 0
            ? 'No contracts yet. They begin when an offer is accepted and the contract is prepared.'
            : 'No contracts match that filter.'}
        </div>
      )}

      {visible.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={table}>
            <thead>
              <tr style={headRow}>
                <th style={th}>Contract</th>
                <th style={th}>Client</th>
                <th style={th}>Candidate</th>
                <th style={th}>Service</th>
                <th style={th}>Value</th>
                <th style={th}>Documents</th>
                <th style={th}>Status</th>
                <th style={th}>Updated</th>
                <th style={th}>Next step</th>
                <th style={{ ...th, textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map(row => (
                <tr key={row.id} style={bodyRow}>
                  <td style={td}>
                    <div style={{ fontWeight: 700 }}>{row.roleTitle || 'Contract'}</div>
                    <div style={subtle}>{row.reference}</div>
                  </td>
                  <td style={td}>{row.clientName || '—'}</td>
                  <td style={td}>{row.talentName || '—'}</td>
                  <td style={td}>{row.serviceType || '—'}</td>
                  <td style={td}>{money(row.rateAmount, row.currency)}</td>
                  <td style={td}><DocumentPips documents={row.documents} /></td>
                  <td style={td}><StateChip state={row.state} label={row.stateLabel} /></td>
                  <td style={{ ...td, ...subtle, whiteSpace: 'nowrap' }}>{when(row.updatedAt)}</td>
                  <td style={{ ...td, ...subtle, maxWidth: 220 }}>{row.nextStep}</td>
                  <td style={{ ...td, textAlign: 'right' }}>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ fontSize: 12, padding: '6px 14px', whiteSpace: 'nowrap' }}
                      onClick={() => go({ contract: String(row.id) })}
                    >
                      Manage
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {pageCount > 1 && (
            <div style={pager}>
              <button
                type="button"
                className="btn-secondary"
                disabled={page === 0}
                onClick={() => setPage(value => Math.max(0, value - 1))}
                style={{ fontSize: 12, padding: '6px 12px' }}
              >
                Previous
              </button>
              <span style={subtle}>
                {page * PAGE_SIZE + 1}–{Math.min(visible.length, (page + 1) * PAGE_SIZE)} of {visible.length}
              </span>
              <button
                type="button"
                className="btn-secondary"
                disabled={page >= pageCount - 1}
                onClick={() => setPage(value => Math.min(pageCount - 1, value + 1))}
                style={{ fontSize: 12, padding: '6px 12px' }}
              >
                Next
              </button>
            </div>
          )}

          {rows.length >= 500 && (
            <p style={{ ...subtle, marginTop: 12 }}>
              Showing the 500 most recent contracts. Narrow with a filter or a search to
              reach older ones.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ─── One contract, on its own page ───────────────────────────────────────────

function ContractWorkspacePage({
  contract,
  loading,
  requests,
  offers,
  onBack,
  onInvoice,
  onChanged
}: {
  contract: any | null;
  loading: boolean;
  requests: any[];
  offers: any[];
  onBack: () => void;
  onInvoice: () => void;
  onChanged: () => void;
}) {
  const [activating, setActivating] = useState(false);
  const [activationNote, setActivationNote] = useState('');
  // Handed up by ContractPreparation when it reads the documents, so the
  // header can offer the files without a second authenticated fetch. The
  // links are signed and short-lived, which is why they are not on the
  // list row.
  const [documents, setDocuments] = useState<any[]>([]);
  if (!contract) {
    return (
      <div>
        <button type="button" onClick={onBack} style={backLink}>← Back to contracts</button>
        <div style={emptyBox}>
          {loading ? 'Loading…' : 'That contract could not be found.'}
        </div>
      </div>
    );
  }

  const stepIndex = (LIFECYCLE_STEPS as readonly string[]).indexOf(contract.state);

  return (
    <div>
      <button type="button" onClick={onBack} style={backLink}>← Back to contracts</button>

      <div style={workspaceHeader}>
        <div>
          <h2 style={{ ...pageTitle, marginBottom: 4 }}>{contract.roleTitle || 'Contract'}</h2>
          <div style={subtle}>
            {contract.reference}
            {contract.clientName ? ` · ${contract.clientName}` : ''}
            {contract.talentName ? ` · ${contract.talentName}` : ''}
            {contract.serviceType ? ` · ${contract.serviceType}` : ''}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <StateChip state={contract.state} label={contract.stateLabel} />
          {contract.canInvoice && (
            <button type="button" className="btn-primary" onClick={onInvoice}>
              Generate invoice
            </button>
          )}
          {contract.invoice && (
            <button type="button" className="btn-secondary" onClick={onInvoice}>
              View invoice {contract.invoice.reference}
            </button>
          )}
          <DocumentLinks documents={documents} />
          {/* Activation is a decision, not a consequence. Both copies
              approved makes it possible; an operator makes it happen, and
              an invoice is not a precondition.

              Hidden once an engagement exists. A contract activated ahead
              of its start date keeps the status `fully_signed` on purpose,
              so the state stays `invoiced` and this button went on showing
              as though nothing had happened. Pressing it again did nothing
              — the activation function sees the assignment and returns
              early — while the screen still reported success. */}
          {!contract.engagement
            && contract.state !== 'active'
            && contract.state !== 'ended'
            && contract.state !== 'terminated'
            && (contract.state === 'ready_for_invoice' || contract.state === 'invoiced') && (
            <button type="button" className="btn-primary" onClick={() => setActivating(true)}>
              Activate contract
            </button>
          )}

          {contract.engagement?.scheduled && (
            <span style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '7px 12px', borderRadius: 8, fontSize: 13, fontWeight: 650,
              color: '#1455C0', background: 'rgba(20,85,192,0.08)',
              border: '1px solid rgba(20,85,192,0.2)'
            }}>
              {contract.engagement.startDate
                ? `Starts ${when(contract.engagement.startDate)}`
                : 'Scheduled, start date not confirmed'}
            </span>
          )}
        </div>
      </div>

      {activationNote && (
        <div style={{ ...noticeBox, marginTop: 14 }}>{activationNote}</div>
      )}

      {/* The tracker reflects the state the server derived, not which button
          was pressed last. */}
      <ol style={tracker}>
        {LIFECYCLE_STEPS.map((step, index) => {
          const done = stepIndex > index;
          const current = stepIndex === index;
          return (
            <li key={step} style={{
              ...trackerStep,
              color: current ? '#0F172A' : done ? '#047857' : 'var(--text-muted, #94A3B8)',
              fontWeight: current ? 800 : 600,
              borderBottomColor: current ? '#1455C0' : done ? '#A7F3D0' : 'var(--border-glass)'
            }}>
              <span aria-hidden="true" style={{ marginRight: 6 }}>{done ? '✓' : index + 1}</span>
              {STEP_LABELS[step] || step}
            </li>
          );
        })}
      </ol>

      <div style={factGrid}>
        <Fact label="Service" value={contract.serviceType} />
        <Fact label="Client" value={contract.clientName} />
        <Fact label="Candidate" value={contract.talentName} />
        <Fact label="Agreed rate" value={money(contract.rateAmount, contract.currency)} />
        <Fact label="Rate basis" value={contract.rateType} />
        <Fact label="Billed" value={contract.paymentPeriod} />
        <Fact label="Payment terms" value={
          contract.paymentTermsDays == null ? null : `${contract.paymentTermsDays} days`
        } />
        <Fact label="Start date" value={when(contract.startDate)} />
        <Fact label="Ends" value={contract.endDate ? when(contract.endDate) : 'Open ended'} />
        <Fact label="Accepted offer" value={contract.offerId} />
        <Fact label="Executed" value={when(contract.executedAt)} />
      </div>

      {/* The documents. The component that already did this, given a page. */}
      <div style={{ marginTop: 28 }}>
        <ContractPreparation
          contractId={String(contract.id)}
          roleTitle={contract.roleTitle}
          onExecuted={onChanged}
          onLoaded={detail => setDocuments(detail?.documents || [])}
        />
      </div>

      {/* Why the invoice is not available yet, and which party to chase. */}
      {!contract.canInvoice && contract.invoiceBlockedReason && (
        <div style={{ ...noticeBox, marginTop: 24 }}>
          <strong>Invoice</strong> — {contract.invoiceBlockedReason}
        </div>
      )}

      <ActivityHistory contractId={String(contract.id)} />

      {activating && (
        <EngagementActivationModal
          contract={contract}
          requests={requests}
          offers={offers}
          onClose={() => setActivating(false)}
          onActivated={(result: any) => {
            setActivating(false);
            // Say what the server actually did.
            //
            // This read "Engagement activated" whatever came back. Two cases
            // it was wrong about: a start date in the future, where the
            // assignment is created as `pending_start` and the contract stays
            // `fully_signed` until the morning work begins; and a contract
            // that already had an engagement, where the server changes
            // nothing and returns already_active. Both looked like success
            // and left the operator with an Activate button still on screen
            // and no idea why.
            const started = String(result?.status || '');
            setActivationNote(
              result?.warnings?.length
                ? result.warnings.join(' ')
                : result?.already_active
                ? 'This contract already has an engagement, so nothing changed.'
                : started === 'pending_start'
                ? 'Engagement scheduled. It starts on the confirmed start date, and the contract '
                  + 'moves to active that morning. Until then it stays fully signed.'
                : 'Engagement activated. Billing and payroll now follow its service line and status.'
            );
            // Read it back rather than patching it here: the server decides
            // what the contract became.
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/**
 * What has happened to this contract, in order.
 *
 * The audit entries have been written on every action since the flow was
 * built and read back by nothing. An operator picking a contract up weeks
 * later could see the state it was in and not how it got there, which is
 * the question that comes up when something looks wrong.
 *
 * Loaded when the contract opens, not with the list: a history is what
 * somebody consults, not what they scan.
 */
function ActivityHistory({ contractId }: { contractId: string }) {
  const [entries, setEntries] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || entries) return;
    let active = true;
    (async () => {
      try {
        const response = await apiFetch(
          `/api/contracts/uploads?view=activity&contractId=${encodeURIComponent(contractId)}`
        );
        const body = await response.json().catch(() => ({}));
        if (!active) return;
        if (!response.ok) throw new Error(body?.error || 'The history could not be read.');
        setEntries(body.activity || []);
        if (body.warnings?.length) setError(body.warnings.join(' '));
      } catch (cause: any) {
        if (active) setError(cause?.message || 'The history could not be read.');
      }
    })();
    return () => { active = false; };
  }, [open, entries, contractId]);

  return (
    <div style={{ marginTop: 28, paddingTop: 20, borderTop: '1px solid var(--border-glass)' }}>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        style={{
          background: 'none', border: 'none', padding: 0, cursor: 'pointer',
          fontSize: 14, fontWeight: 800, color: 'var(--text-primary)'
        }}
      >
        {open ? '▾' : '▸'} Activity history
      </button>

      {open && (
        <div style={{ marginTop: 14 }}>
          {error && <div style={{ ...noticeBox, ...errorTone }}>{error}</div>}
          {!entries && !error && <div style={subtle}>Loading…</div>}
          {entries && entries.length === 0 && (
            <div style={subtle}>Nothing recorded against this contract yet.</div>
          )}
          {entries && entries.length > 0 && (
            <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {entries.map(entry => (
                <li key={entry.id} style={activityRow}>
                  <div style={{ minWidth: 140, ...subtle }}>{whenExact(entry.at)}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                      {entry.action}
                      {entry.subject === 'invoice' && (
                        <span style={{ ...subtle, marginLeft: 8, fontWeight: 600 }}>invoice</span>
                      )}
                    </div>
                    {entry.details && (
                      <div style={{ ...subtle, marginTop: 2 }}>{entry.details}</div>
                    )}
                  </div>
                  <div style={{ ...subtle, minWidth: 120, textAlign: 'right' }}>
                    {entry.actor || '—'}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Small pieces ────────────────────────────────────────────────────────────

/**
 * The files, from the header.
 *
 * Both parties' issued contract and, where it has come back, the signed
 * copy. The links are the short-lived signed URLs the documents endpoint
 * issues, never a stored path — a path is a thing people paste to each
 * other, and these documents carry both signatures and the commercial
 * terms.
 */
function DocumentLinks({ documents = [] }: { documents?: any[] }) {
  const links = documents.flatMap(document => {
    const who = document.audience === 'talent' ? 'Candidate' : 'Client';
    return [
      document.issuedDownloadUrl
        ? { key: `${document.audience}-issued`, label: `${who} contract`, href: document.issuedDownloadUrl }
        : null,
      document.signedDownloadUrl
        ? { key: `${document.audience}-signed`, label: `${who} signed copy`, href: document.signedDownloadUrl }
        : null
    ].filter(Boolean) as { key: string; label: string; href: string }[];
  });

  if (links.length === 0) return null;

  return (
    <span style={{ display: 'inline-flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
      {links.map(link => (
        <a
          key={link.key}
          href={link.href}
          target="_blank"
          rel="noreferrer"
          style={{ fontSize: 12, fontWeight: 700, color: '#1455C0', whiteSpace: 'nowrap' }}
        >
          {link.label} ↗
        </a>
      ))}
    </span>
  );
}

function StateChip({ state, label }: { state: ContractState | string; label?: string }) {
  const tone = STATE_TONES[state] || STATE_TONES.preparation;
  return (
    <span style={{
      display: 'inline-block', fontSize: 11, fontWeight: 800, padding: '4px 10px',
      borderRadius: 999, background: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`,
      whiteSpace: 'nowrap'
    }}>
      {label || describeContractState(state as ContractState)}
    </span>
  );
}

/**
 * Both parties at a glance, without a column each.
 *
 * An operator scanning this wants to know whose desk it is on, and a word
 * per party in a narrow cell cannot say that.
 */
function DocumentPips({ documents = [] }: { documents?: any[] }) {
  const colour: Record<string, string> = {
    awaiting_upload: '#CBD5E1',
    ready_to_send: '#93C5FD',
    sent: '#FCD34D',
    returned: '#C4B5FD',
    approved: '#6EE7B7',
    rejected: '#FCA5A5',
    void: '#E2E8F0'
  };
  return (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      {documents.map(document => (
        <span
          key={document.audience}
          title={`${document.audience === 'client' ? 'Client' : 'Candidate'}: ${document.stateLabel}`}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 5,
            fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)'
          }}
        >
          <span style={{
            width: 8, height: 8, borderRadius: '50%',
            background: colour[document.state] || '#CBD5E1'
          }} />
          {document.audience === 'client' ? 'Client' : 'Cand.'}
        </span>
      ))}
    </span>
  );
}

function Fact({ label, value }: { label: string; value?: any }) {
  return (
    <div>
      <div style={{
        fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
        letterSpacing: '0.05em', color: 'var(--text-secondary)', marginBottom: 3
      }}>
        {label}
      </div>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>
        {value == null || value === '' ? '—' : String(value)}
      </div>
    </div>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const pageTitle: React.CSSProperties = {
  fontSize: 20, fontWeight: 800, margin: '0 0 4px 0', color: 'var(--text-primary)'
};
const pageSub: React.CSSProperties = {
  fontSize: 13, color: 'var(--text-secondary)', margin: 0
};
const subtle: React.CSSProperties = { fontSize: 12, color: 'var(--text-secondary)' };

const backLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0, marginBottom: 14,
  color: '#1455C0', fontSize: 13, fontWeight: 700, cursor: 'pointer'
};

const metricRow: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
  gap: 10, marginBottom: 18
};
const metricCard: React.CSSProperties = {
  textAlign: 'left', padding: '12px 14px', borderRadius: 10,
  border: '1px solid var(--border-glass)', cursor: 'pointer'
};
const metricValue: React.CSSProperties = {
  fontSize: 22, fontWeight: 800, color: 'var(--text-primary)', lineHeight: 1.1
};
const metricLabel: React.CSSProperties = {
  fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
  letterSpacing: '0.04em', color: 'var(--text-secondary)', marginTop: 3
};

const controlRow: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  gap: 14, flexWrap: 'wrap', marginBottom: 14
};
const chip: React.CSSProperties = {
  fontSize: 12, fontWeight: 700, padding: '6px 12px', borderRadius: 999,
  border: '1px solid var(--border-glass)', cursor: 'pointer', whiteSpace: 'nowrap'
};

const table: React.CSSProperties = {
  width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 1000
};
const headRow: React.CSSProperties = {
  textAlign: 'left', color: 'var(--text-secondary)', fontSize: 11,
  textTransform: 'uppercase', letterSpacing: '0.05em'
};
const th: React.CSSProperties = { padding: '8px 10px', whiteSpace: 'nowrap' };
const bodyRow: React.CSSProperties = { borderTop: '1px solid var(--border-glass)' };
const td: React.CSSProperties = { padding: '12px 10px', verticalAlign: 'top' };

const pager: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
  gap: 14, padding: '14px 10px 0'
};

const emptyBox: React.CSSProperties = {
  padding: 34, textAlign: 'center', color: 'var(--text-secondary)',
  border: '1px dashed var(--border-glass)', borderRadius: 12
};

const noticeBox: React.CSSProperties = {
  padding: '12px 14px', borderRadius: 10, marginBottom: 14,
  border: '1px solid #FDE68A', background: '#FFFBEB', color: '#92400E', fontSize: 13
};
const errorTone: React.CSSProperties = {
  border: '1px solid #FECACA', background: '#FEF2F2', color: '#991B1B'
};

const workspaceHeader: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
  gap: 16, flexWrap: 'wrap', paddingBottom: 16,
  borderBottom: '1px solid var(--border-glass)'
};

const tracker: React.CSSProperties = {
  display: 'flex', gap: 4, listStyle: 'none', padding: 0,
  margin: '18px 0 24px 0', flexWrap: 'wrap'
};
const trackerStep: React.CSSProperties = {
  fontSize: 12, padding: '8px 12px', borderBottom: '2px solid transparent', flex: '1 1 120px'
};

const activityRow: React.CSSProperties = {
  display: 'flex', gap: 16, alignItems: 'flex-start', padding: '10px 0',
  borderTop: '1px solid var(--border-glass)', flexWrap: 'wrap'
};

const factGrid: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
  gap: 16, padding: '18px 0', borderBottom: '1px solid var(--border-glass)'
};
