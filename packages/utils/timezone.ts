/**
 * Timezones for interviews.
 *
 * The premise of this product is African talent working for clients abroad,
 * so an interview almost always spans two zones. Until now it did not handle
 * them at all: `date` and `time` were naive wall-clock text with no zone
 * recorded, and every portal printed the raw string labelled "Your Local
 * Time". A client in New York booking 15:00 stored "15:00"; the candidate in
 * Lagos was shown "15:00 (Your Local Time)" for a call that actually started
 * at 21:00 their time, and joined six hours early.
 *
 * The rule from here: one instant, stored as UTC in `scheduled_time`, plus
 * the zone whoever scheduled it was working in. Wall-clock text is written
 * alongside for older screens, and is display only — never the source of
 * truth.
 *
 * No dependency. Intl handles the zone arithmetic, including DST.
 */

/** A zone the viewer's browser believes in, falling back to UTC. */
export function viewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function isValidTimeZone(zone?: string | null): boolean {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** How far `zone` is from UTC at a given instant, in milliseconds. */
function zoneOffsetMs(instant: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(instant);

  const get = (type: string) => Number(parts.find(p => p.type === type)?.value || 0);
  const asIfUtc = Date.UTC(
    get('year'), get('month') - 1, get('day'),
    get('hour') % 24, get('minute'), get('second')
  );
  return asIfUtc - instant.getTime();
}

/**
 * Turns a wall-clock date and time in a named zone into the UTC instant it
 * refers to. Returns null rather than guessing when the input is unusable.
 *
 * Two passes, because the offset itself depends on the instant: on the day a
 * zone changes for daylight saving, the first guess can land on the wrong
 * side of the change.
 */
export function wallClockToUtc(
  date?: string | null,
  time?: string | null,
  zone?: string | null
): string | null {
  if (!date) return null;
  const cleanDate = String(date).trim().slice(0, 10);
  const cleanTime = String(time || '00:00').trim().slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return null;
  if (!/^\d{2}:\d{2}$/.test(cleanTime)) return null;

  const tz = isValidTimeZone(zone) ? (zone as string) : 'UTC';
  const provisional = new Date(`${cleanDate}T${cleanTime}:00Z`);
  if (Number.isNaN(provisional.getTime())) return null;

  let utc = new Date(provisional.getTime() - zoneOffsetMs(provisional, tz));
  utc = new Date(provisional.getTime() - zoneOffsetMs(utc, tz));
  return utc.toISOString();
}

/** The wall-clock date and time an instant falls on, in a given zone. */
export function utcToWallClock(
  iso?: string | null,
  zone?: string | null
): { date: string; time: string } | null {
  if (!iso) return null;
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;

  const tz = isValidTimeZone(zone) ? (zone as string) : 'UTC';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit'
  }).formatToParts(instant);

  const get = (type: string) => parts.find(p => p.type === type)?.value || '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${hour}:${get('minute')}`
  };
}

/** "Thu 12 Nov, 3:00 PM WAT" — what a person should actually read. */
export function formatInstantInZone(
  iso?: string | null,
  zone?: string | null,
  options?: { withDate?: boolean; withZone?: boolean }
): string {
  if (!iso) return 'Not scheduled';
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return 'Not scheduled';

  const tz = isValidTimeZone(zone) ? (zone as string) : 'UTC';
  const withDate = options?.withDate !== false;
  const withZone = options?.withZone !== false;

  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      weekday: withDate ? 'short' : undefined,
      day: withDate ? 'numeric' : undefined,
      month: withDate ? 'short' : undefined,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZoneName: withZone ? 'short' : undefined
    }).format(instant);
  } catch {
    return instant.toISOString();
  }
}

/**
 * Both sides of the call, so neither party has to do the arithmetic.
 * `otherLabel` names whose zone the second line belongs to.
 */
export function formatForBothParties(
  iso?: string | null,
  viewerZone?: string | null,
  otherZone?: string | null,
  otherLabel = 'their time'
): { viewer: string; other: string | null } {
  const vz = isValidTimeZone(viewerZone) ? (viewerZone as string) : viewerTimeZone();
  const viewer = formatInstantInZone(iso, vz);

  if (!isValidTimeZone(otherZone) || otherZone === vz) {
    return { viewer, other: null };
  }
  return {
    viewer,
    other: `${formatInstantInZone(iso, otherZone)} (${otherLabel})`
  };
}

/**
 * The instant an interview row refers to.
 *
 * Prefers scheduled_time, the only field that is unambiguous. Falls back to
 * the legacy wall-clock columns, interpreting them in the zone the row
 * recorded, or UTC when it recorded none. A row written before this existed
 * has no zone, so its time is a guess — which is why the writers now always
 * set scheduled_time.
 */
export function interviewInstant(interview: any): string | null {
  if (!interview) return null;
  const direct = interview.scheduledTime || interview.scheduled_time || interview.confirmedSlot || interview.confirmed_slot;
  if (direct) {
    const parsed = new Date(direct);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return wallClockToUtc(
    interview.date,
    interview.time,
    interview.scheduledTimezone || interview.scheduled_timezone
  );
}

/** The zone an interview was scheduled in, when the row recorded one. */
export function interviewZone(interview: any): string | null {
  const zone = interview?.scheduledTimezone || interview?.scheduled_timezone;
  return isValidTimeZone(zone) ? zone : null;
}

/**
 * The one timezone list the platform offers.
 *
 * Every timezone picker in both portals reads this. Before, each screen had
 * its own: the onboarding wizard carried a local array of 37 strings with the
 * offset baked into the value, the interview scheduler had 12, and two
 * screens were free text, so a candidate could type anything and the
 * scheduler had no way to convert it.
 *
 * Values are IANA zone names, which is what `Intl` and Postgres both expect.
 * Never store the label.
 */
export const TIMEZONE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  // Africa
  { value: 'Africa/Abidjan', label: 'Abidjan (GMT)' },
  { value: 'Africa/Accra', label: 'Accra (GMT)' },
  { value: 'Africa/Addis_Ababa', label: 'Addis Ababa (EAT)' },
  { value: 'Africa/Algiers', label: 'Algiers (CET)' },
  { value: 'Africa/Cairo', label: 'Cairo (EET)' },
  { value: 'Africa/Casablanca', label: 'Casablanca (WET)' },
  { value: 'Africa/Dakar', label: 'Dakar (GMT)' },
  { value: 'Africa/Dar_es_Salaam', label: 'Dar es Salaam (EAT)' },
  { value: 'Africa/Johannesburg', label: 'Johannesburg (SAST)' },
  { value: 'Africa/Kampala', label: 'Kampala (EAT)' },
  { value: 'Africa/Khartoum', label: 'Khartoum (CAT)' },
  { value: 'Africa/Kigali', label: 'Kigali (CAT)' },
  { value: 'Africa/Lagos', label: 'Lagos (WAT)' },
  { value: 'Africa/Lusaka', label: 'Lusaka (CAT)' },
  { value: 'Africa/Nairobi', label: 'Nairobi (EAT)' },
  { value: 'Africa/Tunis', label: 'Tunis (CET)' },
  // Europe
  { value: 'Europe/Amsterdam', label: 'Amsterdam (CET/CEST)' },
  { value: 'Europe/Berlin', label: 'Berlin (CET/CEST)' },
  { value: 'Europe/Brussels', label: 'Brussels (CET/CEST)' },
  { value: 'Europe/Bucharest', label: 'Bucharest (EET/EEST)' },
  { value: 'Europe/Dublin', label: 'Dublin (GMT/IST)' },
  { value: 'Europe/Helsinki', label: 'Helsinki (EET/EEST)' },
  { value: 'Europe/Istanbul', label: 'Istanbul (TRT)' },
  { value: 'Europe/Lisbon', label: 'Lisbon (WET/WEST)' },
  { value: 'Europe/London', label: 'London (GMT/BST)' },
  { value: 'Europe/Madrid', label: 'Madrid (CET/CEST)' },
  { value: 'Europe/Moscow', label: 'Moscow (MSK)' },
  { value: 'Europe/Oslo', label: 'Oslo (CET/CEST)' },
  { value: 'Europe/Paris', label: 'Paris (CET/CEST)' },
  { value: 'Europe/Rome', label: 'Rome (CET/CEST)' },
  { value: 'Europe/Stockholm', label: 'Stockholm (CET/CEST)' },
  { value: 'Europe/Warsaw', label: 'Warsaw (CET/CEST)' },
  { value: 'Europe/Zurich', label: 'Zurich (CET/CEST)' },
  // Americas
  { value: 'America/Argentina/Buenos_Aires', label: 'Buenos Aires (ART)' },
  { value: 'America/Bogota', label: 'Bogota (COT)' },
  { value: 'America/Chicago', label: 'Chicago (CT)' },
  { value: 'America/Denver', label: 'Denver (MT)' },
  { value: 'America/Halifax', label: 'Halifax (AT)' },
  { value: 'America/Lima', label: 'Lima (PET)' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (PT)' },
  { value: 'America/Mexico_City', label: 'Mexico City (CT)' },
  { value: 'America/New_York', label: 'New York (ET)' },
  { value: 'America/Phoenix', label: 'Phoenix (MST)' },
  { value: 'America/Sao_Paulo', label: 'Sao Paulo (BRT)' },
  { value: 'America/Toronto', label: 'Toronto (ET)' },
  { value: 'America/Vancouver', label: 'Vancouver (PT)' },
  // Asia and the Middle East
  { value: 'Asia/Bangkok', label: 'Bangkok (ICT)' },
  { value: 'Asia/Colombo', label: 'Colombo (IST)' },
  { value: 'Asia/Dhaka', label: 'Dhaka (BST)' },
  { value: 'Asia/Dubai', label: 'Dubai (GST)' },
  { value: 'Asia/Hong_Kong', label: 'Hong Kong (HKT)' },
  { value: 'Asia/Jakarta', label: 'Jakarta (WIB)' },
  { value: 'Asia/Jerusalem', label: 'Jerusalem (IST)' },
  { value: 'Asia/Karachi', label: 'Karachi (PKT)' },
  { value: 'Asia/Kolkata', label: 'Kolkata (IST)' },
  { value: 'Asia/Kuala_Lumpur', label: 'Kuala Lumpur (MYT)' },
  { value: 'Asia/Manila', label: 'Manila (PHT)' },
  { value: 'Asia/Qatar', label: 'Doha (AST)' },
  { value: 'Asia/Riyadh', label: 'Riyadh (AST)' },
  { value: 'Asia/Seoul', label: 'Seoul (KST)' },
  { value: 'Asia/Shanghai', label: 'Shanghai (CST)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT)' },
  { value: 'Asia/Tokyo', label: 'Tokyo (JST)' },
  // Oceania
  { value: 'Australia/Brisbane', label: 'Brisbane (AEST)' },
  { value: 'Australia/Melbourne', label: 'Melbourne (AET)' },
  { value: 'Australia/Perth', label: 'Perth (AWST)' },
  { value: 'Australia/Sydney', label: 'Sydney (AET)' },
  { value: 'Pacific/Auckland', label: 'Auckland (NZST/NZDT)' },
  // Neutral
  { value: 'UTC', label: 'UTC' }
];

/**
 * The picker list with the viewer's own zone pinned to the top.
 *
 * A zone already on the list is moved rather than duplicated. A zone that is
 * not on the list, which is how an older stored value reaches us, is added at
 * the top so the stored value still shows as selected instead of silently
 * reverting to the first option.
 */
export function timeZoneOptions(viewer = viewerTimeZone()): Array<{ value: string; label: string }> {
  const rest = TIMEZONE_OPTIONS.filter(o => o.value !== viewer);
  const own = TIMEZONE_OPTIONS.find(o => o.value === viewer);
  return [
    { value: viewer, label: own ? `${own.label} — your timezone` : `${viewer} (your timezone)` },
    ...rest.map(o => ({ ...o }))
  ];
}

/**
 * Every wall-clock time in a day at a given step, as 'HH:MM'.
 *
 * Fifteen minutes by default. A step that does not divide the hour is fine;
 * the walk is in minutes from midnight, so 20 or 25 work as well as 15.
 */
export function dayTimes(stepMinutes = 15): string[] {
  const raw = Math.floor(Number(stepMinutes));
  const step = Number.isFinite(raw) && raw > 0 ? raw : 15;
  const times: string[] = [];
  for (let minute = 0; minute < 24 * 60; minute += step) {
    times.push(
      `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
    );
  }
  return times;
}

/**
 * The parts of a day a picker groups its times under.
 *
 * A whole day at fifteen-minute steps is ninety-six times. Shown as one grid
 * that is a wall of buttons, so a picker shows one part at a time.
 */
export const SLOT_PERIODS = [
  { key: 'morning', label: 'Morning', note: '12am to 11:45am' },
  { key: 'afternoon', label: 'Afternoon', note: '12pm to 5:45pm' },
  { key: 'evening', label: 'Evening', note: '6pm to 11:45pm' }
] as const;

export type SlotPeriod = typeof SLOT_PERIODS[number]['key'];

/** Which part of the day an 'HH:MM' falls in. */
export function slotPeriod(time: string): SlotPeriod {
  const hour = Number(String(time ?? '').slice(0, 2));
  if (!Number.isFinite(hour) || hour < 12) return 'morning';
  return hour < 18 ? 'afternoon' : 'evening';
}

export interface SlotOptions {
  /** How many dates to offer. */
  days?: number;
  /** 0 starts today, 1 starts tomorrow. */
  startInDays?: number;
  now?: Date;
  /** Minutes between one offered time and the next. 15 by default. */
  stepMinutes?: number;
  /**
   * Whole hours only, for a caller that wants a short fixed list.
   * Overrides stepMinutes. Kept for callers written before the day opened up.
   */
  hours?: number[];
  /** Leave Saturdays and Sundays out. False by default. */
  weekdaysOnly?: boolean;
}

/**
 * Candidate slots for a scheduling picker.
 *
 * The modal used to offer four slots hardcoded to 20-22 July 2026, which are
 * in the past, so the client's main route to an interview offered only
 * expired dates. These are generated from today in the zone the scheduler
 * picked.
 *
 * There is no longer a working-hours window or a weekday rule. Kongila places
 * people across timezones, and a candidate in Lagos interviewing with a client
 * in Los Angeles has no mutually convenient weekday morning; the hours this
 * used to refuse were often the only ones that worked. Callers that still want
 * a short list pass `hours`, and a caller that wants the old behaviour passes
 * `weekdaysOnly: true`.
 */
export function generateSlots(
  zone: string,
  options?: SlotOptions
): Array<{ date: string; time: string; iso: string }> {
  const days = options?.days ?? 5;
  const startInDays = options?.startInDays ?? 0;
  const weekdaysOnly = options?.weekdaysOnly ?? false;
  const tz = isValidTimeZone(zone) ? zone : 'UTC';

  const times = Array.isArray(options?.hours)
    ? options!.hours.map(hour => `${String(hour).padStart(2, '0')}:00`)
    : dayTimes(options?.stepMinutes ?? 15);

  const slots: Array<{ date: string; time: string; iso: string }> = [];
  const current = options?.now && !Number.isNaN(options.now.getTime()) ? options.now : new Date();
  const today = utcToWallClock(current.toISOString(), tz);
  if (!today) return slots;
  const now = current.getTime();

  // The walk is capped so a caller asking for weekdays only cannot spin
  // forever, and it has to be wider than `days` to cover the weekends it steps
  // over on the way.
  let offered = 0;
  for (let dayOffset = startInDays; dayOffset < startInDays + days + 21 && offered < days; dayOffset++) {
    const cursor = new Date(`${today.date}T12:00:00Z`);
    cursor.setUTCDate(cursor.getUTCDate() + dayOffset);
    if (weekdaysOnly) {
      const weekday = cursor.getUTCDay();
      if (weekday === 0 || weekday === 6) continue;
    }

    const date = cursor.toISOString().slice(0, 10);
    for (const time of times) {
      const iso = wallClockToUtc(date, time, tz);
      if (iso && new Date(iso).getTime() > now) slots.push({ date, time, iso });
    }
    offered++;
  }
  return slots;
}

// ═══════════════════════════════════════════════════════════════════════════
// Every zone, not a curated seventy
//
// TIMEZONE_OPTIONS above is a hand-picked list of the places Kongila works
// with most. It is the right thing to show first and the wrong thing to be
// limited to: a client in Reykjavik, Tbilisi or Port Moresby finds nothing
// and picks something approximately right, and the scheduler then converts
// against a zone nobody is in.
//
// `Intl.supportedValuesOf('timeZone')` is the full IANA list the runtime
// itself holds, around 420 zones, and it is the same list Postgres and
// `Intl.DateTimeFormat` accept. Where the runtime is too old to have it, the
// curated list is the fallback: fewer zones is survivable, a crash is not.
// ═══════════════════════════════════════════════════════════════════════════

let everyZone: string[] | null = null;

/** Every IANA zone this runtime knows, sorted, computed once. */
export function allTimeZoneNames(): string[] {
  if (everyZone) return everyZone;

  const supported = (Intl as any)?.supportedValuesOf;
  if (typeof supported === 'function') {
    try {
      const zones = supported.call(Intl, 'timeZone');
      if (Array.isArray(zones) && zones.length > 0) {
        everyZone = [...new Set<string>([...zones, 'UTC'])].sort();
        return everyZone;
      }
    } catch {
      // Falls through to the curated list.
    }
  }

  everyZone = [...new Set(TIMEZONE_OPTIONS.map(option => option.value))].sort();
  return everyZone;
}

/**
 * The current UTC offset of a zone, as '+01:00'.
 *
 * Read from the runtime rather than stored, because half the world's zones
 * change twice a year and a table of offsets is wrong by March. Returns an
 * empty string for a zone the runtime cannot format, which is how an invalid
 * stored value reaches us.
 */
export function zoneOffsetLabel(zone: string, at: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      timeZoneName: 'longOffset'
    }).formatToParts(at);
    const found = parts.find(part => part.type === 'timeZoneName')?.value || '';
    // 'GMT+1' and 'GMT' both appear depending on the runtime. Normalise to
    // the shape people recognise on a dropdown.
    if (found === 'GMT') return '+00:00';
    const match = found.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    if (!match) return '';
    const [, sign, hours, minutes = '00'] = match;
    return `${sign}${hours.padStart(2, '0')}:${minutes}`;
  } catch {
    return '';
  }
}

/** 'Africa/Lagos' → 'Lagos'. The region stays in the search text. */
export function zoneCityLabel(zone: string): string {
  const tail = String(zone).split('/').pop() || zone;
  return tail.replace(/_/g, ' ');
}

export interface TimeZoneChoice {
  value: string;
  /** What the person reads: 'Lagos — Africa (UTC+01:00)'. */
  label: string;
  /** Lowercased haystack for matching: city, region, offset, abbreviation. */
  search: string;
  /** The curated zones Kongila works with most, shown first. */
  common: boolean;
}

let choiceCache: { at: number; choices: TimeZoneChoice[] } | null = null;
const CHOICE_TTL_MS = 60 * 60 * 1000;

/**
 * Every zone, labelled and ready to search.
 *
 * Cached for an hour because the offsets only move at a DST boundary and
 * building four hundred `Intl.DateTimeFormat` instances on every keystroke
 * is what makes a dropdown feel broken.
 */
export function allTimeZoneChoices(now: Date = new Date()): TimeZoneChoice[] {
  if (choiceCache && now.getTime() - choiceCache.at < CHOICE_TTL_MS) return choiceCache.choices;

  const curated = new Map(TIMEZONE_OPTIONS.map(option => [option.value, option.label]));

  const choices = allTimeZoneNames().map(zone => {
    const offset = zoneOffsetLabel(zone, now);
    const city = zoneCityLabel(zone);
    const region = zone.includes('/') ? zone.split('/')[0].replace(/_/g, ' ') : '';
    const curatedLabel = curated.get(zone);

    // The curated label carries the abbreviation people actually say — WAT,
    // PT, CET — so it is kept and the offset added, rather than replaced
    // with a bare city name.
    const label = curatedLabel
      ? `${curatedLabel}${offset ? ` · UTC${offset}` : ''}`
      : `${city}${region ? ` — ${region}` : ''}${offset ? ` · UTC${offset}` : ''}`;

    return {
      value: zone,
      label,
      search: `${zone} ${city} ${region} ${curatedLabel || ''} ${offset} utc${offset}`.toLowerCase(),
      common: curated.has(zone)
    };
  });

  choiceCache = { at: now.getTime(), choices };
  return choices;
}

/**
 * Zones matching what somebody typed.
 *
 * An empty query returns the curated zones first and then the rest, so the
 * list opens on the places Kongila actually works with rather than on
 * Africa/Abidjan because it sorts first alphabetically.
 *
 * `limit` caps what the caller renders. Four hundred DOM nodes per keystroke
 * is the difference between a dropdown that feels instant and one people
 * avoid.
 */
export function searchTimeZones(
  query: string,
  options: { limit?: number; now?: Date } = {}
): TimeZoneChoice[] {
  const limit = options.limit ?? 60;
  const all = allTimeZoneChoices(options.now);
  const term = String(query || '').trim().toLowerCase();

  if (!term) {
    const common = all.filter(choice => choice.common);
    const rest = all.filter(choice => !choice.common);
    return [...common, ...rest].slice(0, limit);
  }

  const scored: Array<{ choice: TimeZoneChoice; rank: number }> = [];
  for (const choice of all) {
    const city = zoneCityLabel(choice.value).toLowerCase();
    let rank: number;

    // A city that starts with what was typed beats one that merely contains
    // it, so "lag" finds Lagos before Bislama-speaking Pago Pago.
    if (city.startsWith(term)) rank = 0;
    else if (choice.search.includes(` ${term}`)) rank = 1;
    else if (choice.search.includes(term)) rank = 2;
    else continue;

    if (choice.common) rank -= 0.5;
    scored.push({ choice, rank });
  }

  scored.sort((a, b) => a.rank - b.rank || a.choice.label.localeCompare(b.choice.label));
  return scored.slice(0, limit).map(entry => entry.choice);
}

/** The label for one zone, for showing a stored value back. */
export function timeZoneLabel(zone: string): string {
  const found = allTimeZoneChoices().find(choice => choice.value === zone);
  if (found) return found.label;
  // A stored value this runtime does not know. Show it rather than blanking
  // the field, which is how a saved preference silently disappears.
  return zone;
}
