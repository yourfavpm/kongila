/**
 * Invoices written by hand.
 *
 * Invoices used to be derived: the billing pass read a contract, applied the
 * service line's fee, and produced a figure. That works when the fee rules
 * are the agreement. They are not, yet — what is agreed is in a contract
 * document settled between people — so an operator writes the invoice,
 * picking the service, the lines and the amounts.
 *
 * What stays automatic is the arithmetic and the recurrence: the totals add
 * up in cents, and a monthly invoice issues itself on the day it should
 * rather than waiting for somebody to remember.
 *
 * This file imports nothing, so it can be tested on its own.
 */

export const RECURRENCES = ['weekly', 'fortnightly', 'monthly', 'quarterly', 'yearly'] as const;
export type Recurrence = typeof RECURRENCES[number];

export interface InvoiceLineInput {
  description: string;
  /** Defaults to 1 when left out, which is what most lines are. */
  quantity?: number | null;
  unitAmount: number;
}

export interface ManualInvoiceInput {
  lines: InvoiceLineInput[];
  /** A percentage: 7.5 for seven and a half per cent. Null for none. */
  taxRatePct?: number | null;
  /** A discount off the subtotal, as money. */
  discount?: number | null;
  recurrence?: Recurrence | string | null;
  /** The day of the month a recurring invoice goes out. 1 to 28. */
  recurrenceDay?: number | null;
  recurrenceUntil?: string | null;
  issueDate?: string | null;
  paymentTermsDays?: number | null;
  dueDate?: string | null;
}

// ─── Money, in cents ─────────────────────────────────────────────────────────
// Kept here rather than imported so this module stays dependency-free, which
// is what lets it be tested on its own. The same rounding as billing.ts:
// half away from zero, scaled through a string because 8.235 * 100 is
// 823.4999999999999 in binary floating point.

function toCents(amount: number): number {
  const value = Number(amount);
  if (!Number.isFinite(value)) return 0;
  const scaled = Number(`${value}e2`);
  if (!Number.isFinite(scaled)) return Math.round(value * 100);
  return scaled < 0 ? -Math.round(-scaled) : Math.round(scaled);
}

function fromCents(cents: number): number {
  return Number(`${Math.round(Number(cents) || 0)}e-2`);
}

function money(amount: number): number {
  return fromCents(toCents(amount));
}

export interface InvoiceTotals {
  lines: Array<{ description: string; quantity: number; unitAmount: number; amount: number }>;
  subtotal: number;
  discount: number;
  taxable: number;
  tax: number;
  total: number;
}

/**
 * What an invoice comes to.
 *
 * Every step in cents, so the lines, the subtotal, the tax and the total
 * always agree. A client who adds up the lines and gets a different number
 * from the total queries the invoice, and they are right to.
 */
export function invoiceTotals(input: ManualInvoiceInput): InvoiceTotals {
  const lines = (input.lines || [])
    .filter(line => String(line?.description || '').trim())
    .map(line => {
      const quantity = Number(line.quantity);
      const count = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
      const unit = Number(line.unitAmount) || 0;
      return {
        description: String(line.description).trim(),
        quantity: count,
        unitAmount: money(unit),
        amount: fromCents(toCents(unit) * count)
      };
    });

  const subtotalCents = lines.reduce((sum, line) => sum + toCents(line.amount), 0);
  const discountCents = Math.min(Math.max(0, toCents(input.discount || 0)), subtotalCents);
  const taxableCents = subtotalCents - discountCents;

  const rate = Number(input.taxRatePct);
  const taxCents = Number.isFinite(rate) && rate > 0
    ? Math.round(taxableCents * (rate / 100))
    : 0;

  return {
    lines,
    subtotal: fromCents(subtotalCents),
    discount: fromCents(discountCents),
    taxable: fromCents(taxableCents),
    tax: fromCents(taxCents),
    total: fromCents(taxableCents + taxCents)
  };
}

/**
 * Why an invoice cannot be issued, or null when it can.
 *
 * Refusals rather than corrections. An invoice with no lines, or a line
 * priced at nothing, is almost always half-finished rather than deliberate,
 * and sending it is worse than stopping.
 */
export function invoiceProblem(input: ManualInvoiceInput): string | null {
  const lines = (input.lines || []).filter(line => String(line?.description || '').trim());
  if (lines.length === 0) return 'Add at least one line saying what is being billed.';

  for (const line of lines) {
    const amount = Number(line.unitAmount);
    if (!Number.isFinite(amount)) return `"${line.description}" has no amount.`;
    if (amount < 0) return `"${line.description}" has a negative amount.`;

    const quantity = Number(line.quantity ?? 1);
    if (Number.isFinite(quantity) && quantity <= 0) {
      return `"${line.description}" has a quantity of ${quantity}.`;
    }
  }

  const totals = invoiceTotals(input);
  if (totals.total <= 0) {
    return 'This invoice comes to nothing. Check the amounts before sending it.';
  }

  const rate = Number(input.taxRatePct);
  if (input.taxRatePct != null && input.taxRatePct !== ('' as any)) {
    if (!Number.isFinite(rate) || rate < 0) return 'The tax rate is not a number.';
    if (rate > 100) return 'A tax rate above 100% is not a rate.';
  }

  if (input.recurrence) {
    if (!(RECURRENCES as readonly string[]).includes(String(input.recurrence))) {
      return `"${input.recurrence}" is not how often an invoice can recur.`;
    }
    const day = Number(input.recurrenceDay);
    if (input.recurrenceDay != null && (!Number.isInteger(day) || day < 1 || day > 28)) {
      return 'The day of the month must be between 1 and 28, so it exists in February.';
    }
    if (input.recurrenceUntil && input.issueDate
        && String(input.recurrenceUntil) < String(input.issueDate)) {
      return 'The recurrence ends before the first invoice goes out.';
    }
  }

  if (input.dueDate && input.issueDate && String(input.dueDate) < String(input.issueDate)) {
    return 'The due date is before the invoice is issued.';
  }

  return null;
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Adds days to an ISO date without tripping over month ends or DST. */
export function addDays(date: string, days: number): string {
  const base = new Date(`${String(date).slice(0, 10)}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return iso(base);
}

/**
 * When an invoice falls due.
 *
 * An explicit date wins, because an operator who typed one meant it.
 * Otherwise the payment terms from the issue date, defaulting to 30 days,
 * which is what almost every client is on.
 */
export function dueDateFor(input: ManualInvoiceInput, issuedOn: string): string {
  if (input.dueDate) return String(input.dueDate).slice(0, 10);
  const terms = Number(input.paymentTermsDays);
  return addDays(issuedOn, Number.isFinite(terms) && terms >= 0 ? terms : 30);
}

/**
 * The due date an invoice goes out with, for invoices written in the builder.
 *
 * Sending used to recompute every due date as the send date plus the
 * contract's terms, ignoring the date the operator set and the preview
 * showed. Manual invoices store no terms, so most fell back to 30 days.
 *
 * - Not a builder invoice (origin other than manual or recurring), or no
 *   stored due date: returns null, and the caller keeps the terms-based date.
 * - Manual, due date today or later: kept as written.
 * - Manual, due date already past: refused. Emailing an invoice that is
 *   overdue on arrival is a mistake the operator should fix, not one to
 *   make quietly.
 * - Recurring copy whose due date has passed (a run that was missed and
 *   caught up): moved forward by the same gap it was written with, so the
 *   client gets the usual time to pay.
 *
 * Terms are reported as the days from sending to the due date, which is what
 * the email's "net N days" means to the person reading it.
 */
export function dueDateOnSend(
  invoice: {
    origin?: string | null;
    due_date?: string | null;
    created_at?: string | null;
    payment_terms_days?: number | null;
  },
  sentOn: string
):
  | null
  | { ok: true; dueDate: string; paymentTermsDays: number }
  | { ok: false; error: string } {
  const origin = String(invoice?.origin || '').toLowerCase();
  if (origin !== 'manual' && origin !== 'recurring') return null;

  const stored = String(invoice?.due_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(stored)) return null;

  const sentDay = String(sentOn).slice(0, 10);
  const gap = (from: string, to: string) => Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

  if (stored >= sentDay) {
    return { ok: true, dueDate: stored, paymentTermsDays: gap(sentDay, stored) };
  }

  if (origin === 'manual') {
    return {
      ok: false,
      error: `The due date on this invoice (${stored}) has already passed. `
        + 'Change it in the invoice, then send.'
    };
  }

  const written = String(invoice?.created_at || '').slice(0, 10);
  const terms = Number(invoice?.payment_terms_days);
  const days = Number.isFinite(terms) && terms >= 0
    ? terms
    : /^\d{4}-\d{2}-\d{2}$/.test(written) ? Math.max(0, gap(written, stored)) : 30;
  return { ok: true, dueDate: addDays(sentDay, days), paymentTermsDays: days };
}

/**
 * The next date a recurring invoice goes out.
 *
 * Months are stepped by month rather than by thirty days, so a monthly
 * invoice stays on the same date instead of walking backwards through the
 * calendar. A day past the end of a short month lands on its last day, which
 * is why the day is capped at 28 on the way in: nobody wants to explain why
 * February's invoice arrived on the 28th and March's on the 31st.
 */
export function nextIssueDate(
  from: string,
  recurrence: Recurrence | string,
  dayOfMonth?: number | null
): string | null {
  const base = new Date(`${String(from).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(base.getTime())) return null;

  switch (recurrence) {
    case 'weekly':
      base.setUTCDate(base.getUTCDate() + 7);
      return iso(base);
    case 'fortnightly':
      base.setUTCDate(base.getUTCDate() + 14);
      return iso(base);
    case 'monthly':
    case 'quarterly':
    case 'yearly': {
      const step = recurrence === 'monthly' ? 1 : recurrence === 'quarterly' ? 3 : 12;
      const day = Number(dayOfMonth);
      const target = Number.isInteger(day) && day >= 1 && day <= 28 ? day : base.getUTCDate();

      // Set the day first, to the 1st, so adding a month cannot skip one:
      // the 31st of January plus a month is the 3rd of March otherwise.
      const next = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + step, 1));
      const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
      next.setUTCDate(Math.min(target, lastDay));
      return iso(next);
    }
    default:
      return null;
  }
}

/**
 * Whether a recurring invoice is due to issue, and when the one after it is.
 *
 * Returns null when the recurrence has ended, which is how the pass knows to
 * stop rather than billing a client forever.
 */
export function recurrenceDue(
  schedule: { recurrence?: string | null; nextAt?: string | null; until?: string | null; day?: number | null },
  asOf: Date = new Date()
): { due: boolean; issueOn?: string; following?: string | null } {
  if (!schedule?.recurrence || !schedule.nextAt) return { due: false };

  const today = iso(asOf);
  const nextAt = String(schedule.nextAt).slice(0, 10);

  if (schedule.until && nextAt > String(schedule.until).slice(0, 10)) {
    return { due: false };
  }
  if (nextAt > today) return { due: false };

  const following = nextIssueDate(nextAt, schedule.recurrence, schedule.day);
  const stopped = schedule.until && following && following > String(schedule.until).slice(0, 10);

  return { due: true, issueOn: nextAt, following: stopped ? null : following };
}

/**
 * What the recurring pass may do with a schedule today.
 *
 * - 'issue': the invoice that set the schedule has gone to the client.
 * - 'unsent': it is still a draft. Nothing is issued and the schedule is left
 *   alone, so it starts on time once the operator sends the first one. The
 *   pass used to issue and email copies of a draft nobody had sent.
 * - 'stop': it was voided, so the arrangement is over.
 *
 * A paid invoice carries on: paying December does not end a monthly
 * arrangement.
 */
export function recurringParentState(parent: {
  status?: string | null;
  issued_at?: string | null;
  sent_at?: string | null;
}): 'issue' | 'unsent' | 'stop' {
  const status = String(parent?.status || '').toLowerCase();
  if (status === 'void') return 'stop';
  if (status === 'draft' || status === '') return 'unsent';
  // Anything past draft has been sent; the timestamps are belt and braces
  // for rows written before sent_at existed.
  return 'issue';
}

/** How a recurrence reads on screen and on the invoice. */
export function describeRecurrence(
  recurrence?: string | null,
  dayOfMonth?: number | null
): string | null {
  if (!recurrence) return null;

  const ordinal = (day: number) => {
    const suffix = day % 10 === 1 && day !== 11 ? 'st'
      : day % 10 === 2 && day !== 12 ? 'nd'
      : day % 10 === 3 && day !== 13 ? 'rd' : 'th';
    return `${day}${suffix}`;
  };

  const day = Number(dayOfMonth);
  const onThe = Number.isInteger(day) && day >= 1 && day <= 28 ? ` on the ${ordinal(day)}` : '';

  switch (recurrence) {
    case 'weekly': return 'Repeats every week';
    case 'fortnightly': return 'Repeats every two weeks';
    case 'monthly': return `Repeats monthly${onThe}`;
    case 'quarterly': return `Repeats every three months${onThe}`;
    case 'yearly': return `Repeats yearly${onThe}`;
    default: return null;
  }
}

/** Whether an invoice is overdue, and by how long. */
export function overdueBy(
  invoice: { status?: string | null; dueDate?: string | null },
  asOf: Date = new Date()
): number | null {
  const status = String(invoice?.status || '').toLowerCase();
  if (['paid', 'void', 'draft'].includes(status)) return null;
  if (!invoice?.dueDate) return null;

  const due = new Date(`${String(invoice.dueDate).slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(due)) return null;

  const days = Math.floor((asOf.getTime() - due) / 86400000);
  return days > 0 ? days : null;
}
