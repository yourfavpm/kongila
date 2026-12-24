/**
 * When an interview reminder is due, and what it should say.
 *
 * This lived inline in the cron route and was wrong twice. It said an
 * interview was an hour away when it was forty-five minutes away, because the
 * window around each reminder was symmetric: anything within half an hour of
 * the lead time counted, on either side. And it could only express whole
 * hours, so a reminder a quarter of an hour before the call, or one as the
 * call begins, could not be configured at all.
 *
 * It imports nothing, so it can be tested on its own.
 */

/** A day, an hour, a quarter of an hour, and as it starts. */
export const DEFAULT_REMINDER_MINUTES = [1440, 60, 15, 0];

/** The longest lead the ledger can key, in minutes. 720 hours. */
export const MAX_REMINDER_MINUTES = 43200;

/**
 * The configured reminder times, longest lead first.
 *
 * `minutes` is the current setting. `hours` is the one it replaced, used only
 * where the new setting was never written, so an installation keeps the times
 * it already had rather than silently gaining two more.
 */
export function reminderMinutes(minutes: unknown, hours?: unknown): number[] {
  const fromMinutes = Array.isArray(minutes) ? minutes.map(Number) : null;
  const fromHours = Array.isArray(hours) ? hours.map(Number).map(hour => hour * 60) : null;
  return Array.from(new Set(
    (fromMinutes || fromHours || DEFAULT_REMINDER_MINUTES)
      .filter(value => Number.isInteger(value) && value >= 0 && value <= MAX_REMINDER_MINUTES)
  )).sort((a, b) => b - a);
}

/**
 * How late a reminder may still go out when a run was missed.
 *
 * Ten minutes at the short end, so a five-minute cron catches it on the next
 * run; an hour at the long end, where being an hour late on a day's notice
 * costs nothing.
 */
export function catchUpFor(leadMinutes: number): number {
  const lead = Number(leadMinutes);
  if (!Number.isFinite(lead) || lead < 0) return 10;
  return Math.min(60, Math.max(10, Math.round(lead * 0.1)));
}

/**
 * Whether this reminder should go out now.
 *
 * Due once the interview is `leadMinutes` away, and never before. A reminder
 * that arrives early describes a time that has not arrived.
 */
export function isReminderDue(leadMinutes: number, minutesAway: number): boolean {
  const lead = Number(leadMinutes);
  const away = Number(minutesAway);
  if (!Number.isFinite(lead) || !Number.isFinite(away)) return false;
  const overdueBy = lead - away;
  return overdueBy >= 0 && overdueBy <= catchUpFor(lead);
}

/** How long is left, said the way a person would say it. */
export function reminderLabel(leadMinutes: number): string {
  const lead = Number(leadMinutes);
  if (!Number.isFinite(lead) || lead <= 0) return 'starting now';
  if (lead < 60) return `in ${lead} minutes`;
  if (lead === 60) return 'in about an hour';
  if (lead % 1440 === 0) return lead === 1440 ? 'tomorrow' : `in ${lead / 1440} days`;
  return `in about ${Math.round(lead / 60)} hours`;
}
