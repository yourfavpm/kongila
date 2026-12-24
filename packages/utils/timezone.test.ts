/**
 * Run with:  pnpm test
 *
 * timezone.ts imports nothing, so this runs under node --test with no
 * framework. The cases below are the ones that were actually broken.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  wallClockToUtc,
  utcToWallClock,
  formatForBothParties,
  interviewInstant,
  generateSlots,
  dayTimes,
  slotPeriod,
  SLOT_PERIODS,
  isValidTimeZone,
  allTimeZoneNames,
  allTimeZoneChoices,
  searchTimeZones,
  timeZoneLabel,
  TIMEZONE_OPTIONS
} from './timezone.ts';

test('a New York 3pm booking is 8pm UTC, not 3pm UTC', () => {
  // The bug in one line. 15:00 entered in New York was stored as "15:00"
  // and read as 15:00 everywhere else.
  const iso = wallClockToUtc('2026-11-10', '15:00', 'America/New_York');
  assert.equal(iso, '2026-11-10T20:00:00.000Z');
});

test('the Lagos candidate sees 9pm for that same call', () => {
  const iso = wallClockToUtc('2026-11-10', '15:00', 'America/New_York');
  const lagos = utcToWallClock(iso, 'Africa/Lagos');
  assert.deepEqual(lagos, { date: '2026-11-10', time: '21:00' });
});

test('round trip through a zone returns the same wall clock', () => {
  for (const zone of ['Africa/Lagos', 'America/New_York', 'Europe/London', 'Asia/Singapore']) {
    const iso = wallClockToUtc('2026-06-15', '09:30', zone);
    assert.deepEqual(utcToWallClock(iso, zone), { date: '2026-06-15', time: '09:30' },
      `round trip failed for ${zone}`);
  }
});

test('daylight saving is handled on both sides of the change', () => {
  // US clocks go back on 1 November 2026. 10:00 in New York is 14:00 UTC
  // before the change and 15:00 UTC after it.
  const before = wallClockToUtc('2026-10-30', '10:00', 'America/New_York');
  const after = wallClockToUtc('2026-11-03', '10:00', 'America/New_York');
  assert.equal(before, '2026-10-30T14:00:00.000Z');
  assert.equal(after, '2026-11-03T15:00:00.000Z');
});

test('Lagos has no daylight saving, so the offset never moves', () => {
  assert.equal(wallClockToUtc('2026-01-15', '08:00', 'Africa/Lagos'), '2026-01-15T07:00:00.000Z');
  assert.equal(wallClockToUtc('2026-07-15', '08:00', 'Africa/Lagos'), '2026-07-15T07:00:00.000Z');
});

test('both parties are shown their own time', () => {
  const iso = wallClockToUtc('2026-11-10', '15:00', 'America/New_York');
  const shown = formatForBothParties(iso, 'Africa/Lagos', 'America/New_York', "client's time");
  assert.match(shown.viewer, /9:00\s?pm/i);
  assert.ok(shown.other && /3:00\s?pm/i.test(shown.other));
  assert.ok(shown.other.includes("client's time"));
});

test('one zone for both parties shows one time, not a duplicate', () => {
  const iso = wallClockToUtc('2026-11-10', '15:00', 'Africa/Lagos');
  assert.equal(formatForBothParties(iso, 'Africa/Lagos', 'Africa/Lagos').other, null);
});

test('an interview row prefers scheduled_time over the legacy text', () => {
  // The wall-clock columns are display only. When the two disagree, the
  // timestamp wins, because it is the one that carries a zone.
  const row = {
    scheduled_time: '2026-11-10T20:00:00.000Z',
    date: '2026-11-10',
    time: '15:00',
    scheduled_timezone: 'America/New_York'
  };
  assert.equal(interviewInstant(row), '2026-11-10T20:00:00.000Z');
});

test('a legacy row with no timestamp falls back to its wall clock and zone', () => {
  assert.equal(
    interviewInstant({ date: '2026-11-10', time: '15:00', scheduled_timezone: 'America/New_York' }),
    '2026-11-10T20:00:00.000Z'
  );
});

test('a row with nothing usable returns null rather than a wrong time', () => {
  assert.equal(interviewInstant({}), null);
  assert.equal(interviewInstant(null), null);
  assert.equal(wallClockToUtc('not-a-date', '15:00', 'UTC'), null);
  assert.equal(wallClockToUtc('2026-11-10', '25:99:99', 'UTC'), null);
});

test('an unknown zone falls back to UTC instead of throwing', () => {
  assert.equal(isValidTimeZone('Mars/Olympus'), false);
  assert.equal(wallClockToUtc('2026-11-10', '15:00', 'Mars/Olympus'), '2026-11-10T15:00:00.000Z');
});

test('offered slots are always in the future', () => {
  // The modal used to offer four slots hardcoded to 20-22 July 2026.
  const slots = generateSlots('Africa/Lagos');
  assert.ok(slots.length > 0);
  const now = Date.now();
  for (const slot of slots) {
    assert.ok(new Date(slot.iso).getTime() > now, `${slot.date} ${slot.time} is in the past`);
  }
});

test('same-day slots are offered when they are still in the future', () => {
  const now = new Date('2026-12-22T08:30:00.000Z');
  const slots = generateSlots('UTC', { days: 2, hours: [8, 9, 10], now });
  assert.deepEqual(slots.filter(slot => slot.date === '2026-12-22').map(slot => slot.time), ['09:00', '10:00']);
  assert.ok(slots.every(slot => new Date(slot.iso).getTime() > now.getTime()));
});

test('same-day slots that have passed are not offered', () => {
  const now = new Date('2026-12-22T10:00:00.000Z');
  const slots = generateSlots('UTC', { days: 1, hours: [9, 10, 11], now });
  assert.deepEqual(slots.filter(slot => slot.date === '2026-12-22').map(slot => slot.time), ['11:00']);
});

// ─── Every zone, searchable ─────────────────────────────────────────────────

test('the full list is the runtime list, not the curated seventy', () => {
  const all = allTimeZoneNames();
  // Intl gives around 420 zones. The assertion is deliberately loose: the
  // point is that it is far more than the curated list, not an exact count
  // that breaks whenever the IANA database adds a zone.
  assert.ok(all.length > TIMEZONE_OPTIONS.length, `${all.length} should exceed ${TIMEZONE_OPTIONS.length}`);
  assert.ok(all.includes('UTC'));
  assert.ok(all.includes('Africa/Lagos'));
});

test('a zone nobody curated is still findable', () => {
  // The whole reason for this: a client in Reykjavik used to find nothing
  // on the list and pick something approximately right.
  const found = searchTimeZones('reykjavik');
  assert.ok(found.some(choice => choice.value === 'Atlantic/Reykjavik'));
});

test('a city that starts with the term beats one that merely contains it', () => {
  assert.equal(searchTimeZones('lagos')[0].value, 'Africa/Lagos');
});

test('searching by offset works', () => {
  const found = searchTimeZones('+01:00');
  assert.ok(found.length > 0);
  assert.ok(found.every(choice => choice.search.includes('+01:00')));
});

test('an empty query opens on the zones Kongila actually works with', () => {
  assert.ok(searchTimeZones('')[0].common);
});

test('results are capped, so one keystroke does not render four hundred rows', () => {
  assert.ok(searchTimeZones('', { limit: 20 }).length <= 20);
  assert.ok(searchTimeZones('a', { limit: 20 }).length <= 20);
});

test('a curated zone keeps the abbreviation people say out loud', () => {
  const lagos = allTimeZoneChoices().find(choice => choice.value === 'Africa/Lagos');
  assert.match(String(lagos?.label), /WAT/);
  assert.match(String(lagos?.label), /UTC\+01:00/);
});

test('a stored zone this runtime does not know shows as itself, not blank', () => {
  // How a saved preference silently disappears from a form.
  assert.equal(timeZoneLabel('Mars/Olympus_Mons'), 'Mars/Olympus_Mons');
});

// ─── A day with no working hours and no weekday rule ────────────────────────

test('a day is offered in fifteen-minute steps, around the clock', () => {
  const now = new Date('2026-12-28T00:00:00.000Z');
  const slots = generateSlots('UTC', { days: 1, startInDays: 1, now });
  const times = slots.map(slot => slot.time);

  assert.equal(times.length, 96);
  assert.equal(times[0], '00:00');
  assert.equal(times[1], '00:15');
  assert.equal(times.at(-1), '23:45');

  // The hours the old window refused. A Lagos candidate and a Los Angeles
  // client have no convenient weekday morning between them.
  for (const time of ['02:30', '07:45', '21:15', '23:30']) {
    assert.ok(times.includes(time), `${time} is not offered`);
  }
});

test('weekends are offered unless a caller asks for weekdays only', () => {
  // 2027-01-01 is a Friday, so this window covers a Saturday and a Sunday.
  const now = new Date('2027-01-01T00:00:00.000Z');
  const open = generateSlots('UTC', { days: 5, startInDays: 1, now, stepMinutes: 60 });
  const weekendDates = [...new Set(open.map(slot => slot.date))]
    .filter(date => [0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay()));
  assert.ok(weekendDates.length > 0, 'no weekend date was offered');

  const closed = generateSlots('UTC', { days: 5, startInDays: 1, now, stepMinutes: 60, weekdaysOnly: true });
  for (const slot of closed) {
    const weekday = new Date(`${slot.date}T12:00:00Z`).getUTCDay();
    assert.ok(weekday !== 0 && weekday !== 6, `${slot.date} is a weekend`);
  }
  // Still five dates, reached by stepping over the weekend rather than stopping.
  assert.equal(new Set(closed.map(slot => slot.date)).size, 5);
});

test('one day of slots fits under the availability check cap of 100', () => {
  // checkInterviewAvailability refuses more than 100 proposed slots, so the
  // picker checks one date at a time. 96 is the whole day.
  const now = new Date('2026-12-28T00:00:00.000Z');
  assert.ok(generateSlots('UTC', { days: 1, startInDays: 1, now }).length <= 100);
});

test('a time lands in the part of the day a reader would call it', () => {
  assert.equal(slotPeriod('00:00'), 'morning');
  assert.equal(slotPeriod('11:45'), 'morning');
  assert.equal(slotPeriod('12:00'), 'afternoon');
  assert.equal(slotPeriod('17:45'), 'afternoon');
  assert.equal(slotPeriod('18:00'), 'evening');
  assert.equal(slotPeriod('23:45'), 'evening');
  // Every period is reachable, and nothing falls outside one.
  const covered = new Set(dayTimes().map(slotPeriod));
  assert.equal(covered.size, SLOT_PERIODS.length);
});

test('a step that does not divide the hour still walks the day', () => {
  const times = dayTimes(25);
  assert.equal(times[0], '00:00');
  assert.equal(times[1], '00:25');
  assert.equal(times[2], '00:50');
  assert.equal(times[3], '01:15');
  assert.ok(times.every(time => /^\d{2}:\d{2}$/.test(time)));
});
