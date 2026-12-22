/**
 * Invoices an operator writes.
 *
 * Invoices used to be derived: the billing pass read a contract, applied the
 * service line's fee and produced a figure. That is right when the fee rules
 * are the agreement, and they are not — what is agreed sits in a contract
 * document settled between people. So the operator writes the invoice, and
 * the only thing filled in for them is who it is addressed to.
 *
 * What stays automatic is the part worth automating: the arithmetic adds up
 * in cents, a recurring invoice issues itself on the day it should, and an
 * overdue one can be chased without anybody keeping a spreadsheet of dates.
 *
 * An invoice can only be written against an executed contract. That is the
 * whole reason the contracts table holds only executed ones: billing a
 * client for an agreement nobody signed is the failure this ordering exists
 * to prevent.
 *
 * The arithmetic and the dates live in `@kongila/workflows/manualInvoice`,
 * which imports nothing and is tested on its own.
 */

import { getSupabaseClient } from './index';
import type { RequestActor as Actor } from './scope';
import { recordAudit } from './audit';
import { notifyUsers, notifyFinance } from './notify';
import { invoicePdfFor, sendInvoice } from './invoiceDelivery';
import { canManageInvoices, canManageContractInvoice } from './invoiceAccess';
import {
  invoiceTotals,
  invoiceProblem,
  dueDateFor,
  nextIssueDate,
  recurrenceDue,
  describeRecurrence,
  overdueBy,
  recurringParentState,
  type ManualInvoiceInput
} from '@kongila/workflows';

export interface ManualInvoiceResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
  warnings?: string[];
}

function fail(status: number, error: string): ManualInvoiceResult {
  return { ok: false, status, error };
}

function newId(prefix: string): string {
  return `${prefix}_${globalThis.crypto?.randomUUID?.().slice(0, 12)
    || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`}`;
}

function missingSchema(error: any): boolean {
  const message = String(error?.message || '');
  return /does not exist/i.test(message)
    || /schema cache/i.test(message)
    || error?.code === '42P01'
    || error?.code === '42703';
}

/**
 * A timestamp per line, a millisecond apart.
 *
 * invoice_line_items has no ordering column, and rows inserted in one batch
 * share a created_at, so they would read back in whatever order Postgres
 * chooses. Spacing them by a millisecond keeps the lines in the order the
 * operator wrote them, on the PDF and in the recurring copies, without
 * needing a column the table does not have.
 */
function lineTimestamp(base: number, index: number): string {
  return new Date(base + index).toISOString();
}

/** The columns the 2026-12-01 migration adds, dropped when it has not run. */
const NEW_COLUMNS = [
  'created_by', 'notes', 'po_number', 'tax_rate_pct', 'tax_label', 'origin',
  'recurrence', 'recurrence_day', 'recurrence_next_at', 'recurrence_until',
  'recurrence_parent_id', 'reminded_at', 'reminder_count'
];

function withoutNewColumns(row: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of Object.keys(row)) {
    if (!NEW_COLUMNS.includes(key)) out[key] = row[key];
  }
  return out;
}

export interface InvoiceBuilderInput extends ManualInvoiceInput {
  contractId: string;
  serviceType?: string | null;
  description?: string | null;
  currency?: string | null;
  notes?: string | null;
  poNumber?: string | null;
  taxLabel?: string | null;
  periodLabel?: string | null;
}

// ─── Who it is for ───────────────────────────────────────────────────────────

/**
 * Everything already known about the party being billed.
 *
 * The only thing prefilled on a new invoice. An operator should not be
 * retyping a company name and a country that the product already holds, and
 * a typo in those is the sort of thing that gets an invoice bounced by a
 * client's accounts department.
 */
export async function invoiceContext(
  actor: Actor,
  contractId: string
): Promise<ManualInvoiceResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Not authorised.');
  if (!contractId) return fail(400, 'Which contract?');

  const supabase = getSupabaseClient();

  const { data: contract } = await supabase
    .from('contracts').select('*').eq('id', String(contractId)).maybeSingle();
  if (!contract) return fail(404, 'That contract does not exist.');

  // Who it is addressed to and everything billed before is finance's view.
  // Any operator could read it, whatever their role.
  if (!(await canManageContractInvoice(actor, contract))) {
    return fail(403, 'You can invoice only client accounts assigned to you.');
  }

  // Only an executed contract earns an invoice.
  const status = String(contract.status || '').toLowerCase();
  if (!['active', 'fully_signed', 'ended'].includes(status)) {
    return fail(409,
      'This contract is not in force yet, so there is nothing to invoice against. '
      + 'Both parties have to return and have approved their signed copies first.');
  }

  const [{ data: profile }, { data: client }, { data: talent }] = await Promise.all([
    supabase.from('client_profiles').select('organization_id')
      .eq('user_id', contract.client_id).maybeSingle(),
    supabase.from('users').select('id, name, email').eq('id', contract.client_id).maybeSingle(),
    supabase.from('talent_profiles').select('id, full_name')
      .eq('id', contract.talent_id).maybeSingle()
  ]);

  const { data: organization } = profile?.organization_id
    ? await supabase.from('organizations')
      .select('id, name, country, contact_email, address')
      .eq('id', profile.organization_id).maybeSingle()
    : { data: null };

  const { data: issuerRows } = await supabase
    .from('platform_settings')
    .select('key, value')
    .in('key', ['contracting_entity_name', 'contracting_entity_address',
      'contracting_entity_email', 'contracting_entity_registration',
      'contracting_entity_bank']);

  const issuer: Record<string, string | null> = {};
  for (const row of issuerRows || []) {
    const text = row?.value == null ? null : String(row.value).replace(/^"|"$/g, '');
    issuer[row.key] = text && text.trim() ? text.trim() : null;
  }

  // What has already been billed on this contract, so an operator can see
  // whether December has gone out before writing December again.
  const { data: existing } = await supabase
    .from('invoices')
    .select('id, invoice_number, status, total_usd, amount, due_date, description, created_at')
    .eq('contract_id', String(contractId))
    .order('created_at', { ascending: false })
    .limit(10);

  return {
    ok: true,
    status: 200,
    data: {
      contractId: String(contractId),
      billTo: {
        organizationId: organization?.id || null,
        companyName: organization?.name || client?.name || null,
        country: organization?.country || null,
        address: organization?.address || null,
        email: organization?.contact_email || client?.email || null,
        contactName: client?.name || null
      },
      contract: {
        roleTitle: contract.role_title,
        serviceType: contract.service_type,
        talentName: talent?.full_name || contract.talent_name || null,
        startDate: contract.start_date,
        currency: contract.currency || 'USD',
        rateAmount: contract.rate_amount == null ? null : Number(contract.rate_amount)
      },
      issuer,
      previousInvoices: (existing || []).map((row: any) => ({
        id: row.id,
        number: row.invoice_number,
        status: row.status,
        total: Number(row.total_usd ?? row.amount ?? 0),
        dueDate: row.due_date,
        description: row.description,
        createdAt: row.created_at
      }))
    }
  };
}

// ─── Writing one ─────────────────────────────────────────────────────────────

/**
 * Creates an invoice as a draft.
 *
 * A draft, always. Writing and sending are two decisions, and collapsing
 * them is how a half-finished invoice reaches a client's accounts
 * department. The operator previews it, then sends it.
 */
export async function createManualInvoice(
  actor: Actor,
  input: InvoiceBuilderInput
): Promise<ManualInvoiceResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Only operations writes an invoice.');
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (!held.includes('finance.manage')) return fail(403, 'Your role cannot write an invoice.');

  const context = await invoiceContext(actor, String(input.contractId));
  if (!context.ok) return context;

  const problem = invoiceProblem(input);
  if (problem) return fail(422, problem);

  const totals = invoiceTotals(input);
  const issueDate = String(input.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const dueDate = dueDateFor(input, issueDate);

  const supabase = getSupabaseClient();

  // ── The same invoice twice ───────────────────────────────────────────────
  //
  // A double click, a retried request after a timeout, a browser that
  // resends on a flaky connection: all three produce two identical invoices
  // against the same contract, and the second is indistinguishable from the
  // first except that the client now owes twice.
  //
  // Deliberately not "one invoice per contract". A contract being invoiced
  // again is the normal case — an outsourcing engagement is billed every
  // month, which is what the recurring schedules exist for — so a
  // uniqueness rule on contract_id would break the common path to prevent
  // the rare one.
  //
  // What is never intended is the same amount, for the same period, written
  // twice within a minute. That is a repeat of one action, not a second
  // decision, so it returns the invoice already created rather than making
  // another.
  const recentlyRaised = await supabase
    .from('invoices')
    .select('*')
    .eq('contract_id', String(input.contractId))
    .eq('amount', totals.total)
    .gte('created_at', new Date(Date.now() - 60 * 1000).toISOString())
    .limit(5);

  const sameDescription = String(input.description || '').trim()
    || `${context.data.contract.roleTitle || 'Services'}`;
  const duplicate = (recentlyRaised.data || []).find((row: any) =>
    String(row.description || '').trim() === sameDescription
    && String(row.period || '') === String(input.periodLabel || ''));

  if (duplicate) {
    return {
      ok: true,
      status: 200,
      data: { invoice: duplicate, deduplicated: true },
      warnings: ['An identical invoice was raised moments ago, so this is that one '
        + 'rather than a second. To bill the same amount again, change the period or '
        + 'the description.']
    };
  }
  const invoiceId = newId('inv');
  const now = new Date().toISOString();
  const currency = String(input.currency || context.data.contract.currency || 'USD');

  const recurrence = input.recurrence ? String(input.recurrence) : null;
  const recurrenceDay = recurrence && input.recurrenceDay != null
    ? Number(input.recurrenceDay)
    : null;

  const row: Record<string, any> = {
    id: invoiceId,
    invoice_number: null,
    // Who it is addressed to: the contract's client. Filled in below, from
    // the contract itself rather than from anything the browser sent.
    client_id: null,
    contract_id: String(input.contractId),
    service_line: input.serviceType || context.data.contract.serviceType || null,
    description: String(input.description || '').trim()
      || `${context.data.contract.roleTitle || 'Services'}`,
    period: input.periodLabel || null,
    currency,
    subtotal_usd: totals.subtotal,
    tax_amount_usd: totals.tax,
    total_usd: totals.total,
    total_amount_usd: totals.total,
    amount: totals.total,
    amount_due_now: totals.total,
    status: 'draft',
    due_date: dueDate,
    is_recurring: Boolean(recurrence),
    created_at: now,

    // The 2026-12-01 columns.
    created_by: actor.userId,
    notes: input.notes ? String(input.notes).trim() : null,
    po_number: input.poNumber ? String(input.poNumber).trim() : null,
    tax_rate_pct: input.taxRatePct == null ? null : Number(input.taxRatePct),
    tax_label: input.taxLabel ? String(input.taxLabel).trim() : null,
    origin: 'manual',
    recurrence,
    recurrence_day: recurrenceDay,
    recurrence_next_at: recurrence
      ? nextIssueDate(issueDate, recurrence, recurrenceDay)
      : null,
    recurrence_until: input.recurrenceUntil || null,
    reminder_count: 0,
    // The date the operator put on the invoice. Sending used to print the
    // send date instead. Column added by the 2026-12-02c migration.
    issue_date: issueDate
  };

  const { data: contractRow } = await supabase
    .from('contracts').select('client_id').eq('id', String(input.contractId)).maybeSingle();
  row.client_id = contractRow?.client_id;

  let created: any = null;
  const extraWarnings: string[] = [];
  let attempt = await supabase.from('invoices').insert(row).select('*').maybeSingle();
  // Without the 2026-12-02c migration there is no issue_date column. Drop
  // just that, rather than falling through to the fallback below, which
  // strips notes and recurrence too.
  if (attempt.error && /issue_date/.test(String(attempt.error.message))) {
    delete row.issue_date;
    extraWarnings.push('The issue date was not saved, so the invoice will be dated the day it is sent. '
      + 'Run the 2026-12-02c migration.');
    attempt = await supabase.from('invoices').insert(row).select('*').maybeSingle();
  }
  const { data, error } = attempt;

  if (error) {
    if (missingSchema(error) || NEW_COLUMNS.some(column => String(error.message).includes(column))) {
      const retried = await supabase.from('invoices')
        .insert(withoutNewColumns(row)).select('*').maybeSingle();
      if (retried.error) return fail(500, `That invoice was not created: ${retried.error.message}`);
      created = retried.data;
      return finish(created, [...extraWarnings, 'This database has not had the 2026-12-01 migration run, so this '
        + 'invoice was saved without its recurrence or notes. Run it and try again.']);
    }
    return fail(500, `That invoice was not created: ${error.message}`);
  }

  created = data;
  return finish(created, extraWarnings);

  async function finish(invoice: any, warnings: string[]): Promise<ManualInvoiceResult> {
    const lineBase = Date.now();
    const { error: lineError } = await supabase.from('invoice_line_items').insert(
      totals.lines.map((line, index) => ({
        id: newId('ili'),
        invoice_id: invoice.id,
        description: line.description,
        quantity: line.quantity,
        unit_amount: line.unitAmount,
        amount: line.amount,
        created_at: lineTimestamp(lineBase, index)
      })));

    if (lineError) {
      // An invoice with no lines is one nobody can send, so take it back out
      // rather than leaving a husk in the list.
      await supabase.from('invoices').delete().eq('id', invoice.id);
      return fail(500, `That invoice was not created: ${lineError.message}`);
    }

    await recordAudit(actor, {
      action: 'Create Invoice',
      details: `${currency} ${totals.total.toLocaleString('en-US', { minimumFractionDigits: 2 })} `
        + `drafted against contract ${input.contractId}`
        + (recurrence ? `, ${describeRecurrence(recurrence, recurrenceDay)?.toLowerCase()}` : '')
        + '.',
      entityType: 'invoice',
      entityId: String(invoice.id)
    });

    return {
      ok: true,
      status: 201,
      data: { invoice, totals, dueDate, recurrence: describeRecurrence(recurrence, recurrenceDay) },
      warnings
    };
  }
}

/**
 * Changes a draft.
 *
 * Only a draft. An invoice that has gone to a client is a document they are
 * working from, and editing it under them is how two parties end up quoting
 * different figures at each other. Void it and write another.
 */
export async function updateManualInvoice(
  actor: Actor,
  input: InvoiceBuilderInput & { invoiceId: string }
): Promise<ManualInvoiceResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Only operations edits an invoice.');
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (!held.includes('finance.manage')) return fail(403, 'Your role cannot edit an invoice.');

  const supabase = getSupabaseClient();
  const { data: invoice } = await supabase
    .from('invoices').select('*').eq('id', String(input.invoiceId)).maybeSingle();

  if (!invoice) return fail(404, 'That invoice does not exist.');
  if (String(invoice.status).toLowerCase() !== 'draft') {
    return fail(409,
      `That invoice has been ${invoice.status === 'sent' ? 'sent to the client' : String(invoice.status)}. `
      + 'Void it and write another if the figures are wrong.');
  }

  const problem = invoiceProblem(input);
  if (problem) return fail(422, problem);

  const totals = invoiceTotals(input);
  const issueDate = String(input.issueDate || invoice.issue_date || invoice.created_at || new Date().toISOString()).slice(0, 10);
  const dueDate = dueDateFor(input, issueDate);
  const recurrence = input.recurrence ? String(input.recurrence) : null;
  const recurrenceDay = recurrence && input.recurrenceDay != null ? Number(input.recurrenceDay) : null;

  const patch: Record<string, any> = {
    service_line: input.serviceType || invoice.service_line,
    description: String(input.description || '').trim() || invoice.description,
    currency: input.currency || invoice.currency,
    subtotal_usd: totals.subtotal,
    tax_amount_usd: totals.tax,
    total_usd: totals.total,
    total_amount_usd: totals.total,
    amount: totals.total,
    amount_due_now: totals.total,
    due_date: dueDate,
    is_recurring: Boolean(recurrence),
    notes: input.notes ? String(input.notes).trim() : null,
    po_number: input.poNumber ? String(input.poNumber).trim() : null,
    tax_rate_pct: input.taxRatePct == null ? null : Number(input.taxRatePct),
    tax_label: input.taxLabel ? String(input.taxLabel).trim() : null,
    recurrence,
    recurrence_day: recurrenceDay,
    recurrence_next_at: recurrence ? nextIssueDate(issueDate, recurrence, recurrenceDay) : null,
    recurrence_until: input.recurrenceUntil || null,
    issue_date: issueDate
  };

  let updated = await supabase.from('invoices').update(patch).eq('id', invoice.id);
  if (updated.error && /issue_date/.test(String(updated.error.message))) {
    delete (patch as any).issue_date;
    updated = await supabase.from('invoices').update(patch).eq('id', invoice.id);
  }
  const { error } = updated;
  if (error) {
    if (missingSchema(error) || NEW_COLUMNS.some(column => String(error.message).includes(column))) {
      const { error: retryError } = await supabase.from('invoices')
        .update(withoutNewColumns(patch)).eq('id', invoice.id);
      if (retryError) return fail(500, `That invoice was not saved: ${retryError.message}`);
    } else {
      return fail(500, `That invoice was not saved: ${error.message}`);
    }
  }

  // The lines are replaced wholesale: what has to be true is a property of
  // the set, which is that they add to the total.
  await supabase.from('invoice_line_items').delete().eq('invoice_id', invoice.id);
  const lineBase = Date.now();
  const { error: lineError } = await supabase.from('invoice_line_items').insert(
    totals.lines.map((line, index) => ({
      id: newId('ili'),
      invoice_id: invoice.id,
      description: line.description,
      quantity: line.quantity,
      unit_amount: line.unitAmount,
      amount: line.amount,
      created_at: lineTimestamp(lineBase, index)
    })));

  if (lineError) return fail(500, `The lines were not saved: ${lineError.message}`);

  await recordAudit(actor, {
    action: 'Edit Invoice',
    details: `Draft ${invoice.id} changed; now ${invoice.currency || 'USD'} `
      + `${totals.total.toLocaleString('en-US', { minimumFractionDigits: 2 })}.`,
    entityType: 'invoice',
    entityId: String(invoice.id)
  });

  return { ok: true, status: 200, data: { invoiceId: invoice.id, totals, dueDate } };
}

/** The PDF of a draft, so an operator sees exactly what the client will get. */
export async function previewManualInvoice(
  actor: Actor,
  invoiceId: string
): Promise<ManualInvoiceResult<{ filename: string; pdf: Buffer }>> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Not authorised.');

  const supabase = getSupabaseClient();
  const { data: invoice } = await supabase
    .from('invoices').select('*').eq('id', String(invoiceId)).maybeSingle();

  if (!invoice) return fail(404, 'That invoice does not exist.');
  const { data: previewContract } = invoice.contract_id
    ? await supabase.from('contracts').select('client_id').eq('id', invoice.contract_id).maybeSingle()
    : { data: null };
  if (!previewContract || !(await canManageContractInvoice(actor, previewContract))) {
    return fail(403, 'You can preview invoices only for client accounts assigned to you.');
  }

  // A draft has no number yet. The preview shows what it will be rather than
  // a blank, so an operator is not surprised by the real thing.
  const pdf = await invoicePdfFor({
    ...invoice,
    invoice_number: invoice.invoice_number || 'DRAFT',
    issued_at: invoice.issued_at || invoice.issue_date || new Date().toISOString()
  });

  return {
    ok: true,
    status: 200,
    data: { filename: `${invoice.invoice_number || 'draft'}-preview.pdf`, pdf }
  };
}

// ─── Chasing ─────────────────────────────────────────────────────────────────

/**
 * Reminds a client about an invoice that is pending or overdue.
 *
 * Says which it is. "Your invoice is outstanding" sent on the due date and
 * three weeks later are different conversations, and a reminder that does
 * not know the difference reads as automated and gets ignored.
 */
export async function sendInvoiceReminder(
  actor: Actor,
  input: { invoiceId: string }
): Promise<ManualInvoiceResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Only operations chases an invoice.');
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (!held.includes('finance.manage')) return fail(403, 'Your role cannot chase an invoice.');

  const supabase = getSupabaseClient();
  const { data: invoice } = await supabase
    .from('invoices').select('*').eq('id', String(input.invoiceId)).maybeSingle();

  if (!invoice) return fail(404, 'That invoice does not exist.');

  const status = String(invoice.status || '').toLowerCase();
  if (status === 'draft') return fail(409, 'That invoice has not been sent yet.');
  if (status === 'paid') return fail(409, 'That invoice is paid.');
  if (status === 'void') return fail(409, 'That invoice has been voided.');

  const days = overdueBy({ status, dueDate: invoice.due_date });
  const total = Number(invoice.total_usd ?? invoice.amount ?? 0);
  const currency = invoice.currency || 'USD';

  const told = await notifyUsers(invoice.client_id, days ? 'invoice_overdue' : 'invoice_issued', {
    amount: `${currency} ${total.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
    reference: invoice.invoice_number || invoice.id,
    dueDate: invoice.due_date
      ? new Date(invoice.due_date).toLocaleDateString('en-GB', {
        day: 'numeric', month: 'long', year: 'numeric'
      })
      : undefined,
    daysOverdue: days ?? undefined
  });

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('invoices')
    .update({ reminded_at: now, reminder_count: Number(invoice.reminder_count || 0) + 1 })
    .eq('id', invoice.id);

  const warnings = [...told.warnings];
  if (error && !missingSchema(error)) warnings.push(`The reminder was sent but not recorded: ${error.message}`);
  if (told.delivered === 0) warnings.push('No email reached the client. Check their address.');

  await recordAudit(actor, {
    action: 'Chase Invoice',
    details: `Reminder sent for ${invoice.invoice_number || invoice.id}`
      + (days ? `, ${days} day${days === 1 ? '' : 's'} overdue.` : ', not yet overdue.'),
    entityType: 'invoice',
    entityId: String(invoice.id)
  });

  return {
    ok: true,
    status: 200,
    data: { invoiceId: invoice.id, overdueBy: days, emailed: told.delivered },
    warnings
  };
}

// ─── Recurring ───────────────────────────────────────────────────────────────

/**
 * Issues the recurring invoices that fall due, and sends them.
 *
 * Run from the nightly pass. Each one is a copy of the invoice that set the
 * schedule, with new dates, so what a client agreed to in December is what
 * they are billed in January: changing the recurring amount means writing a
 * new invoice with a new schedule, not editing one already out.
 *
 * Sends as well as issues. A recurring invoice sitting in drafts because the
 * sending was a separate step is a recurring invoice nobody gets paid for.
 */
export async function issueDueRecurringInvoices(
  actor: Actor | null,
  asOf: Date = new Date()
): Promise<ManualInvoiceResult> {
  // The nightly pass has no signed-in operator. It runs as the platform,
  // which is the honest description of what is happening: nobody pressed
  // anything. The route it runs from is secret-protected, so this is not a
  // way in — it is the identity the audit entry carries.
  const runner: Actor = actor || ({
    kind: 'admin',
    userId: 'system',
    role: 'super_admin',
    permissions: ['finance.manage'],
    email: null
  } as unknown as Actor);

  if (runner.kind !== 'admin') return fail(403, 'Not authorised.');
  // Run by hand, it issues and emails invoices for every client, so it takes
  // the same permission as writing one.
  if (actor) {
    const held = Array.isArray(actor.permissions) ? actor.permissions : [];
    if (!held.includes('finance.manage')) return fail(403, 'Your role cannot run recurring invoices.');
  }

  const supabase = getSupabaseClient();
  const today = asOf.toISOString().slice(0, 10);

  const { data: schedules, error } = await supabase
    .from('invoices')
    .select('*')
    .not('recurrence', 'is', null)
    .lte('recurrence_next_at', today)
    .order('recurrence_next_at');

  if (error) {
    if (missingSchema(error)) {
      return {
        ok: true, status: 200, data: { issued: 0, skipped: [] },
        warnings: ['Recurring invoices are not set up on this database yet. '
          + 'Run the 2026-12-01 migration.']
      };
    }
    return fail(500, error.message);
  }

  const issued: any[] = [];
  const skipped: Array<{ invoiceId: string; reason: string }> = [];
  const warnings: string[] = [];

  for (const parent of schedules || []) {
    const due = recurrenceDue({
      recurrence: parent.recurrence,
      nextAt: parent.recurrence_next_at,
      until: parent.recurrence_until,
      day: parent.recurrence_day
    }, asOf);

    if (!due.due || !due.issueOn) continue;

    // A voided schedule stops. A paid one carries on: paying December does
    // not end a monthly arrangement. A draft waits: it has not been sent, so
    // the client has not agreed to anything recurring yet. This used to issue
    // and email copies of an unsent draft, including drafts written by "Save
    // and preview" that the operator then abandoned.
    const state = recurringParentState(parent);
    if (state === 'unsent') {
      skipped.push({ invoiceId: parent.id, reason: 'the first invoice has not been sent yet' });
      continue;
    }
    if (state === 'stop') {
      await supabase.from('invoices')
        .update({ recurrence: null, recurrence_next_at: null }).eq('id', parent.id);
      skipped.push({ invoiceId: parent.id, reason: 'the schedule was voided' });
      continue;
    }

    const { data: contract } = await supabase
      .from('contracts').select('status').eq('id', parent.contract_id).maybeSingle();

    // An engagement that has ended stops billing, which is the one thing a
    // recurring invoice must get right.
    if (!contract || ['ended', 'terminated', 'closed'].includes(String(contract.status))) {
      await supabase.from('invoices')
        .update({ recurrence: null, recurrence_next_at: null }).eq('id', parent.id);
      skipped.push({ invoiceId: parent.id, reason: 'the engagement has ended' });
      continue;
    }

    const { data: lines } = await supabase
      .from('invoice_line_items').select('*').eq('invoice_id', parent.id).order('created_at');

    if (!lines || lines.length === 0) {
      skipped.push({ invoiceId: parent.id, reason: 'it has no lines to copy' });
      continue;
    }

    const childId = newId('inv');
    const now = new Date().toISOString();
    const terms = Number(parent.payment_terms_days);
    const dueDate = dueDateFor(
      { lines: [], paymentTermsDays: Number.isFinite(terms) ? terms : 30 },
      due.issueOn
    );

    const child: Record<string, any> = {
      id: childId,
      invoice_number: null,
      client_id: parent.client_id,
      contract_id: parent.contract_id,
      service_line: parent.service_line,
      description: parent.description,
      period: due.issueOn.slice(0, 7),
      currency: parent.currency,
      subtotal_usd: parent.subtotal_usd,
      tax_amount_usd: parent.tax_amount_usd,
      total_usd: parent.total_usd,
      total_amount_usd: parent.total_amount_usd,
      amount: parent.amount,
      amount_due_now: parent.amount_due_now,
      status: 'draft',
      due_date: dueDate,
      // Carried so a copy that goes out late still gets the usual time to pay.
      payment_terms_days: Number.isFinite(terms) ? terms : 30,
      is_recurring: true,
      created_at: now,
      created_by: parent.created_by,
      notes: parent.notes,
      po_number: parent.po_number,
      tax_rate_pct: parent.tax_rate_pct,
      tax_label: parent.tax_label,
      origin: 'recurring',
      recurrence_parent_id: parent.id,
      reminder_count: 0
    };

    // Claim this issue before writing anything.
    //
    // The schedule moves to its next date only if it is still on the date
    // this run read. Postgres applies that as one atomic row update, so when
    // two passes overlap (a retried cron, two servers) exactly one of them
    // gets the row back and the other skips. Nothing guarded this before, so
    // overlapping runs each issued and emailed the same month.
    const claimed = await supabase.from('invoices')
      .update({ recurrence_next_at: due.following })
      .eq('id', parent.id)
      .eq('recurrence_next_at', parent.recurrence_next_at)
      .select('id');
    if (claimed.error) {
      skipped.push({ invoiceId: parent.id, reason: `could not claim this issue: ${claimed.error.message}` });
      continue;
    }
    if (!claimed.data || claimed.data.length === 0) {
      skipped.push({ invoiceId: parent.id, reason: 'another run issued it' });
      continue;
    }

    // Put the schedule back if this run cannot finish, so the next run tries
    // again instead of the month being lost. Conditional, so it never undoes
    // a later run's claim.
    const release = async () => {
      const back = supabase.from('invoices')
        .update({ recurrence_next_at: parent.recurrence_next_at })
        .eq('id', parent.id);
      await (due.following == null
        ? back.is('recurrence_next_at', null)
        : back.eq('recurrence_next_at', due.following));
    };

    const { error: insertError } = await supabase.from('invoices').insert(child);
    if (insertError) {
      await release();
      skipped.push({ invoiceId: parent.id, reason: insertError.message });
      continue;
    }

    const lineBase = Date.now();
    const { error: linesError } = await supabase.from('invoice_line_items').insert(
      lines.map((line: any, index: number) => ({
        id: newId('ili'),
        invoice_id: childId,
        description: line.description,
        quantity: line.quantity,
        unit_amount: line.unit_amount,
        amount: line.amount,
        created_at: lineTimestamp(lineBase, index)
      })));

    // An invoice with a total and no lines would be emailed as a blank
    // breakdown. It is removed and the issue retried on the next run.
    if (linesError) {
      await supabase.from('invoices').delete().eq('id', childId);
      await release();
      skipped.push({ invoiceId: parent.id, reason: `its lines could not be copied: ${linesError.message}` });
      continue;
    }

    // A send that fails leaves the new invoice in drafts for finance to send
    // by hand. The schedule has already moved on, so the next run does not
    // issue the same period a second time.
    const sent = await sendInvoice(runner, { invoiceId: childId });
    if (!sent.ok) {
      warnings.push(`${parent.invoice_number || parent.id}: the next invoice was created but not sent (${sent.error}).`);
    }

    issued.push({ id: childId, parentId: parent.id, sent: sent.ok, dueDate });
  }

  if (issued.length > 0) {
    await notifyFinance('invoice_issued', {
      reason: `${issued.length} recurring invoice${issued.length === 1 ? '' : 's'} issued today.`
    } as any).catch(() => undefined);
  }

  return { ok: true, status: 200, data: { issued: issued.length, invoices: issued, skipped }, warnings };
}

/**
 * Invoices that want chasing: sent, unpaid, and past or near their date.
 *
 * Read by the finance screen so an operator opens it to a list of what needs
 * doing rather than to every invoice ever raised.
 */
export async function invoicesNeedingAttention(
  actor: Actor,
  asOf: Date = new Date()
): Promise<ManualInvoiceResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Not authorised.');
  // Every pending and overdue amount across all clients.
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (!canManageInvoices(actor) && !held.includes('view:finance')) {
    return fail(403, 'Your role cannot see the finance queue.');
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('invoices')
    .select('*')
    .in('status', ['sent', 'overdue', 'partially_paid'])
    .order('due_date');

  if (error) return fail(500, error.message);

  const rows = (data || []).map((invoice: any) => {
    const days = overdueBy({ status: invoice.status, dueDate: invoice.due_date }, asOf);
    return {
      id: invoice.id,
      number: invoice.invoice_number,
      clientId: invoice.client_id,
      contractId: invoice.contract_id,
      total: Number(invoice.total_usd ?? invoice.amount ?? 0),
      currency: invoice.currency || 'USD',
      dueDate: invoice.due_date,
      status: invoice.status,
      overdueBy: days,
      remindedAt: invoice.reminded_at || null,
      reminderCount: Number(invoice.reminder_count || 0),
      recurrence: describeRecurrence(invoice.recurrence, invoice.recurrence_day)
    };
  });

  return {
    ok: true,
    status: 200,
    data: {
      overdue: rows.filter((row: any) => row.overdueBy),
      pending: rows.filter((row: any) => !row.overdueBy)
    }
  };
}
