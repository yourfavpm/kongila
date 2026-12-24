import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  invitationState,
  invitationIsLive,
  acceptanceProblem,
  canResendInvitation,
  canRevokeInvitation,
  newInvitationProblem,
  invitationExpiry,
  daysUntilExpiry,
  normalizeInviteEmail,
  MAX_INVITATION_SENDS,
  INVITATION_TTL_DAYS,
  type InvitationRow
} from './teamInvitations.ts';

const NOW = new Date('2026-12-16T12:00:00.000Z');
const ROLES = ['admin', 'hiring_manager', 'billing', 'viewer'];

function invitation(over: Partial<InvitationRow> = {}): InvitationRow {
  return {
    id: 'inv-1',
    organizationId: 'org-1',
    email: 'colleague@acme.com',
    role: 'viewer',
    status: 'pending',
    expiresAt: '2026-12-20T12:00:00.000Z',
    sendCount: 1,
    ...over
  };
}

// ─── State ───────────────────────────────────────────────────────────────────

test('a pending invitation inside its window is live', () => {
  assert.equal(invitationState(invitation(), NOW), 'pending');
  assert.equal(invitationIsLive(invitation(), NOW), true);
});

test('expiry is read from the clock, not from the column', () => {
  const lapsed = invitation({ status: 'pending', expiresAt: '2026-12-15T12:00:00.000Z' });
  assert.equal(invitationState(lapsed, NOW), 'expired');
  assert.equal(invitationIsLive(lapsed, NOW), false);
});

test('an invitation expiring on the exact second is already expired', () => {
  const edge = invitation({ expiresAt: NOW.toISOString() });
  assert.equal(invitationState(edge, NOW), 'expired');
});

test('a decision somebody made outranks the clock', () => {
  const revokedButInDate = invitation({ status: 'revoked' });
  assert.equal(invitationState(revokedButInDate, NOW), 'revoked');

  const acceptedThenLapsed = invitation({
    status: 'accepted',
    expiresAt: '2026-12-01T00:00:00.000Z'
  });
  assert.equal(invitationState(acceptedThenLapsed, NOW), 'accepted');
});

test('a status the column should not hold is treated as pending, not as valid', () => {
  // A row written by something that did not know the three values. It still
  // has to answer to the expiry.
  const odd = invitation({ status: 'sent', expiresAt: '2026-12-01T00:00:00.000Z' });
  assert.equal(invitationState(odd, NOW), 'expired');
});

// ─── Acceptance ──────────────────────────────────────────────────────────────

test('a withdrawn invitation is refused even with a valid signature behind it', () => {
  const result = acceptanceProblem(invitation({ status: 'revoked' }), 'colleague@acme.com', NOW);
  assert.equal(result.ok, false);
  assert.match((result as any).reason, /withdrawn/i);
});

test('an invitation already used cannot be used again', () => {
  const result = acceptanceProblem(invitation({ status: 'accepted' }), 'colleague@acme.com', NOW);
  assert.equal(result.ok, false);
  assert.match((result as any).reason, /already been used/i);
});

test('a token forwarded to somebody else does not let them in', () => {
  const result = acceptanceProblem(invitation(), 'someone.else@acme.com', NOW);
  assert.equal(result.ok, false);
  assert.match((result as any).reason, /colleague@acme\.com/);
});

test('the address is compared without regard to case or stray spaces', () => {
  assert.equal(acceptanceProblem(invitation(), '  Colleague@Acme.com ', NOW).ok, true);
});

test('a row that is no longer on file is refused rather than assumed valid', () => {
  assert.equal(acceptanceProblem(null, 'colleague@acme.com', NOW).ok, false);
  assert.equal(acceptanceProblem(undefined, 'colleague@acme.com', NOW).ok, false);
});

test('an invitation with no address on the accepting side is refused', () => {
  assert.equal(acceptanceProblem(invitation(), '', NOW).ok, false);
  assert.equal(acceptanceProblem(invitation(), null, NOW).ok, false);
});

// ─── Resend and revoke ───────────────────────────────────────────────────────

test('a lapsed invitation can be sent again; that is what the button means', () => {
  const lapsed = invitation({ expiresAt: '2026-12-01T00:00:00.000Z' });
  assert.equal(canResendInvitation(lapsed, NOW).ok, true);
});

test('sending stops once it has plainly not worked', () => {
  const tired = invitation({ sendCount: MAX_INVITATION_SENDS });
  const result = canResendInvitation(tired, NOW);
  assert.equal(result.ok, false);
  assert.match((result as any).reason, /as many times/i);
});

test('an accepted or withdrawn invitation is not resent', () => {
  assert.equal(canResendInvitation(invitation({ status: 'accepted' }), NOW).ok, false);
  assert.equal(canResendInvitation(invitation({ status: 'revoked' }), NOW).ok, false);
});

test('a lapsed invitation can still be withdrawn, so it stops being resendable', () => {
  const lapsed = invitation({ expiresAt: '2026-12-01T00:00:00.000Z' });
  assert.equal(canRevokeInvitation(lapsed, NOW).ok, true);
});

test('withdrawing somebody who already joined points at the team screen', () => {
  const result = canRevokeInvitation(invitation({ status: 'accepted' }), NOW);
  assert.equal(result.ok, false);
  assert.match((result as any).reason, /remove them/i);
});

test('an invitation is not withdrawn twice', () => {
  assert.equal(canRevokeInvitation(invitation({ status: 'revoked' }), NOW).ok, false);
});

// ─── Creating one ────────────────────────────────────────────────────────────

const context = { validRoles: ROLES };

test('an address has to look like one', () => {
  assert.equal(newInvitationProblem({ email: '', role: 'viewer' }, context, NOW).ok, false);
  assert.equal(newInvitationProblem({ email: 'not-an-address', role: 'viewer' }, context, NOW).ok, false);
  assert.equal(
    newInvitationProblem({ email: `${'a'.repeat(250)}@acme.com`, role: 'viewer' }, context, NOW).ok,
    false
  );
});

test('an access level has to be one that exists', () => {
  assert.equal(newInvitationProblem({ email: 'new@acme.com', role: '' }, context, NOW).ok, false);
  assert.equal(
    newInvitationProblem({ email: 'new@acme.com', role: 'Full Access' }, context, NOW).ok,
    false,
    'the old free-text value is not a role'
  );
});

test('somebody already on the team is not invited again', () => {
  const result = newInvitationProblem(
    { email: 'Boss@Acme.com', role: 'viewer' },
    { ...context, memberEmails: ['boss@acme.com'] },
    NOW
  );
  assert.equal(result.ok, false);
  assert.match((result as any).reason, /already on your team/i);
});

test('a second live invitation to the same address is refused', () => {
  const result = newInvitationProblem(
    { email: 'colleague@acme.com', role: 'viewer' },
    { ...context, existing: [invitation()] },
    NOW
  );
  assert.equal(result.ok, false);
  assert.match((result as any).reason, /already have an invitation/i);
});

test('a lapsed or withdrawn invitation does not block a fresh one', () => {
  for (const dead of [
    invitation({ expiresAt: '2026-12-01T00:00:00.000Z' }),
    invitation({ status: 'revoked' })
  ]) {
    assert.equal(
      newInvitationProblem(
        { email: 'colleague@acme.com', role: 'viewer' },
        { ...context, existing: [dead] },
        NOW
      ).ok,
      true
    );
  }
});

// ─── Expiry arithmetic ───────────────────────────────────────────────────────

test('a new invitation lasts a week', () => {
  const expiry = invitationExpiry(NOW);
  assert.equal(
    expiry.getTime() - NOW.getTime(),
    INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000
  );
});

test('days left never reads as negative', () => {
  assert.equal(daysUntilExpiry(invitation({ expiresAt: '2026-12-01T00:00:00.000Z' }), NOW), 0);
  assert.equal(daysUntilExpiry(invitation({ expiresAt: '2026-12-20T12:00:00.000Z' }), NOW), 4);
});

test('an address is normalised the same way everywhere', () => {
  assert.equal(normalizeInviteEmail('  Colleague@ACME.com '), 'colleague@acme.com');
  assert.equal(normalizeInviteEmail(null), '');
});
