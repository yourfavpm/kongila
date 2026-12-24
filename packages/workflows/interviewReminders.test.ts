/**
 * Run with:  pnpm test
 *
 * interviewReminders.ts imports nothing, so this runs on its own.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  reminderMinutes, catchUpFor, isReminderDue, reminderLabel,
  DEFAULT_REMINDER_MINUTES
} from './interviewReminders.ts';

test('a reminder never goes out before it is due', () => {
  // The bug, in one line. An hour's notice went out with forty-five minutes
  // left, because the old window reached half an hour either side of the lead.
  assert.equal(isReminderDue(60, 45), false);
  assert.equal(isReminderDue(60, 61), false);
  assert.equal(isReminderDue(1440, 1500), false);
  assert.equal(isReminderDue(15, 20), false);
});

test('a reminder goes out the moment it is due', () => {
  assert.equal(isReminderDue(60, 60), true);
  assert.equal(isReminderDue(15, 15), true);
  assert.equal(isReminderDue(1440, 1440), true);
});

test('a missed run is caught, a long-missed one is not', () => {
  // Ten minutes of catch-up at the short end: a five-minute cron gets two
  // chances at every reminder.
  assert.equal(isReminderDue(15, 10), true);
  assert.equal(isReminderDue(15, 6), true);
  assert.equal(isReminderDue(15, 4), false);

  // An hour of catch-up on a day's notice, where being late costs nothing.
  assert.equal(isReminderDue(1440, 1390), true);
  assert.equal(isReminderDue(1440, 1370), false);
});

test('a reminder as the call starts is a real reminder', () => {
  // Zero was impossible before: the setting demanded a whole hour of at
  // least one, and the due test refused anything already under way.
  assert.equal(isReminderDue(0, 0), true);
  assert.equal(isReminderDue(0, -5), true);
  assert.equal(isReminderDue(0, -11), false);
  assert.equal(isReminderDue(0, 1), false);
});

test('two reminders never claim the same moment', () => {
  // 15 and 0 are the closest pair configured. Their windows must not overlap,
  // or both land in one inbox at once.
  for (let away = -10; away <= 20; away++) {
    const due = [15, 0].filter(lead => isReminderDue(lead, away));
    assert.ok(due.length <= 1, `${away} minutes away fires ${due.join(' and ')}`);
  }
});

test('catch-up is bounded at both ends', () => {
  assert.equal(catchUpFor(0), 10);
  assert.equal(catchUpFor(15), 10);
  assert.equal(catchUpFor(60), 10);
  assert.equal(catchUpFor(1440), 60);
  assert.equal(catchUpFor(43200), 60);
  // Rubbish does not become a window of NaN minutes, which compares false and
  // would silently stop every reminder.
  assert.equal(catchUpFor(NaN as any), 10);
  assert.equal(catchUpFor(-5), 10);
});

test('the configured times are read in minutes, longest first', () => {
  assert.deepEqual(reminderMinutes([15, 1440, 0, 60]), [1440, 60, 15, 0]);
  assert.deepEqual(reminderMinutes([60, 60, 60]), [60]);
});

test('an installation that never set the new value keeps its old times', () => {
  // Hours, as the setting it replaced held them. It must not silently gain
  // the two extra reminders the default now carries.
  assert.deepEqual(reminderMinutes(null, [24, 1]), [1440, 60]);
  assert.deepEqual(reminderMinutes(undefined, [2]), [120]);
  // The new setting wins wherever it exists, even when it is empty.
  assert.deepEqual(reminderMinutes([], [24, 1]), []);
});

test('with neither set, the default applies', () => {
  assert.deepEqual(reminderMinutes(null, null), DEFAULT_REMINDER_MINUTES);
  assert.deepEqual(reminderMinutes('every hour' as any), DEFAULT_REMINDER_MINUTES);
});

test('a lead the ledger cannot store is dropped, not clamped', () => {
  // Clamping would send a reminder at a time nobody configured.
  assert.deepEqual(reminderMinutes([60, 50000]), [60]);
  assert.deepEqual(reminderMinutes([60, -15]), [60]);
  assert.deepEqual(reminderMinutes([60, 15.5]), [60]);
});

test('an empty list turns reminders off rather than falling back', () => {
  assert.deepEqual(reminderMinutes([]), []);
});

test('the wording says how long is left, not how many minutes', () => {
  assert.equal(reminderLabel(1440), 'tomorrow');
  assert.equal(reminderLabel(2880), 'in 2 days');
  assert.equal(reminderLabel(60), 'in about an hour');
  assert.equal(reminderLabel(120), 'in about 2 hours');
  assert.equal(reminderLabel(15), 'in 15 minutes');
  assert.equal(reminderLabel(0), 'starting now');
  // Never "in about 1 hours", and never a bare number with no unit.
  for (const lead of DEFAULT_REMINDER_MINUTES) {
    assert.ok(!/\b1 (hours|days)\b/.test(reminderLabel(lead)), reminderLabel(lead));
    assert.ok(/[a-z]/.test(reminderLabel(lead)));
  }
});
