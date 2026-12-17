import { test } from 'node:test';
import assert from 'node:assert/strict';

import { scopeDbForUser } from './scope.ts';

/**
 * What each operator role receives from /api/db.
 *
 * Three of the seven roles used to fall through to `return db` — the whole
 * database. Their permissions hid the tabs and nothing cut the data behind
 * them, so a finance operator received every candidate profile, every
 * vetting grade and every interview, and a skill assessor received every
 * client, contract and invoice.
 */

const DB = {
  users: [
    { id: 'tm-1', name: 'Talent Manager', role: 'talent_manager' },
    { id: 'am-1', name: 'Account Manager', role: 'account_manager' }
  ],
  organizations: [
    { id: 'org-1', name: 'Acme', accountManagerId: 'am-1' },
    { id: 'org-2', name: 'Globex', accountManagerId: 'am-2' }
  ],
  clientProfiles: [
    { id: 'cp-1', userId: 'client-1', organizationId: 'org-1' },
    { id: 'cp-2', userId: 'client-2', organizationId: 'org-2' }
  ],
  clientRequests: [
    { id: 'req-1', clientId: 'client-1', title: 'Engineer' },
    { id: 'req-2', clientId: 'client-2', title: 'Designer' }
  ],
  talents: [
    {
      id: 't-mine', name: 'Mine', talentManagerId: 'tm-1', country: 'NG',
      cvUrl: 'cv.pdf', nationalId: 'A123', grade: 'A', vettingStage: 'Interview',
      primaryRole: 'Engineer', currency: 'NGN', status: 'active'
    },
    {
      id: 't-theirs', name: 'Theirs', talentManagerId: 'tm-2', country: 'KE',
      cvUrl: 'cv2.pdf', grade: 'B', primaryRole: 'Designer'
    },
    // Nobody is looking after this one yet.
    { id: 't-free', name: 'Unclaimed', talentManagerId: null, country: 'GH', grade: 'Ungraded' }
  ],
  matches: [
    { id: 'm-1', requestId: 'req-1', talentId: 't-mine' },
    { id: 'm-2', requestId: 'req-2', talentId: 't-theirs' }
  ],
  interviews: [{ id: 'iv-1', requestId: 'req-1', talentId: 't-mine' }],
  contracts: [{ id: 'c-1', clientId: 'client-1', talentId: 't-mine' }],
  invoices: [{ id: 'inv-1', clientId: 'client-1' }],
  payments: [{ id: 'pay-1', invoiceId: 'inv-1' }],
  talentPayouts: [{ id: 'po-1', talentId: 't-mine', amount: 4000 }],
  payrollRuns: [{ id: 'pr-1' }],
  assignments: [{ id: 'as-1', contractId: 'c-1', talentId: 't-mine' }],
  feeRules: [{ id: 'fr-1' }],
  billingTerms: [{ id: 'bt-1' }],
  talentSkills: [{ id: 'ts-1', talentId: 't-mine' }],
  talentSkillAssessments: [
    { id: 'tsa-1', talentId: 't-mine', assessorId: 'sa-1' },
    { id: 'tsa-2', talentId: 't-theirs', assessorId: 'sa-2' },
    { id: 'tsa-3', talentId: 't-free', assessorId: null }
  ],
  skillAssessmentResults: [{ id: 'sar-1', talentId: 't-mine' }],
  assessmentAssignments: [{ id: 'aa-1', talentId: 't-mine', assessorId: 'sa-1' }],
  assessments: [{ id: 'a-1' }],
  assessmentCategories: [{ id: 'ac-1' }],
  assessmentQuestions: [{ id: 'aq-1' }],
  workSimulationTasks: [{ id: 'ws-1', talentId: 't-mine' }],
  documents: [{ id: 'd-1', userId: 't-mine', talentId: 't-mine' }],
  performanceReviews: [{ id: 'rev-1', talentId: 't-mine' }],
  conversations: [{ id: 'conv-1', participantIds: ['tm-1'] }],
  messages: [{ id: 'msg-1', conversationId: 'conv-1' }],
  notifications: [{ id: 'n-1', userId: 'tm-1' }, { id: 'n-2', userId: 'other' }],
  supportTickets: [{ id: 'st-1', talentId: 't-mine' }, { id: 'st-2', clientId: 'client-1' }],
  supportMessages: [{ id: 'sm-1', ticketId: 'st-1' }],
  requestActivityLogs: [{ id: 'log-1', requestId: 'req-1' }],
  rehireRequests: [],
  platformSettings: [{ id: 'ps-1' }],
  tagDictionary: [{ id: 'tag-1' }],
  auditLogs: [{ id: 'audit-1' }],
  roles: [{ id: 'role-1' }]
};

function operator(userId: string, role: string) {
  return {
    userId,
    email: null,
    role,
    kind: 'admin' as const,
    organizationId: null,
    talentProfileId: null,
    permissions: []
  };
}

const ids = (rows: any[]) => (rows || []).map((r: any) => String(r.id)).sort();

// ─── The roles that saw everything ───────────────────────────────────────────

test('finance no longer receives every candidate record', () => {
  const scoped = scopeDbForUser(DB, operator('fin-1', 'finance'));
  const talent = scoped.talents.find((t: any) => t.id === 't-mine');

  assert.ok(talent, 'finance still needs to know who is being paid');
  assert.equal(talent.name, 'Mine');
  // The things a payment does not need.
  for (const field of ['cvUrl', 'nationalId', 'grade', 'vettingStage']) {
    assert.equal(talent[field], undefined, `finance received ${field}`);
  }
});

test('finance gets the money in full', () => {
  const scoped = scopeDbForUser(DB, operator('fin-1', 'finance'));
  assert.equal(scoped.invoices.length, 1);
  assert.equal(scoped.payments.length, 1);
  assert.equal(scoped.talentPayouts.length, 1);
  assert.equal(scoped.contracts.length, 1);
  assert.equal(scoped.payrollRuns.length, 1);
});

test('finance gets no vetting, assessments, matches or interviews', () => {
  const scoped = scopeDbForUser(DB, operator('fin-1', 'finance'));
  for (const table of [
    'matches', 'interviews', 'talentSkillAssessments', 'skillAssessmentResults',
    'assessmentAssignments', 'workSimulationTasks', 'documents', 'performanceReviews'
  ]) {
    assert.deepEqual(scoped[table], [], `finance received ${table}`);
  }
});

test('a skill assessor gets the work in front of them and nothing commercial', () => {
  const scoped = scopeDbForUser(DB, operator('sa-1', 'skill_assessor'));

  // Their own marking, plus anything unmarked and unclaimed.
  assert.deepEqual(ids(scoped.talents), ['t-free', 't-mine']);
  assert.deepEqual(ids(scoped.talentSkillAssessments), ['tsa-1', 'tsa-3']);

  for (const table of ['clientRequests', 'organizations', 'contracts', 'invoices', 'interviews']) {
    assert.deepEqual(scoped[table], [], `a skill assessor received ${table}`);
  }
});

test('a skill assessor still gets the question bank, which is nobody\u2019s record', () => {
  const scoped = scopeDbForUser(DB, operator('sa-1', 'skill_assessor'));
  assert.equal(scoped.assessments.length, 1);
  assert.equal(scoped.assessmentQuestions.length, 1);
});

// ─── The new role ────────────────────────────────────────────────────────────

test('a recruiter sees every candidate, claimed or not', () => {
  const scoped = scopeDbForUser(DB, operator('rec-1', 'recruiter'));
  assert.deepEqual(ids(scoped.talents), ['t-free', 't-mine', 't-theirs']);
});

test('a recruiter sees what is being hired for, but not who is paying', () => {
  const scoped = scopeDbForUser(DB, operator('rec-1', 'recruiter'));
  assert.equal(scoped.clientRequests.length, 2, 'they source against open roles');
  assert.equal(scoped.matches.length, 2);
  for (const table of ['organizations', 'clientProfiles', 'contracts', 'invoices', 'payments']) {
    assert.deepEqual(scoped[table], [], `a recruiter received ${table}`);
  }
});

test('a recruiter gets the full candidate record, not a redacted one', () => {
  const scoped = scopeDbForUser(DB, operator('rec-1', 'recruiter'));
  const talent = scoped.talents.find((t: any) => t.id === 't-mine');
  assert.equal(talent.cvUrl, 'cv.pdf');
  assert.equal(talent.grade, 'A');
});

// ─── Ownership ───────────────────────────────────────────────────────────────

test('a talent manager sees their own book and anybody unclaimed', () => {
  const scoped = scopeDbForUser(DB, operator('tm-1', 'talent_manager'));
  assert.deepEqual(ids(scoped.talents), ['t-free', 't-mine']);
});

test('a talent manager never sees another manager\u2019s candidate', () => {
  const scoped = scopeDbForUser(DB, operator('tm-1', 'talent_manager'));
  assert.ok(!ids(scoped.talents).includes('t-theirs'));
});

test('an account manager sees their own portfolio only', () => {
  const scoped = scopeDbForUser(DB, operator('am-1', 'account_manager'));
  assert.deepEqual(ids(scoped.organizations), ['org-1']);
  assert.deepEqual(ids(scoped.clientRequests), ['req-1']);
  assert.deepEqual(ids(scoped.invoices), ['inv-1']);
});

// ─── Everything else ─────────────────────────────────────────────────────────

test('a super admin and an ops manager still see the whole database', () => {
  for (const role of ['super_admin', 'ops_manager']) {
    const scoped = scopeDbForUser(DB, operator('boss', role));
    assert.equal(scoped.talents.length, 3, role);
    assert.equal(scoped.invoices.length, 1, role);
  }
});

test('notifications are always the operator\u2019s own', () => {
  for (const role of ['finance', 'recruiter', 'skill_assessor', 'talent_manager']) {
    const scoped = scopeDbForUser(DB, operator('tm-1', role));
    assert.deepEqual(ids(scoped.notifications), ['n-1'], role);
  }
});

test('a role nobody has scoped yet gets nothing, not everything', () => {
  const scoped = scopeDbForUser(DB, operator('x', 'compliance_officer'));
  for (const table of ['talents', 'invoices', 'contracts', 'clientRequests', 'organizations']) {
    assert.deepEqual(scoped[table], [], table);
  }
});

test('every scoped role answers with the full set of table keys', () => {
  // A screen that reads a table the scope forgot would hit undefined.map.
  for (const role of ['finance', 'recruiter', 'skill_assessor', 'compliance_officer']) {
    const scoped = scopeDbForUser(DB, operator('x', role));
    for (const key of Object.keys(DB)) {
      assert.ok(key in scoped, `${role} is missing ${key}`);
      assert.ok(Array.isArray(scoped[key]), `${role}.${key} is not an array`);
    }
  }
});
