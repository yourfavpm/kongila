import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/apiFetch';
import {
  viewerTimeZone,
  timeZoneOptions,
  generateSlots,
  slotPeriod,
  SLOT_PERIODS,
  formatInstantInZone,
  formatForBothParties,
  utcToWallClock
} from '@kongila/utils';

interface RequestInterviewDrawerProps {
  currentUser: any;
  request: any;
  talent: any;
  matchId?: string;
  interviews: any[];
  defaultTimezone?: string;
  onClose: () => void;
  onRequested?: (interview: any) => void;
}

const MAX_PER_PAIR = 3;
const DURATIONS = [30, 45, 60, 90];
const FORMATS = [
  { value: 'video', label: 'Video call', hint: 'Kongila shares a joining link with both sides.' },
  { value: 'phone', label: 'Phone call', hint: 'Your Kongila team coordinates the call.' },
  { value: 'async_video', label: 'Recorded answers', hint: 'The candidate records responses to your questions.' }
];

export default function RequestInterviewDrawer({ currentUser, request, talent, matchId, interviews, defaultTimezone, onClose, onRequested }: RequestInterviewDrawerProps) {
  const localTimezone = viewerTimeZone();
  const preferredTimezone = defaultTimezone && timeZoneOptions(localTimezone).some((item: any) => item.value === defaultTimezone) ? defaultTimezone : localTimezone;
  const [timezone, setTimezone] = useState(preferredTimezone);
  const [format, setFormat] = useState('video');
  const [duration, setDuration] = useState(45);
  const [primary, setPrimary] = useState<string | null>(null);
  const [alternates, setAlternates] = useState<string[]>([]);
  const [activeDay, setActiveDay] = useState<string | null>(null);
  const [period, setPeriod] = useState<string>('morning');
  const [note, setNote] = useState('');
  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<any | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [availability, setAvailability] = useState<{ loading: boolean; availableSlots: string[]; error: string }>({ loading: true, availableSlots: [], error: '' });
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);

  const talentTimezone = talent?.timezone || talent?.timeZone || null;
  const timezoneLabel = timeZoneOptions(timezone).find((item: any) => item.value === timezone)?.label.replace(' — your timezone', '') || timezone;
  // Fifteen minutes apart, right around the clock, every day of the week.
  // The old window was nine to five on weekdays, which is no window at all
  // when the candidate is in Lagos and the client is in Los Angeles: the
  // hours it refused are often the only ones that suit both ends of a call.
  const slots = useMemo(
    () => generateSlots(timezone, { days: 14, startInDays: 0 }),
    [timezone]
  );
  const allDays = useMemo(() => {
    const byDate = new Map<string, typeof slots>();
    for (const slot of slots) byDate.set(slot.date, [...(byDate.get(slot.date) || []), slot]);
    return [...byDate.entries()].map(([date, times]) => ({ date, times }));
  }, [slots]);

  // One date at a time. checkInterviewAvailability refuses more than 100
  // proposed slots and a single day is already 96, so the fortnight cannot be
  // checked up front — and waiting on 1,344 conflict checks to see a date
  // grid was never worth it anyway.
  const selectedDay = activeDay && allDays.some(day => day.date === activeDay)
    ? activeDay
    : allDays[0]?.date || null;
  const slotsForDay = useMemo(
    () => allDays.find(day => day.date === selectedDay)?.times || [],
    [allDays, selectedDay]
  );
  useEffect(() => {
    let active = true;
    if (slotsForDay.length === 0) {
      setAvailability({ loading: false, availableSlots: [], error: '' });
      return () => { active = false; };
    }
    setAvailability({ loading: true, availableSlots: [], error: '' });
    void apiFetch('/api/interviews/availability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: request?.id, matchId: matchId || `match_${request?.id}_${talent?.id}`, talentId: talent?.id, slots: slotsForDay.map(slot => slot.iso), durationMinutes: duration })
    }).then(async response => {
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'Interview availability could not be checked.');
      if (active) setAvailability({ loading: false, availableSlots: Array.isArray(payload.availableSlots) ? payload.availableSlots : [], error: '' });
    }).catch((err: any) => {
      if (active) setAvailability({ loading: false, availableSlots: [], error: err?.message || 'Interview availability could not be checked.' });
    });
    return () => { active = false; };
  }, [slotsForDay, timezone, duration, request?.id, matchId, talent?.id, availabilityAttempt]);
  useEffect(() => {
    if (availability.loading || availability.error) return;
    if (primary && !availability.availableSlots.includes(primary)) setPrimary(null);
    setAlternates(current => current.filter(iso => availability.availableSlots.includes(iso)));
  }, [availability, primary]);
  const today = utcToWallClock(new Date().toISOString(), timezone)?.date || null;

  // Ninety-six buttons is a wall, so the day is split into the three parts a
  // person would name and one part shows at a time. A part with nothing free
  // is still shown, greyed, so the count is visible rather than hidden.
  const availableForDay = slotsForDay.filter(slot => availability.availableSlots.includes(slot.iso));
  const periods = SLOT_PERIODS.map(part => ({
    ...part,
    times: availableForDay.filter(slot => slotPeriod(slot.time) === part.key)
  }));
  // If the chosen part has nothing free, fall to the first that does rather
  // than showing an empty grid next to parts that have times in them.
  const activePeriod = periods.some(part => part.key === period && part.times.length > 0)
    ? period
    : (periods.find(part => part.times.length > 0)?.key || period);
  const timesForDay = periods.find(part => part.key === activePeriod)?.times || [];
  const chosen = [primary, ...alternates].filter(Boolean) as string[];
  const liveForPair = interviews.filter(iv =>
    String(iv.requestId) === String(request?.id)
    && String(iv.talentId) === String(talent?.id)
    && !['cancelled', 'canceled', 'talent_declined', 'admin_declined', 'declined', 'expired'].includes(String(iv.status || '').toLowerCase())
  );
  const atLimit = liveForPair.length >= MAX_PER_PAIR;
  const roleTitle = request?.title || request?.roleTitle || request?.roleDescription || 'Role';
  const selectedSlot = slots.find(slot => slot.iso === primary);

  const dayLabel = (date: string) => {
    const parsed = new Date(`${date}T12:00:00Z`);
    return {
      weekday: parsed.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' }),
      day: parsed.toLocaleDateString(undefined, { day: 'numeric', timeZone: 'UTC' }),
      month: parsed.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })
    };
  };
  const clockLabel = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: timezone });

  const toggleSlot = (iso: string) => {
    if (new Date(iso).getTime() <= Date.now()) return;
    if (primary === iso) {
      setPrimary(alternates[0] || null);
      setAlternates(alternates.slice(1));
      return;
    }
    if (alternates.includes(iso)) {
      setAlternates(alternates.filter(value => value !== iso));
      return;
    }
    if (!primary) setPrimary(iso);
    else if (alternates.length < 2) setAlternates([...alternates, iso]);
  };

  const submit = async () => {
    if (!primary || submitting) return;
    setError('');
    const chosenSlot = slots.find(slot => slot.iso === primary);
    if (!chosenSlot || new Date(chosenSlot.iso).getTime() <= Date.now()) {
      setError('That time has passed. Choose a future time and try again.');
      setStep(2);
      return;
    }
    const validAlternates = alternates.filter(iso => new Date(iso).getTime() > Date.now());
    setAlternates(validAlternates);
    setSubmitting(true);
    try {
      const response = await apiFetch('/api/interviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: request.id,
          matchId: matchId || `match_${request.id}_${talent.id}`,
          talentId: talent.id,
          talentName: talent.name,
          talentAvatar: talent.avatar || talent.profilePhotoUrl,
          clientName: currentUser?.companyName || currentUser?.name || 'Client',
          title: `Interview: ${talent.name} for ${roleTitle}`,
          interviewType: format,
          scheduledTime: chosenSlot.iso,
          timezone,
          clientTimezone: timezone,
          talentTimezone,
          date: chosenSlot.date,
          time: chosenSlot.time,
          durationMinutes: duration,
          proposedSlots: [chosenSlot.iso, ...validAlternates],
          notes: note.trim()
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `The request could not be sent (${response.status}).`);
      onRequested?.(payload.interview);
      setSent(payload.interview || {});
      setWarnings(Array.isArray(payload.warnings) ? payload.warnings : []);
    } catch (err: any) {
      setError(err?.message || 'The request could not be sent. Check the details and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const advance = () => {
    setError('');
    if (step === 1) {
      if (!selectedDay) return;
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!primary || !slots.some(slot => slot.iso === primary) || new Date(primary).getTime() <= Date.now()) {
        setPrimary(null);
        setAlternates([]);
        setError('That time has passed. Choose a future time before reviewing your request.');
        return;
      }
      setStep(3);
    }
  };

  const closeButton = <button type="button" className="interview-close" onClick={onClose} aria-label="Close interview scheduler">×</button>;
  const initials = String(talent?.name || 'Candidate').split(/\s+/).slice(0, 2).map((part: string) => part[0]).join('').toUpperCase();

  return (
    <div className="interview-scheduler-overlay" role="dialog" aria-modal="true" aria-label={`Schedule an interview with ${talent?.name || 'candidate'}`}>
      <button type="button" className="interview-scheduler-backdrop" onClick={onClose} aria-label="Close scheduler" />
      <section className="interview-scheduler-modal">
        <header className="interview-scheduler-header">
          <div><span className="interview-eyebrow">CANDIDATE CONVERSATION</span><h2>Schedule an interview</h2><p>Choose a convenient time for your conversation.</p></div>
          {closeButton}
        </header>

        <div className="interview-scheduler-layout">
          <aside className="interview-context-panel">
            <div className="interview-candidate-identity">
              {talent?.profilePhotoUrl || talent?.avatar ? <img src={talent.profilePhotoUrl || talent.avatar} alt={talent?.name || 'Candidate'} /> : <span className="interview-initials">{initials}</span>}
              <div><h3>{talent?.name || 'Candidate'}</h3><p>{talent?.title || talent?.primaryRoleCategory || 'Matched candidate'}</p></div>
            </div>
            <div className="interview-role-context"><span>ROLE</span><strong>{roleTitle}</strong>{request?.referenceNumber && <small>{request.referenceNumber}</small>}</div>
            <div className="interview-context-note"><strong>What happens next</strong><ol><li>Kongila reviews the request</li><li>The candidate confirms a time</li><li>Your team shares final details</li></ol><p>The interview is not confirmed until the candidate accepts.</p></div>
          </aside>

          <main className="interview-scheduler-main">
            {!sent && <nav className="interview-stepper" aria-label="Scheduling steps">{[{ no: 1, label: 'Choose date' }, { no: 2, label: 'Choose time' }, { no: 3, label: 'Review & send' }].map(item => <div key={item.no} className={step === item.no ? 'is-active' : step > item.no ? 'is-complete' : ''}><i>{step > item.no ? '✓' : item.no}</i><span>{item.label}</span></div>)}</nav>}

            {sent ? (
              <div className="interview-success-state" role="status">
                <div className="interview-success-mark">✓</div><span className="interview-eyebrow">REQUEST SUBMITTED</span><h3>Interview request sent!</h3>
                <p>Your Kongila team will review the proposed time and contact the candidate. This is a request; the interview is not confirmed until the candidate accepts.</p>
                <div className="interview-review-card"><span>PROPOSED TIME</span><strong>{formatInstantInZone(primary, timezone)}</strong><small>{duration} minutes · {timezoneLabel}</small>{alternates.length > 0 && <small>{alternates.length} backup time{alternates.length === 1 ? '' : 's'} included</small>}</div>
                {warnings.length > 0 && <div className="interview-warning" role="status"><strong>Request saved with a delivery note</strong><p>{warnings.join(' ')}</p></div>}
              </div>
            ) : atLimit ? (
              <div className="interview-limit-state"><strong>There is already an interview request in progress.</strong><p>You have {liveForPair.length} open interview requests with {talent?.name} for this role. Follow the current request in Interviews or contact your account manager for help.</p></div>
            ) : (
              <>
                {step === 1 && <section className="interview-step-content">
                  <div className="interview-step-title"><span>STEP 1 OF 3</span><h3>Choose a date</h3><p>Dates and times are shown in the timezone selected below.</p></div>
                  <label className="interview-zone-label">Your timezone<select value={timezone} onChange={event => { setTimezone(event.target.value); setPrimary(null); setAlternates([]); setActiveDay(null); }} aria-label="Interview timezone">{timeZoneOptions(localTimezone).map((tz: any) => <option key={tz.value} value={tz.value}>{tz.label}</option>)}</select></label>
                  <div className="interview-day-note">Interviews can be set for any time of day, any day of the week. Times run in fifteen-minute steps and we check both calendars once you pick a date.</div>
                  {allDays.length ? <div className="interview-date-grid" role="group" aria-label="Choose interview date">{allDays.map(day => { const active = selectedDay === day.date; const label = dayLabel(day.date); const isToday = day.date === today; const weekday = new Date(`${day.date}T12:00:00Z`).getUTCDay(); const weekend = weekday === 0 || weekday === 6; return <button key={day.date} type="button" aria-pressed={active} className={`interview-date-option${active ? ' is-selected' : ''}`} onClick={() => { setActiveDay(day.date); setPrimary(null); setAlternates([]); }}><span>{label.weekday}</span><strong>{label.day}</strong><small>{label.month}</small><i>{isToday ? 'Today' : weekend ? 'Weekend' : ''}</i></button>; })}</div> : <div className="interview-empty-slots">No future times are available in this scheduling window. Try another timezone or contact your Kongila team.</div>}
                  {selectedDay && <p className="interview-date-hint">Selected: {new Date(`${selectedDay}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}</p>}
                </section>}

                {step === 2 && <section className="interview-step-content">
                  <div className="interview-step-title"><span>STEP 2 OF 3</span><h3>Choose a time</h3><p>{selectedDay ? new Date(`${selectedDay}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : 'Select a date'} · {timezoneLabel}</p><button type="button" className="interview-text-action" onClick={() => setStep(1)}>Change date</button></div>
                  {!availability.loading && !availability.error && <div className="interview-period-tabs" role="group" aria-label="Part of the day">{periods.map(part => <button key={part.key} type="button" aria-pressed={activePeriod === part.key} disabled={part.times.length === 0} className={`interview-period-tab${activePeriod === part.key ? ' is-selected' : ''}`} onClick={() => setPeriod(part.key)}><strong>{part.label}</strong><small>{part.note}</small><i>{part.times.length === 0 ? 'None free' : `${part.times.length} free`}</i></button>)}</div>}
                  {availability.loading ? <div className="interview-empty-slots" role="status">Checking the candidate and client calendars…</div> : availability.error ? <div className="interview-availability-error" role="alert"><span>{availability.error}</span><button type="button" onClick={() => setAvailabilityAttempt(value => value + 1)}>Retry availability check</button></div> : <div className="interview-time-grid" role="group" aria-label="Available interview times">{timesForDay.map(slot => { const isPrimary = primary === slot.iso; const isAlternate = alternates.includes(slot.iso); const expired = new Date(slot.iso).getTime() <= Date.now(); const full = chosen.length >= 3 && !isPrimary && !isAlternate; return <button key={slot.iso} type="button" disabled={full || expired} aria-pressed={isPrimary || isAlternate} className={`interview-time-option${isPrimary ? ' is-primary' : ''}${isAlternate ? ' is-alternate' : ''}`} onClick={() => toggleSlot(slot.iso)}><span>{clockLabel(slot.iso)}</span><small>{expired ? 'Time passed' : isPrimary ? 'First choice' : isAlternate ? 'Backup time' : 'Select'}</small></button>; })}</div>}
                  {!availability.loading && !availability.error && !availableForDay.length && <div className="interview-empty-slots">No times are free on this date. Go back and choose another one.</div>}
                  {talentTimezone && primary && <p className="interview-other-zone">{formatForBothParties(primary, timezone, talentTimezone, `${talent?.name}'s local time`).other}</p>}
                  <div className="interview-setting-block"><span className="interview-field-label">Interview format</span><div className="interview-format-options">{FORMATS.map(option => <button type="button" key={option.value} aria-pressed={format === option.value} className={`interview-format-option${format === option.value ? ' is-selected' : ''}`} onClick={() => setFormat(option.value)}><strong>{option.label}</strong><small>{option.hint}</small></button>)}</div></div>
                  <div className="interview-setting-block"><span className="interview-field-label">Duration</span><div className="interview-duration-options">{DURATIONS.map(minutes => <button type="button" key={minutes} aria-pressed={duration === minutes} className={duration === minutes ? 'is-selected' : ''} onClick={() => setDuration(minutes)}>{minutes} min</button>)}</div></div>
                  <label className="interview-note-label">Anything the candidate should know <span>Optional</span><textarea value={note} onChange={event => setNote(event.target.value)} rows={3} placeholder="Who will be on the call, what you want to cover, or anything to prepare." /></label>
                  {chosen.length > 0 && <div className="interview-picked-summary"><strong>Proposed times</strong>{chosen.map((iso, index) => <span key={iso}>{index === 0 ? 'First choice' : `Backup ${index}`} · {formatInstantInZone(iso, timezone)}</span>)}</div>}
                </section>}

                {step === 3 && <section className="interview-step-content">
                  <div className="interview-step-title"><span>STEP 3 OF 3</span><h3>Review and send</h3><p>Check the details before asking your Kongila team to coordinate the interview.</p></div>
                  <div className="interview-review-card"><span>CANDIDATE</span><strong>{talent?.name}</strong><small>{talent?.title || talent?.primaryRoleCategory || 'Matched candidate'}</small><span>ROLE</span><strong>{roleTitle}</strong><small>{request?.referenceNumber || 'Request reference unavailable'}</small><span>FIRST CHOICE</span><strong>{selectedSlot ? formatInstantInZone(selectedSlot.iso, timezone) : 'Choose a time'}</strong><small>{timezoneLabel}</small><span>FORMAT & DURATION</span><strong>{FORMATS.find(item => item.value === format)?.label} · {duration} minutes</strong>{alternates.length > 0 && <><span>BACKUP TIMES</span>{alternates.map(iso => <small key={iso}>{formatInstantInZone(iso, timezone)}</small>)}</>}</div>
                  {note.trim() && <div className="interview-review-note"><span>NOTE FOR THE CANDIDATE</span><p>{note.trim()}</p></div>}
                  <button type="button" className="interview-text-action" onClick={() => setStep(2)}>Back to edit selection</button>
                </section>}
              </>
            )}
          </main>
        </div>

        <footer className="interview-scheduler-footer">
          {error && !sent && <div role="alert" className="interview-error">{error}</div>}
          {sent ? <button type="button" className="interview-submit-button" onClick={onClose}>Done</button> : atLimit ? <button type="button" className="interview-cancel-button" onClick={onClose}>Close</button> : <div className="interview-footer-actions"><button type="button" className="interview-cancel-button" onClick={onClose}>Cancel</button>{step > 1 && <button type="button" className="interview-back-button" onClick={() => { setError(''); setStep(step - 1); }}>Back</button>}{step < 3 ? <button type="button" className="interview-submit-button" onClick={advance} disabled={(step === 1 && (availability.loading || Boolean(availability.error) || !selectedDay)) || (step === 2 && (availability.loading || Boolean(availability.error) || !primary))}>Continue <span>→</span></button> : <button type="button" className="interview-submit-button" onClick={submit} disabled={!primary || submitting}>{submitting ? 'Sending request…' : 'Send interview request'}</button>}</div>}
        </footer>
      </section>
    </div>
  );
}
