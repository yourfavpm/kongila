-- ============================================================================
-- Interview lifecycle: the columns and statuses interviewService.ts already
-- writes, and the database does not have.
--
-- Why this exists
-- ---------------
-- packages/database/interviewService.ts carries a full interview lifecycle:
-- sending a request to a candidate, countering, confirming, marking an
-- interview held or not held, recording attendance, and recording an
-- evaluation with its history. An audit of every column that file writes to
-- `interviews` against the base schema and every migration in docs/migrations
-- found thirteen it writes and the table does not have, and two statuses it
-- stores that interviews_status_check does not permit.
--
-- Postgres fails the whole statement on the first unknown column, so these
-- are not degraded features. Each one is an operation that cannot complete:
--
--   recordInterviewEvaluation  -> evaluation_history            (42703)
--   completeInterview          -> attendance_status, and the    (42703)
--                                 status 'held'                 (23514)
--   requestReschedule          -> reschedule_requested_at/_by   (42703)
--   decideCounterOffer         -> proposed_time/_timezone       (42703)
--   scheduleInterview          -> scheduled_timezone            (42703)
--   the reminder cron          -> reminder_24h/1h_sent_at       (42703)
--
-- Everything here is IF NOT EXISTS, so it is safe to run whether or not some
-- of it was applied by hand in the Supabase console.
--
-- Run on staging first, then production. No data is rewritten.
-- ============================================================================

begin;

-- ── The columns ─────────────────────────────────────────────────────────────

alter table public.interviews
  -- When an interview is scheduled, the zone its wall clock belongs to.
  -- Without it, a stored date and time means nothing on its own: the same
  -- "2:00 pm" is a different instant for the candidate and the client.
  add column if not exists scheduled_timezone text,

  -- When the candidate answered the invitation, accepting or declining.
  -- Nothing recorded this, so an interview the candidate had accepted
  -- showed a history that stopped at "invitation sent": the acceptance that
  -- put it in the diary was the one step missing from the record of it.
  add column if not exists talent_responded_at timestamptz,

  -- A time put forward but not yet agreed, held separately from
  -- scheduled_time so that an offer in flight never looks like a booking.
  add column if not exists proposed_time timestamptz,
  add column if not exists proposed_timezone text,

  -- Who asked for a move and when. reschedule_requested (boolean) already
  -- existed and records only that somebody did.
  add column if not exists reschedule_requested_at timestamptz,
  add column if not exists reschedule_requested_by text,
  -- The time an interview was moved away from, so the history reads as a
  -- change rather than as a booking that was always at the new time.
  add column if not exists rescheduled_from timestamptz,

  -- Reminders. Nullable on purpose: null means not sent, which is not the
  -- same as sent at the epoch, and the cron reads these to avoid sending
  -- the same reminder twice.
  add column if not exists reminder_24h_sent_at timestamptz,
  add column if not exists reminder_1h_sent_at timestamptz,

  -- Did it happen. 'manually_confirmed' is an operator saying so, which is
  -- the only source this platform has: see the note on attendance below.
  add column if not exists attendance_status text,
  add column if not exists attendance_confirmed_at timestamptz,
  add column if not exists attendance_confirmed_by text,

  -- Every evaluation recorded against the interview, newest appended, so a
  -- changed recommendation does not erase the one before it.
  add column if not exists evaluation_history jsonb not null default '[]'::jsonb;

comment on column public.interviews.attendance_status is
  'How we know whether the interview took place. manually_confirmed = an operator said so. '
  'The public Jitsi instance this platform generates rooms on emits no webhooks, so there is '
  'no automatic attendance signal; a generated meeting link says a room exists, never that '
  'anybody joined it.';

comment on column public.interviews.evaluation_history is
  'Append-only list of recorded evaluations: recommendation, notes, who and when.';

-- ── The statuses ────────────────────────────────────────────────────────────
--
-- interviewStageToDb() can store 'held' and 'no_show'. Neither is permitted
-- by interviews_status_check in either of the two versions that exist in
-- docs/migrations, so marking an interview held is refused by the database.
--
-- The replacement is the union of everything already allowed plus those two,
-- so no stored row becomes illegal. The duplicate spellings (Completed and
-- completed, Cancelled and cancelled) are kept deliberately: rows exist in
-- both, and normalizeInterviewStage() reads either.

do $$
declare
  stray text;
begin
  select string_agg(distinct quote_literal(status), ', ')
    into stray
  from public.interviews
  where status is not null
    and status not in (
      'client_requested', 'admin_reviewing', 'sent_to_talent', 'talent_accepted',
      'talent_countered', 'talent_declined', 'confirmed', 'expired',
      'admin_declined', 'cancelled', 'Cancelled', 'completed', 'Completed',
      'Scheduled', 'scheduled', 'Rescheduled', 'Proposed', 'Reschedule Requested',
      'pending_confirmation', 'held', 'no_show'
    );

  if stray is not null then
    raise exception
      'interviews holds status values the new constraint would reject: %. '
      'Decide what each should become before running this.', stray;
  end if;
end $$;

alter table public.interviews drop constraint if exists interviews_status_check;

alter table public.interviews add constraint interviews_status_check check (status in (
  -- the request, and operations looking at it
  'client_requested', 'admin_reviewing',
  -- with the candidate
  'sent_to_talent', 'talent_accepted', 'talent_countered', 'talent_declined',
  -- agreed
  'confirmed',
  -- it happened, or it did not
  'held', 'no_show',
  -- finished
  'completed', 'Completed',
  -- it is not going ahead
  'admin_declined', 'cancelled', 'Cancelled', 'expired',
  -- legacy spellings still present in stored rows
  'Scheduled', 'scheduled', 'Rescheduled', 'Proposed', 'Reschedule Requested',
  'pending_confirmation'
));

-- An operator opening the board reads it by status and by date.
create index if not exists idx_interviews_status on public.interviews (status);
create index if not exists idx_interviews_scheduled_time on public.interviews (scheduled_time);

commit;

-- ── Did it work ─────────────────────────────────────────────────────────────

do $$
declare
  missing text;
begin
  select string_agg(c, ', ')
    into missing
  from unnest(array[
    'scheduled_timezone', 'talent_responded_at', 'proposed_time', 'proposed_timezone',
    'reschedule_requested_at', 'reschedule_requested_by', 'rescheduled_from',
    'reminder_24h_sent_at', 'reminder_1h_sent_at',
    'attendance_status', 'attendance_confirmed_at', 'attendance_confirmed_by',
    'evaluation_history'
  ]) as c
  where not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'interviews' and column_name = c
  );

  if missing is not null then
    raise exception 'these columns are still missing: %', missing;
  end if;

  -- The constraint must accept 'held', or completeInterview still fails.
  if not exists (
    select 1 from pg_constraint
    where conname = 'interviews_status_check'
      and pg_get_constraintdef(oid) like '%''held''%'
  ) then
    raise exception 'interviews_status_check does not permit held';
  end if;

  raise notice 'interviews: 13 columns present, status check permits held and no_show.';
end $$;
