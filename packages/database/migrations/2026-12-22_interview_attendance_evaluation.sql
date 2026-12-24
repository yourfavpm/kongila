-- Keep attendance distinct from evaluation and preserve each evaluation revision.
alter table public.interviews
  add column if not exists attendance_status text,
  add column if not exists attendance_confirmed_at timestamptz,
  add column if not exists attendance_confirmed_by text,
  add column if not exists evaluation_history jsonb not null default '[]'::jsonb;

alter table public.interviews drop constraint if exists interviews_status_check;
alter table public.interviews add constraint interviews_status_check check (status in (
  'client_requested', 'admin_reviewing', 'sent_to_talent', 'talent_accepted',
  'talent_countered', 'talent_declined', 'confirmed', 'expired', 'admin_declined',
  'cancelled', 'Completed', 'Scheduled', 'Rescheduled', 'Cancelled', 'Proposed',
  'Reschedule Requested', 'scheduled', 'pending_confirmation', 'Held', 'held',
  'No-show', 'no_show'
));

alter table public.interviews drop constraint if exists interviews_attendance_status_check;
alter table public.interviews add constraint interviews_attendance_status_check
  check (attendance_status is null or attendance_status in (
    'automatically_detected', 'manually_confirmed', 'candidate_no_show',
    'interviewer_no_show', 'both_no_show', 'unknown'
  ));
