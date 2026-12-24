/**
 * What a client's colleagues may do.
 *
 * A client account belongs to a company, not to a person. Colleagues were
 * already invitable, and the invitation carried one of three strings —
 * 'Full Access', 'Billing Only', 'View Only' — which were written into
 * client_profiles.permission_level at signup and then checked by nothing at
 * all. RequestActor did not carry the value, no route read it, and no screen
 * was hidden by it. A person invited as View Only could place a hiring
 * request, approve a shortlist, extend an offer and sign a contract.
 *
 * The strings were also free text. 'Full Access', 'full access' and
 * 'Full access' were three different values in the same column, so even a
 * check written later would have had to guess.
 *
 * Settled here: four roles, stored in snake_case, each a named bundle of
 * permissions. The legacy strings normalise onto them so existing rows keep
 * working. Permission is the unit that routes check, the same shape the
 * operator side uses in roles.ts, so the two read alike.
 *
 * Ownership is separate from role. Exactly one member of a company is its
 * primary contact, recorded on organizations.primary_contact_user_id, and a
 * handful of powers belong to that person alone — transferring the account,
 * and removing or demoting another admin. A role cannot grant them, which is
 * what stops an invited admin from locking the founder out of their own
 * company.
 *
 * This file imports nothing, so it can be tested on its own.
 */

export const CLIENT_ROLES = [
  'admin',
  'hiring_manager',
  'billing',
  'viewer'
] as const;

export type ClientRole = typeof CLIENT_ROLES[number];

/** Every section the client portal can show. */
export const CLIENT_SECTIONS = [
  'dashboard', 'company', 'requests', 'radar', 'scheduling', 'offers', 'team', 'contracts',
  'billing', 'remotan', 'messaging', 'notifications', 'profile', 'support'
] as const;

export type ClientSectionKey = typeof CLIENT_SECTIONS[number];

const SECTION_LABELS: Record<ClientSectionKey, string> = {
  dashboard: 'Overview',
  company: 'My company',
  requests: 'Hiring requests',
  radar: 'Matched talent',
  scheduling: 'Interviews',
  // Where an offer has got to. A client used to find out by going back to
  // Matched Talents and reading a status chip on a candidate card, which
  // says nothing about why an offer has sat with Kongila for three days.
  offers: 'Offers',
  // Two different things, and they were one nav item. `team` is the people
  // working for this client; `contracts` is the agreements behind them. A
  // contract waiting to be signed is a job to do, and it was buried under a
  // list of people already working.
  team: 'My team',
  contracts: 'Contracts & agreements',
  billing: 'Billing',
  remotan: 'Remotan',
  messaging: 'Messages',
  notifications: 'Notifications',
  profile: 'Settings',
  support: 'Support'
};

export interface ClientPermissionDefinition {
  key: string;
  label: string;
  group: string;
  description: string;
  /**
   * Granting this lets the holder invite colleagues and change what they can
   * do, which means they can grant themselves anything the company has.
   * Shown with a warning on the team screen.
   */
  escalates?: boolean;
}

/** The permission that opens each section. */
export const CLIENT_SECTION_PERMISSIONS: Record<ClientSectionKey, string> =
  CLIENT_SECTIONS.reduce((map, section) => {
    map[section] = `view:${section}`;
    return map;
  }, {} as Record<ClientSectionKey, string>);

/**
 * Permissions that change something, as opposed to opening a screen.
 *
 * Each is checked on the server by the route that performs it, so taking one
 * away actually stops the action rather than hiding the button that starts
 * it. A hidden button is a design decision; an unchecked route is a hole.
 */
export const CLIENT_ACTION_PERMISSIONS: ClientPermissionDefinition[] = [
  {
    key: 'requests.create',
    label: 'Raise hiring requests',
    group: 'Hiring',
    description: 'Submit a new role for Kongila to source against.'
  },
  {
    key: 'requests.manage',
    label: 'Manage hiring requests',
    group: 'Hiring',
    description: 'Edit, pause, reopen or close the company’s open roles.'
  },
  {
    key: 'matches.decide',
    label: 'Shortlist and reject candidates',
    group: 'Hiring',
    description: 'Decide who moves forward from a shortlist Kongila sends.'
  },
  {
    key: 'interviews.manage',
    label: 'Request and schedule interviews',
    group: 'Hiring',
    description: 'Ask for an interview, agree a time, reschedule or cancel it.'
  },
  {
    key: 'offers.create',
    label: 'Extend offers',
    group: 'Hiring',
    description: 'Make an offer to a candidate, including its rate and start date.'
  },
  {
    key: 'contracts.sign',
    label: 'Sign contracts',
    group: 'Hiring',
    description:
      'Sign on behalf of the company. Whoever holds this commits the company '
      + 'to the engagement and its cost.'
  },
  {
    key: 'engagements.manage',
    label: 'Manage active engagements',
    group: 'Hiring',
    description: 'Request a replacement, raise an issue, end an engagement.'
  },
  {
    key: 'billing.pay',
    label: 'Pay invoices',
    group: 'Money',
    description: 'Record a payment against an invoice and raise a dispute.'
  },
  {
    key: 'company.manage',
    label: 'Edit the company profile',
    group: 'Company',
    description: 'Change the company name, industry, country, website and contact details.'
  },
  {
    key: 'team.manage',
    label: 'Manage colleagues',
    group: 'Company',
    description:
      'Invite colleagues, change what they can do, and remove them. '
      + 'Anyone with this can give themselves every other permission.',
    escalates: true
  },
  {
    key: 'support.manage',
    label: 'Raise support tickets',
    group: 'Company',
    description: 'Open a ticket with Kongila and reply to one.'
  }
];

/** Every client permission, view permissions first, in section order. */
export const CLIENT_PERMISSIONS: ClientPermissionDefinition[] = [
  ...CLIENT_SECTIONS.map(section => ({
    key: CLIENT_SECTION_PERMISSIONS[section],
    label: `See ${SECTION_LABELS[section].toLowerCase()}`,
    group: 'Screens',
    description: `Opens the ${SECTION_LABELS[section]} screen.`
  })),
  ...CLIENT_ACTION_PERMISSIONS
];

export const CLIENT_PERMISSION_KEYS: string[] = CLIENT_PERMISSIONS.map(p => p.key);

const CLIENT_PERMISSION_SET = new Set(CLIENT_PERMISSION_KEYS);

export function isClientPermissionKey(key: unknown): boolean {
  return CLIENT_PERMISSION_SET.has(String(key || ''));
}

export function clientPermissionDefinition(key: string): ClientPermissionDefinition | null {
  return CLIENT_PERMISSIONS.find(p => p.key === key) || null;
}

/**
 * Everything a member can reach, by role.
 *
 * Settings, notifications, messages and support are on every role: a person
 * who can sign in needs to change their own password, read what they are
 * sent, and ask for help. Taking those away produces an account that looks
 * broken rather than restricted.
 */
export const CLIENT_ROLE_PERMISSIONS: Record<ClientRole, string[]> = {
  // Runs the company's Kongila account. Everything except the two powers
  // reserved for the primary contact, which no role grants.
  admin: [...CLIENT_PERMISSION_KEYS],

  // Hires. Sees candidates, interviews, offers, contracts and the team
  // already placed. Does not see what any of it costs beyond the rate on the
  // offer they are making.
  hiring_manager: [
    'view:dashboard', 'view:company', 'view:requests', 'view:radar',
    'view:scheduling', 'view:offers', 'view:team', 'view:contracts', 'view:remotan',
    'view:messaging', 'view:notifications', 'view:profile', 'view:support',
    'requests.create', 'requests.manage', 'matches.decide', 'interviews.manage',
    'offers.create', 'engagements.manage', 'support.manage'
  ],

  // Money only. Invoices and the company record. No candidate profiles, no
  // shortlists, no interviews — a finance colleague has no business reading
  // a candidate's rate expectation or interview feedback.
  billing: [
    'view:dashboard', 'view:company', 'view:contracts', 'view:billing',
    'view:messaging', 'view:notifications', 'view:profile', 'view:support',
    'billing.pay', 'support.manage'
  ],

  // Reads the hiring side. Changes nothing, anywhere, and does not see what
  // any of it costs: invoices carry the company's rates and Kongila's fee,
  // which is why only two roles reach them.
  viewer: [
    'view:dashboard', 'view:company', 'view:requests', 'view:radar',
    'view:scheduling', 'view:offers', 'view:team', 'view:contracts', 'view:remotan',
    'view:messaging', 'view:notifications', 'view:profile', 'view:support'
  ]
};

/**
 * Powers that belong to the company's primary contact and to nobody else.
 *
 * Not permissions, because a permission can be granted and these cannot. An
 * invited admin runs the account day to day; only the person the account
 * belongs to can hand it over or remove another administrator.
 */
export const OWNER_ONLY_ACTIONS = ['team.transfer', 'team.removeAdmin'] as const;
export type OwnerOnlyAction = typeof OWNER_ONLY_ACTIONS[number];

/** Legacy spellings, and what they mean now. */
const CLIENT_ROLE_ALIASES: Record<string, ClientRole> = {
  // What the invite form wrote until now.
  full_access: 'admin',
  fullaccess: 'admin',
  full: 'admin',
  billing_only: 'billing',
  billingonly: 'billing',
  view_only: 'viewer',
  viewonly: 'viewer',
  read_only: 'viewer',
  // The canonical values.
  admin: 'admin',
  owner: 'admin',
  administrator: 'admin',
  hiring_manager: 'hiring_manager',
  hiring: 'hiring_manager',
  manager: 'hiring_manager',
  billing: 'billing',
  finance: 'billing',
  viewer: 'viewer',
  // A client_profiles row written before permission_level existed.
  '': 'admin'
};

/** Lower-cases and collapses spaces and hyphens to underscores. */
export function normalizeClientRole(role: unknown): string {
  return String(role || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

/**
 * The canonical role for any stored value.
 *
 * Returns null rather than guessing for a value nobody recognises. Callers
 * decide what an unreadable role means; resolveClientRoleOrDefault is for the
 * places where it has to mean something.
 */
export function resolveClientRole(role: unknown): ClientRole | null {
  const normalized = normalizeClientRole(role);
  return CLIENT_ROLE_ALIASES[normalized] || null;
}

/**
 * The same, with a floor.
 *
 * An unrecognised value falls to viewer, not to admin. A row that cannot be
 * read should cost someone a screen, not hand them the company.
 */
export function resolveClientRoleOrDefault(
  role: unknown,
  fallback: ClientRole = 'viewer'
): ClientRole {
  // An empty value is a row from before the column existed, and those people
  // are the ones who signed their company up. The alias table maps it to
  // admin deliberately; an unreadable value is a different case.
  const normalized = normalizeClientRole(role);
  if (normalized === '') return 'admin';
  return resolveClientRole(role) || fallback;
}

/** Drops anything that is not a real permission and de-duplicates the rest. */
export function sanitizeClientPermissions(permissions: unknown): string[] {
  if (!Array.isArray(permissions)) return [];
  const seen = new Set<string>();
  for (const entry of permissions) {
    const key = String(entry || '').trim();
    if (CLIENT_PERMISSION_SET.has(key)) seen.add(key);
  }
  return CLIENT_PERMISSION_KEYS.filter(key => seen.has(key));
}

/** What a role can do. */
export function clientPermissionsFor(role: unknown): string[] {
  const resolved = resolveClientRoleOrDefault(role);
  return [...CLIENT_ROLE_PERMISSIONS[resolved]];
}

export function clientHasPermission(role: unknown, permission: string): boolean {
  if (!isClientPermissionKey(permission)) return false;
  return clientPermissionsFor(role).includes(permission);
}

/** True when a set of permissions opens this section. */
export function clientPermissionsAllowSection(permissions: string[], section: string): boolean {
  const required = CLIENT_SECTION_PERMISSIONS[section as ClientSectionKey];
  if (!required) return false;
  return permissions.includes(required);
}

/** The sections a set of permissions opens, in the order the nav declares. */
export function clientSectionsForPermissions(permissions: string[]): ClientSectionKey[] {
  return CLIENT_SECTIONS.filter(s => permissions.includes(CLIENT_SECTION_PERMISSIONS[s]));
}

/**
 * Whether this member may carry out an owner-only action.
 *
 * Deliberately not expressed as a permission: see OWNER_ONLY_ACTIONS.
 */
export function canPerformOwnerAction(
  member: { role: unknown; isPrimaryContact?: boolean },
  action: OwnerOnlyAction
): boolean {
  if (!(OWNER_ONLY_ACTIONS as readonly string[]).includes(action)) return false;
  return Boolean(member?.isPrimaryContact);
}

/**
 * Whether `actor` may change `target`'s role, and why not when they may not.
 *
 * The rules this encodes, each of which has a way of going wrong:
 *
 *  - Only someone with team.manage may change anyone.
 *  - Nobody changes their own role. Otherwise a viewer with a stale
 *    team.manage grant promotes themselves, and an admin demotes themselves
 *    by accident and locks the company out.
 *  - The primary contact's role is not editable by anyone, including
 *    themselves. It changes by transferring the account.
 *  - Demoting or removing another admin is the primary contact's call alone.
 *    Two invited admins should not be able to remove each other.
 */
export interface TeamMemberView {
  userId: string;
  role: ClientRole;
  isPrimaryContact: boolean;
}

export type TeamActionCheck = { ok: true } | { ok: false; reason: string };

function actorPermissions(actor: TeamMemberView): string[] {
  return clientPermissionsFor(actor.role);
}

export function canChangeMemberRole(
  actor: TeamMemberView,
  target: TeamMemberView,
  nextRole: ClientRole
): TeamActionCheck {
  if (!actorPermissions(actor).includes('team.manage')) {
    return { ok: false, reason: 'You do not manage colleagues on this account.' };
  }
  if (!(CLIENT_ROLES as readonly string[]).includes(nextRole)) {
    return { ok: false, reason: 'That is not an access level.' };
  }
  if (String(actor.userId) === String(target.userId)) {
    return { ok: false, reason: 'You cannot change your own access level.' };
  }
  if (target.isPrimaryContact) {
    return {
      ok: false,
      reason: 'This person is the account’s primary contact. Transfer the account first.'
    };
  }
  if (target.role === 'admin' && !actor.isPrimaryContact) {
    return {
      ok: false,
      reason: 'Only the primary contact can change another administrator’s access.'
    };
  }
  if (nextRole === 'admin' && !actor.isPrimaryContact) {
    return {
      ok: false,
      reason: 'Only the primary contact can make someone an administrator.'
    };
  }
  return { ok: true };
}

export function canRemoveMember(
  actor: TeamMemberView,
  target: TeamMemberView
): TeamActionCheck {
  if (!actorPermissions(actor).includes('team.manage')) {
    return { ok: false, reason: 'You do not manage colleagues on this account.' };
  }
  if (String(actor.userId) === String(target.userId)) {
    return { ok: false, reason: 'You cannot remove yourself from the company.' };
  }
  if (target.isPrimaryContact) {
    return {
      ok: false,
      reason: 'The primary contact cannot be removed. Transfer the account first.'
    };
  }
  if (target.role === 'admin' && !actor.isPrimaryContact) {
    return {
      ok: false,
      reason: 'Only the primary contact can remove another administrator.'
    };
  }
  return { ok: true };
}

export function canInviteAtRole(actor: TeamMemberView, role: ClientRole): TeamActionCheck {
  if (!actorPermissions(actor).includes('team.manage')) {
    return { ok: false, reason: 'You do not manage colleagues on this account.' };
  }
  if (!(CLIENT_ROLES as readonly string[]).includes(role)) {
    return { ok: false, reason: 'That is not an access level.' };
  }
  if (role === 'admin' && !actor.isPrimaryContact) {
    return {
      ok: false,
      reason: 'Only the primary contact can invite another administrator.'
    };
  }
  return { ok: true };
}

export function canTransferPrimaryContact(
  actor: TeamMemberView,
  target: TeamMemberView
): TeamActionCheck {
  if (!actor.isPrimaryContact) {
    return { ok: false, reason: 'Only the primary contact can hand over the account.' };
  }
  if (String(actor.userId) === String(target.userId)) {
    return { ok: false, reason: 'You already hold this account.' };
  }
  // Handing the account to someone who cannot administer it leaves the
  // company with no administrator at all, which is the lockout this whole
  // file exists to prevent.
  if (target.role !== 'admin') {
    return {
      ok: false,
      reason: 'Make this person an administrator first, then hand over the account.'
    };
  }
  return { ok: true };
}

/** For a role picker. */
export const CLIENT_ROLE_LABELS: Record<ClientRole, string> = {
  admin: 'Administrator',
  hiring_manager: 'Hiring Manager',
  billing: 'Billing',
  viewer: 'Viewer'
};

export const CLIENT_ROLE_DESCRIPTIONS: Record<ClientRole, string> = {
  admin: 'Everything, including inviting colleagues and signing contracts.',
  hiring_manager: 'Raises roles, reviews candidates, runs interviews and makes offers. No invoices.',
  billing: 'Invoices and payments. No candidate profiles, shortlists or interviews.',
  viewer: 'Reads roles, candidates, interviews and the placed team. No invoices. Changes nothing.'
};

/** Groups, in the order the access screen should show them. */
export const CLIENT_PERMISSION_GROUPS: string[] = CLIENT_PERMISSIONS.reduce(
  (groups: string[], permission) => {
    if (!groups.includes(permission.group)) groups.push(permission.group);
    return groups;
  },
  []
);
