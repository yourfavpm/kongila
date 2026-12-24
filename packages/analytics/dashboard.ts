/**
 * The admin dashboard, as a model.
 *
 * What it replaces: six metric cards, a scroll box of audit lines and an
 * agent console. Three of the six cards were counts of a single array and
 * one of them, "Contract Value", was the only figure on the page that told
 * an operator anything they could act on.
 *
 * None of it answered the question somebody actually opens a dashboard
 * with, which is not "how many talents are there" but "what do I have to do
 * today, and what has gone wrong while I was away".
 *
 * ── What this file refuses to do ─────────────────────────────────────────
 *
 * It invents no metric. Every number here is counted from a collection the
 * portal already loads, and anything that cannot be counted is reported as
 * unavailable rather than as zero — the distinction `computePlatformMetrics`
 * already makes, kept.
 *
 * It fabricates no history. The trend series counts real timestamps on real
 * rows; a period with no rows is a zero because nothing happened, not
 * because a generator filled it in.
 *
 * It introduces no status. Every lifecycle stage below is one the database
 * holds, and the counts are of rows genuinely at that stage.
 *
 * Imports nothing, so it runs under `node --test`.
 */

// ─── Time windows ───────────────────────────────────────────────────────────

export type Period = '7d' | '30d' | '90d' | 'all';

export const PERIODS: Array<{ key: Period; label: string; days: number | null }> = [
  { key: '7d', label: 'Last 7 days', days: 7 },
  { key: '30d', label: 'Last 30 days', days: 30 },
  { key: '90d', label: 'Last 90 days', days: 90 },
  { key: 'all', label: 'All time', days: null }
];

export function periodStart(period: Period, now: Date = new Date()): Date | null {
  const found = PERIODS.find(entry => entry.key === period);
  if (!found?.days) return null;
  return new Date(now.getTime() - found.days * 86_400_000);
}

function at(value: unknown): number | null {
  if (!value) return null;
  const time = new Date(value as any).getTime();
  return Number.isFinite(time) ? time : null;
}

function withinPeriod(value: unknown, period: Period, now: Date): boolean {
  const start = periodStart(period, now);
  if (!start) return true;
  const time = at(value);
  return time !== null && time >= start.getTime();
}

/** Hours between a timestamp and now. Null when there is no usable date. */
export function hoursSince(value: unknown, now: Date = new Date()): number | null {
  const time = at(value);
  return time === null ? null : (now.getTime() - time) / 3_600_000;
}

export function ageLabel(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return '';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.floor(hours / 24)}d`;
}

// ─── Reading rows without guessing ──────────────────────────────────────────

const lower = (value: unknown) => String(value ?? '').trim().toLowerCase();

/** Candidates whose application nobody has decided on. */
export function isAwaitingVetting(talent: any): boolean {
  const stage = lower(talent?.vettingStage);
  const status = lower(talent?.vettingStatus);
  return stage === 'application under review' || status === 'review' || status === 'applied';
}

/** Vetted and deployable, which is what makes an owner matter. */
export function isVettedTalent(talent: any): boolean {
  const stage = lower(talent?.vettingStage);
  const status = lower(talent?.vettingStatus);
  return status === 'vetted' || stage === 'vetted' || stage === 'vetted & available';
}

// ─── The numbers across the top ─────────────────────────────────────────────

export interface Kpi {
  key: string;
  label: string;
  /** Null means "could not be computed", which is not the same as zero. */
  value: number | null;
  /** A second line, where one adds something. */
  hint?: string;
  /** Where clicking it goes, and with what already filtered. */
  tab?: string;
  query?: Record<string, string>;
  /** Draws attention only when the number is one somebody must act on. */
  tone?: 'plain' | 'warn';
}

export interface KpiGroup {
  id: string;
  label: string;
  kpis: Kpi[];
}

export interface DashboardInput {
  talents: any[];
  requests: any[];
  matches: any[];
  contracts: any[];
  interviews: any[];
  offers: any[];
  supportTickets: any[];
  documents: any[];
  organizations: any[];
  invoices?: any[];
}

/**
 * The KPI groups.
 *
 * Grouped rather than a wall of cards, because "total registered talent" and
 * "offers awaiting dispatch" are not the same kind of fact and putting them
 * in identical boxes side by side tells an operator that they are.
 *
 * Every entry that is actionable carries the tab and filter that answers it,
 * so a number is a way in rather than a thing to look at.
 */
export function kpiGroups(input: DashboardInput, period: Period, now: Date = new Date()): KpiGroup[] {
  const {
    talents = [], requests = [], contracts = [], interviews = [],
    offers = [], supportTickets = [], organizations = []
  } = input;

  const awaitingVetting = talents.filter(isAwaitingVetting).length;
  const vetted = talents.filter(isVettedTalent);
  const unowned = vetted.filter(talent => !String(talent?.talentManagerId || '').trim()).length;

  const newRequests = requests.filter(request => lower(request?.status) === 'new request').length;
  const sourcing = requests.filter(request => lower(request?.status) === 'sourcing talent').length;
  const withClient = requests.filter(request =>
    ['candidates ready', 'client interview'].includes(lower(request?.status))).length;

  const liveContracts = contracts.filter(contract =>
    ['active', 'signed', 'client signed', 'talent signed'].includes(lower(contract?.status))).length;
  const awaitingSignature = contracts.filter(contract =>
    lower(contract?.status) === 'pending signatures'
    || lower(contract?.status) === 'pending_signatures').length;

  const offersToReview = offers.filter(offer => lower(offer?.status) === 'submitted').length;
  const offersToSend = offers.filter(offer => lower(offer?.status) === 'admin_approved').length;
  const offersWithTalent = offers.filter(offer => lower(offer?.status) === 'sent_to_talent').length;

  const openTickets = supportTickets.filter(ticket =>
    ['open', 'in progress'].includes(lower(ticket?.status))).length;

  return [
    {
      id: 'talent',
      label: 'Talent',
      kpis: [
        {
          key: 'talent-total', label: 'Registered', value: talents.length,
          hint: `${vetted.length} vetted`, tab: 'talent-pipeline'
        },
        {
          key: 'talent-new', label: 'New this period',
          value: talents.filter(talent => withinPeriod(talent?.dateJoined, period, now)).length,
          tab: 'talent-pipeline'
        },
        {
          key: 'talent-vetting', label: 'Awaiting a decision', value: awaitingVetting,
          tab: 'vetting', tone: awaitingVetting > 0 ? 'warn' : 'plain'
        },
        {
          key: 'talent-unowned', label: 'Vetted, no manager', value: unowned,
          tab: 'talent-pipeline', tone: unowned > 0 ? 'warn' : 'plain'
        }
      ]
    },
    {
      id: 'clients',
      label: 'Clients',
      kpis: [
        { key: 'clients-total', label: 'Organisations', value: organizations.length, tab: 'client-pipeline' },
        {
          key: 'clients-new', label: 'New this period',
          value: organizations.filter(organization =>
            withinPeriod(organization?.createdAt || organization?.created_at, period, now)).length,
          tab: 'client-pipeline'
        },
        {
          key: 'clients-unowned', label: 'No account manager',
          value: organizations.filter(organization =>
            !String(organization?.accountManagerId || organization?.account_manager_id || '').trim()).length,
          tab: 'client-pipeline', tone: 'warn'
        }
      ]
    },
    {
      id: 'hiring',
      label: 'Hiring',
      kpis: [
        { key: 'requests-open', label: 'Open requests',
          value: requests.filter(request => lower(request?.status) !== 'closed').length,
          tab: 'hiring-requests' },
        { key: 'requests-new', label: 'Awaiting review', value: newRequests,
          tab: 'hiring-requests', query: { status: 'New Request' },
          tone: newRequests > 0 ? 'warn' : 'plain' },
        { key: 'requests-sourcing', label: 'Sourcing', value: sourcing,
          tab: 'hiring-requests', query: { status: 'Sourcing Talent' } },
        { key: 'requests-client', label: 'With the client', value: withClient, tab: 'hiring-requests' }
      ]
    },
    {
      id: 'interviews',
      label: 'Interviews',
      kpis: [
        {
          key: 'interviews-upcoming', label: 'Upcoming',
          value: interviews.filter(interview => {
            const when = at(interview?.scheduledTime || interview?.date || interview?.scheduled_time);
            return when !== null && when >= now.getTime();
          }).length,
          tab: 'interviews'
        },
        {
          key: 'interviews-reschedule', label: 'Reschedule asked',
          value: interviews.filter(interview => interview?.rescheduleRequested).length,
          tab: 'interviews', tone: 'warn'
        },
        {
          key: 'interviews-done', label: 'Completed this period',
          value: interviews.filter(interview =>
            lower(interview?.status) === 'completed'
            && withinPeriod(interview?.scheduledTime || interview?.date, period, now)).length,
          tab: 'interviews'
        }
      ]
    },
    {
      id: 'commercial',
      label: 'Offers, contracts and work',
      kpis: [
        { key: 'offers-review', label: 'Offers to review', value: offersToReview,
          tab: 'offers', tone: offersToReview > 0 ? 'warn' : 'plain' },
        { key: 'offers-send', label: 'Approved, not sent', value: offersToSend,
          tab: 'offers', tone: offersToSend > 0 ? 'warn' : 'plain' },
        { key: 'offers-talent', label: 'With the candidate', value: offersWithTalent, tab: 'offers' },
        { key: 'contracts-signing', label: 'Awaiting signature', value: awaitingSignature,
          tab: 'contracts', tone: awaitingSignature > 0 ? 'warn' : 'plain' },
        { key: 'contracts-live', label: 'Live contracts', value: liveContracts, tab: 'contracts' },
        { key: 'support-open', label: 'Open tickets', value: openTickets,
          tab: 'support', tone: openTickets > 0 ? 'warn' : 'plain' }
      ]
    }
  ];
}

// ─── What needs attention ───────────────────────────────────────────────────

export interface AttentionItem {
  id: string;
  /** What is wrong, in one line. */
  title: string;
  /** Who or what it concerns. */
  subject: string;
  /** Where it has got to. */
  status?: string;
  /** Hours it has been like this. Null when nothing dates it. */
  ageHours: number | null;
  /** Whose it is, where anybody owns it. */
  owner?: string | null;
  tab: string;
  query?: Record<string, string>;
  /** 0 is most urgent. Used for ordering, not for colour. */
  severity: number;
  kind: string;
}

/**
 * The work, ordered by how late it is.
 *
 * Severity is a rank and nothing else: it decides what sits at the top, and
 * it is deliberately not a colour. Painting nine kinds of item in three
 * shades of red produces a page that is entirely red, which is a page where
 * nothing stands out.
 *
 * Nothing here is invented. Each kind is a filter over rows the portal
 * already holds, and an item appears only when there is a row behind it.
 */
export function attentionItems(
  input: DashboardInput,
  options: { firstResponseHours?: number; staleTicketHours?: number; limit?: number } = {},
  now: Date = new Date()
): AttentionItem[] {
  const firstResponse = options.firstResponseHours ?? 48;
  const staleTicket = options.staleTicketHours ?? 48;
  const limit = options.limit ?? 40;

  const {
    talents = [], requests = [], contracts = [], interviews = [],
    offers = [], supportTickets = [], organizations = []
  } = input;

  const items: AttentionItem[] = [];
  const clientName = (id: unknown) =>
    organizations.find((organization: any) => String(organization?.id) === String(id))?.name || '';

  // ── Requests nobody has answered ────────────────────────────────────
  for (const request of requests) {
    if (lower(request?.status) !== 'new request') continue;
    const age = hoursSince(request?.createdAt, now);
    if (age === null || age < firstResponse) continue;
    items.push({
      id: `request-late:${request.id}`,
      kind: 'request',
      title: 'No first response',
      subject: request?.title || request?.serviceType || 'Hiring request',
      status: 'New Request',
      ageHours: age,
      owner: request?.assignedAccountManagerId ? 'Assigned' : null,
      tab: 'hiring-requests',
      query: { condition: 'overdue' },
      severity: 0
    });
  }

  // ── Requests nobody owns ────────────────────────────────────────────
  for (const request of requests) {
    const status = lower(request?.status);
    if (status === 'closed' || status === 'new request') continue;
    if (String(request?.assignedAccountManagerId || '').trim()) continue;
    items.push({
      id: `request-unowned:${request.id}`,
      kind: 'request',
      title: 'No account manager',
      subject: request?.title || 'Hiring request',
      status: request?.status,
      ageHours: hoursSince(request?.createdAt, now),
      owner: null,
      tab: 'hiring-requests',
      query: { condition: 'unassigned' },
      severity: 1
    });
  }

  // ── Offers sitting in the queue ─────────────────────────────────────
  for (const offer of offers) {
    const status = lower(offer?.status);
    if (status !== 'submitted' && status !== 'admin_approved') continue;
    items.push({
      id: `offer:${offer.id}`,
      kind: 'offer',
      title: status === 'submitted' ? 'Offer waiting on review' : 'Approved, not sent to the candidate',
      subject: offer?.role_title || offer?.offer_reference || 'Offer',
      status: offer?.status,
      ageHours: hoursSince(offer?.submitted_at || offer?.created_at, now),
      owner: null,
      tab: 'offers',
      query: { offer: String(offer.id) },
      severity: status === 'submitted' ? 1 : 2
    });
  }

  // ── Candidates waiting on a decision ────────────────────────────────
  for (const talent of talents) {
    if (!isAwaitingVetting(talent)) continue;
    const age = hoursSince(talent?.dateJoined, now);
    items.push({
      id: `vetting:${talent.id}`,
      kind: 'talent',
      title: 'Application waiting on a decision',
      subject: talent?.name || 'Candidate',
      status: talent?.vettingStage || talent?.vettingStatus,
      ageHours: age,
      owner: talent?.talentManagerId ? 'Assigned' : null,
      tab: 'vetting',
      severity: 2
    });
  }

  // ── Vetted candidates nobody is managing ────────────────────────────
  for (const talent of talents) {
    if (!isVettedTalent(talent)) continue;
    if (String(talent?.talentManagerId || '').trim()) continue;
    items.push({
      id: `talent-unowned:${talent.id}`,
      kind: 'talent',
      title: 'Vetted, no talent manager',
      subject: talent?.name || 'Candidate',
      status: talent?.vettingStage || 'Vetted',
      ageHours: hoursSince(talent?.dateJoined, now),
      owner: null,
      tab: 'talent-pipeline',
      severity: 3
    });
  }

  // ── Interviews somebody has asked to move ───────────────────────────
  for (const interview of interviews) {
    if (!interview?.rescheduleRequested) continue;
    items.push({
      id: `interview:${interview.id}`,
      kind: 'interview',
      title: 'Reschedule requested',
      subject: interview?.talentName || interview?.roleTitle || 'Interview',
      status: interview?.status,
      ageHours: hoursSince(interview?.rescheduleRequestedAt || interview?.createdAt, now),
      owner: null,
      tab: 'interviews',
      severity: 1
    });
  }

  // ── Contracts waiting on a signature ────────────────────────────────
  for (const contract of contracts) {
    const status = lower(contract?.status);
    if (status !== 'pending signatures' && status !== 'pending_signatures') continue;
    items.push({
      id: `contract:${contract.id}`,
      kind: 'contract',
      title: 'Awaiting signature',
      subject: contract?.roleTitle || contract?.role_title || clientName(contract?.clientId) || 'Contract',
      status: contract?.status,
      ageHours: hoursSince(contract?.startDate || contract?.start_date, now),
      owner: null,
      tab: 'contracts',
      severity: 2
    });
  }

  // ── Tickets nobody has closed ───────────────────────────────────────
  for (const ticket of supportTickets) {
    if (!['open', 'in progress'].includes(lower(ticket?.status))) continue;
    const age = hoursSince(ticket?.createdAt || ticket?.created_at, now);
    if (age !== null && age < staleTicket) continue;
    items.push({
      id: `ticket:${ticket.id}`,
      kind: 'support',
      title: 'Support ticket still open',
      subject: ticket?.subject || ticket?.title || 'Ticket',
      status: ticket?.status,
      ageHours: age,
      owner: null,
      tab: 'support',
      severity: lower(ticket?.priority) === 'high' || lower(ticket?.priority) === 'urgent' ? 1 : 3
    });
  }

  // Most urgent first, then oldest inside each rank. An item with no date
  // sorts last within its rank rather than first, because an unknown age is
  // not an emergency.
  items.sort((a, b) =>
    a.severity - b.severity
    || (b.ageHours ?? -1) - (a.ageHours ?? -1));

  return items.slice(0, limit);
}

export function attentionCounts(items: AttentionItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] || 0) + 1;
  return counts;
}

// ─── Lifecycles ─────────────────────────────────────────────────────────────

export interface FunnelStage {
  key: string;
  label: string;
  count: number;
  tab: string;
  query?: Record<string, string>;
}

/**
 * How many rows are at each stage.
 *
 * A count of what is there now, not a conversion rate. A funnel drawn from
 * current counts is a snapshot of where work is piled up, and labelling it
 * conversion would be claiming the rows moved through it, which this cannot
 * know without per-row history.
 */
export function hiringFunnel(requests: any[], offers: any[], contracts: any[]): FunnelStage[] {
  const countAt = (status: string) =>
    requests.filter(request => lower(request?.status) === status).length;

  return [
    { key: 'new', label: 'New', count: countAt('new request'), tab: 'hiring-requests', query: { status: 'New Request' } },
    { key: 'review', label: 'Under review', count: countAt('reviewing'), tab: 'hiring-requests', query: { status: 'Reviewing' } },
    { key: 'sourcing', label: 'Sourcing', count: countAt('sourcing talent'), tab: 'hiring-requests', query: { status: 'Sourcing Talent' } },
    { key: 'ready', label: 'Candidates ready', count: countAt('candidates ready'), tab: 'hiring-requests', query: { status: 'Candidates Ready' } },
    { key: 'interview', label: 'Interviewing', count: countAt('client interview'), tab: 'hiring-requests', query: { status: 'Client Interview' } },
    {
      key: 'offer', label: 'Offer out',
      count: offers.filter(offer => lower(offer?.status) === 'sent_to_talent').length,
      tab: 'offers'
    },
    {
      key: 'contract', label: 'Contracted',
      count: contracts.filter(contract =>
        ['active', 'signed', 'client signed', 'talent signed'].includes(lower(contract?.status))).length,
      tab: 'contracts'
    }
  ];
}

export function talentFunnel(talents: any[]): FunnelStage[] {
  const atStatus = (status: string) =>
    talents.filter(talent => lower(talent?.vettingStatus) === status).length;

  return [
    { key: 'applied', label: 'Applied', count: atStatus('applied'), tab: 'talent-pipeline' },
    { key: 'review', label: 'In review', count: atStatus('review'), tab: 'vetting' },
    { key: 'vetted', label: 'Vetted', count: talents.filter(isVettedTalent).length, tab: 'talent-pipeline' },
    {
      key: 'matched', label: 'Matched',
      count: talents.filter(talent => lower(talent?.vettingStatus) === 'matched').length,
      tab: 'matching'
    },
    {
      key: 'deployed', label: 'Deployed',
      count: talents.filter(talent => lower(talent?.vettingStatus) === 'deployed').length,
      tab: 'engagements'
    }
  ];
}

// ─── Trends ─────────────────────────────────────────────────────────────────

export interface TrendPoint {
  /** The bucket's start, as an ISO day. */
  day: string;
  label: string;
  count: number;
}

/**
 * How many rows carry a date inside each bucket.
 *
 * Counting, not modelling. A bucket with no rows is a zero because nothing
 * happened in it; nothing here fills a gap or smooths a line, and a series
 * over a period with no data comes back as zeros rather than as a shape.
 *
 * Rows with no usable date are left out entirely rather than piled into the
 * first bucket, which is how a seeded import appears as a spike on the day
 * somebody happened to load it.
 */
export function trendSeries(
  rows: any[],
  dateField: string | ((row: any) => unknown),
  period: Period,
  now: Date = new Date()
): TrendPoint[] {
  const read = typeof dateField === 'function' ? dateField : (row: any) => row?.[dateField];
  const days = PERIODS.find(entry => entry.key === period)?.days;

  // 'All time' over a long history would be hundreds of daily columns, so it
  // falls back to the longest bounded window rather than drawing something
  // unreadable.
  const span = days ?? 90;
  const bucketDays = span <= 14 ? 1 : span <= 45 ? 3 : 7;
  const buckets: TrendPoint[] = [];

  const end = new Date(now);
  end.setHours(23, 59, 59, 999);

  for (let offset = span - bucketDays; offset >= 0; offset -= bucketDays) {
    const start = new Date(end.getTime() - (offset + bucketDays - 1) * 86_400_000);
    start.setHours(0, 0, 0, 0);
    buckets.push({
      day: start.toISOString().slice(0, 10),
      label: start.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
      count: 0
    });
  }

  if (buckets.length === 0) return buckets;

  const firstStart = new Date(`${buckets[0].day}T00:00:00`).getTime();
  for (const row of rows) {
    const time = at(read(row));
    if (time === null || time < firstStart || time > end.getTime()) continue;
    const index = Math.min(
      buckets.length - 1,
      Math.floor((time - firstStart) / (bucketDays * 86_400_000))
    );
    buckets[index].count += 1;
  }

  return buckets;
}

// ─── The headline band ───────────────────────────────────────────────────────

/**
 * The four figures that answer "what is the state of Kongila".
 *
 * `kpiGroups` returns five groups of comparable tiles, which is the right
 * shape for browsing and the wrong one for opening a dashboard: twenty-odd
 * equal rectangles say everything is equally important, so the eye lands
 * nowhere and the screen reads as a wall.
 *
 * These four are picked because each is one side of the business and the
 * number moves on its own:
 *
 *   supply   — talent registered
 *   demand   — hiring requests still open
 *   motion   — interviews agreed and still to come
 *   outcome  — contracts live
 *
 * They are drawn from the same groups, never computed separately, so the
 * headline can never disagree with the section under it. A key that no
 * longer exists is dropped rather than rendered as a zero — and
 * dashboard.test.ts asserts every key here is one kpiGroups produces, so
 * the band cannot quietly empty itself when a key is renamed.
 */
export const HEADLINE_KEYS = ['talent-total', 'requests-open', 'interviews-upcoming', 'contracts-live'];

export function headlineKpis(groups: KpiGroup[]): Kpi[] {
  const byKey = new Map<string, Kpi>();
  for (const group of groups || []) {
    for (const kpi of group.kpis || []) byKey.set(kpi.key, kpi);
  }
  return HEADLINE_KEYS.map(key => byKey.get(key)).filter(Boolean) as Kpi[];
}

/** The same groups with the headline figures taken out, so nothing shows twice. */
export function secondaryGroups(groups: KpiGroup[]): KpiGroup[] {
  const headline = new Set(HEADLINE_KEYS);
  return (groups || [])
    .map(group => ({ ...group, kpis: (group.kpis || []).filter(kpi => !headline.has(kpi.key)) }))
    .filter(group => group.kpis.length > 0);
}

// ─── The activity feed ───────────────────────────────────────────────────────

/**
 * What kind of thing an audit entry is about.
 *
 * Read from `entityType`, which recordAudit fills, and falling back to the
 * words of the action for entries written before it did. The fallback is
 * deliberately narrow: a guess that is wrong is worse than "Other", because
 * a filter that quietly drops entries is a filter that hides them.
 */
export function activityKind(entry: any): string {
  const entityType = String(entry?.entityType || entry?.entity_type || '').trim().toLowerCase();
  if (entityType) {
    if (entityType.includes('talent') || entityType.includes('assessment')) return 'talent';
    if (entityType.includes('organization') || entityType.includes('client')) return 'client';
    if (entityType.includes('request') || entityType.includes('match')) return 'hiring';
    if (entityType.includes('interview')) return 'interview';
    if (entityType.includes('offer')) return 'offer';
    if (entityType.includes('contract') || entityType.includes('document')) return 'contract';
    if (entityType.includes('invoice') || entityType.includes('payout')) return 'finance';
    if (entityType.includes('user') || entityType.includes('role')) return 'admin';
    return 'other';
  }
  /*
   * Order matters, and one word decides it.
   *
   * "Candidate" belongs to both sides: "Submit Candidates" is a hiring act
   * against a request, "Send Interview To Candidate" is an interview one,
   * and neither is a change to a talent record. So the specific phrases are
   * tested before the general ones, and the talent rule does not claim the
   * bare word at all.
   */
  const action = String(entry?.action || '').toLowerCase();
  if (/interview/.test(action)) return 'interview';
  if (/request|match|shortlist|submit candidates|sourcing/.test(action)) return 'hiring';
  if (/talent|vetting|assessment|stage decision|work simulation/.test(action)) return 'talent';
  if (/client|organisation|organization|company/.test(action)) return 'client';
  if (/offer/.test(action)) return 'offer';
  if (/contract|signature|compliance/.test(action)) return 'contract';
  if (/invoice|payout|payroll|fee/.test(action)) return 'finance';
  if (/user|role|permission|invite|operator|account/.test(action)) return 'admin';
  return 'other';
}

export const ACTIVITY_KINDS: Array<{ key: string; label: string }> = [
  { key: 'talent', label: 'Talent' },
  { key: 'client', label: 'Clients' },
  { key: 'hiring', label: 'Hiring' },
  { key: 'interview', label: 'Interviews' },
  { key: 'offer', label: 'Offers' },
  { key: 'contract', label: 'Contracts' },
  { key: 'finance', label: 'Finance' },
  { key: 'admin', label: 'Administration' },
  { key: 'other', label: 'Other' }
];

/**
 * The feed, filtered and newest first.
 *
 * The period filter drops entries with no usable timestamp rather than
 * keeping them: an entry that cannot be placed in time does not belong in
 * a view defined by time. With no period set, they are kept and sort last.
 */
export function filterActivity(
  entries: any[],
  options: { kind?: string; period?: Period } = {},
  now: Date = new Date()
): any[] {
  const from = options.period ? periodStart(options.period, now) : null;
  const wanted = String(options.kind || '').trim();

  return (entries || [])
    .filter(entry => {
      if (wanted && activityKind(entry) !== wanted) return false;
      if (!from) return true;
      const at = Date.parse(String(entry?.timestamp ?? ''));
      return Number.isFinite(at) && at >= from.getTime();
    })
    .sort((a, b) => {
      const at = Date.parse(String(a?.timestamp ?? ''));
      const bt = Date.parse(String(b?.timestamp ?? ''));
      if (!Number.isFinite(at) && !Number.isFinite(bt)) return 0;
      if (!Number.isFinite(at)) return 1;
      if (!Number.isFinite(bt)) return -1;
      return bt - at;
    });
}

/** How many entries of each kind are in the set, for the filter chips. */
export function activityCounts(entries: any[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of entries || []) {
    const kind = activityKind(entry);
    counts[kind] = (counts[kind] || 0) + 1;
  }
  return counts;
}
