/**
 * Hiring requests, as an operations team works them.
 *
 * The board had seven columns and a number in the corner of each card that
 * said how many hours old the request was. That is the whole of what an
 * operator was given to run a pipeline with, and it answers none of the
 * three questions somebody opening the screen actually has: what is
 * happening, what needs attention, and what should I do next.
 *
 * This file is the model behind the answers. It imports nothing, so the
 * whole of it runs under `node --test` without a database.
 *
 * ── On not inventing statuses ────────────────────────────────────────────
 *
 * The backend has eight statuses and exactly one legal transition table,
 * in @kongila/workflows, enforced by /api/requests/status. Those are the
 * statuses. This file adds no new ones and changes no transitions: it
 * groups the existing eight into the lanes an operator thinks in, and that
 * grouping is presentation. A request is never in a stage the database
 * does not hold.
 *
 * ── On not inventing SLA targets ─────────────────────────────────────────
 *
 * There is no SLA configuration anywhere in the platform. The only target
 * that has ever existed is the 48 hours hardcoded into the board's own
 * getSLA(), with a warning at 36. Those two numbers are kept here, named,
 * in one place, and applied to the one thing they were ever about: how long
 * a client has waited for a first response. Nothing else gets an invented
 * target. Time in stage is reported as a fact, not judged against a number
 * nobody agreed.
 */

// ─── The statuses the database holds ────────────────────────────────────────

export const REQUEST_STATUSES = [
  'New Request',
  'Reviewing',
  'Sourcing Talent',
  'Candidates Ready',
  'Client Interview',
  'Offer Accepted',
  'Onboarding',
  'Closed'
] as const;

export type RequestStatusName = typeof REQUEST_STATUSES[number];

export function normalizeStatus(value?: string | null): RequestStatusName {
  const raw = String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  const found = REQUEST_STATUSES.find(status => status.toLowerCase() === raw);
  return found || 'New Request';
}

// ─── The lanes an operator works in ─────────────────────────────────────────

export interface Stage {
  key: RequestStatusName;
  label: string;
  /** What this lane is for, in words, above the column. */
  description: string;
  /** Whose move it is while a request sits here. */
  waitingOn: 'kongila' | 'client' | 'nobody';
  /** Terminal lanes are off the board unless asked for. */
  terminal: boolean;
}

export const STAGES: Stage[] = [
  {
    key: 'New Request',
    label: 'New',
    description: 'Nobody has looked at these yet.',
    waitingOn: 'kongila',
    terminal: false
  },
  {
    key: 'Reviewing',
    label: 'Under review',
    description: 'Being read and qualified.',
    waitingOn: 'kongila',
    terminal: false
  },
  {
    key: 'Sourcing Talent',
    label: 'Sourcing',
    description: 'Looking for people who fit.',
    waitingOn: 'kongila',
    terminal: false
  },
  {
    key: 'Candidates Ready',
    label: 'With the client',
    description: 'Candidates submitted. Waiting on their verdict.',
    waitingOn: 'client',
    terminal: false
  },
  {
    key: 'Client Interview',
    label: 'Interviewing',
    description: 'The client is meeting candidates.',
    waitingOn: 'client',
    terminal: false
  },
  {
    key: 'Offer Accepted',
    label: 'Offer accepted',
    description: 'Agreed. The contract is being prepared.',
    waitingOn: 'kongila',
    terminal: false
  },
  {
    key: 'Onboarding',
    label: 'Onboarding',
    description: 'Signed and starting.',
    waitingOn: 'kongila',
    terminal: false
  },
  {
    key: 'Closed',
    label: 'Closed',
    description: 'Finished, filled elsewhere or withdrawn.',
    waitingOn: 'nobody',
    terminal: true
  }
];

const STAGE_BY_KEY = new Map(STAGES.map(stage => [stage.key, stage]));

export function stageFor(status?: string | null): Stage {
  return STAGE_BY_KEY.get(normalizeStatus(status)) || STAGES[0];
}

/** The lanes shown on the board. Terminal ones are opt-in. */
export function boardStages(includeTerminal = false): Stage[] {
  return includeTerminal ? STAGES : STAGES.filter(stage => !stage.terminal);
}

export function stageIndex(status?: string | null): number {
  return STAGES.findIndex(stage => stage.key === normalizeStatus(status));
}

// ─── Time, and the one target that exists ───────────────────────────────────

/**
 * First response.
 *
 * A client who raises a request and hears nothing is the failure this
 * measures. 48 hours and the 36-hour warning are the numbers the board has
 * always used; they are lifted here rather than changed, because changing
 * an operational target is a decision for the business, not for a redesign.
 *
 * A request that has been looked at - anything past New Request - has had
 * its first response, so the clock stops. The old board kept counting for
 * ever, which is why requests in Onboarding showed as four hundred hours
 * breached.
 */
export const FIRST_RESPONSE_TARGET_HOURS = 48;
export const FIRST_RESPONSE_WARNING_HOURS = 36;

export type SlaState = 'met' | 'on_track' | 'at_risk' | 'overdue' | 'not_tracked';

export interface RequestTiming {
  /** Hours since the client raised it. Null when there is no date. */
  ageHours: number | null;
  /** Hours in whatever lane it is in now. Null when nothing recorded it. */
  stageHours: number | null;
  sla: SlaState;
  /** Hours left against the first-response target; negative when past it. */
  hoursRemaining: number | null;
}

function hoursBetween(from: unknown, to: Date): number | null {
  if (!from) return null;
  const at = new Date(from as any).getTime();
  if (!Number.isFinite(at)) return null;
  return (to.getTime() - at) / 3_600_000;
}

export function requestTiming(
  request: { createdAt?: unknown; stageSince?: unknown; status?: string | null },
  now: Date = new Date()
): RequestTiming {
  const ageHours = hoursBetween(request.createdAt, now);
  // stageSince comes from the last recorded status change. Falling back to
  // createdAt is honest for a request that has never moved.
  const stageHours = hoursBetween(request.stageSince ?? request.createdAt, now);
  const status = normalizeStatus(request.status);

  if (status !== 'New Request') {
    return { ageHours, stageHours, sla: 'met', hoursRemaining: null };
  }
  if (ageHours === null) {
    return { ageHours, stageHours, sla: 'not_tracked', hoursRemaining: null };
  }

  const hoursRemaining = FIRST_RESPONSE_TARGET_HOURS - ageHours;
  const sla: SlaState =
    ageHours >= FIRST_RESPONSE_TARGET_HOURS ? 'overdue'
    : ageHours >= FIRST_RESPONSE_WARNING_HOURS ? 'at_risk'
    : 'on_track';

  return { ageHours, stageHours, sla, hoursRemaining };
}

/** '3d 4h', '19h', '40m'. Null for nothing to say. */
export function durationLabel(hours: number | null): string | null {
  if (hours === null || !Number.isFinite(hours)) return null;
  const total = Math.max(0, hours);
  if (total < 1) return `${Math.max(1, Math.round(total * 60))}m`;
  if (total < 48) return `${Math.round(total)}h`;
  const days = Math.floor(total / 24);
  const rest = Math.round(total % 24);
  return rest > 0 ? `${days}d ${rest}h` : `${days}d`;
}

export function slaLabel(timing: RequestTiming): string | null {
  switch (timing.sla) {
    case 'overdue':
      return `${durationLabel(Math.abs(timing.hoursRemaining || 0))} past first response`;
    case 'at_risk':
      return `${durationLabel(timing.hoursRemaining || 0)} to first response`;
    case 'on_track':
      return `${durationLabel(timing.hoursRemaining || 0)} to first response`;
    default:
      return null;
  }
}

// ─── Priority ───────────────────────────────────────────────────────────────

export type Priority = 'ASAP' | 'High' | 'Normal';

/** Urgency as the intake form writes it, read back without guessing. */
export function priorityOf(request: { urgency?: unknown }): Priority {
  const raw = String(request?.urgency || '').trim().toLowerCase();
  if (raw === 'asap' || raw === 'urgent') return 'ASAP';
  if (raw === 'high') return 'High';
  return 'Normal';
}

// ─── Filtering ──────────────────────────────────────────────────────────────

export interface RequestFilters {
  search?: string;
  status?: string;
  clientId?: string;
  priority?: string;
  assigneeId?: string;
  /** ISO date. Requests raised on or after it. */
  since?: string;
  /** 'attention' is the one that matters: overdue, or nobody owns it. */
  condition?: 'all' | 'overdue' | 'at_risk' | 'unassigned' | 'attention';
}

export const EMPTY_FILTERS: RequestFilters = {
  search: '', status: 'all', clientId: 'all', priority: 'all',
  assigneeId: 'all', since: '', condition: 'all'
};

export function hasActiveFilters(filters: RequestFilters): boolean {
  return Boolean(
    String(filters.search || '').trim()
    || (filters.status && filters.status !== 'all')
    || (filters.clientId && filters.clientId !== 'all')
    || (filters.priority && filters.priority !== 'all')
    || (filters.assigneeId && filters.assigneeId !== 'all')
    || String(filters.since || '').trim()
    || (filters.condition && filters.condition !== 'all')
  );
}

/**
 * A request that somebody should do something about today.
 *
 * Overdue on first response, or old enough to be at risk, or sitting in a
 * Kongila lane with nobody's name on it. An unowned request in a lane that
 * is waiting on the client is not anyone's problem yet.
 */
export function needsAttention(
  request: { createdAt?: unknown; stageSince?: unknown; status?: string | null; assignedAccountManagerId?: unknown },
  now: Date = new Date()
): boolean {
  const timing = requestTiming(request, now);
  if (timing.sla === 'overdue' || timing.sla === 'at_risk') return true;

  const stage = stageFor(request.status);
  if (stage.terminal || stage.waitingOn !== 'kongila') return false;
  return !String(request.assignedAccountManagerId || '').trim();
}

export function matchesFilters(
  request: any,
  filters: RequestFilters,
  now: Date = new Date()
): boolean {
  const term = String(filters.search || '').trim().toLowerCase();
  if (term) {
    const haystack = [
      request.title, request.reference, request.id, request.clientName,
      request.serviceType, request.roleDescription, request.assigneeName
    ].filter(Boolean).map((value: any) => String(value).toLowerCase());
    if (!haystack.some(value => value.includes(term))) return false;
  }

  if (filters.status && filters.status !== 'all'
    && normalizeStatus(request.status) !== normalizeStatus(filters.status)) return false;

  if (filters.clientId && filters.clientId !== 'all'
    && String(request.clientId || '') !== String(filters.clientId)) return false;

  if (filters.priority && filters.priority !== 'all'
    && priorityOf(request) !== filters.priority) return false;

  if (filters.assigneeId && filters.assigneeId !== 'all') {
    const owner = String(request.assignedAccountManagerId || '');
    if (filters.assigneeId === 'unassigned') {
      if (owner.trim()) return false;
    } else if (owner !== String(filters.assigneeId)) {
      return false;
    }
  }

  if (filters.since) {
    const cutoff = new Date(filters.since).getTime();
    const raised = new Date(request.createdAt || 0).getTime();
    if (Number.isFinite(cutoff) && (!Number.isFinite(raised) || raised < cutoff)) return false;
  }

  const condition = filters.condition || 'all';
  if (condition !== 'all') {
    const timing = requestTiming(request, now);
    if (condition === 'overdue' && timing.sla !== 'overdue') return false;
    if (condition === 'at_risk' && timing.sla !== 'at_risk') return false;
    if (condition === 'unassigned' && String(request.assignedAccountManagerId || '').trim()) return false;
    if (condition === 'attention' && !needsAttention(request, now)) return false;
  }

  return true;
}

// ─── Sorting ────────────────────────────────────────────────────────────────

export type SortKey = 'newest' | 'oldest' | 'priority' | 'stage' | 'client' | 'activity';

const PRIORITY_RANK: Record<Priority, number> = { ASAP: 0, High: 1, Normal: 2 };

export function sortRequests(rows: any[], key: SortKey, now: Date = new Date()): any[] {
  const copy = [...rows];
  const time = (value: unknown) => {
    const at = new Date((value as any) || 0).getTime();
    return Number.isFinite(at) ? at : 0;
  };

  switch (key) {
    case 'oldest':
      return copy.sort((a, b) => time(a.createdAt) - time(b.createdAt));
    case 'priority':
      // Urgency first, then the one that has waited longest inside it.
      return copy.sort((a, b) =>
        PRIORITY_RANK[priorityOf(a)] - PRIORITY_RANK[priorityOf(b)]
        || time(a.createdAt) - time(b.createdAt));
    case 'stage':
      return copy.sort((a, b) =>
        stageIndex(a.status) - stageIndex(b.status) || time(b.createdAt) - time(a.createdAt));
    case 'client':
      return copy.sort((a, b) =>
        String(a.clientName || '').localeCompare(String(b.clientName || ''))
        || time(b.createdAt) - time(a.createdAt));
    case 'activity':
      return copy.sort((a, b) =>
        time(b.lastActivityAt || b.createdAt) - time(a.lastActivityAt || a.createdAt));
    case 'newest':
    default:
      return copy.sort((a, b) => time(b.createdAt) - time(a.createdAt));
  }
}

/**
 * How a lane orders itself.
 *
 * New reads newest first: the one that just arrived is the one nobody has
 * seen. Every other lane is a queue, where the longest wait is the next job.
 * ASAP jumps either way.
 */
export function orderWithinStage(rows: any[], stage: RequestStatusName): any[] {
  const byAge = sortRequests(rows, stage === 'New Request' ? 'newest' : 'oldest');
  return byAge.sort((a, b) => PRIORITY_RANK[priorityOf(a)] - PRIORITY_RANK[priorityOf(b)]);
}

// ─── The numbers across the top ─────────────────────────────────────────────

export interface RequestMetrics {
  open: number;
  awaitingReview: number;
  sourcing: number;
  withClient: number;
  needsAttention: number;
  overdue: number;
}

export function requestMetrics(rows: any[], now: Date = new Date()): RequestMetrics {
  let open = 0, awaitingReview = 0, sourcing = 0, withClient = 0, attention = 0, overdue = 0;

  for (const row of rows) {
    const stage = stageFor(row.status);
    if (!stage.terminal) open += 1;
    if (stage.key === 'New Request') awaitingReview += 1;
    if (stage.key === 'Sourcing Talent') sourcing += 1;
    if (stage.waitingOn === 'client' && !stage.terminal) withClient += 1;
    if (needsAttention(row, now)) attention += 1;
    if (requestTiming(row, now).sla === 'overdue') overdue += 1;
  }

  return { open, awaitingReview, sourcing, withClient, needsAttention: attention, overdue };
}

/** The filter a metric tile turns into when clicked. */
export function filtersForMetric(metric: keyof RequestMetrics): RequestFilters {
  switch (metric) {
    case 'awaitingReview': return { ...EMPTY_FILTERS, status: 'New Request' };
    case 'sourcing':       return { ...EMPTY_FILTERS, status: 'Sourcing Talent' };
    case 'withClient':     return { ...EMPTY_FILTERS, status: 'Candidates Ready' };
    case 'needsAttention': return { ...EMPTY_FILTERS, condition: 'attention' };
    case 'overdue':        return { ...EMPTY_FILTERS, condition: 'overdue' };
    case 'open':
    default:               return { ...EMPTY_FILTERS };
  }
}

// ─── A reference a person can say out loud ──────────────────────────────────

/**
 * 'REQ-4F2A9C'.
 *
 * talent_requests has no reference column, and a UUID is not something two
 * people can discuss on a call. Derived from the id rather than stored, so
 * it needs no migration and is stable for the life of the row. Short enough
 * to read out, long enough not to collide in a pipeline this size.
 */
export function requestReference(id: unknown): string {
  const raw = String(id || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!raw) return 'REQ-------';
  return `REQ-${raw.slice(0, 6).padEnd(6, '0')}`;
}
