-- Kongila: interview reminders measured in minutes, not whole hours.
--
-- The delivery ledger keyed each reminder by `lead_hours`, an integer of at
-- least 1. That made a fifteen-minute reminder and a reminder at the moment
-- the call begins impossible to represent, let alone store. This widens the
-- ledger to minutes and carries the existing rows across, so a reminder
-- already sent is not sent a second time after the change.
--
-- Safe to run more than once. Nothing is dropped that holds data.

begin;

do $$
begin
  if to_regclass('public.interview_reminder_deliveries') is null then
    raise exception 'interview_reminder_deliveries does not exist. Run 2026-12-23_settings_centre.sql first.';
  end if;
end $$;

-- 0 is a real lead: a reminder as the interview starts. 43200 minutes is the
-- 720 hours the old check allowed.
alter table public.interview_reminder_deliveries
  add column if not exists lead_minutes integer;

update public.interview_reminder_deliveries
   set lead_minutes = lead_hours * 60
 where lead_minutes is null
   and lead_hours is not null;

-- A row with neither is meaningless, and there should be none. Fail loudly
-- rather than letting a null through into the key below.
do $$
declare orphaned integer;
begin
  select count(*) into orphaned
    from public.interview_reminder_deliveries
   where lead_minutes is null;
  if orphaned > 0 then
    raise exception '% delivery rows have no lead time and cannot be keyed.', orphaned;
  end if;
end $$;

alter table public.interview_reminder_deliveries
  alter column lead_minutes set not null;

alter table public.interview_reminder_deliveries
  drop constraint if exists interview_reminder_deliveries_lead_minutes_check;
alter table public.interview_reminder_deliveries
  add constraint interview_reminder_deliveries_lead_minutes_check
  check (lead_minutes between 0 and 43200);

-- lead_hours stays, holding what it always held, but stops being required:
-- a fifteen-minute reminder has no whole number of hours to put in it.
alter table public.interview_reminder_deliveries
  alter column lead_hours drop not null;
alter table public.interview_reminder_deliveries
  drop constraint if exists interview_reminder_deliveries_lead_hours_check;

-- The key moves to minutes. Dropping the old one first, because a row can
-- satisfy both and the pair would then disagree about what is a duplicate.
alter table public.interview_reminder_deliveries
  drop constraint if exists interview_reminder_deliveries_unique_window;
alter table public.interview_reminder_deliveries
  drop constraint if exists interview_reminder_deliveries_unique_minutes;
alter table public.interview_reminder_deliveries
  add constraint interview_reminder_deliveries_unique_minutes
  unique (interview_id, lead_minutes);

comment on column public.interview_reminder_deliveries.lead_minutes is
  'Minutes before the interview this reminder was for. 0 means as it started.';
comment on column public.interview_reminder_deliveries.lead_hours is
  'Legacy. Whole hours, kept for rows written before reminders moved to minutes.';

-- The configured reminder times, in minutes: a day before, an hour before,
-- a quarter of an hour before, and as it starts.
insert into public.platform_settings (key, value, description, category)
values (
  'reminder_minutes_before',
  '[1440, 60, 15, 0]'::jsonb,
  'When to remind both parties about an interview, in minutes before it starts. 0 sends one as it begins. Replaces reminder_hours_before.',
  'notifications'
)
on conflict (key) do nothing;

commit;
