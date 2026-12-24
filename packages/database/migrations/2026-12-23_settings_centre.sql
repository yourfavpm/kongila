-- Kongila settings centre: durable, idempotent interview reminder delivery.
-- Proposed migration. Review and apply through the normal database release process.

create table if not exists public.interview_reminder_deliveries (
  id uuid primary key default gen_random_uuid(),
  interview_id text not null,
  lead_hours integer not null check (lead_hours between 1 and 720),
  status text not null default 'processing'
    check (status in ('processing', 'sent', 'failed')),
  recipients integer not null default 0 check (recipients >= 0),
  sent_count integer not null default 0 check (sent_count >= 0),
  error text,
  attempted_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint interview_reminder_deliveries_unique_window unique (interview_id, lead_hours)
);

create index if not exists interview_reminder_deliveries_status_idx
  on public.interview_reminder_deliveries (status, attempted_at desc);

alter table public.interview_reminder_deliveries enable row level security;
revoke all on public.interview_reminder_deliveries from anon, authenticated;

comment on table public.interview_reminder_deliveries is
  'Idempotency and delivery history for configured interview reminder windows. Written by the server only.';

-- A payout day is planning metadata for a generated payroll run. It does not
-- submit payments; finance staff continue to approve and settle the run.
alter table public.kongila_payroll_runs
  add column if not exists payout_date date;

-- Registration is the first feature-flag group with real enforcement in the
-- signup and account-provision APIs. Other module controls remain owned by
-- their existing workflows until enforcement is implemented there.
alter table public.platform_settings
  drop constraint if exists platform_settings_category_check;
alter table public.platform_settings
  add constraint platform_settings_category_check check (category in (
    'general', 'finance', 'vetting', 'notifications', 'interviews', 'feature-management'));

insert into public.platform_settings (key, value, description, category)
values (
  'feature_flags',
  '{"talent_registration":true,"client_registration":true}'::jsonb,
  'Controls public talent and client registration. Invited client team members remain eligible to join by invitation.',
  'feature-management'
)
on conflict (key) do nothing;

update public.platform_settings
set description = 'Default currency for newly created offers when a currency is not explicitly selected. Existing offers and financial records keep their stored currency.'
where key = 'default_currency';

update public.platform_settings
set description = 'Planned payout day stored on newly generated payroll runs. Payroll approval and payment execution remain manual.'
where key = 'payout_day_of_month';

update public.platform_settings
set description = 'When disabled, submitting a Grade B candidate requires a recorded operator override reason. When enabled, the matching API accepts Grade B submissions without that reason.'
where key = 'grade_b_deployable';
