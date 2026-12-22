import React, { useEffect, useMemo, useState } from 'react';

import {
  PERIODS,
  kpiGroups,
  attentionItems,
  attentionCounts,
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
 * about it". So the attention list sits above everything else and the
 * counts sit under it, because a count is a way into work rather than the
 * work itself.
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
  renderAuditTrail,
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
  renderAuditTrail?: () => React.ReactNode;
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
  const attention = useMemo(() => attentionItems(data, {}, now), [data, now]);
  const counts = useMemo(() => attentionCounts(attention), [attention]);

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

  const hasAnyData = (data.talents?.length || 0) + (data.requests?.length || 0) > 0;

  return (
    <div style={{ padding: '24px 28px 48px', display: 'flex', flexDirection: 'column', gap: 22 }}>
      {/* ── Who, when, and how fresh ─────────────────────────────── */}
      <header style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 850, color: 'var(--text-primary)' }}>
            {greeting()}{operatorName ? `, ${operatorName.split(' ')[0]}` : ''}
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
            {' · '}
            {attention.length === 0
              ? 'Nothing is waiting on operations.'
              : `${attention.length} thing${attention.length === 1 ? '' : 's'} need attention.`}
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
          {/* ── What needs attention ───────────────────────────────
              First, and largest. The thing an operator came for. */}
          <AttentionCentre
            items={attention}
            counts={counts}
            onNavigate={onNavigate}
            everLoaded={hasAnyData}
          />

          {/* ── The counts ─────────────────────────────────────────── */}
          {groups.map(group => (
            <section key={group.id}>
              <h2 style={sectionHeading}>{group.label}</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                {group.kpis.map(kpi => (
                  <KpiTile key={kpi.key} kpi={kpi} onNavigate={onNavigate} />
                ))}
              </div>
            </section>
          ))}

          {/* ── Where work is piled up ─────────────────────────────── */}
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

          {/* ── What has been happening ────────────────────────────── */}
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
          {renderAuditTrail && (
            <section>
              <h2 style={sectionHeading}>Recent activity</h2>
              {renderAuditTrail()}
            </section>
          )}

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

function AttentionCentre({ items, counts, onNavigate, everLoaded }: {
  items: AttentionItem[];
  counts: Record<string, number>;
  onNavigate: (tab: string, query?: Record<string, string>) => void;
  everLoaded: boolean;
}) {
  const [kind, setKind] = useState<string>('all');
  const [showAll, setShowAll] = useState(false);

  const shown = kind === 'all' ? items : items.filter(item => item.kind === kind);
  const visible = showAll ? shown : shown.slice(0, 8);

  if (items.length === 0) {
    return (
      <section style={{ ...panel, borderColor: everLoaded ? 'rgba(16,185,129,0.3)' : 'var(--border-glass)' }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--text-primary)' }}>
          Needs attention
        </h2>
        <p style={{ margin: '8px 0 0', fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
          {everLoaded
            ? 'Nothing is overdue, unassigned or waiting on a decision. Everything in the pipeline is with somebody.'
            : 'Nothing to show yet. Items appear here when a request goes unanswered, a candidate waits on a decision, or an offer sits in the queue.'}
        </p>
      </section>
    );
  }

  return (
    <section style={{ ...panel, borderColor: 'rgba(239,68,68,0.28)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--text-primary)' }}>
          Needs attention
          <span style={{ marginLeft: 8, fontSize: 13, fontWeight: 700, color: '#EF4444' }}>
            {items.length}
          </span>
        </h2>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Chip label={`All ${items.length}`} active={kind === 'all'} onClick={() => setKind('all')} />
          {Object.entries(counts).map(([key, count]) => (
            <Chip
              key={key}
              label={`${KIND_LABELS[key] || key} ${count}`}
              active={kind === key}
              onClick={() => setKind(key)}
            />
          ))}
        </div>
      </div>

      <ul style={{ listStyle: 'none', margin: '16px 0 0', padding: 0, display: 'grid', gap: 7 }}>
        {visible.map(item => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onNavigate(item.tab, item.query)}
              style={attentionRow}
            >
              <span style={{ minWidth: 0, flex: '1 1 260px' }}>
                <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {item.title}
                </span>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  {item.subject}
                  {item.status ? ` · ${String(item.status).replace(/_/g, ' ')}` : ''}
                  {item.owner ? ` · ${item.owner}` : ''}
                </span>
              </span>
              {/* Age as a fact, not a colour. Nine kinds of item in three
                  shades of red is a page that is entirely red. */}
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                {ageLabel(item.ageHours) || 'no date'}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {shown.length > visible.length && (
        <button type="button" onClick={() => setShowAll(true)} style={{ ...linkButton(BLUE), marginTop: 12 }}>
          Show the other {shown.length - visible.length}
        </button>
      )}
    </section>
  );
}

// ─── Pieces ─────────────────────────────────────────────────────────────────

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

function Chip({ label, active, onClick }: any) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{
        border: `1px solid ${active ? BLUE : 'var(--border-glass)'}`,
        background: active ? 'rgba(20,85,192,0.1)' : 'transparent',
        color: active ? BLUE : 'var(--text-secondary)',
        borderRadius: 999, padding: '4px 11px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer'
      }}
    >
      {label}
    </button>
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
