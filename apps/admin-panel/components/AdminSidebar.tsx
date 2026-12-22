import React, { useCallback, useEffect, useMemo, useState } from 'react';

import {
  visibleGroups,
  groupBadgeTotal,
  totalBadges,
  type BadgeCounts,
  type NavGroup
} from '@kongila/workflows';

/**
 * The admin portal's navigation.
 *
 * What it replaces: nineteen destinations in one flat list under a heading
 * that said KONGILA, ordered by when each was built. Financial System sat
 * between Skill Assessments and Support Centre; Audit Logs was last because
 * it was added last. Finding Contracts meant reading nineteen labels.
 *
 * Five groups now, in the order a day runs: the dashboard, the two pipelines
 * that feed everything, the hiring work itself, what happens after somebody
 * is hired, and the things you visit rather than live in. Remotan keeps its
 * own section because it is a separate product in the same portal.
 *
 * Every key, label and permission is the one that already existed. The
 * regroup changes order and headings and nothing else, which is what keeps
 * every deep link and every `view:` permission working. adminNav.test.ts
 * asserts it against a written-out list of the keys from before.
 *
 * Two things a grouped nav has to get right:
 *
 *   A collapsed group must not hide work, so its heading carries the total
 *   of the badges inside it. Otherwise the first thing people learn is that
 *   closing a group loses things, and they stop closing them.
 *
 *   A group containing the screen you are on cannot be shut. Collapsing the
 *   group you are standing in leaves the nav with no indication of where
 *   you are.
 */

const COLLAPSED_KEY = 'kongila.admin.nav.collapsed';
const COMPACT_KEY = 'kongila.admin.nav.compact';

export default function AdminSidebar({
  activeTab,
  onSelect,
  permissions,
  badges,
  renderIcon,
  roleLabel,
  onSignOut
}: {
  activeTab: string;
  onSelect: (key: string) => void;
  permissions: string[];
  badges: BadgeCounts;
  /** The portal's existing icon set, passed in rather than duplicated. */
  renderIcon: (key: string) => React.ReactNode;
  roleLabel: string;
  onSignOut: () => void;
}) {
  const groups = useMemo(() => visibleGroups(permissions), [permissions]);

  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [compact, setCompact] = useState(false);

  // Both survive a reload. An operator who works from a compact rail should
  // not be handed the full sidebar every morning.
  useEffect(() => {
    try {
      const storedGroups = window.localStorage.getItem(COLLAPSED_KEY);
      if (storedGroups) setCollapsed(JSON.parse(storedGroups));
      setCompact(window.localStorage.getItem(COMPACT_KEY) === '1');
    } catch { /* Private browsing. The defaults are fine. */ }
  }, []);

  const persist = (next: string[]) => {
    setCollapsed(next);
    try { window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };

  const chooseCompact = (next: boolean) => {
    setCompact(next);
    try { window.localStorage.setItem(COMPACT_KEY, next ? '1' : '0'); } catch { /* ignore */ }
  };

  const holdsActive = useCallback(
    (group: NavGroup) => group.items.some(item => item.key === activeTab),
    [activeTab]
  );

  const toggle = (group: NavGroup) => {
    // The group you are standing in stays open.
    if (holdsActive(group)) return;
    persist(collapsed.includes(group.id)
      ? collapsed.filter(id => id !== group.id)
      : [...collapsed, group.id]);
  };

  // ── Compact: an icon rail ───────────────────────────────────────────
  if (compact) {
    return (
      <nav aria-label="Admin sections" style={{ ...shell, width: 64, padding: '18px 8px' }}>
        <button
          type="button"
          onClick={() => chooseCompact(false)}
          aria-label="Expand the navigation"
          title={`Expand${totalBadges(badges) > 0 ? ` · ${totalBadges(badges)} waiting` : ''}`}
          style={{ ...railButton, marginBottom: 14, position: 'relative' }}
        >
          <Chevron direction="right" />
          {totalBadges(badges) > 0 && <span style={railDot} />}
        </button>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, overflowY: 'auto', flex: 1 }}>
          {groups.flatMap(group => group.items).map(item => {
            const active = item.key === activeTab;
            const count = Number(badges[item.key]) || 0;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelect(item.key)}
                aria-current={active ? 'page' : undefined}
                title={count > 0 ? `${item.label} · ${count}` : item.label}
                style={{
                  ...railButton,
                  position: 'relative',
                  background: active ? 'rgba(20,85,192,0.12)' : 'transparent',
                  color: active ? 'var(--kongila-blue)' : 'var(--text-secondary)'
                }}
              >
                {renderIcon(item.key)}
                {count > 0 && <span style={railDot} />}
              </button>
            );
          })}
        </div>
      </nav>
    );
  }

  // ── Full ────────────────────────────────────────────────────────────
  return (
    <>
      <div className="sidebar-logo" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}>
        <img src="/images/kongilalogo-cropped.png" alt="Kongila" style={{ width: 140, height: 'auto', objectFit: 'contain', display: 'block' }} />
        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
          Admin Portal
        </span>
      </div>

      <nav aria-label="Admin sections" className="sidebar-menu">
        {groups.map(group => {
          const isCollapsed = collapsed.includes(group.id) && !holdsActive(group);
          const total = groupBadgeTotal(group, badges);
          const remotan = group.accent === 'remotan';

          return (
            <section key={group.id} style={{ marginTop: group.id === 'overview' ? 4 : 10 }}>
              <button
                type="button"
                onClick={() => toggle(group)}
                aria-expanded={!isCollapsed}
                disabled={holdsActive(group)}
                style={{
                  ...groupHeading,
                  color: remotan ? 'var(--accent-teal)' : 'var(--text-muted)',
                  borderTop: group.id === 'overview' ? 'none' : '1px solid var(--border-glass)',
                  cursor: holdsActive(group) ? 'default' : 'pointer'
                }}
              >
                <span style={{ flex: 1, textAlign: 'left' }}>{group.label}</span>
                {/* Carried on the heading so a closed group never hides work. */}
                {isCollapsed && total > 0 && (
                  <span style={{ ...badgeStyle, background: 'var(--kongila-blue)' }}>{total}</span>
                )}
                {!holdsActive(group) && <Chevron direction={isCollapsed ? 'right' : 'down'} />}
              </button>

              {!isCollapsed && (
                <>
                  {group.hint && (
                    <p style={{ margin: '0 8px 6px', fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                      {group.hint}
                    </p>
                  )}
                  {group.items.map(item => {
                    const active = item.key === activeTab;
                    const count = Number(badges[item.key]) || 0;
                    return (
                      <div
                        key={item.key}
                        role="button"
                        tabIndex={0}
                        aria-current={active ? 'page' : undefined}
                        className={`menu-item ${active ? 'active' : ''}`}
                        onClick={() => onSelect(item.key)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            onSelect(item.key);
                          }
                        }}
                        style={remotan && active ? {
                          color: 'var(--accent-teal)',
                          background: 'rgba(10,191,188,0.08)',
                          borderColor: 'rgba(10,191,188,0.2)'
                        } : undefined}
                      >
                        <span style={{ fontSize: 15, display: 'flex', alignItems: 'center' }}>
                          {renderIcon(item.key)}
                        </span>
                        <span style={{ flex: 1 }}>{item.label}</span>
                        {count > 0 && (
                          <span style={{
                            ...badgeStyle,
                            background: item.key === 'interviews' ? '#EF4444' : 'var(--kongila-blue)'
                          }}>
                            {count}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </section>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Logged in as</div>
        <div style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>{roleLabel}</div>
        <div style={{ fontSize: 11, color: 'var(--accent-teal)', marginTop: 2 }}>Kongila + Remotan</div>

        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button type="button" onClick={onSignOut} style={footerButton}>Sign out</button>
          <button
            type="button"
            onClick={() => chooseCompact(true)}
            title="Collapse the navigation"
            aria-label="Collapse the navigation"
            style={{ ...footerButton, padding: '6px 9px' }}
          >
            <Chevron direction="left" />
          </button>
        </div>
      </div>
    </>
  );
}

function Chevron({ direction }: { direction: 'right' | 'down' | 'left' }) {
  const rotation = direction === 'down' ? 90 : direction === 'left' ? 180 : 0;
  return (
    <svg
      width="11" height="11" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
      style={{ transform: `rotate(${rotation}deg)`, transition: 'transform 0.15s', flexShrink: 0 }}
      aria-hidden="true"
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

const shell: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', alignItems: 'center',
  height: '100%', borderRight: '1px solid var(--border-glass)'
};

const railButton: React.CSSProperties = {
  width: 40, height: 40, borderRadius: 9, border: 'none',
  background: 'transparent', color: 'var(--text-secondary)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  cursor: 'pointer', flexShrink: 0
};

const railDot: React.CSSProperties = {
  position: 'absolute', top: 7, right: 7, width: 7, height: 7,
  borderRadius: '50%', background: '#EF4444'
};

const groupHeading: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6, width: '100%',
  background: 'none', border: 'none',
  fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
  letterSpacing: '0.08em', padding: '12px 8px 6px'
};

const badgeStyle: React.CSSProperties = {
  color: '#fff', borderRadius: 10, padding: '1px 6px',
  fontSize: 10, fontWeight: 700
};

const footerButton: React.CSSProperties = {
  background: 'none', border: '1px solid rgba(255,255,255,0.1)',
  color: 'var(--text-secondary)', padding: '6px 12px',
  borderRadius: 6, fontSize: 11, cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', gap: 6
};
