import React, { useEffect, useMemo, useState } from 'react';

import {
  PERIODS,
  headlineKpis,
  secondaryGroups,
  ACTIVITY_KINDS,
  activityCounts,
  activityKind,
  filterActivity,
  kpiGroups,
  hiringFunnel,
  talentFunnel,
  trendSeries,
  ageLabel,
  type Period,
  type AttentionItem,
  type Kpi,
  type FunnelStage,
  type TrendPoint
} from '@kongila/analytics';
import { SURFACE, LINE } from './workspace/kit';

/**
 * The operations dashboard.
 *
 * What it replaces: six metric cards, a scroll box of audit lines and an
 * agent console. Three of the six cards counted a single array; the only one
 * that told an operator anything actionable was "Contract Value".
 *
 * A dashboard is opened with one question, and it is not "how many talents
 * are there". It is "what has gone wrong while I was away, and what do I do
 * about it". Every count here is therefore a way into work: each tile
 * carries the tab and filter that answers it, rather than being a number to
 * look at.
 *
 * There was an attention list above these counts. It was removed on request:
 * the same items are reachable from the tiles and from each workspace's own
 * attention queue, where they sit next to the thing you would do about them.
 * `attentionItems` and `attentionCounts` remain in analytics/dashboard.ts,
 * exported and tested, for whatever asks next.
 *
 * Every number comes from the collections the portal already holds. There is
 * no invented metric, no fabricated history, and no status that the database
 * does not have. Where something genuinely cannot be computed it says so
 * rather than showing a zero, which is the distinction computePlatformMetrics
 * already drew and this keeps.
 */

const NAVY = '#14213D';
const BLUE = '#1455C0';
const PERIOD_KEY = 'kongila.admin.dashboard.period';

export default function AdminDashboard({
  data,
  loading,
  error,
  onRetry,
  onNavigate,
  operatorName,
  lastUpdated,
  auditLogs = [],
  agentLogs = [],
  renderAgentConsole,
  quickActions = []
}: {
  data: any;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** Takes an operator to a screen, with a filter already applied. */
  onNavigate: (tab: string, query?: Record<string, string>) => void;
  operatorName?: string;
  lastUpdated?: Date | null;
  auditLogs?: any[];
  agentLogs?: any[];
  /** The existing trail and console, kept rather than rebuilt. */
  renderAgentConsole?: () => React.ReactNode;
  quickActions?: Array<{ label: string; onClick: () => void }>;
}) {
  const [period, setPeriod] = useState<Period>('30d');
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(PERIOD_KEY) as Period | null;
      if (stored && PERIODS.some(entry => entry.key === stored)) setPeriod(stored);
    } catch { /* Private browsing. The default is fine. */ }
  }, []);
  const choosePeriod = (next: Period) => {
    setPeriod(next);
    try { window.localStorage.setItem(PERIOD_KEY, next); } catch { /* ignore */ }
  };

  const now = useMemo(() => new Date(), [data]);
  const groups = useMemo(() => kpiGroups(data, period, now), [data, period, now]);

  const hiring = useMemo(
    () => hiringFunnel(data.requests || [], data.offers || [], data.contracts || []),
    [data]
  );
  const talent = useMemo(() => talentFunnel(data.talents || []), [data]);

  const requestTrend = useMemo(
    () => trendSeries(data.requests || [], 'createdAt', period, now), [data, period, now]
  );
  const talentTrend = useMemo(
    () => trendSeries(data.talents || [], 'dateJoined', period, now), [data, period, now]
  );

  const headline = useMemo(() => headlineKpis(groups), [groups]);
  const secondary = useMemo(() => secondaryGroups(groups), [groups]);

  const hasAnyData = (data.talents?.length || 0) + (data.requests?.length || 0) > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* ── Who, when, and how fresh ─────────────────────────────── */}
      <header style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 850, color: 'var(--text-primary)' }}>
            {greeting()}{operatorName ? `, ${operatorName.split(' ')[0]}` : ''}
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
            {lastUpdated && (
              <span style={{ color: 'var(--text-muted)' }}>
                {' · '}updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </p>
        </div>

        <div role="group" aria-label="Time period" style={{ display: 'inline-flex', border: '1px solid var(--border-glass)', borderRadius: 8, overflow: 'hidden' }}>
          {PERIODS.map(entry => (
            <button
              key={entry.key}
              type="button"
              onClick={() => choosePeriod(entry.key)}
              aria-pressed={period === entry.key}
              style={{
                border: 'none', cursor: 'pointer', padding: '7px 13px', fontSize: 12.5, fontWeight: 700,
                background: period === entry.key ? 'rgba(20,85,192,0.12)' : 'transparent',
                color: period === entry.key ? BLUE : 'var(--text-secondary)'
              }}
            >
              {entry.label.replace('Last ', '')}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <div role="alert" style={banner('#FEF2F2', '#FECACA', '#991B1B')}>
          {error}{' '}
          {onRetry && <button type="button" onClick={onRetry} style={linkButton('#991B1B')}>Try again</button>}
        </div>
      )}

      {loading && !hasAnyData && !error ? (
        <DashboardSkeleton />
      ) : (
        <>
          {/*
            The band.

            Five groups of comparable tiles is the right shape for browsing
            and the wrong one for opening a dashboard: twenty-odd equal
            rectangles say everything matters equally, so the eye lands
            nowhere. Four figures lead — supply, demand, motion, outcome —
            and the rest sit beneath them, smaller, each still one click
            from the work behind it.

            Both come from the same kpiGroups call, so the headline cannot
            disagree with the section below it, and nothing is shown twice.
          */}
          <section>
            <h2 style={sectionHeading}>Where Kongila stands</h2>
            <div style={{
              display: 'grid', gap: 12,
              gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))'
            }}>
              {headline.map(kpi => (
                <HeadlineTile key={kpi.key} kpi={kpi} onNavigate={onNavigate} />
              ))}
            </div>
          </section>

          {secondary.map(group => (
            <section key={group.id}>
              <h2 style={sectionHeading}>{group.label}</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                {group.kpis.map(kpi => (
                  <KpiTile key={kpi.key} kpi={kpi} onNavigate={onNavigate} />
                ))}
              </div>
            </section>
          ))}

          {/*
            Two pipelines, and deliberately not one.

            A candidate's journey and a client's request are different
            records with different lifecycles: a candidate is vetted once
            and may sit available for months, while a request moves through
            sourcing to an offer. Drawing them as a single funnel would
            imply every registration flows into a placement, which is
            neither true nor measurable from counts.

            Each is a snapshot of where records sit now, not a conversion
            rate — that would claim rows moved through these stages, and
            knowing that needs per-row history nobody keeps.
          */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))', gap: 18 }}>
            <Funnel
              title="Hiring"
              hint="Where requests are sitting now. A snapshot, not a conversion rate."
              stages={hiring}
              onNavigate={onNavigate}
            />
            <Funnel
              title="Talent"
              hint="Candidates by vetting status."
              stages={talent}
              onNavigate={onNavigate}
            />
          </div>

          {/*
            What has been happening, over the period chosen above.

            Real timestamps counted into buckets. No smoothing, no
            projection, and no filled gaps: a quiet week should look quiet.
          */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))', gap: 18 }}>
            <Trend title="Hiring requests raised" points={requestTrend} />
            <Trend title="Talent registered" points={talentTrend} />
          </div>

          {quickActions.length > 0 && (
            <section>
              <h2 style={sectionHeading}>Quick actions</h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {quickActions.map(action => (
                  <button key={action.label} type="button" onClick={action.onClick} className="btn-secondary">
                    {action.label}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* The existing trail and console, kept and given room rather
              than rebuilt. They were in cramped scroll boxes. */}
          {/*
            The activity feed.
            
            This was a render prop handing back an unfiltered scroll box of
            the thirty most recent entries. It now filters by what the entry
            was about and by the period chosen at the top of the page, and
            every chip carries how many entries are behind it, so a filter
            that would show nothing says so before it is clicked.
          */}
          <ActivityFeed
            entries={auditLogs}
            period={period}
            now={now}
            onOpenFullLog={() => onNavigate('audit')}
          />

          {renderAgentConsole && agentLogs.length > 0 && (
            <section>
              <h2 style={sectionHeading}>System activity</h2>
              {renderAgentConsole()}
            </section>
          )}
        </>
      )}
    </div>
  );
}

// ─── Attention ──────────────────────────────────────────────────────────────

const KIND_LABELS: Record<string, string> = {
  request: 'Requests', offer: 'Offers', talent: 'Talent',
  interview: 'Interviews', contract: 'Contracts', support: 'Support'
};

/**
 * One of the four that lead the page.
 *
 * Larger than a KpiTile and nothing else different: same data, same route
 * through to the work. The size is the hierarchy — if these needed a
 * colour or a border to stand out, the layout would not be doing its job.
 */
/**
 * Who did what, most recent first.
 *
 * Only entries the trail actually holds. The counts on the chips come from
 * the same set the list is drawn from, so a chip reading 4 cannot open on
 * an empty list.
 */
function ActivityFeed({ entries, period, now, onOpenFullLog }: {
  entries: any[];
  period: Period;
  now: Date;
  onOpenFullLog: () => void;
}) {
  const [kind, setKind] = useState('');
  const [scoped, setScoped] = useState(true);

  const inPeriod = useMemo(
    () => filterActivity(entries, scoped ? { period } : {}, now),
    [entries, period, scoped, now]
  );
  const counts = useMemo(() => activityCounts(inPeriod), [inPeriod]);
  const shown = useMemo(() => filterActivity(inPeriod, { kind }, now), [inPeriod, kind, now]);
  const chips = ACTIVITY_KINDS.filter(entry => (counts[entry.key] || 0) > 0);

  return (
    <section>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ ...sectionHeading, margin: 0 }}>Recent activity</h2>
        <button type="button" onClick={() => setScoped(!scoped)} style={{
          background: 'none', border: 'none', padding: 0, cursor: 'pointer',
          fontSize: 12, fontWeight: 700, color: BLUE
        }}>
          {scoped ? 'Show all time' : 'Limit to the period above'}
        </button>
        <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-muted)' }}>
          {shown.length} {shown.length === 1 ? 'entry' : 'entries'}
        </span>
      </div>

      {chips.length > 1 && (
        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', margin: '10px 0 12px' }}>
          <Chip label="All" count={inPeriod.length} active={!kind} onClick={() => setKind('')} />
          {chips.map(entry => (
            <Chip
              key={entry.key}
              label={entry.label}
              count={counts[entry.key] || 0}
              active={kind === entry.key}
              onClick={() => setKind(kind === entry.key ? '' : entry.key)}
            />
          ))}
        </div>
      )}

      <div style={{ ...panel, padding: 0, overflow: 'hidden' }}>
        {shown.length === 0 ? (
          <p style={{ margin: 0, padding: '28px 20px', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
            Nothing recorded {scoped ? 'in this period' : 'yet'}.
          </p>
        ) : (
          <div style={{ maxHeight: 420, overflowY: 'auto' }}>
            {shown.slice(0, 60).map((entry: any, index: number) => (
              <div key={entry.id || index} style={{
                display: 'flex', gap: 12, padding: '12px 18px',
                borderTop: index === 0 ? 'none' : '1px solid var(--border-glass)', fontSize: 12.5
              }}>
                <span style={{ color: BLUE, fontWeight: 700, flexShrink: 0, maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {entry.actor || 'Unknown'}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ color: 'var(--text-primary)' }}>{entry.action}</strong>
                  {entry.details ? `: ${entry.details}` : ''}
                  <span style={{ display: 'block', fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    {ACTIVITY_KINDS.find(k => k.key === activityKind(entry))?.label || 'Other'}
                    {entry.timestamp ? ` · ${new Date(entry.timestamp).toLocaleString()}` : ' · time not recorded'}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {shown.length > 60 && (
        <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
          Showing the 60 most recent of {shown.length}.{' '}
          <button type="button" onClick={onOpenFullLog} style={{
            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
            color: BLUE, fontWeight: 700, fontSize: 12
          }}>
            Open the full audit log
          </button>
        </p>
      )}
    </section>
  );
}

function Chip({ label, count, active, onClick }: {
  label: string; count: number; active: boolean; onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} style={{
      padding: '5px 11px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, cursor: 'pointer',
      border: `1px solid ${active ? BLUE : 'var(--border-glass)'}`,
      background: active ? 'rgba(20,85,192,0.1)' : 'var(--bg-secondary)',
      color: active ? BLUE : 'var(--text-secondary)'
    }}>
      {label} <span style={{ opacity: 0.7 }}>{count}</span>
    </button>
  );
}

function HeadlineTile({ kpi, onNavigate }: { kpi: Kpi; onNavigate: (tab: string, query?: Record<string, string>) => void }) {
  const clickable = Boolean(kpi.tab);
  const warn = kpi.tone === 'warn' && (kpi.value || 0) > 0;
  const body = (
    <>
      <span style={{
        display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em',
        textTransform: 'uppercase', color: 'var(--text-secondary)'
      }}>
        {kpi.label}
      </span>
      <span style={{
        display: 'block', fontSize: 34, fontWeight: 850, lineHeight: 1.05, marginTop: 8,
        color: warn ? '#B91C1C' : NAVY
      }}>
        {/* Null is "could not be computed", which is not zero. */}
        {kpi.value === null ? <span style={{ fontSize: 15, color: 'var(--text-muted)' }}>Unavailable</span> : kpi.value}
      </span>
      {kpi.hint && (
        <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginTop: 6 }}>
          {kpi.hint}
        </span>
      )}
    </>
  );

  if (!clickable) return <div style={{ ...tile, padding: '18px 20px' }}>{body}</div>;
  return (
    <button
      type="button"
      onClick={() => onNavigate(kpi.tab!, kpi.query)}
      style={{ ...tile, padding: '18px 20px', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
    >
      {body}
    </button>
  );
}

function KpiTile({ kpi, onNavigate }: { kpi: Kpi; onNavigate: (tab: string, query?: Record<string, string>) => void }) {
  const clickable = Boolean(kpi.tab);
  const warn = kpi.tone === 'warn' && (kpi.value || 0) > 0;

  const body = (
    <>
      <span style={{
        display: 'block', fontSize: 22, fontWeight: 850, lineHeight: 1.1,
        color: warn ? '#B91C1C' : 'var(--text-primary)'
      }}>
        {/* Null is "could not be computed", which is not zero. Showing 0
            for an unknown is how a dashboard lies quietly. */}
        {kpi.value === null ? <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>Not available</span> : kpi.value}
      </span>
      <span style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginTop: 5 }}>
        {kpi.label}
      </span>
      {kpi.hint && (
        <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
          {kpi.hint}
        </span>
      )}
    </>
  );

  if (!clickable) return <div style={{ ...tile, cursor: 'default' }}>{body}</div>;

  return (
    <button
      type="button"
      onClick={() => onNavigate(kpi.tab!, kpi.query)}
      style={{ ...tile, textAlign: 'left', cursor: 'pointer', borderColor: warn ? 'rgba(239,68,68,0.3)' : 'var(--border-glass)' }}
    >
      {body}
    </button>
  );
}

function Funnel({ title, hint, stages, onNavigate }: {
  title: string; hint: string; stages: FunnelStage[];
  onNavigate: (tab: string, query?: Record<string, string>) => void;
}) {
  const peak = Math.max(1, ...stages.map(stage => stage.count));

  return (
    <section style={panel}>
      <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--text-primary)' }}>{title}</h2>
      <p style={{ margin: '5px 0 16px', fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.55 }}>{hint}</p>

      <div style={{ display: 'grid', gap: 8 }}>
        {stages.map(stage => (
          <button
            key={stage.key}
            type="button"
            onClick={() => onNavigate(stage.tab, stage.query)}
            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', width: '100%' }}
          >
            <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 3 }}>
              <span style={{ color: 'var(--text-secondary)' }}>{stage.label}</span>
              <span style={{ fontWeight: 800, color: 'var(--text-primary)' }}>{stage.count}</span>
            </span>
            <span style={{ display: 'block', height: 6, borderRadius: 3, background: 'var(--bg-tertiary)', overflow: 'hidden' }}>
              <span style={{
                display: 'block', height: '100%', borderRadius: 3,
                width: `${Math.round((stage.count / peak) * 100)}%`,
                background: BLUE, minWidth: stage.count > 0 ? 3 : 0
              }} />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/**
 * A bar per bucket, counted from real timestamps.
 *
 * No smoothing, no projection, no filled gaps. A flat line of zeros means
 * nothing happened, which is a true and useful thing for a dashboard to say.
 */
function Trend({ title, points }: { title: string; points: TrendPoint[] }) {
  const peak = Math.max(1, ...points.map(point => point.count));
  const total = points.reduce((sum, point) => sum + point.count, 0);

  return (
    <section style={panel}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--text-primary)' }}>{title}</h2>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-secondary)' }}>{total} in period</span>
      </div>

      {total === 0 ? (
        <p style={{ margin: '14px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
          Nothing in this period.
        </p>
      ) : (
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 96, marginTop: 16 }}>
          {points.map(point => (
            <div
              key={point.day}
              title={`${point.label}: ${point.count}`}
              style={{
                flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column',
                justifyContent: 'flex-end', height: '100%'
              }}
            >
              <div style={{
                height: `${Math.max(2, Math.round((point.count / peak) * 100))}%`,
                background: point.count > 0 ? BLUE : 'var(--bg-tertiary)',
                borderRadius: '3px 3px 0 0'
              }} />
            </div>
          ))}
        </div>
      )}

      {total > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)', marginTop: 6 }}>
          <span>{points[0]?.label}</span>
          <span>{points[points.length - 1]?.label}</span>
        </div>
      )}
    </section>
  );
}

/**
 * The page's own shape while it loads.
 *
 * Not a spinner on an empty page: the portal used to render with every
 * collection still an empty array, so the first thing an operator saw was a
 * dashboard reporting zero of everything, which then filled in.
 */
function DashboardSkeleton() {
  const bar: React.CSSProperties = { background: 'var(--bg-tertiary)', borderRadius: 6 };
  return (
    <div aria-busy="true" aria-label="Loading the dashboard" style={{ display: 'grid', gap: 22 }}>
      <div style={{ ...panel, display: 'grid', gap: 10 }}>
        <div style={{ ...bar, height: 14, width: 170 }} />
        {[0, 1, 2].map(row => <div key={row} style={{ ...bar, height: 38 }} />)}
      </div>
      {[0, 1].map(group => (
        <div key={group} style={{ display: 'grid', gap: 10 }}>
          <div style={{ ...bar, height: 11, width: 110 }} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
            {[0, 1, 2, 3].map(tile => <div key={tile} style={{ ...bar, height: 82 }} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

function greeting(now: Date = new Date()): string {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

// ─── Styles ─────────────────────────────────────────────────────────────────

/*
 * `--bg-card` is not a variable this project defines, and never was.
 * Every panel and tile written against it resolved to nothing and fell
 * through to the page's grey, so the dashboard's cards had no surface of
 * their own. `--bg-secondary` is the white card surface in globals.css.
 */
const panel: React.CSSProperties = {
  background: SURFACE, border: `1px solid ${LINE}`,
  borderRadius: 12, padding: 20
};

const tile: React.CSSProperties = {
  background: SURFACE, border: `1px solid ${LINE}`,
  borderRadius: 10, padding: '14px 16px', display: 'block', width: '100%'
};

const sectionHeading: React.CSSProperties = {
  margin: '0 0 10px', fontSize: 11, fontWeight: 800, textTransform: 'uppercase',
  letterSpacing: '0.07em', color: 'var(--text-muted)'
};

const attentionRow: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  gap: 14, width: '100%', textAlign: 'left', cursor: 'pointer',
  padding: '11px 13px', borderRadius: 8,
  border: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)'
};

const banner = (background: string, border: string, color: string): React.CSSProperties => ({
  padding: '12px 14px', borderRadius: 8, background,
  border: `1px solid ${border}`, color, fontSize: 13.5, lineHeight: 1.6
});

const linkButton = (color: string): React.CSSProperties => ({
  background: 'none', border: 'none', padding: 0, color,
  fontSize: 13, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline'
});
