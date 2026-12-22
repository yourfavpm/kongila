/**
 * Run with:  pnpm test
 *
 * events.ts imports nothing, so this runs under node --test directly.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_NOTIFICATION_EVENTS,
  buildNotification
} from './events.ts';

test('all journey notifications have a template', () => {
  assert.ok(ALL_NOTIFICATION_EVENTS.length > 0);
  for (const event of ALL_NOTIFICATION_EVENTS) {
    const content = buildNotification(event, { recipientName: 'Ada' });
    assert.ok(content.subject.length > 0, `${event} has no subject`);
    assert.ok(content.body.length > 0, `${event} has no body`);
    assert.ok(content.inApp.length > 0, `${event} has no in-app line`);
    assert.ok(content.module.length > 0, `${event} has no module`);
  }
});

test('every template works with no context at all', () => {
  // A missing field must degrade, not throw. A notification nobody can word
  // perfectly still beats silence, which is what the product did before.
  for (const event of ALL_NOTIFICATION_EVENTS) {
    const content = buildNotification(event);
    assert.ok(content.body.includes('Hi there,'), `${event} lost its greeting`);
    assert.ok(!content.body.includes('undefined'), `${event} leaked "undefined"`);
    assert.ok(!content.subject.includes('undefined'), `${event} subject leaked "undefined"`);
    assert.ok(!content.inApp.includes('undefined'), `${event} in-app line leaked "undefined"`);
  }
});

test('transactional account emails never become in-app rows', () => {
  // Nobody can read an in-app "verify your email" notice before they have
  // verified their email, and a password reset in the panel is a leak.
  for (const event of [
    'email_verification', 'password_reset', 'team_invitation', 'operator_account_suspended'
  ] as const) {
    assert.equal(buildNotification(event).alsoInApp, false, `${event} should not be in-app`);
  }
});

test('every journey event after sign-up does produce an in-app row', () => {
  const transactional = new Set([
    'email_verification', 'password_reset', 'team_invitation', 'operator_account_suspended'
  ]);
  for (const event of ALL_NOTIFICATION_EVENTS) {
    if (transactional.has(event)) continue;
    assert.equal(buildNotification(event).alsoInApp, true, `${event} should be in-app`);
  }
});

test('operator invitation and access-change emails explain their action', () => {
  const invite = buildNotification('team_invitation', {
    inviterName: 'Ada',
    roleTitle: 'Operations Manager',
    actionUrl: 'https://admin.example.com/set-password'
  });
  assert.match(invite.subject, /Kongila/);
  assert.match(invite.body, /set your password/);
  assert.match(invite.body, /single use and expires/);
  assert.match(invite.body, /https:\/\/admin\.example\.com\/set-password/);

  const roleChange = buildNotification('operator_role_changed', {
    previousRole: 'Talent Manager',
    newRole: 'Operations Manager'
  });
  assert.match(roleChange.body, /Talent Manager to Operations Manager/);

  const suspended = buildNotification('operator_account_suspended_notice', {
    suspendedEmail: 'operator@example.com'
  });
  assert.match(suspended.body, /operator@example\.com/);
});

test('an action url is included when given and omitted when not', () => {
  const withUrl = buildNotification('candidates_ready', { actionUrl: 'https://app.kongila.co/requests/1' });
  assert.ok(withUrl.body.includes('https://app.kongila.co/requests/1'));

  const withoutUrl = buildNotification('candidates_ready');
  assert.ok(!withoutUrl.body.includes('http'));
});

test('the rejection email does not pretend to be good news', () => {
  const content = buildNotification('application_rejected', { recipientName: 'Ada' });
  assert.ok(!/congratulations|good news|excited/i.test(content.body));
  assert.ok(content.body.includes('not taking it further'));
});

test('an interview with no confirmed time says so rather than showing nothing', () => {
  const content = buildNotification('interview_scheduled');
  assert.ok(content.body.includes('A time has not been confirmed yet.'));
});

test('joining details fall back to an honest line', () => {
  // There is no real Meet integration, so the absence has to read as an
  // absence rather than a broken link.
  const content = buildNotification('interview_scheduled', { when: 'Thu 12 Nov, 3:00 pm WAT' });
  assert.ok(content.body.includes('Joining details will follow'));

  const withLink = buildNotification('interview_scheduled', {
    when: 'Thu 12 Nov, 3:00 pm WAT',
    joiningDetails: 'Joining link: https://meet.example.com/abc'
  });
  assert.ok(withLink.body.includes('https://meet.example.com/abc'));
});

test('events are grouped under a module a panel can filter by', () => {
  assert.equal(buildNotification('offer_extended').module, 'offers');
  assert.equal(buildNotification('interview_reminder').module, 'interviews');
  assert.equal(buildNotification('stage_advanced').module, 'vetting');
  assert.equal(buildNotification('password_reset').module, 'account');
});

test('request message notifications identify the role and include message context', () => {
  const clientNotice = buildNotification('request_message_from_admin', {
    roleTitle: 'Product Manager',
    reason: 'Can we confirm the start date?'
  });
  assert.equal(clientNotice.module, 'requests');
  assert.equal(clientNotice.alsoInApp, true);
  assert.match(clientNotice.subject, /Product Manager/);
  assert.match(clientNotice.body, /Can we confirm the start date\?/);

  const managerNotice = buildNotification('request_message_from_client', {
    roleTitle: 'Product Manager',
    reason: 'We would like to adjust the budget.'
  });
  assert.equal(managerNotice.module, 'requests');
  assert.equal(managerNotice.alsoInApp, true);
  assert.match(managerNotice.subject, /client/i);
  assert.match(managerNotice.body, /adjust the budget/);
});

// ─── The events added from the FRDs ─────────────────────────────────────────

test('a stage notification says what the stage was, not just "a stage"', () => {
  // stage_advanced was carrying assessment assignment, deadlines and marks,
  // so all three read the same and none said what to do.
  const assigned = buildNotification('assessment_assigned', {
    recipientName: 'Ada',
    stageName: 'Backend Engineering Assessment',
    deadline: '2026-11-20'
  });
  assert.match(assigned.subject, /due 2026-11-20/);
  assert.match(assigned.body, /Backend Engineering Assessment/);

  const marked = buildNotification('assessment_marked', {
    stageName: 'Backend Engineering Assessment',
    score: '72%',
    passMark: '70%'
  });
  assert.match(marked.subject, /72%/);
  assert.match(marked.body, /against a pass mark of 70%/);
});

test('a result carries the reviewer feedback when there is some', () => {
  const withNotes = buildNotification('work_simulation_marked', {
    score: '18 of 25',
    feedback: 'Clean approach, thin on error handling.'
  });
  assert.match(withNotes.body, /Clean approach, thin on error handling\./);

  // And reads properly when there is none.
  const without = buildNotification('work_simulation_marked', { score: '18 of 25' });
  assert.ok(!without.body.includes('From the reviewer'));
});

test('vetting_complete only states a grade when one was given', () => {
  // A grade with no finished assessment behind it is the bug this whole
  // area was built to stop.
  const graded = buildNotification('vetting_complete', { grade: 'A' });
  assert.match(graded.body, /classification is A/);

  const ungraded = buildNotification('vetting_complete', {});
  assert.ok(!ungraded.body.includes('classification is'));
  assert.ok(!ungraded.inApp.includes('—'));
});

test('an overdue invoice states the amount, date and how late it is', () => {
  const content = buildNotification('invoice_overdue', {
    reference: 'INV-204',
    amount: '$4,500',
    dueDate: '1 November 2026',
    daysOverdue: 9
  });
  assert.match(content.body, /INV-204/);
  assert.match(content.body, /\$4,500/);
  assert.match(content.body, /9 days ago/);
});

test('one day overdue is not "1 days"', () => {
  const content = buildNotification('invoice_overdue', { daysOverdue: 1 });
  assert.match(content.body, /1 day ago/);
  assert.ok(!content.body.includes('1 days'));
});

test('a failed payout does not imply the money is lost', () => {
  const content = buildNotification('payout_failed', { amount: '$1,200', reason: 'Account number rejected.' });
  assert.match(content.body, /Nothing has been lost/);
  assert.match(content.body, /Account number rejected\./);
});

test('internal operations notices name what breached and by how much', () => {
  const content = buildNotification('sla_breach', {
    breachedStage: 'Application Screening',
    talentName: 'Ada Lovelace',
    overdueBy: '2 days'
  });
  assert.match(content.subject, /Application Screening/);
  assert.match(content.body, /Ada Lovelace/);
  assert.match(content.body, /by 2 days/);
});

test('every new template renders an action button when given a URL', () => {
  const withButtons = [
    'assessment_assigned', 'assessment_marked', 'work_simulation_assigned',
    'work_simulation_marked', 'vetting_stage_result', 'vetting_complete',
    'submitted_to_client', 'talent_hired', 'invoice_issued', 'invoice_overdue',
    'payout_sent', 'payout_failed', 'contract_renewal_due', 'contract_terminated',
    'contract_voided', 'sla_breach', 'client_at_risk', 'sourcing_required',
    'interview_requested', 'interview_request_sent', 'interview_request_declined',
    'interview_sent_to_talent',
    'interview_invitation', 'interview_confirmed', 'interview_declined_by_talent',
    'interview_new_time_proposed', 'interview_counter_declined',
    'interview_reschedule_waiting_on_client', 'interview_reschedule_submitted',
    'interview_reschedule_request_declined'
  ] as const;

  for (const event of withButtons) {
    const content = buildNotification(event, { actionUrl: 'https://app.kongila.io/x' });
    assert.ok(
      content.body.includes('https://app.kongila.io/x'),
      `${event} dropped its action URL, so the email has no way in`
    );
  }
});

test('a template with no action URL does not print an empty link', () => {
  for (const event of ALL_NOTIFICATION_EVENTS) {
    const content = buildNotification(event, { recipientName: 'Ada' });
    assert.ok(!/: *$/m.test(content.body.trim()), `${event} left a dangling label`);
    assert.ok(!content.body.includes('undefined'), `${event} leaked "undefined"`);
    assert.ok(!content.subject.includes('undefined'), `${event} leaked "undefined" into the subject`);
  }
});

test('a new request has one notice for the client and a different one for operations', () => {
  // These were the same event. Operations received the client's receipt, so
  // an operator reading it saw a confirmation of somebody else's request, and
  // the client who filed it was told nothing.
  const client = buildNotification('request_received', { roleTitle: 'Backend Engineer' });
  assert.match(client.subject, /^We have your request/);
  assert.match(client.body, /Your request for Backend Engineer is with our talent team/);

  const ops = buildNotification('new_request_for_ops', {
    roleTitle: 'Backend Engineer',
    companyName: 'Horizon Fintech'
  });
  assert.match(ops.subject, /^New request/);
  assert.match(ops.body, /Horizon Fintech has filed a request for Backend Engineer/);
  assert.ok(!/your request/i.test(ops.body), 'the operations notice reads as if it were the client\'s');
  assert.ok(ALL_NOTIFICATION_EVENTS.includes('new_request_for_ops'));
});

test('every step of an interview has its own notice, addressed to the right reader', () => {
  // These were one event. Operations, the client and the candidate were all
  // sent "an interview has been proposed", which was true for exactly one of
  // the three and told none of them what they had to do next.
  const ctx = {
    talentName: 'Ada Nwosu',
    companyName: 'Horizon Fintech',
    roleTitle: 'Backend Engineer',
    when: 'Tue 24 Nov, 15:00 WAT'
  };

  const ops = buildNotification('interview_requested', ctx);
  assert.match(ops.body, /Horizon Fintech has asked to interview Ada Nwosu/);
  assert.match(ops.body, /put it to the candidate, or decline it/);

  const receipt = buildNotification('interview_request_sent', ctx);
  assert.match(receipt.body, /is with your Kongila team/);
  assert.match(receipt.body, /do not need to contact them yourself/);

  const invite = buildNotification('interview_invitation', ctx);
  assert.match(invite.body, /accept it, propose a time that suits you better, or turn it down/);
  assert.match(invite.body, /Nothing is in your diary until you answer/);

  // Asserted on meaning rather than exact phrasing: this copy gets reworded,
  // and a test that breaks on a comma is a test people start ignoring.
  const counter = buildNotification('interview_new_time_proposed', ctx);
  assert.match(counter.body, /Ada Nwosu/);
  assert.match(counter.body, /accept or decline/i);
  assert.ok(
    /not be moved|unless you accept|confirmed on the spot/i.test(counter.body),
    'the client is not told whether answering actually changes anything'
  );

  const confirmed = buildNotification('interview_confirmed', ctx);
  assert.match(confirmed.body, /confirmed by both sides/);

  // Nobody is told an interview is on before both sides have agreed one.
  for (const event of ['interview_requested', 'interview_request_sent', 'interview_invitation'] as const) {
    const content = buildNotification(event, ctx);
    assert.ok(
      !/confirmed by both sides|is confirmed\b/.test(content.body),
      `${event} tells the reader the interview is on before anyone agreed`
    );
  }
});

test('the client hears about every decision Kongila makes on their offer', () => {
  // Three of these are things the client has to act on and the fourth is the
  // one they have been waiting for. All four used to happen in silence.
  for (const event of [
    'offer_approved_by_kongila',
    'offer_revision_requested',
    'offer_rejected_by_kongila',
    'offer_sent_to_talent'
  ] as const) {
    const built = buildNotification(event, { roleTitle: 'Backend Engineer', talentName: 'Dayo Adeyemi' });
    assert.equal(built.module, 'offers');
    assert.ok(built.subject.length > 0);
    assert.ok(built.inApp && built.inApp.length > 0);
  }
});

test('an approval tells the client the candidate does not have it yet', () => {
  // The gap between approval and dispatch is exactly where a client assumes
  // the candidate has been told. The wording has to close it.
  const built = buildNotification('offer_approved_by_kongila', { roleTitle: 'Backend Engineer' });
  assert.match(built.body, /not gone to the candidate yet/i);
});

test('a revision request carries the reason, because that is the whole message', () => {
  const built = buildNotification('offer_revision_requested', {
    roleTitle: 'Backend Engineer',
    reason: 'The start date falls inside the notice period.'
  });
  assert.match(built.body, /notice period/);
});

test('a withdrawal is addressed to the candidate who was holding the offer', () => {
  const built = buildNotification('offer_withdrawn', { roleTitle: 'Backend Engineer' });
  assert.equal(built.module, 'offers');
  assert.match(built.body, /withdrawn/i);
});
