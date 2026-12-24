import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { apiFetch } from '../lib/apiFetch';
import {
  STAGES,
  boardStages,
  stageFor,
  normalizeStatus,
  requestTiming,
  durationLabel,
  slaLabel,
  priorityOf,
  needsAttention,
  matchesFilters,
  sortRequests,
  orderWithinStage,
  requestMetrics,
  filtersForMetric,
  requestReference,
  hasActiveFilters,
  EMPTY_FILTERS,
  VALID_REQUEST_TRANSITIONS,
  explainTransition,
  coerceRequestStatus,
  type RequestFilters,
  type SortKey
} from '@kongila/workflows';
// These live in shared-types, not workflows. The admin page and the request
// detail page both import them from here.
import { requestTitle, requestRoles, requestHeadcount, isMultiRoleRequest } from '@kongila/shared-types';
import { paginate, pageSummary, readFilters, queryHasFilters
} from '@kongila/analytics';
import {
  ACCENT, INK, SUBTLE, SURFACE, LINE as LINE_COLOR,
  MetricRow, EmptyState, TableFooter
} from './workspace/kit';

/**
 * Hiring operations.
 *
 * What was here: seven Kanban columns of identical small cards, each showing
 * a role, a client and a number in the corner that said how many hours old
 * the request was. No counts, no search, no filters, no list view, no way to
 * see what needed doing today, and no way to close anything.
 *
 * The number in the corner was the worst of it. It counted from the day the
 * request was raised and never stopped, so a request in Onboarding read as
 * four hundred hours breached, and a board where everything is breached is a
 * board where nothing is.
 *
 * Two views over the same data and the same filters. The pipeline answers
 * "where is everything"; the list answers "find me this one" and "show me
 * the twelve that need me". The numbers across the top are the third
 * question — what needs attention — and each one is a filter.
 *
 * ── What this does not do ────────────────────────────────────────────────
 *
 * It introduces no statuses. The eight the database holds are the eight
 * shown, and every transition goes through /api/requests/status, which has
 * the only legal transition table. The SLA is the one the old board used
 * (48 hours to a first response, warning at 36), named and applied to the
 * one thing it was ever about, because there is no SLA configuration in the
 * platform to read and inventing one is a business decision.
 */

/*
 * Tokens come from the shared kit now, not from six hex literals here.
 *
 * `#1455C0` was a near-miss on the brand blue — Kongila's is
 * `--kongila-blue`, `#0047CC`, which the older components use correctly —
 * and the surfaces were hardcoded white, which ignores the theme the rest
 * of the portal reads from. The local names are kept so the thousand lines
 * below do not all have to change at once.
 */
const NAVY = INK;
const BLUE = ACCENT;
const PALE = 'var(--kongila-blue-glow)';
const CHARCOAL = INK;
const MUTED = SUBTLE;
const LINE = LINE_COLOR;
const PAGE_SIZE = 25;

const SLA_TONE: Record<string, { fg: string; bg: string; border: string }> = {
  overdue: { fg: '#991B1B', bg: '#FEF2F2', border: '#FECACA' },
  at_risk: { fg: '#92400E', bg: '#FFFBEB', border: '#FDE68A' },
  on_track: { fg: '#047857', bg: '#ECFDF5', border: '#A7F3D0' },
  met: { fg: MUTED, bg: '#F8FAFC', border: LINE },
  not_tracked: { fg: MUTED, bg: '#F8FAFC', border: LINE }
};

const PRIORITY_TONE: Record<string, { fg: string; bg: string }> = {
  ASAP: { fg: '#991B1B', bg: '#FEF2F2' },
  High: { fg: '#92400E', bg: '#FFFBEB' },
  Normal: { fg: MUTED, bg: '#F1F5F9' }
};

const VIEW_KEY = 'kongila.requests.view';

function when(value?: unknown): string {
  if (!value) return '—';
  const at = new Date(value as any);
  if (Number.isNaN(at.getTime())) return '—';
  return at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function HiringRequestsWorkspace({
  requests,
  loading,
  error,
  onReload,
  onOpenRequest,
  operators = [],
  permissions = [],
  urlQuery,
  onQueryConsumed
}: {
  requests: any[];
  loading?: boolean;
  error?: string | null;
  onReload: () => void | Promise<void>;
  onOpenRequest: (request: any) => void;
  /** For the owner filter and the reassign action. */
  operators?: Array<{ id: string; name?: string; email?: string }>;
  permissions?: string[];
  /** The page's query string, so a link can arrive carrying a filter. */
  urlQuery?: Record<string, unknown>;
  /** Called once after the filters have been seeded, to clear them from the URL. */
  onQueryConsumed?: () => void;
}) {
  // The view survives a reload, because an operator who works from the list
  // should not be handed a board every morning.
  const [view, setView] = useState<'pipeline' | 'list'>('pipeline');
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(VIEW_KEY);
      if (stored === 'list' || stored === 'pipeline') setView(stored);
    } catch { /* Private browsing. The default is fine. */ }
  }, []);
  const chooseView = (next: 'pipeline' | 'list') => {
    setView(next);
    try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* ignore */ }
  };

  /**
   * Filters start from the URL.
   *
   * The dashboard links here carrying the filter its number stood for.
   * This screen used to start empty and drop it, so the link landed the
   * operator on an unfiltered list and left them to find the rows
   * themselves.
   */
  const [filters, setFilters] = useState<RequestFilters>(
    () => readFilters(EMPTY_FILTERS, (urlQuery || {}) as any)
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
    if (onQueryConsumed && queryHasFilters(EMPTY_FILTERS, (urlQuery || {}) as any)) onQueryConsumed();
    // Once, on arrival: re-running on every query change would fight the
    // clear it performs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [sort, setSort] = useState<SortKey>('newest');
  const [showClosed, setShowClosed] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');

  const mayManage = permissions.includes('requests.manage');
  const now = useMemo(() => new Date(), [requests]);

  const metrics = useMemo(() => requestMetrics(requests, now), [requests, now]);

  const operatorName = useCallback((id?: unknown) => {
    const found = operators.find(entry => String(entry.id) === String(id || ''));
    return found?.name || found?.email || null;
  }, [operators]);

  // Decorated once, so neither view recomputes a reference or an owner name
  // per render.
  const decorated = useMemo(() => requests.map(request => ({
    ...request,
    reference: requestReference(request.id),
    assigneeName: operatorName(request.assignedAccountManagerId),
    timing: requestTiming(request, now),
    priority: priorityOf(request),
    attention: needsAttention(request, now)
  })), [requests, operatorName, now]);

  const visible = useMemo(() => {
    const kept = decorated.filter(request => {
      if (!showClosed && stageFor(request.status).terminal
        && normalizeStatus(filters.status) !== 'Closed') return false;
      return matchesFilters(request, filters, now);
    });
    return sortRequests(kept, sort, now);
  }, [decorated, filters, sort, showClosed, now]);

  useEffect(() => { setPage(0); setSelected([]); }, [filters, sort, view, showClosed]);

  const clients = useMemo(() => {
    const byId = new Map<string, string>();
    for (const request of requests) {
      if (request.clientId) byId.set(String(request.clientId), request.clientName || 'Unknown company');
    }
    return [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [requests]);

  const patch = (next: Partial<RequestFilters>) => setFilters(current => ({ ...current, ...next }));

  // ── Actions ─────────────────────────────────────────────────────────

  const moveRequest = async (request: any, to: string, reason?: string) => {
    setBusy(String(request.id));
    setProblem('');
    try {
      const response = await apiFetch('/api/requests/status', {
        method: 'POST',
        body: JSON.stringify({ requestId: request.id, status: to, reason: reason || undefined })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'That request was not moved.');
      setNotice(`${requestTitle(request)} moved to ${to}.`);
      await onReload();
    } catch (cause: any) {
      setProblem(cause?.message || 'That request was not moved.');
    } finally {
      setBusy('');
    }
  };

  /**
   * The same move, for several requests.
   *
   * There is no bulk endpoint, so this is a loop over the one that exists
   * rather than an invented batch call. Each move is validated on its own,
   * which matters: a selection can hold requests at different stages, and
   * the ones that cannot legally move should be reported rather than
   * silently skipped.
   */
  const moveSelected = async (to: string) => {
    const rows = decorated.filter(request => selected.includes(String(request.id)));
    const illegal = rows.filter(request =>
      explainTransition(coerceRequestStatus(request.status) as any, to as any));

    const summary = illegal.length > 0
      ? `${rows.length - illegal.length} of ${rows.length} will move to ${to}. `
        + `${illegal.length} cannot move there from where they are and will be left alone.`
      : `${rows.length} request${rows.length === 1 ? '' : 's'} will move to ${to}.`;

    if (!window.confirm(`${summary}\n\nGo ahead?`)) return;

    setBusy('bulk');
    setProblem('');
    let moved = 0;
    const failures: string[] = [];

    for (const request of rows) {
      if (explainTransition(coerceRequestStatus(request.status) as any, to as any)) continue;
      try {
        const response = await apiFetch('/api/requests/status', {
          method: 'POST',
          body: JSON.stringify({ requestId: request.id, status: to })
        });
        if (response.ok) moved += 1;
        else {
          const body = await response.json().catch(() => ({}));
          failures.push(`${request.reference}: ${body?.error || response.status}`);
        }
      } catch (cause: any) {
        failures.push(`${request.reference}: ${cause?.message}`);
      }
    }

    setBusy('');
    setSelected([]);
    setNotice(`${moved} request${moved === 1 ? '' : 's'} moved to ${to}.`);
    if (failures.length > 0) setProblem(`Some did not move — ${failures.join('; ')}`);
    await onReload();
  };

  const reassignSelected = async (operatorId: string) => {
    if (!operatorId) return;
    const rows = decorated.filter(request => selected.includes(String(request.id)));
    const name = operatorName(operatorId) || 'that operator';
    if (!window.confirm(`Assign ${rows.length} request${rows.length === 1 ? '' : 's'} to ${name}?`)) return;

    setBusy('bulk');
    setProblem('');
    const failures: string[] = [];

    for (const request of rows) {
      try {
        const response = await apiFetch('/api/requests/assign', {
          method: 'POST',
          body: JSON.stringify({ requestId: request.id, accountManagerId: operatorId })
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          failures.push(`${request.reference}: ${body?.error || response.status}`);
        }
      } catch (cause: any) {
        failures.push(`${request.reference}: ${cause?.message}`);
      }
    }

    setBusy('');
    setSelected([]);
    setNotice(`${rows.length - failures.length} assigned to ${name}.`);
    if (failures.length > 0) setProblem(`Some were not assigned — ${failures.join('; ')}`);
    await onReload();
  };

  // ── Render ──────────────────────────────────────────────────────────

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <div className="page-header" style={{ marginBottom: 18, flexShrink: 0 }}>
        <div>
          <h1 className="page-title">Hiring Requests</h1>
          <p className="page-subtitle">
            Every client request, where it has got to, and what is waiting on somebody today.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <ViewSwitch view={view} onChange={chooseView} />
          <button onClick={() => void onReload()} className="btn-secondary">
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      <div style={{ flexShrink: 0 }}>
        {error && (
          <Banner tone="bad">
            {error}{' '}
            <button type="button" onClick={() => void onReload()} style={inlineLink}>Try again</button>
          </Banner>
        )}
        {problem && <Banner tone="bad" onDismiss={() => setProblem('')}>{problem}</Banner>}
        {notice && <Banner tone="good" onDismiss={() => setNotice('')}>{notice}</Banner>}

        <MetricStrip
          metrics={metrics}
          active={filters}
          onPick={(metric: string) =>
            setFilters(filtersForMetric(metric as Parameters<typeof filtersForMetric>[0]))}
        />

        <FilterBar
          filters={filters}
          patch={patch}
          onReset={() => setFilters(EMPTY_FILTERS)}
          clients={clients}
          operators={operators}
          sort={sort}
          setSort={setSort}
          view={view}
          showClosed={showClosed}
          setShowClosed={setShowClosed}
          closedCount={decorated.filter(request => stageFor(request.status).terminal).length}
        />

        {selected.length > 0 && mayManage && (
          <BulkBar
            count={selected.length}
            busy={busy === 'bulk'}
            operators={operators}
            onClear={() => setSelected([])}
            onMove={moveSelected}
            onAssign={reassignSelected}
          />
        )}
      </div>

      {loading && requests.length === 0 && !error ? (
        <Skeleton view={view} />
      ) : requests.length === 0 && !error ? (
        <EmptyBox
          title="No hiring requests yet"
          body="A request appears here the moment a client submits one through their portal. You will be emailed when one does."
        />
      ) : visible.length === 0 ? (
        <EmptyBox
          title={hasActiveFilters(filters) ? 'Nothing matches those filters' : 'Nothing here'}
          body={hasActiveFilters(filters)
            ? 'Widen the search, or clear the filters to see everything again.'
            : 'Every request is in another stage.'}
          action={hasActiveFilters(filters)
            ? { label: 'Clear filters', onClick: () => setFilters(EMPTY_FILTERS) }
            : undefined}
        />
      ) : view === 'pipeline' ? (
        <Pipeline
          requests={visible}
          showClosed={showClosed}
          busy={busy}
          mayManage={mayManage}
          onOpen={onOpenRequest}
          onMove={moveRequest}
        />
      ) : (
        <ListView
          requests={visible}
          page={page}
          setPage={setPage}
          selected={selected}
          setSelected={setSelected}
          mayManage={mayManage}
          busy={busy}
          onOpen={onOpenRequest}
          onMove={moveRequest}
        />
      )}
    </div>
  );
}

// ─── The numbers across the top ─────────────────────────────────────────────

/**
 * The same tiles the two pipelines use, from the same component.
 *
 * This had its own copy, which put the number above the label while the
 * pipelines put the label above the number — three screens doing the same
 * job, looking like three products.
 *
 * What stays local is the active test. A request tile selects a pair of
 * filters rather than one value, so which tile is lit is decided by asking
 * `filtersForMetric` which pair each one stands for and comparing both.
 */
function MetricStrip({ metrics, active, onPick }: any) {
  const tiles = [
    { key: 'open', label: 'Open', value: metrics.open },
    { key: 'awaitingReview', label: 'Awaiting review', value: metrics.awaitingReview },
    { key: 'sourcing', label: 'Sourcing', value: metrics.sourcing },
    { key: 'withClient', label: 'With the client', value: metrics.withClient },
    { key: 'needsAttention', label: 'Needs attention', value: metrics.needsAttention,
      warn: metrics.needsAttention > 0 },
    { key: 'overdue', label: 'Overdue', value: metrics.overdue, warn: metrics.overdue > 0 }
  ];

  const activeKey = tiles.find(tile => {
    const wanted = filtersForMetric(tile.key as any);
    if (wanted.status === 'all' && wanted.condition === 'all') return false;
    return active.status === wanted.status && active.condition === wanted.condition;
  })?.key;

  return <MetricRow metrics={tiles} activeKey={activeKey} onPick={onPick} minWidth={135} />;
}

function FilterBar({
  filters, patch, onReset, clients, operators, sort, setSort,
  view, showClosed, setShowClosed, closedCount
}: any) {
  return (
    <div style={{
      display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14
    }}>
      <input
        type="search"
        value={filters.search || ''}
        onChange={event => patch({ search: event.target.value })}
        placeholder="Role, client, reference or owner"
        aria-label="Search hiring requests"
        style={{ ...input, flex: '1 1 240px', minWidth: 200 }}
      />

      <select value={filters.status} onChange={e => patch({ status: e.target.value })}
        aria-label="Stage" style={{ ...input, width: 'auto' }}>
        <option value="all">All stages</option>
        {STAGES.map(stage => (
          <option key={stage.key} value={stage.key}>{stage.label}</option>
        ))}
      </select>

      <select value={filters.clientId} onChange={e => patch({ clientId: e.target.value })}
        aria-label="Client" style={{ ...input, width: 'auto', maxWidth: 190 }}>
        <option value="all">All clients</option>
        {clients.map(([id, name]: [string, string]) => (
          <option key={id} value={id}>{name}</option>
        ))}
      </select>

      <select value={filters.priority} onChange={e => patch({ priority: e.target.value })}
        aria-label="Priority" style={{ ...input, width: 'auto' }}>
        <option value="all">Any priority</option>
        <option value="ASAP">ASAP</option>
        <option value="High">High</option>
        <option value="Normal">Normal</option>
      </select>

      <select value={filters.assigneeId} onChange={e => patch({ assigneeId: e.target.value })}
        aria-label="Owner" style={{ ...input, width: 'auto', maxWidth: 180 }}>
        <option value="all">Any owner</option>
        <option value="unassigned">Unassigned</option>
        {operators.map((operator: any) => (
          <option key={operator.id} value={operator.id}>{operator.name || operator.email}</option>
        ))}
      </select>

      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: MUTED }}>
        Raised since
        <input type="date" value={filters.since || ''} onChange={e => patch({ since: e.target.value })}
          style={{ ...input, width: 'auto' }} />
      </label>

      {view === 'list' && (
        <select value={sort} onChange={e => setSort(e.target.value)}
          aria-label="Sort" style={{ ...input, width: 'auto' }}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="priority">Priority</option>
          <option value="stage">Stage</option>
          <option value="client">Client</option>
          <option value="activity">Last activity</option>
        </select>
      )}

      <button type="button" onClick={() => setShowClosed(!showClosed)}
        style={{ ...quietButton, borderColor: showClosed ? BLUE : '#CBD5E1', color: showClosed ? BLUE : CHARCOAL }}>
        {showClosed ? 'Hide closed' : `Show closed (${closedCount})`}
      </button>

      {hasActiveFilters(filters) && (
        <button type="button" onClick={onReset} style={{ ...quietButton, borderColor: '#CBD5E1' }}>
          Clear filters
        </button>
      )}
    </div>
  );
}

function BulkBar({ count, busy, operators, onClear, onMove, onAssign }: any) {
  return (
    <div style={{
      display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap',
      padding: '11px 14px', borderRadius: 10, background: PALE,
      border: `1px solid #BFDBFE`, marginBottom: 14
    }}>
      <strong style={{ fontSize: 13, color: BLUE }}>
        {count} selected
      </strong>

      <select
        defaultValue=""
        disabled={busy}
        aria-label="Move the selected requests to"
        onChange={event => { if (event.target.value) { void onMove(event.target.value); event.target.value = ''; } }}
        style={{ ...input, width: 'auto' }}
      >
        <option value="">Move to…</option>
        {STAGES.map(stage => (
          <option key={stage.key} value={stage.key}>{stage.key}</option>
        ))}
      </select>

      <select
        defaultValue=""
        disabled={busy}
        aria-label="Assign the selected requests to"
        onChange={event => { if (event.target.value) { void onAssign(event.target.value); event.target.value = ''; } }}
        style={{ ...input, width: 'auto', maxWidth: 200 }}
      >
        <option value="">Assign to…</option>
        {operators.map((operator: any) => (
          <option key={operator.id} value={operator.id}>{operator.name || operator.email}</option>
        ))}
      </select>

      {busy && <span style={{ fontSize: 12.5, color: BLUE }}>Working through them…</span>}

      <button type="button" onClick={onClear} style={{ ...inlineLink, marginLeft: 'auto' }}>
        Clear selection
      </button>
    </div>
  );
}

// ─── Pipeline ───────────────────────────────────────────────────────────────

function Pipeline({ requests, showClosed, busy, mayManage, onOpen, onMove }: any) {
  const lanes = boardStages(showClosed);

  return (
    <div style={{ display: 'flex', gap: 14, overflowX: 'auto', paddingBottom: 16, flex: 1 }}>
      {lanes.map(stage => {
        const rows = orderWithinStage(
          requests.filter((request: any) => normalizeStatus(request.status) === stage.key),
          stage.key
        );
        const needing = rows.filter((request: any) => request.attention).length;

        return (
          <section
            key={stage.key}
            aria-label={stage.label}
            style={{
              minWidth: 296, maxWidth: 296, display: 'flex', flexDirection: 'column',
              background: '#F8FAFC', borderRadius: 12, padding: 14,
              border: `1px solid ${LINE}`
            }}
          >
            <header style={{ marginBottom: 12, flexShrink: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                <h3 style={{ fontSize: 13.5, fontWeight: 800, margin: 0, color: NAVY }}>
                  {stage.label}
                </h3>
                <span style={{
                  background: needing > 0 ? '#FEF2F2' : SURFACE,
                  border: `1px solid ${needing > 0 ? '#FECACA' : LINE}`,
                  color: needing > 0 ? '#991B1B' : CHARCOAL,
                  padding: '1px 9px', borderRadius: 999, fontSize: 11, fontWeight: 800
                }}>
                  {rows.length}
                </span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 11.5, color: MUTED, lineHeight: 1.5 }}>
                {stage.description}
              </p>
            </header>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto', flex: 1, paddingRight: 2 }}>
              {rows.length === 0 ? (
                <p style={{
                  margin: 0, padding: '18px 10px', textAlign: 'center',
                  fontSize: 12, color: MUTED
                }}>
                  Nothing here.
                </p>
              ) : rows.map((request: any) => (
                <RequestCard
                  key={request.id}
                  request={request}
                  busy={busy === String(request.id)}
                  mayManage={mayManage}
                  onOpen={onOpen}
                  onMove={onMove}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/**
 * One request, at a glance.
 *
 * Four facts and one action. The old card showed the role, the client, two
 * initials in circles and an hours number; this shows the role, the client,
 * the reference, how many people, who owns it, how long it has been in this
 * lane, and whether it is late. Anything more belongs on the detail page.
 */
function RequestCard({ request, busy, mayManage, onOpen, onMove }: any) {
  const [moving, setMoving] = useState(false);
  const timing = request.timing;
  const tone = SLA_TONE[timing.sla] || SLA_TONE.met;
  const priority = PRIORITY_TONE[request.priority];
  const stage = stageFor(request.status);
  const moves = VALID_REQUEST_TRANSITIONS[coerceRequestStatus(request.status) as keyof typeof VALID_REQUEST_TRANSITIONS] || [];

  return (
    <article
      style={{
        background: SURFACE, borderRadius: 10, padding: 13,
        border: `1px solid ${request.attention ? '#FECACA' : LINE}`,
        display: 'flex', flexDirection: 'column', gap: 9
      }}
    >
      <button
        type="button"
        onClick={() => onOpen(request)}
        style={{
          background: 'none', border: 'none', padding: 0, textAlign: 'left',
          cursor: 'pointer', display: 'block', width: '100%'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
          <span style={{ fontSize: 13.5, fontWeight: 750, color: NAVY, lineHeight: 1.35 }}>
            {requestTitle(request)}
          </span>
          {request.priority !== 'Normal' && (
            <span style={{
              fontSize: 10, fontWeight: 800, padding: '2px 7px', borderRadius: 4,
              background: priority.bg, color: priority.fg, whiteSpace: 'nowrap'
            }}>
              {request.priority}
            </span>
          )}
        </div>
        <div style={{ fontSize: 11.5, color: MUTED, marginTop: 4, lineHeight: 1.5 }}>
          {request.clientName || 'Unknown client'} · {request.reference}
          {isMultiRoleRequest(request) && (
            <> · {requestRoles(request).length} roles · {requestHeadcount(request)} people</>
          )}
        </div>
      </button>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11.5, color: request.assigneeName ? CHARCOAL : '#B45309' }}>
          {request.assigneeName || 'Unassigned'}
        </span>
        <span style={{
          fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 4,
          background: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`,
          whiteSpace: 'nowrap'
        }}>
          {/* Time in this lane, which is the operationally useful number.
              The old card counted from the day the request was raised and
              never stopped, so everything old read as breached. */}
          {slaLabel(timing) || `${durationLabel(timing.stageHours) || '—'} in ${stage.label.toLowerCase()}`}
        </span>
      </div>

      {mayManage && moves.length > 0 && (
        <div>
          {moving ? (
            <select
              autoFocus
              defaultValue=""
              disabled={busy}
              aria-label={`Move ${requestTitle(request)} to`}
              onBlur={() => setMoving(false)}
              onChange={async event => {
                const to = event.target.value;
                setMoving(false);
                if (!to) return;
                // Closing cannot be undone, so it asks. Ordinary forward
                // moves do not, because confirming every step is how people
                // learn to click through confirmations.
                if (to === 'Closed') {
                  const reason = window.prompt('Why is this request being closed? The client sees the status change.');
                  if (!reason?.trim()) return;
                  await onMove(request, to, reason.trim());
                  return;
                }
                await onMove(request, to);
              }}
              style={{ ...input, width: '100%', fontSize: 12.5, padding: '6px 8px' }}
            >
              <option value="">Move to…</option>
              {moves.map(target => <option key={target} value={target}>{target}</option>)}
            </select>
          ) : (
            <button
              type="button"
              onClick={() => setMoving(true)}
              disabled={busy}
              style={{
                border: `1px solid ${LINE}`, background: SURFACE, color: CHARCOAL,
                borderRadius: 6, padding: '5px 10px', fontSize: 11.5,
                fontWeight: 700, cursor: busy ? 'wait' : 'pointer'
              }}
            >
              {busy ? 'Moving…' : 'Move'}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

// ─── List ───────────────────────────────────────────────────────────────────

function ListView({ requests, page, setPage, selected, setSelected, mayManage, busy, onOpen, onMove }: any) {
  // Clamped in the calculation, so filtering while on a later page never
  // paints an empty table for a render.
  const paged = paginate(requests, page, PAGE_SIZE);
  const shown = paged.rows;
  const allShownSelected = shown.length > 0 && shown.every((r: any) => selected.includes(String(r.id)));

  const toggle = (id: string) => setSelected((current: string[]) =>
    current.includes(id) ? current.filter(entry => entry !== id) : [...current, id]);

  return (
    <div style={{ flex: 1, overflow: 'auto' }}>
      <table style={table}>
        <thead>
          <tr style={headRow}>
            {mayManage && (
              <th style={{ ...th, width: 34 }}>
                <input
                  type="checkbox"
                  aria-label="Select every request on this page"
                  checked={allShownSelected}
                  onChange={() => setSelected(allShownSelected
                    ? selected.filter((id: string) => !shown.some((r: any) => String(r.id) === id))
                    : [...new Set([...selected, ...shown.map((r: any) => String(r.id))])])}
                />
              </th>
            )}
            <th style={th}>Role</th>
            <th style={th}>Client</th>
            <th style={th}>Reference</th>
            <th style={th}>People</th>
            <th style={th}>Stage</th>
            <th style={th}>Owner</th>
            <th style={th}>Priority</th>
            <th style={th}>Raised</th>
            <th style={th}>Last activity</th>
            <th style={th}>In stage</th>
            <th style={{ ...th, textAlign: 'right' }}>Action</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((request: any) => {
            const stage = stageFor(request.status);
            const tone = SLA_TONE[request.timing.sla] || SLA_TONE.met;
            const isSelected = selected.includes(String(request.id));
            return (
              <tr key={request.id} style={{
                borderTop: `1px solid ${LINE}`,
                background: isSelected ? PALE : request.attention ? '#FFFBF5' : 'transparent'
              }}>
                {mayManage && (
                  <td style={td}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${requestTitle(request)}`}
                      checked={isSelected}
                      onChange={() => toggle(String(request.id))}
                    />
                  </td>
                )}
                <td style={td}>
                  <button type="button" onClick={() => onOpen(request)}
                    style={{ ...inlineLink, fontWeight: 750, textAlign: 'left' }}>
                    {requestTitle(request)}
                  </button>
                </td>
                <td style={td}>{request.clientName || '—'}</td>
                <td style={{ ...td, fontVariantNumeric: 'tabular-nums' }}>{request.reference}</td>
                <td style={td}>{requestHeadcount(request) || 1}</td>
                <td style={td}>
                  <span style={{
                    fontSize: 11.5, fontWeight: 700, padding: '3px 9px', borderRadius: 999,
                    background: stage.terminal ? '#F1F5F9' : PALE,
                    color: stage.terminal ? MUTED : BLUE,
                    border: `1px solid ${stage.terminal ? LINE : '#BFDBFE'}`, whiteSpace: 'nowrap'
                  }}>
                    {stage.label}
                  </span>
                </td>
                <td style={{ ...td, color: request.assigneeName ? CHARCOAL : '#B45309' }}>
                  {request.assigneeName || 'Unassigned'}
                </td>
                <td style={td}>
                  {request.priority === 'Normal' ? (
                    <span style={{ color: MUTED }}>Normal</span>
                  ) : (
                    <span style={{
                      fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 4,
                      background: PRIORITY_TONE[request.priority].bg,
                      color: PRIORITY_TONE[request.priority].fg
                    }}>
                      {request.priority}
                    </span>
                  )}
                </td>
                <td style={td}>{when(request.createdAt)}</td>
                <td style={td}>{when(request.lastActivityAt)}</td>
                <td style={td}>
                  <span style={{
                    fontSize: 11.5, fontWeight: 700, padding: '2px 8px', borderRadius: 4,
                    background: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`,
                    whiteSpace: 'nowrap'
                  }}>
                    {slaLabel(request.timing) || durationLabel(request.timing.stageHours) || '—'}
                  </span>
                </td>
                <td style={{ ...td, textAlign: 'right' }}>
                  <button type="button" onClick={() => onOpen(request)}
                    className="btn-secondary" style={{ whiteSpace: 'nowrap' }}>
                    Open
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <TableFooter
        summary={pageSummary(paged)}
        page={paged.page}
        pageCount={paged.pageCount}
        onPage={setPage}
      />
    </div>
  );
}

// ─── Pieces ─────────────────────────────────────────────────────────────────

function ViewSwitch({ view, onChange }: any) {
  return (
    <div role="group" aria-label="View" style={{
      display: 'inline-flex', border: `1px solid ${LINE}`, borderRadius: 8, overflow: 'hidden'
    }}>
      {(['pipeline', 'list'] as const).map(option => (
        <button
          key={option}
          type="button"
          onClick={() => onChange(option)}
          aria-pressed={view === option}
          style={{
            border: 'none', cursor: 'pointer', padding: '8px 16px',
            fontSize: 13, fontWeight: 700, textTransform: 'capitalize',
            background: view === option ? PALE : SURFACE,
            color: view === option ? BLUE : CHARCOAL
          }}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

/**
 * Skeletons rather than a spinner.
 *
 * The layout holds its shape while the data arrives, so nothing jumps when
 * it does. A spinner in the middle of an empty page tells you to wait; this
 * tells you what you are waiting for.
 */
function Skeleton({ view }: { view: 'pipeline' | 'list' }) {
  const shimmer: React.CSSProperties = { background: '#E2E8F0', borderRadius: 6 };
  if (view === 'list') {
    return (
      <div style={{ flex: 1 }} aria-busy="true" aria-label="Loading requests">
        {Array.from({ length: 8 }).map((_, index) => (
          <div key={index} style={{
            display: 'flex', gap: 14, alignItems: 'center',
            padding: '14px 10px', borderTop: `1px solid ${LINE}`
          }}>
            <div style={{ ...shimmer, height: 12, flex: 2 }} />
            <div style={{ ...shimmer, height: 12, flex: 1 }} />
            <div style={{ ...shimmer, height: 12, width: 90 }} />
            <div style={{ ...shimmer, height: 12, width: 70 }} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', gap: 14, overflow: 'hidden', flex: 1 }}
      aria-busy="true" aria-label="Loading requests">
      {Array.from({ length: 5 }).map((_, lane) => (
        <div key={lane} style={{
          minWidth: 296, background: '#F8FAFC', borderRadius: 12,
          padding: 14, border: `1px solid ${LINE}`
        }}>
          <div style={{ ...shimmer, height: 12, width: 110, marginBottom: 16 }} />
          {Array.from({ length: 3 }).map((__, card) => (
            <div key={card} style={{
              background: SURFACE, borderRadius: 10, padding: 13,
              border: `1px solid ${LINE}`, marginBottom: 10
            }}>
              <div style={{ ...shimmer, height: 12, width: '80%', marginBottom: 8 }} />
              <div style={{ ...shimmer, height: 10, width: '55%' }} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Centred in the board's flex column, with the shared empty state inside.
 *
 * The board needs the centring; what goes in the middle of it is the same
 * empty state the pipelines use.
 */
function EmptyBox({ title, body, action }: any) {
  return (
    <div style={{ flex: 1, display: 'grid', placeItems: 'center', padding: 40 }}>
      <div style={{ maxWidth: 480, width: '100%' }}>
        <EmptyState title={title} body={body} action={action} />
      </div>
    </div>
  );
}

function Banner({ tone, children, onDismiss }: any) {
  const palette: Record<string, [string, string, string]> = {
    bad: ['#FEF2F2', '#FECACA', '#991B1B'],
    good: ['#ECFDF5', '#A7F3D0', '#047857']
  };
  const [background, border, color] = palette[tone] || palette.good;
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
      padding: '12px 14px', borderRadius: 8, marginBottom: 12,
      background, border: `1px solid ${border}`, color, fontSize: 13.5, lineHeight: 1.55
    }}>
      <span>{children}</span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss"
          style={{ background: 'none', border: 'none', color, cursor: 'pointer', fontSize: 16 }}>
          ×
        </button>
      )}
    </div>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const microLabel: React.CSSProperties = {
  fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase',
  letterSpacing: '0.05em', color: MUTED
};

const input: React.CSSProperties = {
  padding: '8px 11px', borderRadius: 8, border: '1px solid #CBD5E1',
  fontSize: 13.5, color: NAVY, background: SURFACE,
  boxSizing: 'border-box', fontFamily: 'inherit'
};

const table: React.CSSProperties = {
  width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 1150, background: SURFACE
};
const headRow: React.CSSProperties = {
  textAlign: 'left', color: MUTED, fontSize: 10.5,
  textTransform: 'uppercase', letterSpacing: '0.05em'
};
const th: React.CSSProperties = { padding: '10px', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '12px 10px', verticalAlign: 'middle', color: CHARCOAL };

const quietButton: React.CSSProperties = {
  background: SURFACE, color: CHARCOAL, border: '1px solid #CBD5E1',
  padding: '8px 13px', borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: 'pointer'
};

const inlineLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0,
  color: BLUE, fontSize: 13, fontWeight: 700, cursor: 'pointer'
};
