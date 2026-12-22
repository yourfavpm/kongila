/**
 * One set of parts for every admin workspace.
 *
 * Client Pipeline, Talent Pipeline and Hiring Requests each grew their own
 * copy of the same six things — a metric tile, a filter bar, a table
 * skeleton, an empty state, an error banner and a row of pagination — and
 * the copies had already drifted. `MetricStrip` here and `Metric` there.
 * `EmptyBox` and `Empty`. Table cells padded 10px in one and 14px in
 * another. Three screens that do the same job looking like three products.
 *
 * Two things this fixes that are not just tidiness.
 *
 * **`var(--bg-card)` does not exist.** It is not defined in globals.css and
 * never has been. Every card and table surface written against it — in the
 * dashboard, both pipelines, and two places in the page itself — resolved
 * to nothing and fell through to the page's grey. The surfaces that exist
 * are `--bg-secondary` (white card) and `--bg-tertiary` (soft grey), and
 * those are what this file uses.
 *
 * **`#1455C0` is not the brand blue.** Kongila's blue is `--kongila-blue`,
 * `#0047CC`, which the older components use correctly. Three of the newer
 * workspaces had a hardcoded near-miss. The accent here is the variable, so
 * there is one blue and changing it changes everything.
 *
 * Nothing here holds state or fetches. These are presentation parts; the
 * decisions stay in the workspace that uses them, and the reasoning behind
 * each reading stays in the analytics modules.
 */

import React from 'react';

// ─── Tokens ──────────────────────────────────────────────────────────────────
//
// Variables rather than hex, so the theme owns the values. Each one is
// defined in globals.css — checked, not assumed.

export const ACCENT = 'var(--kongila-blue)';
export const SURFACE = 'var(--bg-secondary)';
export const SOFT = 'var(--bg-tertiary)';
export const LINE = 'var(--border-glass)';
export const INK = 'var(--text-primary)';
export const SUBTLE = 'var(--text-secondary)';
export const FAINT = 'var(--text-muted)';

/** Warning and danger have no variables, so they are named once here. */
export const WARN = '#B45309';
export const DANGER = '#B91C1C';

export const surface: React.CSSProperties = {
  background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 12
};

export const input: React.CSSProperties = {
  padding: '8px 12px', borderRadius: 9, border: `1px solid ${LINE}`,
  background: SURFACE, color: INK, fontSize: 13,
  outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit'
};

export const quietButton: React.CSSProperties = {
  padding: '7px 13px', borderRadius: 9, border: `1px solid ${LINE}`,
  background: SURFACE, color: INK, fontSize: 12.5, fontWeight: 600, cursor: 'pointer'
};

export const inlineLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0, cursor: 'pointer',
  color: ACCENT, fontSize: 13, fontWeight: 700, textAlign: 'left'
};

export const tableStyle: React.CSSProperties = {
  width: '100%', borderCollapse: 'collapse', fontSize: 13, background: SURFACE
};

export const th: React.CSSProperties = {
  padding: '11px 14px', fontSize: 10.5, textTransform: 'uppercase',
  letterSpacing: '0.05em', color: SUBTLE, fontWeight: 700, whiteSpace: 'nowrap'
};

export const td: React.CSSProperties = { padding: '13px 14px', verticalAlign: 'top', color: INK };

export const muted: React.CSSProperties = { fontSize: 11, color: FAINT, marginTop: 3 };

// ─── Header ──────────────────────────────────────────────────────────────────

export function WorkspaceHeader({ title, subtitle, actions }: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="page-header" style={{ display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 320px' }}>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{actions}</div>}
    </div>
  );
}

// ─── Metrics ─────────────────────────────────────────────────────────────────

export interface MetricSpec {
  key: string;
  label: string;
  value: number | string;
  hint?: string;
  /** Amber, and only when the number is above zero and somebody must act. */
  warn?: boolean;
  /**
   * A figure to read, not a filter.
   *
   * Some tiles have no rows behind them — "Billed monthly" is a sum, not a
   * set of records. Making every tile clickable would hand those a filter
   * value nothing matches, so clicking one would empty the table. A tile
   * marked `readOnly` renders without a click target at all, rather than
   * offering one that does nothing.
   */
  readOnly?: boolean;
}

/**
 * A tile is the filter for the thing it counts.
 *
 * A count an operator cannot act on is a number to look at. A count that
 * selects the rows behind it is a way into the work, which is the only
 * reason to put it at the top of a screen.
 */
export function MetricTile({ label, value, hint, warn, active, onClick }: MetricSpec & {
  active?: boolean;
  onClick?: () => void;
}) {
  const interactive = typeof onClick === 'function';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!interactive}
      aria-pressed={interactive ? Boolean(active) : undefined}
      style={{
        ...surface,
        textAlign: 'left', padding: '12px 14px', font: 'inherit',
        cursor: interactive ? 'pointer' : 'default',
        borderColor: active ? ACCENT : LINE,
        boxShadow: active ? `0 0 0 1px ${ACCENT} inset` : 'none'
      }}
    >
      <div style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: SUBTLE }}>
        {label}
      </div>
      <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4, color: warn ? WARN : INK }}>
        {value}
      </div>
      {hint && <div style={{ fontSize: 11, color: FAINT, marginTop: 2 }}>{hint}</div>}
    </button>
  );
}

export function MetricRow({ metrics, activeKey, onPick, minWidth = 150 }: {
  metrics: MetricSpec[];
  activeKey?: string;
  onPick?: (key: string) => void;
  minWidth?: number;
}) {
  return (
    <div style={{
      display: 'grid', gap: 10, marginBottom: 18,
      gridTemplateColumns: `repeat(auto-fit, minmax(${minWidth}px, 1fr))`
    }}>
      {metrics.map(metric => (
        <MetricTile
          key={metric.key}
          {...metric}
          active={!metric.readOnly && activeKey === metric.key}
          onClick={onPick && !metric.readOnly ? () => onPick(metric.key) : undefined}
        />
      ))}
    </div>
  );
}

// ─── Filters ─────────────────────────────────────────────────────────────────

export function FilterBar({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
      {children}
    </div>
  );
}

/**
 * A dropdown that offers only values that exist.
 *
 * `options` comes from the data, so a filter never lists a value no record
 * holds — the chip row this pattern replaces offered "Pending", a status
 * the platform does not use, which matched nothing every time it was
 * clicked.
 */
export function FilterSelect({ label, value, onChange, options, extra, maxWidth = 200, hideWhenSingle }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<string | { value: string; label: string }>;
  /** An option that is not a data value, such as "Unassigned". */
  extra?: { value: string; label: string };
  maxWidth?: number;
  hideWhenSingle?: boolean;
}) {
  if (hideWhenSingle && options.length < 2) return null;
  return (
    <select
      value={value}
      onChange={event => onChange(event.target.value)}
      aria-label={label}
      style={{ ...input, width: 'auto', maxWidth }}
    >
      <option value="">{label}</option>
      {extra && <option value={extra.value}>{extra.label}</option>}
      {options.map(option => {
        const key = typeof option === 'string' ? option : option.value;
        const text = typeof option === 'string' ? option : option.label;
        return <option key={key} value={key}>{text}</option>;
      })}
    </select>
  );
}

// ─── States ──────────────────────────────────────────────────────────────────

/**
 * A failure says so and offers the retry.
 *
 * Never an empty table: "No candidates" when the read died is a sentence an
 * operator will believe, and act on.
 */
export function ErrorBanner({ message, onRetry, retryLabel = 'Try again' }: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div role="alert" style={{
      margin: '0 0 16px', padding: '12px 14px', borderRadius: 10,
      border: '1px solid #FCA5A5', background: '#FEF2F2', color: '#991B1B', fontSize: 13
    }}>
      {message}
      {onRetry && (
        <>
          {' '}
          <button type="button" onClick={onRetry} style={{ ...inlineLink, color: '#991B1B' }}>
            {retryLabel}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Two empty states, never one.
 *
 * "Nothing here yet" and "nothing matches your filters" are different
 * facts, and showing the first when the second is true tells an operator
 * their records are gone.
 */
export function EmptyState({ title, body, action }: {
  title: string;
  body?: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div style={{ ...surface, padding: '44px 24px', textAlign: 'center' }}>
      <div style={{ fontWeight: 700, fontSize: 15, color: INK }}>{title}</div>
      {body && (
        <p style={{ margin: '8px auto 0', maxWidth: 440, fontSize: 13, color: SUBTLE, lineHeight: 1.6 }}>
          {body}
        </p>
      )}
      {action && (
        <button type="button" onClick={action.onClick} style={{ ...quietButton, marginTop: 14 }}>
          {action.label}
        </button>
      )}
    </div>
  );
}

/** A skeleton shaped like the table it stands in for, not a spinner. */
export function TableSkeleton({ rows = 6, columns = [220, 150, 110, 130, 80, 150, 90] }: {
  rows?: number;
  columns?: number[];
}) {
  return (
    <div aria-hidden style={{ ...surface, overflow: 'hidden' }}>
      {Array.from({ length: rows }).map((_, row) => (
        <div key={row} style={{
          display: 'flex', gap: 16, padding: '16px 14px',
          borderTop: row === 0 ? 'none' : `1px solid ${LINE}`
        }}>
          {columns.map((width, cell) => (
            <div key={cell} style={{ height: 12, width, borderRadius: 6, background: SOFT }} />
          ))}
        </div>
      ))}
    </div>
  );
}

// ─── Table shell and paging ──────────────────────────────────────────────────

export function TableShell({ headers, minWidth = 1050, children }: {
  headers: string[];
  minWidth?: number;
  children: React.ReactNode;
}) {
  return (
    <div style={{ ...surface, overflowX: 'auto' }}>
      <table style={{ ...tableStyle, minWidth }}>
        <thead>
          <tr style={{ background: SOFT, textAlign: 'left' }}>
            {/* A blank header is the actions column. It needs no label, but
                it does need a cell, or the body shifts a column left. */}
            {headers.map((label, index) => (
              <th key={label || `actions-${index}`} style={th} scope="col">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function TableFooter({ summary, page, pageCount, onPage }: {
  summary: string;
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      gap: 12, flexWrap: 'wrap', marginTop: 12, fontSize: 12.5, color: SUBTLE
    }}>
      <span>{summary}</span>
      {pageCount > 1 && (
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" onClick={() => onPage(page - 1)} disabled={page === 0}
            style={{ ...quietButton, opacity: page === 0 ? 0.5 : 1 }}>Previous</button>
          <span>Page {page + 1} of {pageCount}</span>
          <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pageCount - 1}
            style={{ ...quietButton, opacity: page >= pageCount - 1 ? 0.5 : 1 }}>Next</button>
        </span>
      )}
    </div>
  );
}

// ─── Readings ────────────────────────────────────────────────────────────────

export interface Tone { fg: string; bg: string; border: string }

/**
 * A standing, with the reasons behind it on hover.
 *
 * The reasons are not decoration. Neither pipeline computes a score, and
 * the thing that makes a standing better than a score is that an operator
 * can check how it was reached.
 */
export function StandingPill({ label, reasons, tone }: {
  label: string;
  reasons?: string[];
  tone: Tone;
}) {
  return (
    <span
      title={reasons && reasons.length ? reasons.join('\n') : undefined}
      style={{
        display: 'inline-block', padding: '3px 9px', borderRadius: 999,
        fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap',
        color: tone.fg, background: tone.bg, border: `1px solid ${tone.border}`
      }}
    >
      {label}
    </span>
  );
}

/** Shown where a value is genuinely absent, rather than printing a bare dash. */
export function NotSet({ children = 'Not set' }: { children?: React.ReactNode }) {
  return <span style={{ color: FAINT }}>{children}</span>;
}
