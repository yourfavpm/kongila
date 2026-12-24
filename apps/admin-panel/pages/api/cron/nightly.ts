import type { NextApiRequest, NextApiResponse } from 'next';
import {
  ageInvoices,
  checkDocumentExpiry,
  activateDueContracts,
  advanceEngagementLifecycle,
  alertUpcomingInvoices,
  issueDueRecurringInvoices,
  expireLapsedOffers,
  secretsMatch,
  bearerFrom
} from '@kongila/database';

/**
 * The nightly pass.
 *
 * Two jobs that had no home:
 *
 *   - Moving invoices past their due date to overdue. Nothing did this, so
 *     the overdue filter in the admin panel and the overdue banner in the
 *     client portal both had nothing to show whatever the due date said.
 *   - Flagging certifications that have lapsed or are about to. Expiry was
 *     a coloured badge computed in the talent dashboard and nothing else.
 *
 * Set it up as either:
 *
 *   a Supabase scheduled function (Database, Cron):
 *     select cron.schedule('kongila-nightly', '15 2 * * *',
 *       $$ select net.http_post(
 *            url := 'https://<admin-host>/api/cron/nightly',
 *            headers := '{"x-cron-secret":"<CRON_SECRET>"}'::jsonb
 *          ) $$);
 *
 *   or a crontab line on the VPS:
 *     15 2 * * * curl -s -H "x-cron-secret: $CRON_SECRET" https://<admin-host>/api/cron/nightly
 *
 * Both jobs are safe to run twice. Ageing only touches invoices still at
 * 'sent', and expiry only notifies on a state change.
 *
 * Without CRON_SECRET the route refuses every request, rather than leaving
 * an endpoint anyone can use to send mail from your domain.
 */

// Compared in constant time: `===` returns sooner the earlier a guess goes
// wrong, which leaks the secret a character at a time.
function authorised(req: NextApiRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return secretsMatch(req.headers['x-cron-secret'], secret)
    || secretsMatch(bearerFrom(req.headers.authorization), secret);
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!process.env.CRON_SECRET) {
    console.error('[cron/nightly] CRON_SECRET is not set, refusing');
    return res.status(503).json({ error: 'This job is not configured.' });
  }
  if (!authorised(req)) {
    return res.status(401).json({ error: 'Not authorised' });
  }

  const now = new Date();
  const warnings: string[] = [];

  // Run both even if the first one fails. One job falling over should not
  // silently stop the other for the night.
  let invoices: any = null;
  try {
    const result = await ageInvoices(now);
    invoices = result.ok ? result.data : { error: result.error };
    warnings.push(...(result.warnings || []));
  } catch (error: any) {
    invoices = { error: error?.message || 'The invoice pass threw.' };
  }

  let documents: any = null;
  try {
    const result = await checkDocumentExpiry(now);
    documents = result.ok ? result.data : { error: result.error };
    warnings.push(...(result.warnings || []));
  } catch (error: any) {
    documents = { error: error?.message || 'The expiry pass threw.' };
  }

  // Signed contracts whose start date has arrived and that nobody has
  // started. This used to flip them to 'active' itself, which skipped the
  // activation step that creates the assignment, so payroll never ran and
  // the contract could not be activated afterwards. It now tells operations.
  let contracts: any = null;
  try {
    const result = await activateDueContracts();
    contracts = { awaitingActivation: result.awaitingActivation };
    warnings.push(...(result.warnings || []));
  } catch (error: any) {
    contracts = { error: error?.message || 'The contract activation pass threw.' };
  }

  // Engagements that were activated ahead of their start date, and have now
  // reached it.
  //
  // Activating early is the normal case: the assignment is created as
  // `pending_start` and the contract deliberately stays `fully_signed` until
  // the work begins. `advance_engagement_lifecycle` promotes both on the
  // morning it does — and until now nothing called it, so they never moved.
  // The engagement showed under active work, because those views count
  // `pending_start` as live, while the contract module, the client portal
  // and the Activate button all went on reading `fully_signed`.
  let engagements: any = null;
  try {
    const result = await advanceEngagementLifecycle();
    engagements = { started: result.started, converted: result.converted };
    warnings.push(...(result.warnings || []));
  } catch (error: any) {
    engagements = { error: error?.message || 'The engagement lifecycle pass threw.' };
  }

  // What is about to fall due, so somebody raises it. A recurring
  // engagement quietly stops being invoiced the moment nobody remembers to
  // run the month, and the first sign is a revenue figure that looks low.
  let upcoming: any = null;
  try {
    const result = await alertUpcomingInvoices(now);
    upcoming = { upcoming: result.upcoming };
    warnings.push(...(result.warnings || []));
  } catch (error: any) {
    upcoming = { error: error?.message || 'The upcoming invoice pass threw.' };
  }

  // Recurring invoices that fall due today, raised and sent. Without this a
  // monthly arrangement is a flag on a row that nothing ever acts on, and
  // the first sign is a client who has not been billed since October.
  let recurring: any = null;
  try {
    const result = await issueDueRecurringInvoices(null, now);
    recurring = result.ok ? result.data : { error: result.error };
    warnings.push(...(result.warnings || []));
  } catch (error: any) {
    recurring = { error: error?.message || 'The recurring invoice pass threw.' };
  }

  // Offers the candidate never answered. talent_response_deadline has been
  // set since dispatch existed and nothing ever read it, so a lapsed offer
  // stayed at 'sent_to_talent' for ever: the role's headcount stayed
  // occupied, the client's screen said the candidate was still deciding
  // months later, and the queue filled with rows nobody could action.
  let offers: any = null;
  try {
    const result = await expireLapsedOffers(now);
    offers = result.ok ? result.data : { error: result.error };
    warnings.push(...(result.warnings || []));
  } catch (error: any) {
    offers = { error: error?.message || 'The offer expiry pass threw.' };
  }

  return res.status(200).json({
    ranAt: now.toISOString(), invoices, documents, contracts, engagements, upcoming, recurring, offers, warnings
  });
}
