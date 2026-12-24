import { test } from 'node:test';
import assert from 'node:assert/strict';

import { scopeDbForUser } from './scope.ts';
import { clientPermissionsFor } from '../auth/clientRoles.ts';

/**
 * A client's snapshot, cut by their access level as well as by their company.
 *
 * scopeForClient has always answered "does this row belong to this company".
 * It never asked "may this colleague see it", because the access level on
 * client_profiles was read by nothing. These cover the second question.
 */

const DB = {
  users: [
    { id: 'u-owner', name: 'Owner', email: 'owner@acme.com', role: 'client' },
    { id: 'u-billing', name: 'Book Keeper', email: 'books@acme.com', role: 'client' }
  ],
  organizations: [{ id: 'org-1', name: 'Acme', accountManagerId: 'am-1' }],
  clientProfiles: [
    { id: 'cp-1', userId: 'u-owner', organizationId: 'org-1' },
    { id: 'cp-2', userId: 'u-billing', organizationId: 'org-1' }
  ],
  clientRequests: [{ id: 'req-1', clientId: 'u-owner', title: 'Senior engineer' }],
  matches: [{ id: 'm-1', requestId: 'req-1', talentId: 't-1' }],
  talents: [{ id: 't-1', name: 'Candidate', expectedRate: 4000 }],
  interviews: [{ id: 'iv-1', requestId: 'req-1' }],
  contracts: [{ id: 'c-1', clientId: 'u-owner', talentId: 't-1' }],
  invoices: [{ id: 'inv-1', clientId: 'u-owner', status: 'sent', issuedAt: '2026-12-01' }],
  payments: [{ id: 'pay-1', invoiceId: 'inv-1' }],
  conversations: [{ id: 'conv-1', participantIds: ['u-owner'] }],
  messages: [{ id: 'msg-1', conversationId: 'conv-1' }],
  supportTickets: [],
  supportMessages: [],
  notifications: [],
  documents: [],
  rehireRequests: [],
  requestActivityLogs: [{ id: 'log-1', requestId: 'req-1' }],
  platformSettings: [],
  tagDictionary: []
};

function actor(userId: string, role: string) {
  return {
    userId,
    email: null,
    role: 'client',
    kind: 'client' as const,
    organizationId: 'org-1',
    talentProfileId: null,
    clientRole: role,
    clientPermissions: clientPermissionsFor(role),
    isPrimaryContact: userId === 'u-owner'
  };
}

test('an administrator sees everything their company has', () => {
  const scoped = scopeDbForUser(DB, actor('u-owner', 'admin'));
  assert.equal(scoped.clientRequests.length, 1);
  assert.equal(scoped.matches.length, 1);
  assert.equal(scoped.talents.length, 1);
  assert.equal(scoped.interviews.length, 1);
  assert.equal(scoped.invoices.length, 1);
  assert.equal(scoped.contracts.length, 1);
});

test('a billing colleague gets no candidates, shortlists or interviews', () => {
  const scoped = scopeDbForUser(DB, actor('u-billing', 'billing'));
  assert.deepEqual(scoped.talents, [], 'candidate profiles reached a finance colleague');
  assert.deepEqual(scoped.matches, []);
  assert.deepEqual(scoped.interviews, []);
  assert.deepEqual(scoped.clientRequests, []);
  assert.deepEqual(scoped.requestActivityLogs, []);
});

test('a billing colleague still gets the invoices, which is the job', () => {
  const scoped = scopeDbForUser(DB, actor('u-billing', 'billing'));
  assert.equal(scoped.invoices.length, 1);
  assert.equal(scoped.payments.length, 1);
  assert.equal(scoped.contracts.length, 1);
});

test('a hiring manager gets no invoices or payments', () => {
  const scoped = scopeDbForUser(DB, actor('u-owner', 'hiring_manager'));
  assert.deepEqual(scoped.invoices, []);
  assert.deepEqual(scoped.payments, []);
  assert.equal(scoped.matches.length, 1, 'but still the shortlists');
  assert.equal(scoped.talents.length, 1);
});

test('a viewer reads the hiring side and not the money', () => {
  const scoped = scopeDbForUser(DB, actor('u-owner', 'viewer'));
  assert.equal(scoped.clientRequests.length, 1);
  assert.equal(scoped.talents.length, 1);
  assert.equal(scoped.interviews.length, 1);
  // An invoice carries the company's rates and Kongila's fee. Only an
  // administrator and a billing colleague see one.
  assert.deepEqual(scoped.invoices, []);
  assert.deepEqual(scoped.payments, []);
});

test('a missing permission list leaves the snapshot whole', () => {
  // A caller resolved by an older build, or a token verified before this
  // shipped. Emptying their portal on that reading would be a worse bug than
  // the one being fixed.
  const legacy = { ...actor('u-owner', 'admin'), clientPermissions: undefined } as any;
  const scoped = scopeDbForUser(DB, legacy);
  assert.equal(scoped.clientRequests.length, 1);
  assert.equal(scoped.invoices.length, 1);
});

test('a hidden table comes back as an empty array, never undefined', () => {
  const scoped = scopeDbForUser(DB, actor('u-billing', 'billing'));
  for (const table of ['talents', 'matches', 'interviews', 'clientRequests']) {
    assert.ok(Array.isArray(scoped[table]), `${table} was not an array`);
  }
});

test('the company boundary still holds regardless of access level', () => {
  const outsider = { ...actor('u-owner', 'admin'), organizationId: 'org-2' };
  const scoped = scopeDbForUser(DB, outsider);
  assert.deepEqual(scoped.organizations, []);
});
