import type { NextApiRequest, NextApiResponse } from 'next';
import {
  getRequestUser,
  invoiceContext,
  createManualInvoice,
  updateManualInvoice,
  previewManualInvoice,
  sendInvoiceReminder,
  invoicesNeedingAttention,
  issueDueRecurringInvoices,
  sendInvoice,
  markInvoicePaid,
  voidInvoice
} from '@kongila/database';

/**
 * Invoices an operator writes.
 *
 * GET  ?contractId=…               who it is for, and what has been billed before
 * GET  ?view=attention             what is pending and what is overdue
 * GET  ?view=preview&invoiceId=…   the PDF of a draft, as the client will see it
 *
 * POST { action: 'create', contractId, lines, ... }
 * POST { action: 'update', invoiceId, lines, ... }
 * POST { action: 'send', invoiceId }
 * POST { action: 'remind', invoiceId }
 * POST { action: 'paid', invoiceId, reference? }
 * POST { action: 'void', invoiceId, reason }
 * POST { action: 'runRecurring' }
 *
 * Nothing here is derived from a contract's fee rules. The operator decides
 * what is billed; the only thing filled in for them is who it is addressed to.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  if (req.method === 'GET') {
    const view = String(req.query.view || '');

    if (view === 'preview') {
      const preview = await previewManualInvoice(actor, String(req.query.invoiceId || ''));
      if (!preview.ok) return res.status(preview.status).json({ error: preview.error });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${preview.data!.filename}"`);
      return res.status(200).send(preview.data!.pdf);
    }

    const result = view === 'attention'
      ? await invoicesNeedingAttention(actor)
      : await invoiceContext(actor, String(req.query.contractId || ''));

    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({ ...result.data, warnings: result.warnings || [] });
  }

  if (req.method === 'POST') {
    const body = (req.body || {}) as Record<string, any>;
    const invoiceId = String(body.invoiceId || '');

    const result =
      body.action === 'create' ? await createManualInvoice(actor, body as any)
      : body.action === 'update' ? await updateManualInvoice(actor, { ...body, invoiceId } as any)
      : body.action === 'send' ? await sendInvoice(actor, { invoiceId })
      : body.action === 'remind' ? await sendInvoiceReminder(actor, { invoiceId })
      : body.action === 'paid' ? await markInvoicePaid(actor, {
        invoiceId, reference: body.reference ? String(body.reference) : undefined
      })
      : body.action === 'void' ? await voidInvoice(actor, {
        invoiceId, reason: String(body.reason || '')
      })
      : body.action === 'runRecurring' ? await issueDueRecurringInvoices(actor)
      : null;

    if (!result) {
      return res.status(400).json({ error: `"${body.action}" is not something you can do here.` });
    }
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(result.status || 200).json({ ...result.data, warnings: result.warnings || [] });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method not allowed' });
}
