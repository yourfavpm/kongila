/**
 * Issuing, sending and ageing invoices.
 *
 * What was missing: an invoice number anyone could quote, a due date drawn
 * from the contract rather than a constant, any mechanism that moved a
 * sent invoice to overdue, a PDF, and any way to send one. The client
 * portal's "receipt" was a template string printed from the browser.
 *
 * The decisions live in `@kongila/workflows/invoicing` and the PDF in
 * `@kongila/notifications/invoicePdf`, both of which import nothing and
 * are tested on their own. This is the part that reads and writes rows.
 */

import { getSupabaseClient } from './index';
import type { RequestActor as Actor } from './scope';
import { recordAudit, SYSTEM_ACTOR } from './audit';
import { notifyUsers } from './notify';
import {
  nextInvoiceNumber,
  dueDateFrom,
  describeTerms,
  overdueTransitions,
  disputedAndAgeing,
  overdueMessage,
  DEFAULT_PAYMENT_TERMS_DAYS,
  serviceLineOf,
  dueDateOnSend,
  describeRecurrence
} from '@kongila/workflows';
import { buildInvoicePdf, sendEmail, emailIsConfigured } from '@kongila/notifications';
import { canManageContractInvoice } from './invoiceAccess';
import { clientCompanyOwns } from './clientAccess';
import { invoiceVisibleToClient } from './scope';

export interface DeliveryResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
  warnings?: string[];
}

function fail(status: number, error: string): DeliveryResult {
  return { ok: false, status, error };
}

function monthOf(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Puts a number on an invoice before anything is emailed.
 *
 * The number used to be worked out, printed on the PDF, emailed, and only
 * then saved. Two invoices sent at the same moment read the same "highest
 * so far" and both went out as the same number, and by the time anything
 * could notice, both clients had them. The number is now written first, only
 * onto an invoice that has none, and the unique index on invoice_number
 * (2026-12-02 migration) turns a collision into a retry with the next one.
 *
 * Already-numbered invoices keep their number, so a resend after a failed
 * email reuses it rather than burning another.
 */
async function reserveInvoiceNumber(invoice: any, issuedAt: Date): Promise<string | { error: string }> {
  if (invoice.invoice_number) return String(invoice.invoice_number);

  const supabase = getSupabaseClient();
  const period = monthOf(issuedAt);
  const taken = new Set<string>();

  for (let attempt = 0; attempt < 6; attempt++) {
    const { data: issued } = await supabase
      .from('invoices')
      .select('invoice_number')
      .like('invoice_number', `KNG-INV-${period.replace('-', '')}-%`);
    const known = [...(issued || []).map((r: any) => r.invoice_number).filter(Boolean), ...taken];
    const candidate = nextInvoiceNumber(period, known);

    const { data: claimed, error } = await supabase
      .from('invoices')
      .update({ invoice_number: candidate })
      .eq('id', invoice.id)
      .is('invoice_number', null)
      .select('invoice_number');

    if (!error && claimed && claimed.length > 0) return candidate;

    if (!error) {
      // Someone else numbered this same invoice meanwhile: use theirs.
      const { data: current } = await supabase
        .from('invoices').select('invoice_number').eq('id', invoice.id).maybeSingle();
      if (current?.invoice_number) return String(current.invoice_number);
      return { error: 'The invoice could not be numbered.' };
    }

    // 23505: another invoice took this number first. Try the next.
    if (String((error as any).code) === '23505') {
      taken.add(candidate);
      continue;
    }
    return { error: `The invoice could not be numbered: ${error.message}` };
  }
  return { error: 'The invoice could not be numbered after several attempts. Try again.' };
}

/**
 * Assigns the next number in the month and fixes the due date.
 *
 * Called when a draft becomes a real invoice. Numbers are not handed out
 * at draft time, so a draft that is deleted does not leave a gap in the
 * sequence that somebody has to explain.
 */
async function assignNumberAndDueDate(invoice: any, issuedAt: Date) {
  const supabase = getSupabaseClient();
  const period = monthOf(issuedAt);

  const { data: issued } = await supabase
    .from('invoices')
    .select('invoice_number')
    .like('invoice_number', `KNG-INV-${period.replace('-', '')}-%`);

  const number = invoice.invoice_number
    || nextInvoiceNumber(period, (issued || []).map((r: any) => r.invoice_number).filter(Boolean));

  // Terms come from the contract. The old flow added fourteen days to
  // today whatever the agreement said.
  let terms = invoice.payment_terms_days;
  if (terms == null && invoice.contract_id) {
    const { data: contract } = await supabase
      .from('contracts')
      .select('payment_terms_days')
      .eq('id', invoice.contract_id)
      .maybeSingle();
    terms = contract?.payment_terms_days ?? null;
  }

  return {
    number,
    paymentTermsDays: terms ?? DEFAULT_PAYMENT_TERMS_DAYS,
    dueDate: dueDateFrom(issuedAt, terms)
  };
}

/** "2026-01" as "January 2026", for a human reading a bill. */
function monthLabel(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
  if (!match) return String(period || '');
  const months = ['January', 'February', 'March', 'April', 'May', 'June',
                  'July', 'August', 'September', 'October', 'November', 'December'];
  const index = Number(match[2]) - 1;
  return months[index] ? `${months[index]} ${match[1]}` : period;
}

/**
 * What the invoice is for, when nothing was stored.
 *
 * Invoices written before the description column existed have none, and an
 * invoice whose only explanation is a service-line slug is one the client
 * has to ring somebody about.
 */
function describeInvoice(invoice: any): string | null {
  const line = String(invoice?.service_line || '').replace(/_/g, ' ').trim();
  if (!line) return null;
  if (invoice?.period) return `${line} services for ${monthLabel(invoice.period)}`;
  return `${line} fee`;
}

/**
 * The branded PDF for an invoice row.
 *
 * Exported so the invoice builder can show an operator exactly what the
 * client will receive before it is sent, rather than a screen approximation
 * of it that is a little different.
 */
export async function invoicePdfFor(invoice: any): Promise<Buffer> {
  const supabase = getSupabaseClient();

  const { data: lines } = await supabase
    .from('invoice_line_items').select('*').eq('invoice_id', invoice.id)
    // In the order they were written. Without this the PDF could list an
    // invoice's lines in a different order from the screen that built it.
    .order('created_at');

  // The company name is on organizations. client_profiles has no
  // company_name column, so asking it for one returned nothing and every
  // invoice would have been addressed to "Client".
  const { data: profile } = await supabase
    .from('client_profiles').select('organization_id').eq('user_id', invoice.client_id).maybeSingle();

  const { data: org } = profile?.organization_id
    ? await supabase
        .from('organizations')
        .select('name, country, contact_email')
        .eq('id', profile.organization_id)
        .maybeSingle()
    : { data: null };

  // The parts of a split payment, so the invoice can say what is due now and
  // what follows. A missing table is not an error: it means this database
  // has not had the billing terms migration run yet, and the invoice falls
  // back to one amount on one date, which is what it did before.
  const { data: instalmentRows } = await supabase
    .from('invoice_instalments')
    .select('sequence, label, percent, amount, due_date')
    .eq('invoice_id', invoice.id)
    .order('sequence');

  const instalments = (instalmentRows || []).map((row: any) => ({
    label: row.label || `Instalment ${row.sequence}`,
    dueDate: String(row.due_date || '').slice(0, 10),
    amount: Number(row.amount || 0),
    percent: row.percent == null ? undefined : Number(row.percent)
  }));

  // Who is issuing it. Blank rather than invented: an invoice carrying a
  // made-up registration number is worse than one carrying none.
  const issuerKeys = ['contracting_entity_name', 'contracting_entity_address',
                      'contracting_entity_email', 'contracting_entity_registration'];
  const { data: issuerRows } = await supabase
    .from('platform_settings')
    .select('key, value')
    .in('key', issuerKeys);

  const issuer: Record<string, string | null> = {};
  for (const row of issuerRows || []) {
    const text = row?.value == null ? null : String(row.value).replace(/^"|"$/g, '');
    issuer[row.key] = text && text.trim() ? text.trim() : null;
  }

  // Set in platform_settings. Absent means absent: the PDF says payment
  // details will follow rather than printing a plausible account number.
  const { data: payToSetting } = await supabase
    .from('platform_settings')
    .select('value')
    .eq('key', 'contracting_entity_bank')
    .maybeSingle();

  // What the builder recorded, printed. Notes, the PO number, the tax label
  // and the recurrence were saved and never reached the page.
  //
  // The discount is not a column: the builder takes it off the subtotal
  // before tax, so it is whatever subtotal plus tax exceeds the total by.
  // Reading it that way also covers every invoice already written.
  const subtotal = Number(invoice.subtotal_usd ?? invoice.amount ?? 0);
  const tax = Number(invoice.tax_amount_usd || 0);
  const total = Number(invoice.total_usd ?? invoice.amount ?? 0);
  const discount = Math.max(0, Math.round((subtotal + tax - total) * 100) / 100);

  const rate = invoice.tax_rate_pct == null ? null : Number(invoice.tax_rate_pct);
  const label = invoice.tax_label ? String(invoice.tax_label).trim() : '';
  const taxLabel = label
    ? (rate != null && Number.isFinite(rate) && !label.includes('%') ? `${label} ${rate}%` : label)
    : (rate != null && Number.isFinite(rate) && rate > 0 ? `Tax ${rate}%` : null);

  return buildInvoicePdf({
    notes: invoice.notes ? String(invoice.notes) : null,
    poNumber: invoice.po_number ? String(invoice.po_number) : null,
    discount,
    taxLabel,
    recurrenceLabel: describeRecurrence(invoice.recurrence, invoice.recurrence_day),
    invoiceNumber: invoice.invoice_number || invoice.id,
    issuedAt: invoice.issued_at || invoice.created_at,
    dueDate: invoice.due_date,
    paymentTerms: describeTerms(invoice.payment_terms_days),
    currency: invoice.currency || 'USD',
    clientName: org?.name || 'Client',
    clientAddress: org?.country || null,
    serviceDescription: invoice.description || describeInvoice(invoice),
    periodLabel: invoice.period ? monthLabel(invoice.period) : null,
    reference: invoice.contract_id || null,
    instalments,
    issuerName: issuer.contracting_entity_name,
    issuerAddress: issuer.contracting_entity_address,
    issuerEmail: issuer.contracting_entity_email,
    issuerRegistration: issuer.contracting_entity_registration,
    lines: (lines || []).map((line: any) => ({
      description: line.description,
      quantity: Number(line.quantity || 1),
      unitAmount: Number(line.unit_amount || 0),
      amount: Number(line.amount || 0)
    })),
    subtotal,
    tax,
    total,
    status: invoice.status,
    payTo: payToSetting?.value ? String(payToSetting.value).replace(/^"|"$/g, '') : null
  });
}

/** The PDF, for a download in either portal. */
export async function getInvoicePdf(
  actor: Actor,
  invoiceId: string
): Promise<DeliveryResult<{ filename: string; pdf: Buffer }>> {
  if (!actor) return fail(401, 'Not authenticated.');

  const supabase = getSupabaseClient();
  const { data: invoice } = await supabase
    .from('invoices').select('*').eq('id', invoiceId).maybeSingle();

  if (!invoice) return fail(404, 'That invoice does not exist.');
  if (actor.kind === 'talent') return fail(403, 'Invoices are between Kongila and the client.');
  if (actor.kind === 'client' && !(await clientCompanyOwns(actor, invoice.client_id))) {
    return fail(403, 'That invoice is not yours.');
  }
  // The same rule as the lists: no drafts, and no void that was never sent.
  if (actor.kind !== 'admin' && !invoiceVisibleToClient(invoice)) {
    return fail(404, 'That invoice has not been issued yet.');
  }

  const pdf = await invoicePdfFor(invoice);
  return {
    ok: true,
    status: 200,
    data: { filename: `${invoice.invoice_number || invoice.id}.pdf`, pdf }
  };
}

/**
 * Issues a draft: numbers it, dates it, emails it with the PDF attached.
 *
 * Refuses rather than half-sending. An invoice recorded as sent that never
 * reached anybody is worse than one still sitting in drafts, because
 * nobody goes looking for it.
 */
export async function sendInvoice(
  actor: Actor,
  input: { invoiceId: string }
): Promise<DeliveryResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Only operators can send an invoice.');

  const supabase = getSupabaseClient();
  const { data: invoice } = await supabase
    .from('invoices').select('*').eq('id', input.invoiceId).maybeSingle();

  if (!invoice) return fail(404, 'That invoice does not exist.');
  const { data: contract } = invoice.contract_id
    ? await supabase.from('contracts').select('client_id').eq('id', invoice.contract_id).maybeSingle()
    : { data: null };
  if (!contract || !(await canManageContractInvoice(actor, contract))) {
    return fail(403, 'You can send invoices only for client accounts assigned to you.');
  }
  if (['paid', 'void'].includes(String(invoice.status).toLowerCase())) {
    return fail(409, `That invoice is ${invoice.status} and cannot be sent.`);
  }

  const { data: lines } = await supabase
    .from('invoice_line_items').select('id').eq('invoice_id', invoice.id).limit(1);
  if (!lines || lines.length === 0) {
    return fail(409, 'That invoice has no line items, so there is nothing to bill for.');
  }

  if (!emailIsConfigured()) {
    return fail(503,
      'Email is not configured, so the invoice cannot be sent. '
      + 'Set RESEND_API_KEY and RESEND_FROM first.');
  }

  const { data: client } = await supabase
    .from('users').select('email, name').eq('id', invoice.client_id).maybeSingle();

  if (!client?.email) {
    return fail(409, 'That client has no email address on file.');
  }

  // The date on the invoice: the one the operator chose in the builder, if
  // there is one. Recurring copies are dated the day they go out, so a copy
  // caught up after a missed run is not dated in the past.
  const chosenIssueDate = String(invoice.origin || '').toLowerCase() === 'manual'
    && /^\d{4}-\d{2}-\d{2}/.test(String(invoice.issue_date || ''))
    ? new Date(`${String(invoice.issue_date).slice(0, 10)}T00:00:00Z`)
    : null;
  const issuedAt = invoice.issued_at ? new Date(invoice.issued_at) : (chosenIssueDate || new Date());

  const reserved = await reserveInvoiceNumber(invoice, issuedAt);
  if (typeof reserved !== 'string') return fail(409, reserved.error);
  invoice.invoice_number = reserved;

  // An invoice written in the builder goes out with the due date the
  // operator chose and the preview showed. Only invoices from the billing
  // engine take theirs from the contract's terms.
  // Measured from today, not the issue date: what matters is whether the
  // client still has time to pay when it lands.
  const kept = dueDateOnSend(invoice, new Date().toISOString());
  if (kept && !kept.ok) return fail(409, kept.error);

  const assigned = await assignNumberAndDueDate(invoice, issuedAt);
  const number = assigned.number;
  const paymentTermsDays = kept ? kept.paymentTermsDays : assigned.paymentTermsDays;
  const dueDate = kept ? kept.dueDate : assigned.dueDate;

  const prepared = {
    ...invoice,
    invoice_number: number,
    payment_terms_days: paymentTermsDays,
    due_date: dueDate,
    issued_at: issuedAt.toISOString(),
    status: 'sent'
  };

  const pdf = await invoicePdfFor(prepared);
  const total = Number(invoice.total_usd ?? invoice.amount ?? 0);
  const currency = invoice.currency || 'USD';

  const sent = await sendEmail({
    to: client.email,
    subject: `Invoice ${number} from Kongila`,
    body: [
      `Hello${client.name ? ` ${client.name}` : ''},`,
      '',
      `Invoice ${number} for ${currency} ${total.toLocaleString('en-US', { minimumFractionDigits: 2 })} `
        + `is attached. It is due by ${new Date(dueDate).toUTCString().slice(0, 16)} `
        + `(${describeTerms(paymentTermsDays).toLowerCase()}).`,
      '',
      'You can see the full breakdown, and raise a query against any line, in your Kongila portal.',
      '',
      'Kongila'
    ].join('\n'),
    attachments: [{
      filename: `${number}.pdf`,
      content: pdf.toString('base64'),
      contentType: 'application/pdf'
    }]
  });

  if (!sent.success) {
    // Nothing is written. The invoice stays a draft rather than being
    // recorded as sent to somebody who never received it.
    return fail(502, `The invoice was not sent: ${sent.error || 'the email provider refused it.'}`);
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('invoices')
    .update({
      invoice_number: number,
      payment_terms_days: paymentTermsDays,
      due_date: dueDate,
      issued_at: prepared.issued_at,
      sent_at: now,
      status: 'sent',
      pdf_generated_at: now
    })
    .eq('id', invoice.id);

  const warnings: string[] = [];
  if (error) {
    // The client has the invoice. Saying so matters more than failing.
    warnings.push(
      `The invoice was emailed but the record was not updated: ${error.message}. `
      + 'It may send twice if you retry.'
    );
  }

  // A placement starts once its fee has been invoiced. raisePlacementInvoice
  // used to record that when it drafted the fee; invoices are now written by
  // hand, so nothing did, and a signed placement could never be started.
  // Sending an invoice on a placement contract is what records it now.
  if (invoice.contract_id) {
    const { data: placement } = await supabase
      .from('contracts')
      .select('id, service_type, placement_fee_invoiced_at')
      .eq('id', invoice.contract_id)
      .maybeSingle();
    if (placement && serviceLineOf(placement.service_type) === 'placement'
      && !placement.placement_fee_invoiced_at) {
      const { error: stampError } = await supabase
        .from('contracts')
        .update({ placement_fee_invoiced_at: now })
        .eq('id', placement.id)
        .is('placement_fee_invoiced_at', null);
      if (stampError) {
        warnings.push(`The invoice was sent, but the placement was not marked as invoiced: ${stampError.message}. `
          + 'Starting the placement will be refused until it is.');
      }
    }
  }

  await recordAudit(actor, {
    action: 'Send Invoice',
    details: `${number} emailed to ${client.email}, ${currency} ${total}, due ${dueDate.slice(0, 10)}.`,
    entityType: 'invoice',
    entityId: invoice.id
  });

  return {
    ok: true,
    status: 200,
    data: { id: invoice.id, invoiceNumber: number, dueDate, sentTo: client.email },
    warnings
  };
}

/**
 * Moves invoices past their due date to overdue, and tells the client.
 *
 * Run nightly. Nothing used to do this, so the overdue filter in the admin
 * panel and the overdue banner in the client portal both had nothing to
 * show whatever the due date said.
 */
export async function ageInvoices(now: Date = new Date()): Promise<DeliveryResult> {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from('invoices')
    .select('id, invoice_number, status, due_date, is_disputed, client_id, total_usd, amount')
    .in('status', ['sent', 'overdue']);

  if (error) return fail(500, error.message);

  const invoices = (data || []).map((row: any) => ({
    id: row.id,
    invoiceNumber: row.invoice_number,
    status: row.status,
    dueDate: row.due_date,
    isDisputed: row.is_disputed,
    clientId: row.client_id,
    totalUsd: Number(row.total_usd ?? row.amount ?? 0)
  }));

  const transitions = overdueTransitions(invoices, now);
  const held = disputedAndAgeing(invoices, now);
  const warnings: string[] = [];
  const stamp = now.toISOString();

  for (const change of transitions) {
    const { error: updateError } = await supabase
      .from('invoices')
      .update({ status: 'overdue', overdue_at: stamp, last_reminder_at: stamp })
      .eq('id', change.id)
      // Only if it is still 'sent'. Someone may have paid it in the
      // seconds since the list was read.
      .eq('status', 'sent');

    if (updateError) {
      warnings.push(`${change.invoiceNumber || change.id}: ${updateError.message}`);
      continue;
    }

    if (change.clientId) {
      const notified = await notifyUsers(change.clientId, 'request_received', {
        roleTitle: `Invoice ${change.invoiceNumber || ''} is overdue`,
        reason: overdueMessage(
          invoices.find((i: any) => i.id === change.id) as any, now
        )
      });
      warnings.push(...notified.warnings);
    }
  }

  // A nightly job: no signed-in actor, so attributed to the platform.
  await recordAudit(SYSTEM_ACTOR, {
    action: 'Age Invoices',
    details: `Aged invoices overnight. ${held.length} dispute(s) still open.`,
    entityType: 'invoice'
  });

  return {
    ok: true,
    status: 200,
    data: {
      markedOverdue: transitions.length,
      // Surfaced because a dispute nobody resolves looks exactly like an
      // invoice being paid, and the money is just as missing.
      disputedAndAgeing: held.map((i: any) => ({
        id: i.id, invoiceNumber: i.invoiceNumber, totalUsd: i.totalUsd
      }))
    },
    warnings
  };
}
