import type { NextApiRequest, NextApiResponse } from 'next';
import { getSupabaseClient,
  getSetting,
  secretsMatch,
  bearerFrom
} from '@kongila/database';
import { interviewInstant, formatInstantInZone } from '@kongila/utils';
import { isLiveInterview } from '@kongila/workflows';
import { sendEmail, emailIsConfigured } from '@kongila/notifications';

/**
 * Interview reminders.
 *
 * There were none. An interview was booked and then nothing happened until
 * the moment it started, or did not.
 *
 * This is a cron endpoint, not a background worker: Next.js API routes do not
 * stay running, so something external has to call it. Every fifteen minutes
 * is right — the windows below are wide enough that a late or skipped run
 * still catches the reminder, and each one is stamped so it cannot go twice.
 *
 * Set it up as either:
 *
 *   Supabase scheduled function (Database → Cron):
 *     select cron.schedule('kongila-interview-reminders', '*\/15 * * * *',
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
    const configured = await getSetting<unknown>('reminder_hours_before', [24, 1]);
    const reminderHours = Array.isArray(configured)
      ? Array.from(new Set(configured.map(Number).filter(hour => Number.isInteger(hour) && hour > 0 && hour <= 720)))
      : [24, 1];
    if (reminderHours.length === 0) return res.status(200).json({ ...summary, skipped: 0, remindersDisabled: true });

    // One read covering the widest window, rather than a query per reminder.
    const horizon = new Date(now + (Math.max(...reminderHours) + 2) * 60 * 60 * 1000).toISOString();
    const floor = new Date(now - 60 * 60 * 1000).toISOString();

    const { data: interviews, error } = await supabase
      .from('interviews')
      .select('*')
      .gte('scheduled_time', floor)
      .lte('scheduled_time', horizon);

    if (error) throw new Error(error.message);

    const ids = Array.from(new Set(
      (interviews || []).flatMap((iv: any) => [iv.talent_id, iv.client_id].filter(Boolean))
    ));
    const { data: users } = ids.length
      ? await supabase.from('users').select('id, email, name').in('id', ids)
      : { data: [] as any[] };

    for (const interview of interviews || []) {
      summary.checked++;
      if (!isLiveInterview({ status: interview.status })) { summary.skipped++; continue; }

      const startsAt = interviewInstant(interview);
      if (!startsAt) { summary.skipped++; continue; }
      const minutesAway = (new Date(startsAt).getTime() - now) / 60_000;

      for (const leadHours of reminderHours) {
        const leadMinutes = leadHours * 60;
        const toleranceMinutes = Math.max(30, Math.min(90, leadMinutes * 0.05));
        const distance = Math.abs(minutesAway - leadMinutes);
        if (minutesAway < 0 || distance > toleranceMinutes) continue;

        // Claim this interview/window once before sending. The unique key
        // makes concurrent cron calls idempotent; failures stay inspectable.
        const { data: claim, error: claimError } = await supabase
          .from('interview_reminder_deliveries')
          .upsert({ interview_id: String(interview.id), lead_hours: leadHours, status: 'processing' }, {
            onConflict: 'interview_id,lead_hours', ignoreDuplicates: true
          })
          .select('id')
          .maybeSingle();
        if (claimError) throw new Error(`Reminder delivery ledger unavailable: ${claimError.message}`);
        if (!claim) { summary.skipped++; continue; }

        const label = leadHours === 24 ? 'tomorrow' : `in about ${leadHours} hour${leadHours === 1 ? '' : 's'}`;

        const recipients = [
          { id: interview.talent_id, zone: interview.talent_timezone },
          { id: interview.client_id, zone: interview.client_timezone }
        ].filter(r => r.id);

        let anyFailed = false;
        let sentCount = 0;
        const errors: string[] = [];
        for (const recipient of recipients) {
          const user = (users || []).find((u: any) => String(u.id) === String(recipient.id));
          if (!user?.email) {
            errors.push(`No email for ${recipient.id}.`);
            anyFailed = true;
            continue;
          }

          const result = await sendEmail({
            to: user.email,
            subject: `Reminder: ${interview.title || 'your Kongila interview'} ${label}`,
            body:
              `Hi ${user.name || 'there'},\n\n` +
              `This is a reminder that your interview is ${label}.\n\n` +
              `${formatInstantInZone(startsAt, recipient.zone || 'UTC')}` +
              `${recipient.zone ? '' : ' (UTC — set your timezone to see this in your own time)'}\n\n` +
              (interview.meeting_link
                ? `Joining link: ${interview.meeting_link}\n\n`
                : `Joining details will follow before the call.\n\n`) +
              `The Kongila team`
          });

          if (result.success) { summary.sent++; sentCount++; }
          else {
            summary.failed++;
            anyFailed = true;
            errors.push(String(result.error || 'Email delivery failed.'));
          }
        }

        const { error: finishError } = await supabase.from('interview_reminder_deliveries').update({
          status: anyFailed ? 'failed' : 'sent', recipients: recipients.length,
          sent_count: sentCount, error: errors.length ? errors.join(' ') : null,
          completed_at: new Date().toISOString()
        }).eq('id', claim.id);
        if (finishError) errors.push(`Could not update delivery status: ${finishError.message}`);
        summary.errors.push(...errors.map(message => `Interview ${interview.id} (${leadHours}h): ${message}`));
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
