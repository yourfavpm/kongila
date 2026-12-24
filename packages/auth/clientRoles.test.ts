import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CLIENT_ROLES,
  CLIENT_PERMISSION_KEYS,
  CLIENT_ROLE_PERMISSIONS,
  CLIENT_SECTION_PERMISSIONS,
  resolveClientRole,
  resolveClientRoleOrDefault,
  clientPermissionsFor,
  clientHasPermission,
  clientSectionsForPermissions,
  clientPermissionsAllowSection,
  sanitizeClientPermissions,
  isClientPermissionKey,
  canChangeMemberRole,
  canRemoveMember,
  canInviteAtRole,
  canTransferPrimaryContact,
  canPerformOwnerAction,
  type ClientRole,
  type TeamMemberView
} from './clientRoles.ts';

function member(
  userId: string,
  role: ClientRole,
  isPrimaryContact = false
): TeamMemberView {
  return { userId, role, isPrimaryContact };
}

// ─── The legacy strings ──────────────────────────────────────────────────────

test('the three strings the invite form used map onto the new roles', () => {
  assert.equal(resolveClientRole('Full Access'), 'admin');
  assert.equal(resolveClientRole('Billing Only'), 'billing');
  assert.equal(resolveClientRole('View Only'), 'viewer');
});

test('casing and spacing of a stored value do not change what it means', () => {
  for (const spelling of ['Full Access', 'full access', 'FULL_ACCESS', 'full-access']) {
    assert.equal(resolveClientRole(spelling), 'admin', spelling);
  }
});

test('a value nobody recognises resolves to nothing rather than to a guess', () => {
  assert.equal(resolveClientRole('superuser'), null);
  assert.equal(resolveClientRole('Owner of everything'), null);
});

test('an unreadable role falls to viewer, never to admin', () => {
  assert.equal(resolveClientRoleOrDefault('superuser'), 'viewer');
  assert.equal(resolveClientRoleOrDefault(null), 'admin', 'an empty column is a pre-RBAC founder');
  assert.equal(resolveClientRoleOrDefault(undefined), 'admin');
  assert.equal(resolveClientRoleOrDefault('   '), 'admin');
});

// ─── What each role can do ───────────────────────────────────────────────────

test('every role is a subset of the permissions that exist', () => {
  for (const role of CLIENT_ROLES) {
    for (const key of CLIENT_ROLE_PERMISSIONS[role]) {
      assert.ok(isClientPermissionKey(key), `${role} grants unknown permission ${key}`);
    }
  }
});

test('an admin has everything', () => {
  assert.deepEqual(
    [...CLIENT_ROLE_PERMISSIONS.admin].sort(),
    [...CLIENT_PERMISSION_KEYS].sort()
  );
});

test('a viewer changes nothing', () => {
  const viewing = clientPermissionsFor('viewer');
  for (const key of viewing) {
    assert.ok(key.startsWith('view:'), `viewer holds the action permission ${key}`);
  }
});

test('a hiring manager cannot see or pay invoices', () => {
  assert.equal(clientHasPermission('hiring_manager', 'view:billing'), false);
  assert.equal(clientHasPermission('hiring_manager', 'billing.pay'), false);
});

test('a billing colleague cannot reach candidates, shortlists or interviews', () => {
  for (const key of ['view:requests', 'view:radar', 'view:scheduling',
                     'matches.decide', 'interviews.manage', 'offers.create']) {
    assert.equal(clientHasPermission('billing', key), false, key);
  }
});

test('only an admin may manage colleagues or sign a contract', () => {
  for (const role of CLIENT_ROLES) {
    const expected = role === 'admin';
    assert.equal(clientHasPermission(role, 'team.manage'), expected, `${role} team.manage`);
    assert.equal(clientHasPermission(role, 'contracts.sign'), expected, `${role} contracts.sign`);
  }
});

test('every role can reach settings, notifications, messages and support', () => {
  for (const role of CLIENT_ROLES) {
    for (const section of ['profile', 'notifications', 'messaging', 'support']) {
      assert.equal(
        clientHasPermission(role, CLIENT_SECTION_PERMISSIONS[section as never]),
        true,
        `${role} cannot open ${section}`
      );
    }
  }
});

test('a permission that does not exist is never granted', () => {
  assert.equal(clientHasPermission('admin', 'contracts.shred'), false);
  assert.equal(clientHasPermission('admin', ''), false);
});

// ─── Sections ────────────────────────────────────────────────────────────────

test('sections come back in nav order, not in the order granted', () => {
  const sections = clientSectionsForPermissions(clientPermissionsFor('billing'));
  assert.deepEqual(sections, [
    'dashboard', 'company', 'contracts', 'billing',
    'messaging', 'notifications', 'profile', 'support'
  ]);
});

test('a section nobody has named is closed', () => {
  assert.equal(clientPermissionsAllowSection(clientPermissionsFor('admin'), 'payroll'), false);
});

// ─── Stored permission lists ─────────────────────────────────────────────────

test('a stored list drops what is no longer a permission and de-duplicates', () => {
  assert.deepEqual(
    sanitizeClientPermissions(['view:billing', 'view:billing', 'contracts.shred', 42, null]),
    ['view:billing']
  );
  assert.deepEqual(sanitizeClientPermissions('view:billing'), []);
});

// ─── Who may change whom ─────────────────────────────────────────────────────

const owner = member('owner', 'admin', true);
const invitedAdmin = member('second-admin', 'admin');
const hiring = member('hiring', 'hiring_manager');
const viewer = member('viewer', 'viewer');

test('a hiring manager cannot change anybody', () => {
  assert.equal(canChangeMemberRole(hiring, viewer, 'admin').ok, false);
  assert.equal(canRemoveMember(hiring, viewer).ok, false);
  assert.equal(canInviteAtRole(hiring, 'viewer').ok, false);
});

test('nobody changes their own access level', () => {
  const result = canChangeMemberRole(owner, owner, 'viewer');
  assert.equal(result.ok, false);
  assert.match((result as any).reason, /your own/i);
});

test('the primary contact’s role is not editable, including by themselves', () => {
  assert.equal(canChangeMemberRole(invitedAdmin, owner, 'viewer').ok, false);
  assert.equal(canRemoveMember(invitedAdmin, owner).ok, false);
});

test('an invited admin cannot demote or remove another admin', () => {
  const demote = canChangeMemberRole(invitedAdmin, member('third', 'admin'), 'viewer');
  assert.equal(demote.ok, false);
  assert.match((demote as any).reason, /primary contact/i);
  assert.equal(canRemoveMember(invitedAdmin, member('third', 'admin')).ok, false);
});

test('an invited admin cannot mint another admin, by invitation or promotion', () => {
  assert.equal(canInviteAtRole(invitedAdmin, 'admin').ok, false);
  assert.equal(canChangeMemberRole(invitedAdmin, hiring, 'admin').ok, false);
});

test('an invited admin can still run the account day to day', () => {
  assert.equal(canChangeMemberRole(invitedAdmin, viewer, 'hiring_manager').ok, true);
  assert.equal(canRemoveMember(invitedAdmin, hiring).ok, true);
  assert.equal(canInviteAtRole(invitedAdmin, 'billing').ok, true);
});

test('the primary contact can do all of it', () => {
  assert.equal(canChangeMemberRole(owner, invitedAdmin, 'viewer').ok, true);
  assert.equal(canRemoveMember(owner, invitedAdmin).ok, true);
  assert.equal(canInviteAtRole(owner, 'admin').ok, true);
});

test('a role that is not a role is refused', () => {
  assert.equal(canChangeMemberRole(owner, viewer, 'super_admin' as any).ok, false);
  assert.equal(canInviteAtRole(owner, 'Full Access' as any).ok, false);
});

// ─── Handing the account over ────────────────────────────────────────────────

test('only the primary contact hands the account over', () => {
  assert.equal(canTransferPrimaryContact(invitedAdmin, hiring).ok, false);
});

test('the account cannot be handed to someone who could not administer it', () => {
  const result = canTransferPrimaryContact(owner, hiring);
  assert.equal(result.ok, false);
  assert.match((result as any).reason, /administrator first/i);
});

test('the account is handed to another administrator', () => {
  assert.equal(canTransferPrimaryContact(owner, invitedAdmin).ok, true);
});

test('owner-only actions are not reachable through a role', () => {
  assert.equal(canPerformOwnerAction(invitedAdmin, 'team.transfer'), false);
  assert.equal(canPerformOwnerAction(owner, 'team.transfer'), true);
  assert.equal(canPerformOwnerAction(owner, 'team.manage' as any), false);
});

// ─── My Team and Contracts are two screens ───────────────────────────────────
//
// They used to be one nav item called "My Team" that showed contracts waiting
// for signature stacked on top of the people already working. Splitting them
// means each role's view of one has to be stated, not inherited.

test('a hiring manager sees both the people and the agreements', () => {
  const permissions = clientPermissionsFor('hiring_manager');
  assert.ok(permissions.includes('view:team'));
  assert.ok(permissions.includes('view:contracts'));
});

test('a viewer can see the team without being able to see billing', () => {
  const permissions = clientPermissionsFor('viewer');
  assert.ok(permissions.includes('view:team'));
  assert.ok(!permissions.includes('view:billing'));
});

test('billing gets the agreements but not the workforce directory', () => {
  // Who is working is not a billing question. Billing needs the contract
  // behind an invoice, not a staff list.
  const permissions = clientPermissionsFor('billing');
  assert.ok(permissions.includes('view:contracts'));
  assert.ok(!permissions.includes('view:team'));
});

test('My Team sits before Contracts in the nav, for anyone who has both', () => {
  const sections = clientSectionsForPermissions(clientPermissionsFor('hiring_manager'));
  assert.ok(sections.indexOf('team') < sections.indexOf('contracts'));
});

test('offers is its own screen, between interviews and the team', () => {
  const sections = clientSectionsForPermissions(clientPermissionsFor('hiring_manager'));
  assert.ok(sections.includes('offers'));
  assert.ok(sections.indexOf('scheduling') < sections.indexOf('offers'));
  assert.ok(sections.indexOf('offers') < sections.indexOf('team'));
});

test('billing does not get the offer pipeline', () => {
  // An offer under review is a hiring conversation, not an invoice.
  assert.ok(!clientPermissionsFor('billing').includes('view:offers'));
});
