/**
 * Client companies, as an operations team reads them.
 *
 * The Clients tab showed seven columns. Three of them were not real:
 *
 *   Monthly Rev.   rendered `org.monthlyRevenue || 0`, and organizations has
 *                  no such column, so every company showed zero.
 *   Health         rendered `org.healthScore || 100` with "Healthy" beside
 *                  it. No such column either, so every company on the
 *                  platform scored exactly 100 and the detail page captioned
 *                  it "Score dynamically calculated".
 *   Last Activity  fell back to created_at, so it was the join date under a
 *                  heading that said activity.
 *
 * Two of the three filters above the table had no value and no onChange.
 * They were markup. Export CSV had no handler at all.
 *
 * ── On not inventing a health score ──────────────────────────────────────
 *
 * The obvious fix is to compute a number out of ten and call it health.
 * That would be the same lie with more arithmetic behind it: nobody agreed
 * what weights it should have, so the number would mean whatever this file
 * happened to choose, and people would act on it.
 *
 * Instead a company gets a *standing*, which is a plain reading of facts
 * that are true: do they owe money, has anybody been given the account, is
 * there live work, is there anything in the pipeline. Each standing carries
 * the reasons it was reached, so an operator can see what it is made of
 * rather than trusting a figure.
 *
 * Imports nothing, so it runs under `node --test`.
 */

import { csvDocument, csvFileName as csvFileNameFor } from './csv.ts';
import type { CsvColumn } from './csv.ts';

const lower = (value: unknown) => String(value ?? '').trim().toLowerCase();
const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

// ─── Standing ───────────────────────────────────────────────────────────────

export type StandingKey = 'attention' | 'unowned' | 'active' | 'engaged' | 'dormant' | 'inactive';

export interface Standing {
  key: StandingKey;
  label: string;
  /** Why it reads that way. Shown, so nothing is taken on trust. */
  reasons: string[];
  /** Ordering only. Not a colour; see the note in dashboard.ts. */
  rank: number;
  /** Whether somebody has to do something about it. */
  actionable: boolean;
}

/**
 * How a company stands, from facts rather than from a score.
 *
 * The order is deliberate: money owed outranks everything, because it is the
 * one that costs. A company nobody owns comes next, because it is the one
 * nothing else will fix on its own. Then the ordinary states.
 */
export function clientStanding(client: any): Standing {
  const reasons: string[] = [];

  const overdue = Boolean(client?.hasOverdueInvoice);
  const outstanding = num(client?.outstandingInvoiceTotal);
  const unowned = !String(client?.accountManagerId || '').trim();
  const activeContracts = num(client?.activeContractCount);
  const openRequests = num(client?.openRequestCount);
  const everRequested = num(client?.requestCount);
  const status = lower(client?.status);

  if (overdue) {
    reasons.push(outstanding > 0
      ? `Overdue invoices totalling ${Math.round(outstanding).toLocaleString()}`
      : 'Has an overdue invoice');
  }
  if (unowned) reasons.push('No account manager');

  // An organisation explicitly switched off is not a pipeline problem.
  if (status === 'inactive' || status === 'archived' || status === 'suspended') {
    return {
      key: 'inactive',
      label: 'Inactive',
      reasons: [`Marked ${status}`, ...reasons],
      rank: 5,
      actionable: false
    };
  }

  if (overdue) {
    return { key: 'attention', label: 'Needs attention', reasons, rank: 0, actionable: true };
  }
  if (unowned) {
    return { key: 'unowned', label: 'No owner', reasons, rank: 1, actionable: true };
  }
  if (activeContracts > 0) {
    reasons.push(`${activeContracts} live contract${activeContracts === 1 ? '' : 's'}`);
    return { key: 'active', label: 'Active', reasons, rank: 3, actionable: false };
  }
  if (openRequests > 0) {
    reasons.push(`${openRequests} open request${openRequests === 1 ? '' : 's'}`);
    return { key: 'engaged', label: 'In pipeline', reasons, rank: 2, actionable: false };
  }

  reasons.push(everRequested > 0
    ? 'No open requests and no live contracts'
    : 'Has never raised a request');
  return { key: 'dormant', label: 'Dormant', reasons, rank: 4, actionable: false };
}

export const STANDINGS: Array<{ key: StandingKey; label: string }> = [
  { key: 'attention', label: 'Needs attention' },
  { key: 'unowned', label: 'No owner' },
  { key: 'engaged', label: 'In pipeline' },
  { key: 'active', label: 'Active' },
  { key: 'dormant', label: 'Dormant' },
  { key: 'inactive', label: 'Inactive' }
];

// ─── The numbers across the top ─────────────────────────────────────────────

export interface ClientMetrics {
  total: number;
  active: number;
  inPipeline: number;
  unowned: number;
  overdue: number;
  dormant: number;
  /** Billed per month across live contracts. Real money, summed. */
  monthlyRevenue: number;
  /** Owed on sent and overdue invoices. */
  outstanding: number;
}

export function clientMetrics(clients: any[]): ClientMetrics {
  const metrics: ClientMetrics = {
    total: clients.length, active: 0, inPipeline: 0, unowned: 0,
    overdue: 0, dormant: 0, monthlyRevenue: 0, outstanding: 0
  };

  for (const client of clients) {
    const standing = clientStanding(client);
    if (standing.key === 'active') metrics.active += 1;
    if (standing.key === 'engaged') metrics.inPipeline += 1;
    if (standing.key === 'unowned') metrics.unowned += 1;
    if (standing.key === 'attention') metrics.overdue += 1;
    if (standing.key === 'dormant') metrics.dormant += 1;
    metrics.monthlyRevenue += num(client?.monthlyRevenue);
    metrics.outstanding += num(client?.outstandingInvoiceTotal);
  }

  return metrics;
}

// ─── Filtering ──────────────────────────────────────────────────────────────

export interface ClientFilters {
  search?: string;
  standing?: string;
  managerId?: string;
  industry?: string;
  country?: string;
}

export const EMPTY_CLIENT_FILTERS: ClientFilters = {
  search: '', standing: '', managerId: '', industry: '', country: ''
};

/**
 * An unset filter is an empty string, here and in the talent pipeline.
 *
 * It used to be the literal 'all' in this file and '' in the other, which
 * meant two different "nothing selected" values in two screens doing the
 * same job — and a shared filter control could not serve both without
 * knowing which one it was talking to. Empty is also falsy, so asking
 * whether anything is set is a truthiness check rather than a list of
 * comparisons against a magic word.
 */
export function hasClientFilters(filters: ClientFilters): boolean {
  return Object.values(filters || {}).some(value => String(value ?? '').trim() !== '');
}

/**
 * Whether a company matches what was asked for.
 *
 * Search covers the things somebody actually types looking for a company:
 * its name, the person they deal with there, that person's email, and the
 * industry. The old box matched the company name and nothing else, so
 * searching for a contact found nothing.
 */
export function matchesClientFilters(client: any, filters: ClientFilters): boolean {
  const term = String(filters.search || '').trim().toLowerCase();
  if (term) {
    const haystack = [
      client?.name, client?.primaryContactName, client?.primaryContactEmail,
      client?.contactEmail, client?.industry, client?.country,
      client?.accountManagerName
    ].filter(Boolean).map((value: any) => String(value).toLowerCase());
    if (!haystack.some(value => value.includes(term))) return false;
  }

  if (filters.standing
    && clientStanding(client).key !== filters.standing) return false;

  if (filters.managerId) {
    const owner = String(client?.accountManagerId || '');
    if (filters.managerId === 'unassigned') {
      if (owner.trim()) return false;
    } else if (owner !== String(filters.managerId)) return false;
  }

  if (filters.industry
    && lower(client?.industry) !== lower(filters.industry)) return false;

  if (filters.country
    && lower(client?.country) !== lower(filters.country)) return false;

  return true;
}

// ─── Sorting ────────────────────────────────────────────────────────────────

export type ClientSort = 'standing' | 'name' | 'revenue' | 'outstanding' | 'hires' | 'requests' | 'newest';

export function sortClients(clients: any[], key: ClientSort): any[] {
  const copy = [...clients];
  const byName = (a: any, b: any) => String(a?.name || '').localeCompare(String(b?.name || ''));

  switch (key) {
    case 'name':
      return copy.sort(byName);
    case 'revenue':
      return copy.sort((a, b) => num(b?.monthlyRevenue) - num(a?.monthlyRevenue) || byName(a, b));
    case 'outstanding':
      return copy.sort((a, b) =>
        num(b?.outstandingInvoiceTotal) - num(a?.outstandingInvoiceTotal) || byName(a, b));
    case 'hires':
      return copy.sort((a, b) => num(b?.activeContractCount) - num(a?.activeContractCount) || byName(a, b));
    case 'requests':
      return copy.sort((a, b) => num(b?.openRequestCount) - num(a?.openRequestCount) || byName(a, b));
    case 'newest':
      return copy.sort((a, b) =>
        new Date(b?.createdAt || 0).getTime() - new Date(a?.createdAt || 0).getTime());
    case 'standing':
    default:
      // What needs doing first, then the biggest account inside each rank.
      return copy.sort((a, b) =>
        clientStanding(a).rank - clientStanding(b).rank
        || num(b?.monthlyRevenue) - num(a?.monthlyRevenue)
        || byName(a, b));
  }
}

/** The distinct values of a field, for a filter that only offers real ones. */
export function distinctValues(clients: any[], field: string): string[] {
  const values = new Set<string>();
  for (const client of clients) {
    const value = String(client?.[field] || '').trim();
    if (value) values.add(value);
  }
  return [...values].sort((a, b) => a.localeCompare(b));
}

// ─── Export ─────────────────────────────────────────────────────────────────

const CSV_COLUMNS: Array<CsvColumn<any>> = [
  ['Organisation', client => client?.name],
  ['Industry', client => client?.industry],
  ['Country', client => client?.country],
  ['Primary contact', client => client?.primaryContactName],
  ['Contact email', client => client?.primaryContactEmail || client?.contactEmail],
  ['Account manager', client => client?.accountManagerName || 'Unassigned'],
  ['Standing', client => clientStanding(client).label],
  ['Why', client => clientStanding(client).reasons.join('; ')],
  ['Members', client => num(client?.memberCount)],
  ['Requests', client => num(client?.requestCount)],
  ['Open requests', client => num(client?.openRequestCount)],
  ['Active contracts', client => num(client?.activeContractCount)],
  ['Monthly revenue', client => num(client?.monthlyRevenue)],
  ['Outstanding', client => num(client?.outstandingInvoiceTotal)],
  ['Joined', client => client?.createdAt]
];

/**
 * A CSV of what is on screen.
 *
 * The Export CSV button had no onClick, so it did nothing at all. This
 * exports the filtered rows rather than everything, because the reason
 * somebody filters and then exports is to get the filtered set.
 *
 * Values are quoted and internal quotes doubled, which is what stops a
 * company called `Smith, Jones & Co` becoming two columns, and a leading
 * =, +, - or @ is prefixed with a quote so a spreadsheet treats it as text
 * rather than a formula.
 */
export function clientsToCsv(clients: any[]): string {
  return csvDocument(CSV_COLUMNS, clients);
}

export function csvFileName(now: Date = new Date()): string {
  return csvFileNameFor('clients', now);
}
