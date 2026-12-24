import type { NextApiRequest, NextApiResponse } from 'next';
import { getSupabaseClient,
  getSetting,
  secretsMatch,
  bearerFrom,
  notifyUsers
} from '@kongila/database';
import { interviewInstant, formatInstantInZone } from '@kongila/utils';
import {
  isLiveInterview, reminderMinutes, isReminderDue, reminderLabel
} from '@kongila/workflows';
import { emailIsConfigured } from '@kongila/notifications';

/**
 * Interview reminders.
 *
 * There were none. An interview was booked and then nothing happened until
 * the moment it started, or did not.
 *
 * This is a cron endpoint, not a background worker: Next.js API routes do not
 * stay running, so something external has to call it.
 *
 * Run it every five minutes. The reminders are configured in minutes and the
 * shortest are fifteen minutes before the call and one as it begins, neither
 * of which a job that wakes every fifteen minutes can place accurately. The
 * catch-up window below is ten minutes, so a single missed run is still
 * caught and each reminder is stamped so it cannot go twice.
 *
 * Set it up as either:
 *
 *   Supabase scheduled function (Database → Cron):
 *     select cron.schedule('kongila-interview-reminders', '*\/5 * * * *',
 *       $$ select net.http_post(
 *            url := 'https://<admin-host>/api/cron/interview-reminders',
 *            headers := '{"x-cron-secret":"<CRON_SECRET>"}'::jsonb
 *          ) $$);
 *
 *   or a Vercel cron entry in vercel.json pointing at this path.
 *
 * Needs in .env.local:
 *   CRON_SECRET=<a long random string>
 *   RESEND_API_KEY, RESEND_FROM
 *
 * Without CRON_SECRET the route refuses every request, rather than leaving an
 * unauthenticated endpoint that anyone can use to send mail from your domain.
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
    console.error('[cron/interview-reminders] CRON_SECRET is not set; refusing.');
    return res.status(503).json({ error: 'Reminders are not configured.' });
  }
  if (!authorised(req)) {
    return res.status(401).json({ error: 'Not authorised' });
  }
  if (!emailIsConfigured()) {
    return res.status(503).json({
      error: 'Email is not configured, so no reminder was sent. Set RESEND_API_KEY and RESEND_FROM.'
    });
  }

  const supabase = getSupabaseClient();
  const now = Date.now();
  const summary = { checked: 0, sent: 0, skipped: 0, failed: 0, errors: [] as string[] };

  try {
    // Minutes, not hours. Hours could not express a reminder a quarter of an
    // hour before the call, nor one as it begins, because the old setting
    // required a whole number of hours of at least one.
    const configured = await getSetting<unknown>('reminder_minutes_before', null);
    const legacy = configured === null
      ? await getSetting<unknown>('reminder_hours_before', null)
      : null;

    // An installation that never had the new setting keeps the times it had.
    const leads = reminderMinutes(configured, legacy);
    if (leads.length === 0) return res.status(200).json({ ...summary, skipped: 0, remindersDisabled: true });

    // One read covering the widest window, rather than a query per reminder.
    const horizon = new Date(now + (Math.max(...leads) + 120) * 60 * 1000).toISOString();
    const floor = new Date(now - 60 * 60 * 1000).toISOString();

    const { data: interviews, error } = await supabase
      .from('interviews')
      .select('*')
      .gte('scheduled_time', floor)
      .lte('scheduled_time', horizon);

    if (error) throw new Error(error.message);

    // Recipients are resolved by the notification layer, not here. This
    // route used to read the users table directly and mail whatever it
    // found, which meant the client got every reminder and the candidate got
    // none: interviews.talent_id is a talent_profiles id, not a users id, so
    // the lookup came back empty for them every single time. notifyUsers
    // follows a profile id through to the account behind it, which is why
    // the confirmation emails arrived and the reminders did not.

    for (const interview of interviews || []) {
      summary.checked++;
      if (!isLiveInterview({ status: interview.status })) { summary.skipped++; continue; }

      const startsAt = interviewInstant(interview);
      if (!startsAt) { summary.skipped++; continue; }
      const minutesAway = (new Date(startsAt).getTime() - now) / 60_000;

      for (const leadMinutes of leads) {
        // Due once the interview is that far away, and never before. The old
        // window reached half an hour either side of the lead, which is how
        // an hour's notice went out with forty-five minutes left.
        if (!isReminderDue(leadMinutes, minutesAway)) continue;

        // Claim this interview/window once before sending. The unique key
        // makes concurrent cron calls idempotent; failures stay inspectable.
        const { data: claim, error: claimError } = await supabase
          .from('interview_reminder_deliveries')
          .upsert({ interview_id: String(interview.id), lead_minutes: leadMinutes, status: 'processing' }, {
            onConflict: 'interview_id,lead_minutes', ignoreDuplicates: true
          })
          .select('id')
          .maybeSingle();
        if (claimError) throw new Error(`Reminder delivery ledger unavailable: ${claimError.message}`);
        if (!claim) { summary.skipped++; continue; }

        const label = reminderLabel(leadMinutes);

        const recipients = [
          { id: interview.talent_id, zone: interview.talent_timezone },
          { id: interview.client_id, zone: interview.client_timezone }
        ].filter(r => r.id);

        let anyFailed = false;
        let sentCount = 0;
        const errors: string[] = [];
        for (const recipient of recipients) {
          // One call per party, because each is told the time in their own
          // zone and notifyUsers takes one context for the whole batch.
          const result = await notifyUsers(String(recipient.id), 'interview_reminder', {
            roleTitle: interview.title || undefined,
            timeRemaining: label,
            when: `${formatInstantInZone(startsAt, recipient.zone || 'UTC')}`
              + (recipient.zone ? '' : ' (UTC — set your timezone to see this in your own time)'),
            joiningDetails: interview.meeting_link
              ? `Joining link: ${interview.meeting_link}`
              : undefined
          }, { sourceRecordId: String(interview.id) });

          if (result.delivered > 0) { summary.sent++; sentCount++; }
          else {
            summary.failed++;
            anyFailed = true;
          }
          // Warnings are kept even on a delivery that worked: 'no email on
          // file' and 'in-app row failed' both arrive this way.
          errors.push(...result.warnings);
        }

        const { error: finishError } = await supabase.from('interview_reminder_deliveries').update({
          status: anyFailed ? 'failed' : 'sent', recipients: recipients.length,
          sent_count: sentCount, error: errors.length ? errors.join(' ') : null,
          completed_at: new Date().toISOString()
        }).eq('id', claim.id);
        if (finishError) errors.push(`Could not update delivery status: ${finishError.message}`);
        summary.errors.push(...errors.map(message => `Interview ${interview.id} (${leadMinutes}m): ${message}`));
        if (anyFailed) {
          console.warn(`[cron/interview-reminders] interview ${interview.id} reminder was incomplete.`);
        }
      }
    }

    return res.status(200).json(summary);
  } catch (err: any) {
    console.error('[cron/interview-reminders] run failed:', err);
    return res.status(500).json({ error: err?.message || 'Reminder run failed', summary });
  }
}
