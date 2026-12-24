/**
 * The admin portal's navigation, as a model.
 *
 * Twenty-three destinations in two flat lists, one of them nineteen items
 * long, ordered by nothing in particular: Financial System sat between Skill
 * Assessments and Support Centre, Payroll came after Support, and Audit Logs
 * was last because it was added last. An operator looking for Contracts
 * scanned nineteen labels every time.
 *
 * Grouping them is the whole change. Every key, every label and every
 * permission is the one that already existed — this file adds no
 * destination and removes none, which is what keeps every deep link and
 * every `view:` permission working exactly as before. A test asserts it.
 *
 * Imports nothing, so it runs under `node --test`.
 */

export interface NavItem {
  key: string;
  label: string;
}

export interface NavGroup {
  id: string;
  label: string;
  /** Shown under the heading when the group is open and roomy enough. */
  hint?: string;
  items: NavItem[];
  /** Remotan is a separate product inside the same portal. */
  accent?: 'kongila' | 'remotan';
}

/**
 * The order an operator works in, not the order the tabs were written in.
 *
 * Overview first because it is where a day starts. Then the two pipelines
 * that feed everything, then the hiring work itself, then what happens after
 * somebody is hired, then the things you go to rather than live in.
 */
export const ADMIN_NAV_GROUPS: NavGroup[] = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      { key: 'overview', label: 'Dashboard' }
    ]
  },
  {
    id: 'talent',
    label: 'People & Talent',
    hint: 'Everyone on the supply side',
    items: [
      { key: 'talent-pipeline', label: 'Talent Pipeline' },
      { key: 'vetting', label: 'Talent Vetting' },
      { key: 'assessments', label: 'Skill Assessments' }
    ]
  },
  {
    id: 'hiring',
    label: 'Clients & Hiring',
    hint: 'Demand, from request to offer',
    items: [
      { key: 'client-pipeline', label: 'Client Pipeline' },
      { key: 'hiring-requests', label: 'Hiring Requests' },
      { key: 'matching', label: 'Matching' },
      { key: 'interviews', label: 'Interviews' },
      { key: 'offers', label: 'Offer Queue' }
    ]
  },
  {
    id: 'operations',
    label: 'Workforce Operations',
    hint: 'After somebody is hired',
    items: [
      { key: 'contracts', label: 'Contracts' },
      { key: 'engagements', label: 'Active Work' },
      { key: 'compliance', label: 'Compliance Docs' },
      { key: 'payroll', label: 'Payroll' },
      { key: 'finance', label: 'Financial System' }
    ]
  },
  {
    id: 'admin',
    label: 'Communication & Admin',
    items: [
      { key: 'messages', label: 'Messages' },
      { key: 'notifications', label: 'Notifications' },
      { key: 'support', label: 'Support Center' },
      { key: 'users', label: 'Users & Roles' },
      { key: 'settings', label: 'Platform Settings' },
      { key: 'audit', label: 'Audit Logs' }
    ]
  },
  {
    id: 'remotan',
    label: 'Remotan',
    accent: 'remotan',
    items: [
      { key: 'remotan-overview', label: 'Remotan Overview' },
      { key: 'remotan-clients', label: 'Remotan Clients' },
      { key: 'remotan-talent', label: 'Remotan Talent' },
      { key: 'remotan-payroll', label: 'Payroll & EOR' }
    ]
  }
];

/** Every key the nav can reach, flat. */
export function allNavKeys(): string[] {
  return ADMIN_NAV_GROUPS.flatMap(group => group.items.map(item => item.key));
}

/** The label for a tab, for a page heading or a breadcrumb. */
export function navLabel(key: string): string {
  for (const group of ADMIN_NAV_GROUPS) {
    const found = group.items.find(item => item.key === key);
    if (found) return found.label;
  }
  return '';
}

/** Which group a tab belongs to, for the breadcrumb above it. */
export function navGroupFor(key: string): NavGroup | null {
  return ADMIN_NAV_GROUPS.find(group => group.items.some(item => item.key === key)) || null;
}

/**
 * The nav this operator may see.
 *
 * Filtered on the same `view:<tab>` permission the sidebar has always
 * checked, and a group with nothing left in it disappears rather than
 * leaving an empty heading. Hiding a tab is not access control — the routes
 * refuse independently — but a heading over nothing is just confusing.
 */
export function visibleGroups(permissions: string[]): NavGroup[] {
  const held = new Set(permissions || []);
  return ADMIN_NAV_GROUPS
    .map(group => ({ ...group, items: group.items.filter(item => held.has(`view:${item.key}`)) }))
    .filter(group => group.items.length > 0);
}

/**
 * The first tab this operator is actually allowed to open.
 *
 * Somebody whose role cannot see the dashboard used to land on it anyway and
 * get a refusal as the first thing they saw after signing in.
 */
export function firstAllowedTab(permissions: string[]): string | null {
  const groups = visibleGroups(permissions);
  return groups[0]?.items[0]?.key || null;
}

// ─── Badges ─────────────────────────────────────────────────────────────────

export type BadgeCounts = Record<string, number>;

/**
 * What a collapsed group carries.
 *
 * The point of collapsing a group is to stop reading it, which is fine until
 * the thing needing attention is inside the one you closed. The heading
 * carries the total so closing a group never hides work.
 */
export function groupBadgeTotal(group: NavGroup, badges: BadgeCounts): number {
  return group.items.reduce((total, item) => total + (Number(badges[item.key]) || 0), 0);
}

/** Every badge across the portal, for the one number on a collapsed rail. */
export function totalBadges(badges: BadgeCounts): number {
  return Object.values(badges || {}).reduce((total, value) => total + (Number(value) || 0), 0);
}

// ─── Search ─────────────────────────────────────────────────────────────────

export interface NavMatch {
  key: string;
  label: string;
  group: string;
}

/**
 * Jumping to a screen by typing its name.
 *
 * Only what this operator may open: a search that offers a tab and then
 * refuses it is worse than one that never offered it. Matching is on the
 * label and the group, so "money" finds nothing but "finance" and "payroll"
 * both find themselves, and "client" finds the Client Pipeline and Remotan
 * Clients.
 */
export function searchNav(query: string, permissions: string[], limit = 8): NavMatch[] {
  const term = String(query || '').trim().toLowerCase();
  if (!term) return [];

  const matches: Array<{ match: NavMatch; rank: number }> = [];
  for (const group of visibleGroups(permissions)) {
    for (const item of group.items) {
      const label = item.label.toLowerCase();
      let rank: number;
      if (label === term) rank = 0;
      else if (label.startsWith(term)) rank = 1;
      else if (label.includes(term)) rank = 2;
      else if (group.label.toLowerCase().includes(term)) rank = 3;
      else if (item.key.includes(term)) rank = 3;
      else continue;
      matches.push({ match: { key: item.key, label: item.label, group: group.label }, rank });
    }
  }

  matches.sort((a, b) => a.rank - b.rank || a.match.label.localeCompare(b.match.label));
  return matches.slice(0, limit).map(entry => entry.match);
}
