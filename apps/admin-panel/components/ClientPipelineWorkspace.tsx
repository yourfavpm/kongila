import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { apiFetch } from '../lib/apiFetch';
import { paginate, pageSummary, readFilters, queryHasFilters
} from '@kongila/analytics';
import {
  WorkspaceHeader, MetricRow, FilterBar, FilterSelect, ErrorBanner, EmptyState,
  TableSkeleton, TableShell, TableFooter, StandingPill, NotSet,
  input, quietButton, inlineLink, td, muted
} from './workspace/kit';
import type { Tone } from './workspace/kit';
import {
  clientStanding,
  STANDINGS,
  clientMetrics,
  matchesClientFilters,
  sortClients,
  distinctValues,
  clientsToCsv,
  csvFileName,
  hasClientFilters,
  EMPTY_CLIENT_FILTERS,
  type ClientFilters,
  type ClientSort
} from '@kongila/analytics';

/**
 * Client companies.
 *
 * What it replaces: a table built from the /api/db snapshot, with three
 * columns that were not real.
 *
 *   Monthly Rev.   `org.monthlyRevenue || 0` against a column organizations
 *                  does not have, so every company showed zero.
 *   Health         `org.healthScore || 100`, so every company scored exactly
 *                  100 and read "Healthy".
 *   Last Activity  fell back to created_at — the join date under a heading
 *                  that said activity.
 *
 * Two of the three filters had no value and no onChange; they were markup.
 * Export CSV had no handler.
 *
 * All of it was avoidable: /api/clients already existed and already computed
 * monthly revenue from live contracts, outstanding invoices, member counts
 * and request counts, scoped so an account manager sees their own portfolio.
 * The tab simply was not using it. It does now.
 *
 * Health is a standing rather than a score — see the reasoning in
 * analytics/clients.ts. Each one shows the facts it was read from.
 */

const PAGE_SIZE = 25;

const STANDING_TONE: Record<string, Tone> = {
  attention: { fg: '#991B1B', bg: 'rgba(239,68,68,0.08)', border: 'rgba(239,68,68,0.28)' },
  unowned: { fg: '#92400E', bg: 'rgba(245,158,11,0.08)', border: 'rgba(245,158,11,0.28)' },
  engaged: { fg: '#1D4ED8', bg: '#EFF6FF', border: '#BFDBFE' },
  active: { fg: '#047857', bg: 'rgba(16,185,129,0.08)', border: 'rgba(16,185,129,0.26)' },
  dormant: { fg: 'var(--text-muted)', bg: 'var(--bg-tertiary)', border: 'var(--border-glass)' },
  inactive: { fg: 'var(--text-muted)', bg: 'var(--bg-tertiary)', border: 'var(--border-glass)' }
};

export default function ClientPipelineWorkspace({
  onOpenClient,
  onNavigate,
  formatMoney,
  permissions = [],
  urlQuery,
  onQueryConsumed
}: {
  onOpenClient: (client: any) => void;
  onNavigate?: (tab: string, query?: Record<string, string>) => void;
  formatMoney: (value: number) => string;
  permissions?: string[];
  /** The page's query string, so a link can arrive carrying a filter. */
  urlQuery?: Record<string, unknown>;
  /** Called once after the filters have been seeded, to clear them from the URL. */
  onQueryConsumed?: () => void;
}) {
  const [clients, setClients] = useState<any[]>([]);
  const [managers, setManagers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  /**
   * Filters start from the URL.
   *
   * The dashboard links here carrying the filter its number stood for.
   * This screen used to start empty and drop it, so the link landed the
   * operator on an unfiltered list and left them to find the rows
   * themselves.
   */
  const [filters, setFilters] = useState<ClientFilters>(
    () => readFilters(EMPTY_CLIENT_FILTERS, (urlQuery || {}) as any)
  );

  /*
   * Then the parameters are cleared, once.
   *
   * They have done their job the moment the filters are seeded. Leaving
   * them in the address bar means that after the operator changes a
   * filter the URL describes a view they are no longer looking at — and a
   * refresh would quietly put the old one back.
   */
  useEffect(() => {
    if (onQueryConsumed && queryHasFilters(EMPTY_CLIENT_FILTERS, (urlQuery || {}) as any)) onQueryConsumed();
    // Once, on arrival: re-running on every query change would fight the
    // clear it performs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [sort, setSort] = useState<ClientSort>('standing');
  const [page, setPage] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [list, directory] = await Promise.all([
        apiFetch('/api/clients'),
        apiFetch('/api/clients?view=managers')
      ]);
      const body = await list.json().catch(() => ({}));
      if (!list.ok) throw new Error(body?.error || 'The client list could not be loaded.');
      setClients(Array.isArray(body.clients) ? body.clients : (Array.isArray(body) ? body : []));

      // listAssignableManagers answers { users: [...] }, not { managers }.
      // The directory is a convenience for one filter, so a failure here
      // leaves the filter short rather than taking the page down.
      const directoryBody = await directory.json().catch(() => ({}));
      if (directory.ok) {
        setManagers(Array.isArray(directoryBody.users) ? directoryBody.users : []);
      }
    } catch (cause: any) {
      // Never an empty table on a failure. "No client organizations" when
      // the read died is a sentence an operator will believe.
      setError(cause?.message || 'The client list could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setPage(0); }, [filters, sort]);

  const metrics = useMemo(() => clientMetrics(clients), [clients]);
  const industries = useMemo(() => distinctValues(clients, 'industry'), [clients]);
  const countries = useMemo(() => distinctValues(clients, 'country'), [clients]);

  const visible = useMemo(
    () => sortClients(clients.filter(client => matchesClientFilters(client, filters)), sort),
    [clients, filters, sort]
  );

  // Clamped in the calculation, so filtering while on a later page never
  // paints an empty table for a render.
  const paged = paginate(visible, page, PAGE_SIZE);

  const patch = (next: Partial<ClientFilters>) => setFilters(current => ({ ...current, ...next }));

  /**
   * Exports what is on screen, not everything.
   *
   * Somebody who filters and then exports wants the filtered set; handing
   * them the whole platform is a second job for them to do in Excel.
   */
  const exportCsv = () => {
    const csv = clientsToCsv(visible);
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = csvFileName();
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ padding: '4px 0 40px' }}>
      <WorkspaceHeader
        title="Client Pipeline"
        subtitle="Every client company, what they are spending, what they owe and who owns the account."
        actions={
          <>
            <button type="button" onClick={() => void load()} style={quietButton}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
            <button
              type="button"
              onClick={exportCsv}
              disabled={visible.length === 0}
              style={{ ...quietButton, opacity: visible.length === 0 ? 0.5 : 1 }}
              title={hasClientFilters(filters)
                ? `Exports the ${visible.length} companies matching your filters`
                : 'Exports every company'}
            >
              Export CSV
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {/* ── The numbers, and every one of them a filter ───────────── */}
      <MetricRow
        activeKey={hasClientFilters(filters) ? filters.standing || '' : 'all'}
        onPick={key => (key === 'all'
          ? setFilters(EMPTY_CLIENT_FILTERS)
          : patch({ standing: filters.standing === key ? '' : key }))}
        metrics={[
          { key: 'all', label: 'Companies', value: metrics.total },
          { key: 'active', label: 'Active', value: metrics.active },
          { key: 'engaged', label: 'In pipeline', value: metrics.inPipeline },
          { key: 'unowned', label: 'No owner', value: metrics.unowned, warn: metrics.unowned > 0 },
          { key: 'attention', label: 'Owing', value: metrics.overdue, warn: metrics.overdue > 0 },
          // A sum, not a set of rows — so it reads, and does not filter.
          { key: 'revenue', label: 'Billed monthly', value: formatMoney(metrics.monthlyRevenue), readOnly: true,
            hint: metrics.outstanding > 0 ? `${formatMoney(metrics.outstanding)} outstanding` : undefined }
        ]}
      />

      {/* ── Filters that are wired to something ───────────────────── */}
      <FilterBar>
        <input
          type="search"
          value={filters.search || ''}
          onChange={event => patch({ search: event.target.value })}
          placeholder="Company, contact, email, industry or owner"
          aria-label="Search client companies"
          style={{ ...input, flex: '1 1 260px', minWidth: 220 }}
        />

        <FilterSelect label="Any standing" value={filters.standing}
          onChange={value => patch({ standing: value })}
          options={STANDINGS.map(entry => ({ value: entry.key, label: entry.label }))} />

        <FilterSelect label="Any account manager" value={filters.managerId}
          onChange={value => patch({ managerId: value })}
          extra={{ value: 'unassigned', label: 'Unassigned' }}
          options={managers.map((manager: any) => ({
            value: String(manager.id), label: manager.name || manager.email
          }))} />

        <FilterSelect label="Any industry" value={filters.industry} hideWhenSingle
          onChange={value => patch({ industry: value })} options={industries} maxWidth={170} />

        <FilterSelect label="Any country" value={filters.country} hideWhenSingle
          onChange={value => patch({ country: value })} options={countries} maxWidth={160} />

        <select value={sort} onChange={e => setSort(e.target.value as ClientSort)}
          aria-label="Sort" style={{ ...input, width: 'auto' }}>
          <option value="standing">Needs doing first</option>
          <option value="name">Name</option>
          <option value="revenue">Monthly billed</option>
          <option value="outstanding">Outstanding</option>
          <option value="hires">Active hires</option>
          <option value="requests">Open requests</option>
          <option value="newest">Newest</option>
        </select>

        {hasClientFilters(filters) && (
          <button type="button" onClick={() => setFilters(EMPTY_CLIENT_FILTERS)} style={quietButton}>
            Clear filters
          </button>
        )}
      </FilterBar>

      {loading && clients.length === 0 && !error ? (
        <TableSkeleton />
      ) : clients.length === 0 && !error ? (
        <EmptyState
          title="No client companies yet"
          body="A company appears here once somebody signs up and completes their company profile."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          title="Nothing matches those filters"
          body="Widen the search, or clear the filters to see every company again."
          action={{ label: 'Clear filters', onClick: () => setFilters(EMPTY_CLIENT_FILTERS) }}
        />
      ) : (
        <>
          <TableShell minWidth={1050} headers={[
            'Organisation', 'Primary contact', 'Account manager', 'Standing',
            'Open requests', 'Active hires', 'Billed monthly', 'Outstanding', ''
          ]}>
            {paged.rows.map(client => {
                  const standing = clientStanding(client);
                  const tone = STANDING_TONE[standing.key];
                  return (
                    <tr key={client.id} style={{ borderTop: '1px solid var(--border-glass)' }}>
                      <td style={td}>
                        <button type="button" onClick={() => onOpenClient(client)}
                          style={{ ...inlineLink, fontWeight: 700, fontSize: 13.5, textAlign: 'left' }}>
                          {client.name}
                        </button>
                        <div style={muted}>
                          {[client.industry, client.country].filter(Boolean).join(' · ') || '—'}
                          {client.memberCount > 1 ? ` · ${client.memberCount} members` : ''}
                        </div>
                      </td>

                      <td style={td}>
                        {client.primaryContactName || <NotSet />}
                        {(client.primaryContactEmail || client.contactEmail) && (
                          <div style={muted}>
                            <a href={`mailto:${client.primaryContactEmail || client.contactEmail}`}
                              style={{ color: 'inherit', textDecoration: 'none' }}>
                              {client.primaryContactEmail || client.contactEmail}
                            </a>
                          </div>
                        )}
                      </td>

                      <td style={{ ...td, color: client.accountManagerName ? undefined : '#B45309' }}>
                        {client.accountManagerName || 'Unassigned'}
                      </td>

                      <td style={td}>
                        {/* The reasons are the tooltip, because a standing
                            nobody can inspect is a score by another name. */}
                        <StandingPill label={standing.label} reasons={standing.reasons} tone={tone} />
                        <div style={{ ...muted, maxWidth: 190 }}>{standing.reasons[0]}</div>
                      </td>

                      <td style={td}>
                        {client.openRequestCount > 0 && onNavigate ? (
                          <button type="button" style={inlineLink}
                            onClick={() => onNavigate('hiring-requests', { clientId: String(client.id) })}>
                            {client.openRequestCount}
                          </button>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>{client.openRequestCount || 0}</span>
                        )}
                        <div style={muted}>{client.requestCount || 0} all time</div>
                      </td>

                      <td style={{ ...td, fontWeight: client.activeContractCount > 0 ? 700 : 400 }}>
                        {client.activeContractCount || 0}
                      </td>

                      <td style={{ ...td, fontWeight: 600 }}>{formatMoney(client.monthlyRevenue || 0)}</td>

                      <td style={{ ...td, color: client.hasOverdueInvoice ? '#B91C1C' : undefined, fontWeight: client.hasOverdueInvoice ? 700 : 400 }}>
                        {client.outstandingInvoiceTotal > 0
                          ? formatMoney(client.outstandingInvoiceTotal)
                          : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                      </td>

                      <td style={{ ...td, textAlign: 'right' }}>
                        <button onClick={() => onOpenClient(client)} className="btn-secondary"
                          style={{ padding: '6px 12px', fontSize: 12, borderRadius: 6, whiteSpace: 'nowrap' }}>
                          Open
                        </button>
                      </td>
                    </tr>
                  );
            })}
          </TableShell>

          <TableFooter
            summary={pageSummary(paged, clients.length)}
            page={paged.page}
            pageCount={paged.pageCount}
            onPage={setPage}
          />
        </>
      )}
    </div>
  );
}
