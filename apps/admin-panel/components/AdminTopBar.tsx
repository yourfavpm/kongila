import React, { useEffect, useMemo, useRef, useState } from 'react';

import { navGroupFor, searchNav } from '@kongila/workflows';

/**
 * The bar across the top of every admin screen.
 *
 * There was no desktop top bar at all. The only one in the portal was the
 * mobile header with a logo and a hamburger, so on a laptop there was
 * nothing telling an operator where they were, nothing to search with, and
 * no way to reach notifications or sign out without going to the bottom of
 * the sidebar.
 *
 * Four things, and deliberately no more: where you are, a way to get
 * somewhere else, what is waiting for you, and who you are signed in as.
 *
 * The search jumps between screens. It does not search records — there is no
 * endpoint that searches across talent, clients and requests at once, and a
 * box that looks like it searches everything but only matches tab names
 * teaches people it is broken. It says what it does.
 */

export default function AdminTopBar({
  activeTab,
  onSelect,
  permissions,
  unreadMessages = 0,
  unreadNotifications = 0,
  operatorName,
  roleLabel,
  onSignOut,
  onRefresh,
  refreshing,
  lastUpdated
}: {
  activeTab: string;
  onSelect: (key: string) => void;
  permissions: string[];
  unreadMessages?: number;
  unreadNotifications?: number;
  operatorName?: string;
  roleLabel: string;
  onSignOut: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  lastUpdated?: Date | null;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);

  const searchRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const matches = useMemo(() => searchNav(query, permissions), [query, permissions]);
  const group = navGroupFor(activeTab);

  useEffect(() => { setActive(0); }, [query]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!searchRef.current?.contains(event.target as Node)) setOpen(false);
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  // Ctrl/Cmd+K, because this is a tool people use all day and reaching for
  // the mouse to change screen forty times is forty interruptions.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const jump = (key: string) => {
    onSelect(key);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <header style={bar}>
      {/*
        Where you are, once.
        
        This carried the page title in an 18px heading, and every page then
        printed the same words again as its own h1 — "Talent Pipeline" above
        "Talent Pipeline". The page owns its title; the frame says which part
        of the portal you are standing in and nothing more.
      */}
      <nav aria-label="Breadcrumb" style={{
        minWidth: 0, flex: '0 1 auto', fontSize: 11.5, fontWeight: 600,
        color: 'var(--text-secondary)', whiteSpace: 'nowrap',
        overflow: 'hidden', textOverflow: 'ellipsis'
      }}>
        Kongila Admin{group ? ` · ${group.label}` : ''}
      </nav>

      {/* A way to get somewhere else. */}
      <div ref={searchRef} style={{ position: 'relative', flex: '1 1 260px', maxWidth: 360 }}>
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={event => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (matches.length === 0) return;
              setActive(current => {
                const next = event.key === 'ArrowDown' ? current + 1 : current - 1;
                return next < 0 ? matches.length - 1 : next >= matches.length ? 0 : next;
              });
            } else if (event.key === 'Enter' && matches[active]) {
              event.preventDefault();
              jump(matches[active].key);
            } else if (event.key === 'Escape') {
              setOpen(false);
            }
          }}
          // Says what it does. A box labelled "Search" that only matches
          // screen names is a box people try once with a candidate's name.
          placeholder="Go to a screen…"
          aria-label="Go to a screen"
          style={searchInput}
        />
        <kbd style={shortcutHint} aria-hidden="true">⌘K</kbd>

        {open && query.trim() && (
          <ul role="listbox" style={dropdown}>
            {matches.length === 0 ? (
              <li style={{ ...row, color: 'var(--text-muted)', cursor: 'default' }}>
                No screen matches &ldquo;{query}&rdquo;. This searches screens, not records.
              </li>
            ) : matches.map((match, index) => (
              <li
                key={match.key}
                role="option"
                aria-selected={index === active}
                onMouseEnter={() => setActive(index)}
                onMouseDown={event => { event.preventDefault(); jump(match.key); }}
                style={{
                  ...row,
                  background: index === active ? 'rgba(20,85,192,0.1)' : 'transparent'
                }}
              >
                <span style={{ fontWeight: 600 }}>{match.label}</span>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{match.group}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* What is waiting. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            title={lastUpdated ? `Last updated ${lastUpdated.toLocaleTimeString()}` : 'Refresh'}
            aria-label="Refresh the workspace data"
            style={iconButton}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
              style={refreshing ? { animation: 'kongila-spin 0.9s linear infinite' } : undefined}>
              <polyline points="23 4 23 10 17 10" />
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
            </svg>
          </button>
        )}

        <TopAction
          label="Messages"
          count={unreadMessages}
          onClick={() => onSelect('messages')}
          hidden={!permissions.includes('view:messages')}
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </TopAction>

        <TopAction
          label="Notifications"
          count={unreadNotifications}
          onClick={() => onSelect('notifications')}
          hidden={!permissions.includes('view:notifications')}
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </TopAction>

        {/* Who you are. */}
        <div ref={menuRef} style={{ position: 'relative' }}>
          <button
            type="button"
            onClick={() => setMenuOpen(value => !value)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            style={{ ...iconButton, width: 'auto', gap: 8, padding: '5px 9px 5px 5px' }}
          >
            <Initials name={operatorName || roleLabel} />
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
              {roleLabel}
            </span>
          </button>

          {menuOpen && (
            <div role="menu" style={menu}>
              <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border-glass)' }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {operatorName || 'Operator'}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>{roleLabel}</div>
              </div>
              {permissions.includes('view:settings') && (
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onSelect('settings'); }} style={menuItem}>
                  Platform settings
                </button>
              )}
              <button type="button" role="menuitem" onClick={onSignOut} style={{ ...menuItem, color: '#EF4444' }}>
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>

      <style>{'@keyframes kongila-spin { to { transform: rotate(360deg); } }'}</style>
    </header>
  );
}

function TopAction({ label, count, onClick, hidden, children }: any) {
  if (hidden) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      title={count > 0 ? `${label} · ${count} unread` : label}
      aria-label={count > 0 ? `${label}, ${count} unread` : label}
      style={{ ...iconButton, position: 'relative' }}
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
      {count > 0 && (
        <span style={{
          position: 'absolute', top: 2, right: 2, minWidth: 15, height: 15,
          padding: '0 4px', borderRadius: 999, background: '#EF4444', color: '#fff',
          fontSize: 9.5, fontWeight: 800, display: 'flex', alignItems: 'center',
          justifyContent: 'center', lineHeight: 1
        }}>
          {count > 99 ? '99+' : count}
        </span>
      )}
    </button>
  );
}

function Initials({ name }: { name: string }) {
  const initials = String(name || '')
    .split(/\s+/).filter(Boolean).slice(0, 2)
    .map(part => part[0]?.toUpperCase()).join('') || '?';
  return (
    <span style={{
      width: 28, height: 28, borderRadius: '50%', background: 'var(--kongila-blue)',
      color: '#fff', fontSize: 11, fontWeight: 800, display: 'inline-flex',
      alignItems: 'center', justifyContent: 'center', flexShrink: 0
    }}>
      {initials}
    </span>
  );
}

/*
 * Part of the frame, not a card on the page.
 *
 * It used to sit inside the content padding with the page background
 * showing around it, which is what made a utility strip read as a large
 * white card above every screen. Flush to the edges, one hairline under
 * it, and shorter now that it is not carrying a heading.
 */
const bar: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
  padding: '9px 28px', borderBottom: '1px solid var(--border-glass)',
  background: 'var(--bg-secondary)', position: 'sticky', top: 0, zIndex: 30
};

const searchInput: React.CSSProperties = {
  width: '100%', padding: '8px 44px 8px 12px', borderRadius: 8,
  border: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)',
  color: 'var(--text-primary)', fontSize: 13, outline: 'none', boxSizing: 'border-box'
};

const shortcutHint: React.CSSProperties = {
  position: 'absolute', right: 9, top: '50%', transform: 'translateY(-50%)',
  fontSize: 10, color: 'var(--text-muted)', border: '1px solid var(--border-glass)',
  borderRadius: 4, padding: '1px 5px', pointerEvents: 'none', fontFamily: 'inherit'
};

const dropdown: React.CSSProperties = {
  position: 'absolute', top: 'calc(100% + 5px)', left: 0, right: 0,
  margin: 0, padding: 4, listStyle: 'none', maxHeight: 300, overflowY: 'auto',
  background: 'var(--bg-card)', border: '1px solid var(--border-glass)',
  borderRadius: 9, boxShadow: '0 14px 32px rgba(0,0,0,0.3)', zIndex: 40
};

const row: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  gap: 12, padding: '8px 10px', borderRadius: 6, cursor: 'pointer',
  fontSize: 13, color: 'var(--text-primary)'
};

const iconButton: React.CSSProperties = {
  width: 34, height: 34, borderRadius: 8, border: '1px solid var(--border-glass)',
  background: 'transparent', color: 'var(--text-secondary)',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  cursor: 'pointer', flexShrink: 0
};

const menu: React.CSSProperties = {
  position: 'absolute', top: 'calc(100% + 6px)', right: 0, minWidth: 200,
  background: 'var(--bg-card)', border: '1px solid var(--border-glass)',
  borderRadius: 9, boxShadow: '0 14px 32px rgba(0,0,0,0.3)', zIndex: 40,
  overflow: 'hidden'
};

const menuItem: React.CSSProperties = {
  display: 'block', width: '100%', textAlign: 'left', background: 'none',
  border: 'none', padding: '10px 12px', fontSize: 13, fontWeight: 600,
  color: 'var(--text-secondary)', cursor: 'pointer'
};
