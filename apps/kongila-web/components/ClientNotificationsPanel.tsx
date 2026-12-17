import React, { useMemo, useState } from 'react';
import { Notification } from '@kongila/shared-types';

/**
 * The notifications screen.
 *
 * Four things were wrong with it, and three of them were invisible in the
 * code and obvious on screen.
 *
 * The rows were squashed. The list was a flex column with a constrained
 * height, and a flex child shrinks below its content unless told not to, so
 * every card was compressed to a sliver: the title clipped top and bottom,
 * the message below the fold and never drawn. GlassCard sets
 * `overflow: hidden`, so the overflow was hidden rather than spilling, which
 * is why it read as a layout bug rather than as missing content.
 *
 * The rows had a curved bar down the left. The unread accent was a 4px
 * `border-left` on a card with a 16px corner radius, so the border followed
 * the curve and drew a bracket. The accent is now a square inset bar.
 *
 * The category tabs matched nothing. They filter on `n.category`, and the
 * API never sent one — it is sent now, derived from module_type.
 *
 * "Load Older Notifications" had no handler. The route returns the most
 * recent 200 and there is no paging behind it, so the button could not have
 * worked. It says what is actually on screen instead.
 */

interface ClientNotificationsPanelProps {
  notifications: Notification[];
  onMarkAllAsRead: () => void;
  onNavigate: (category: string, sourceRecordId?: string) => void;
}

const CATEGORY_ICONS: Record<string, string> = {
  Requests: '\u{1F4C4}',
  Matches: '\u2728',
  Interviews: '\u{1F4C5}',
  Contracts: '\u{1F91D}',
  Billing: '\u{1F4B3}',
  Messages: '\u{1F4AC}',
  Marketing: '\u{1F4E3}',
  System: '\u2699\uFE0F'
};

const CATEGORIES = ['All', 'Unread', 'Requests', 'Matches', 'Interviews', 'Contracts', 'Billing', 'Messages'];

/** Today, yesterday, or the date. A list of timestamps is hard to read. */
function whenLabel(value: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '';

  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const days = Math.floor((startOfToday.getTime() - at.getTime()) / 86400000);

  if (days < 0) return time;
  if (days === 0) return time;
  if (days === 1) return `Yesterday ${time}`;
  if (days < 7) return `${at.toLocaleDateString([], { weekday: 'long' })} ${time}`;
  return `${at.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}

export default function ClientNotificationsPanel({
  notifications,
  onMarkAllAsRead,
  onNavigate
}: ClientNotificationsPanelProps) {
  const [activeFilter, setActiveFilter] = useState('All');

  const sorted = useMemo(
    () =>
      [...notifications].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      ),
    [notifications]
  );

  const filtered = useMemo(
    () =>
      sorted.filter(n => {
        if (activeFilter === 'All') return true;
        if (activeFilter === 'Unread') return !n.read;
        return (n as any).category === activeFilter;
      }),
    [sorted, activeFilter]
  );

  const unreadCount = notifications.filter(n => !n.read).length;

  // How many are in each tab, so an empty one can say so before it is opened.
  const countsByCategory = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const n of notifications) {
      const category = (n as any).category || 'System';
      counts[category] = (counts[category] || 0) + 1;
    }
    return counts;
  }, [notifications]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ fontSize: 24, fontWeight: 700, color: '#0F172A', margin: '0 0 4px 0' }}>
            Notifications
          </h2>
          <p style={{ fontSize: 14, color: '#64748B', margin: 0 }}>
            {unreadCount > 0
              ? `${unreadCount} unread. Opening the screen a notification is about marks it read.`
              : 'Everything here has been read.'}
          </p>
        </div>
        {unreadCount > 0 && (
          <button
            onClick={onMarkAllAsRead}
            style={{
              padding: '9px 16px', fontSize: 13, fontWeight: 600, color: '#0F172A',
              border: '1px solid #E2E8F0', borderRadius: 8, background: '#FFF',
              cursor: 'pointer', whiteSpace: 'nowrap'
            }}
          >
            Mark all as read
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 10, borderBottom: '1px solid #E2E8F0' }}>
        {CATEGORIES.map(cat => {
          const count =
            cat === 'All' ? notifications.length
            : cat === 'Unread' ? unreadCount
            : countsByCategory[cat] || 0;
          return (
            <button
              key={cat}
              onClick={() => setActiveFilter(cat)}
              style={{
                padding: '8px 15px',
                fontSize: 13,
                fontWeight: 600,
                borderRadius: 20,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                border: 'none',
                flexShrink: 0,
                background: activeFilter === cat ? '#0F172A' : '#F1F5F9',
                color: activeFilter === cat ? '#FFF' : count === 0 ? '#94A3B8' : '#475569'
              }}
            >
              {cat}{count > 0 ? ` (${count})` : ''}
            </button>
          );
        })}
      </div>

      {/* A plain column. It used to be height:100% with its own overflow,
          which put a second scrollbar inside the page's own and gave the
          cards a constrained height to shrink inside. */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {filtered.length === 0 ? (
          <div style={{
            padding: 40, textAlign: 'center', border: '1px solid #E2E8F0',
            borderRadius: 12, background: '#FFF', color: '#64748B', fontSize: 14
          }}>
            {activeFilter === 'Unread'
              ? 'Nothing unread.'
              : activeFilter === 'All'
                ? 'No notifications yet.'
                : `Nothing under ${activeFilter}.`}
          </div>
        ) : (
          filtered.map(n => {
            const category = (n as any).category || 'System';
            return (
              <div
                key={n.id}
                role="button"
                tabIndex={0}
                onClick={() => onNavigate(category, (n as any).sourceRecordId)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onNavigate(category, (n as any).sourceRecordId);
                  }
                }}
                style={{
                  // Without this the card shrinks to nothing in a flex column
                  // and clips its own content. This is the whole of why the
                  // rows were slivers.
                  flexShrink: 0,
                  position: 'relative',
                  display: 'flex',
                  gap: 14,
                  alignItems: 'flex-start',
                  padding: '16px 18px 16px 22px',
                  borderRadius: 12,
                  border: '1px solid #E2E8F0',
                  background: n.read ? '#FFF' : '#F8FAFC',
                  cursor: 'pointer',
                  overflow: 'visible'
                }}
              >
                {/* The unread accent, inset and square. A border-left on a
                    rounded card follows the curve and draws a bracket. */}
                {!n.read && (
                  <span
                    aria-hidden="true"
                    style={{
                      position: 'absolute', left: 0, top: 10, bottom: 10,
                      width: 4, borderRadius: 2, background: '#2563EB'
                    }}
                  />
                )}

                <div style={{
                  fontSize: 20, background: '#F1F5F9', width: 38, height: 38,
                  borderRadius: 9, display: 'flex', alignItems: 'center',
                  justifyContent: 'center', flexShrink: 0
                }}>
                  {CATEGORY_ICONS[category] || CATEGORY_ICONS.System}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    display: 'flex', justifyContent: 'space-between',
                    alignItems: 'baseline', gap: 12, marginBottom: 3, flexWrap: 'wrap'
                  }}>
                    <h4 style={{
                      fontSize: 14, fontWeight: n.read ? 500 : 700,
                      color: '#0F172A', margin: 0, lineHeight: 1.45
                    }}>
                      {n.title || n.message}
                    </h4>
                    <span style={{ fontSize: 12, color: '#94A3B8', whiteSpace: 'nowrap' }}>
                      {whenLabel(n.createdAt)}
                    </span>
                  </div>
                  {/* Only when it says something the title has not. Several
                      events set both to the same sentence. */}
                  {n.message && n.message !== n.title && (
                    <p style={{ fontSize: 13, color: '#475569', margin: 0, lineHeight: 1.5 }}>
                      {n.message}
                    </p>
                  )}
                </div>

                {!n.read && (
                  <span
                    aria-label="Unread"
                    style={{
                      width: 8, height: 8, borderRadius: '50%',
                      background: '#2563EB', marginTop: 7, flexShrink: 0
                    }}
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Was a "Load Older Notifications" button with no handler. The route
          returns the most recent 200 and there is no paging behind it, so
          the button was never going to do anything. */}
      {sorted.length >= 200 && (
        <p style={{ textAlign: 'center', fontSize: 12, color: '#94A3B8', margin: 0 }}>
          Showing the 200 most recent.
        </p>
      )}
    </div>
  );
}
