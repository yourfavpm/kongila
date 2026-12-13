import test from 'node:test';
import assert from 'node:assert/strict';

import {
  invoiceTotals,
  invoiceProblem,
  dueDateFor,
  addDays,
  nextIssueDate,
  recurrenceDue,
  describeRecurrence,
  overdueBy,
  recurringParentState,
  dueDateOnSend
} from './manualInvoice.ts';

// ─── Totals ──────────────────────────────────────────────────────────────────

test('lines, subtotal and total always agree', () => {
  const totals = invoiceTotals({
    lines: [
      { description: 'Managed team, December', quantity: 6, unitAmount: 2000 },
      { description: 'Onboarding', unitAmount: 750 }
    ]
  });

  assert.equal(totals.lines[0].amount, 12000);
  assert.equal(totals.lines[1].quantity, 1, 'a line with no quantity is one of them');
  assert.equal(totals.subtotal, 12750);
  assert.equal(totals.total, 12750);
});

test('tax is taken on the discounted amount, not the subtotal', () => {
  const totals = invoiceTotals({
    lines: [{ description: 'Services', unitAmount: 1000 }],
    discount: 100,
    taxRatePct: 7.5
  });

  assert.equal(totals.taxable, 900);
  assert.equal(totals.tax, 67.5);
  assert.equal(totals.total, 967.5);
});

test('a discount cannot take an invoice below nothing', () => {
  const totals = invoiceTotals({
    lines: [{ description: 'Services', unitAmount: 500 }],
    discount: 900
  });
  assert.equal(totals.discount, 500);
  assert.equal(totals.total, 0);
});

test('amounts that do not divide cleanly still add up', () => {
  const totals = invoiceTotals({
    lines: [
      { description: 'A', quantity: 3, unitAmount: 33.33 },
      { description: 'B', unitAmount: 0.01 }
    ]
  });
  assert.equal(totals.subtotal, 100);
  assert.equal(
    totals.lines.reduce((sum, line) => sum + line.amount, 0).toFixed(2),
    totals.subtotal.toFixed(2));
});

test('a blank line is ignored rather than billed as nothing', () => {
  const totals = invoiceTotals({
    lines: [
      { description: 'Real', unitAmount: 100 },
      { description: '   ', unitAmount: 50 }
    ]
  });
  assert.equal(totals.lines.length, 1);
  assert.equal(totals.total, 100);
});

// ─── Refusals ────────────────────────────────────────────────────────────────

test('an invoice with no lines is refused', () => {
  assert.match(String(invoiceProblem({ lines: [] })), /at least one line/);
});

test('an invoice that comes to nothing is refused, because it is half-finished', () => {
  assert.match(
    String(invoiceProblem({ lines: [{ description: 'Services', unitAmount: 0 }] })),
    /comes to nothing/);
});

test('a negative line is refused and named', () => {
  assert.match(
    String(invoiceProblem({ lines: [{ description: 'Credit', unitAmount: -50 }] })),
    /"Credit" has a negative amount/);
});

test('a tax rate above 100% is refused', () => {
  assert.match(
    String(invoiceProblem({ lines: [{ description: 'A', unitAmount: 100 }], taxRatePct: 150 })),
    /above 100%/);
});

test('a recurrence day past the 28th is refused, so February works', () => {
  assert.match(
    String(invoiceProblem({
      lines: [{ description: 'A', unitAmount: 100 }],
      recurrence: 'monthly', recurrenceDay: 31
    })),
    /between 1 and 28/);
});

test('a due date before the issue date is refused', () => {
  assert.match(
    String(invoiceProblem({
      lines: [{ description: 'A', unitAmount: 100 }],
      issueDate: '2026-12-01', dueDate: '2026-11-20'
    })),
    /before the invoice is issued/);
});

test('a complete invoice is accepted', () => {
  assert.equal(invoiceProblem({
    lines: [{ description: 'Managed team, December', quantity: 6, unitAmount: 2000 }],
    taxRatePct: 7.5,
    recurrence: 'monthly',
    recurrenceDay: 1,
    issueDate: '2026-12-01',
    paymentTermsDays: 30
  }), null);
});

// ─── Dates ───────────────────────────────────────────────────────────────────

test('the due date follows the payment terms, and an explicit one wins', () => {
  assert.equal(dueDateFor({ lines: [], paymentTermsDays: 14 }, '2026-12-01'), '2026-12-15');
  assert.equal(dueDateFor({ lines: [] }, '2026-12-01'), '2026-12-31', 'thirty days by default');
  assert.equal(dueDateFor({ lines: [], dueDate: '2026-12-09' }, '2026-12-01'), '2026-12-09');
});

test('adding days crosses a month and a year without drama', () => {
  assert.equal(addDays('2026-12-20', 30), '2027-01-19');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29', 'and knows a leap year');
});

// ─── Recurrence ──────────────────────────────────────────────────────────────

test('a monthly invoice keeps its date instead of walking backwards', () => {
  assert.equal(nextIssueDate('2026-12-01', 'monthly', 1), '2027-01-01');
  assert.equal(nextIssueDate('2027-01-15', 'monthly', 15), '2027-02-15');
  assert.equal(nextIssueDate('2027-01-28', 'monthly', 28), '2027-02-28',
    'the 28th exists in every February, which is why the day is capped there');
});

test('a month is a month, not thirty days', () => {
  assert.equal(nextIssueDate('2027-01-31', 'monthly'), '2027-02-28',
    'the 31st of January plus a month is the end of February, not the 3rd of March');
});

test('weekly, quarterly and yearly all step the right distance', () => {
  assert.equal(nextIssueDate('2026-12-01', 'weekly'), '2026-12-08');
  assert.equal(nextIssueDate('2026-12-01', 'fortnightly'), '2026-12-15');
  assert.equal(nextIssueDate('2026-12-01', 'quarterly', 1), '2027-03-01');
  assert.equal(nextIssueDate('2026-12-01', 'yearly', 1), '2027-12-01');
});

test('a recurrence due today issues today and says when the next one is', () => {
  const result = recurrenceDue(
    { recurrence: 'monthly', nextAt: '2026-12-01', day: 1 },
    new Date('2026-12-01T06:00:00Z'));
  assert.equal(result.due, true);
  assert.equal(result.issueOn, '2026-12-01');
  assert.equal(result.following, '2027-01-01');
});

test('a recurrence in the future is not due', () => {
  assert.equal(recurrenceDue(
    { recurrence: 'monthly', nextAt: '2027-01-01', day: 1 },
    new Date('2026-12-01T06:00:00Z')).due, false);
});

test('a recurrence stops at its end date rather than billing forever', () => {
  const last = recurrenceDue(
    { recurrence: 'monthly', nextAt: '2026-12-01', until: '2026-12-31', day: 1 },
    new Date('2026-12-01T06:00:00Z'));
  assert.equal(last.due, true);
  assert.equal(last.following, null, 'January is past the end, so there is no next one');

  assert.equal(recurrenceDue(
    { recurrence: 'monthly', nextAt: '2027-01-01', until: '2026-12-31', day: 1 },
    new Date('2027-01-02T06:00:00Z')).due, false);
});

test('an invoice with no recurrence is never due again', () => {
  assert.equal(recurrenceDue({ nextAt: '2026-01-01' }).due, false);
  assert.equal(recurrenceDue({ recurrence: 'monthly' }).due, false);
});

test('a recurrence describes itself the way somebody would say it', () => {
  assert.equal(describeRecurrence('monthly', 1), 'Repeats monthly on the 1st');
  assert.equal(describeRecurrence('monthly', 22), 'Repeats monthly on the 22nd');
  assert.equal(describeRecurrence('quarterly', 3), 'Repeats every three months on the 3rd');
  assert.equal(describeRecurrence('weekly'), 'Repeats every week');
  assert.equal(describeRecurrence(null), null);
});

// ─── Overdue ─────────────────────────────────────────────────────────────────

test('an unpaid invoice past its date is overdue by whole days', () => {
  assert.equal(
    overdueBy({ status: 'sent', dueDate: '2026-11-20' }, new Date('2026-12-01T00:00:00Z')), 11);
});

test('a paid, void or draft invoice is never overdue', () => {
  for (const status of ['paid', 'void', 'draft']) {
    assert.equal(
      overdueBy({ status, dueDate: '2026-01-01' }, new Date('2026-12-01T00:00:00Z')), null);
  }
});

test('an invoice due today is not yet overdue', () => {
  assert.equal(
    overdueBy({ status: 'sent', dueDate: '2026-12-01' }, new Date('2026-12-01T18:00:00Z')), null);
});


// ── which schedules may issue ───────────────────────────────────────────────

test('a draft never starts a schedule; a sent, overdue or paid one does', () => {
  assert.equal(recurringParentState({ status: 'draft' }), 'unsent');
  assert.equal(recurringParentState({ status: 'DRAFT' }), 'unsent');
  assert.equal(recurringParentState({ status: null }), 'unsent');
  assert.equal(recurringParentState({ status: 'sent' }), 'issue');
  assert.equal(recurringParentState({ status: 'overdue' }), 'issue');
  assert.equal(recurringParentState({ status: 'paid' }), 'issue');
});

test('a voided schedule stops', () => {
  assert.equal(recurringParentState({ status: 'void', sent_at: '2026-11-01' }), 'stop');
});


// ── the due date the operator chose is the one the client gets ─────────────

test('a manual invoice keeps the due date it was written with', () => {
  assert.deepEqual(
    dueDateOnSend({ origin: 'manual', due_date: '2026-12-20' }, '2026-12-05T10:00:00Z'),
    { ok: true, dueDate: '2026-12-20', paymentTermsDays: 15 });
});

test('due today is allowed and reads as due on receipt', () => {
  assert.deepEqual(
    dueDateOnSend({ origin: 'manual', due_date: '2026-12-05' }, '2026-12-05'),
    { ok: true, dueDate: '2026-12-05', paymentTermsDays: 0 });
});

test('a manual invoice whose due date has passed is refused, not sent overdue', () => {
  const out = dueDateOnSend({ origin: 'manual', due_date: '2026-12-01' }, '2026-12-05');
  assert.equal(out && out.ok, false);
});

test('a late recurring copy gets the usual time to pay from the day it goes out', () => {
  assert.deepEqual(
    dueDateOnSend({ origin: 'recurring', due_date: '2026-12-01', created_at: '2026-11-01T00:00:00Z' }, '2026-12-05'),
    { ok: true, dueDate: '2027-01-04', paymentTermsDays: 30 });
  assert.deepEqual(
    dueDateOnSend({ origin: 'recurring', due_date: '2026-12-01', payment_terms_days: 14 }, '2026-12-05'),
    { ok: true, dueDate: '2026-12-19', paymentTermsDays: 14 });
});

test('invoices from the old billing engine keep the terms-based date', () => {
  assert.equal(dueDateOnSend({ origin: null, due_date: '2026-12-20' }, '2026-12-05'), null);
  assert.equal(dueDateOnSend({ origin: 'billing_run', due_date: '2026-12-20' }, '2026-12-05'), null);
  assert.equal(dueDateOnSend({ origin: 'manual', due_date: null }, '2026-12-05'), null);
});
