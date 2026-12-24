-- Kongila: a direct hire states the take-home as well as the gross.
--
-- An offer carried `annual_salary` alone, so a candidate deciding whether to
-- leave a job was shown a yearly gross figure and left to guess at what
-- reaches their account each month. The client knows that number; this is
-- where they put it.
--
-- Entered, not derived. PAYE, pension and employer-specific deductions vary
-- enough that a twelfth of the gross less a guessed rate would be a figure
-- nobody agreed to.
--
-- Only direct hire uses it. On the other service lines Kongila pays the
-- candidate and payroll computes the net from the rate less commission.
--
-- Safe to run more than once.

begin;

do $$
begin
  if to_regclass('public.offers') is null then
    raise exception 'public.offers does not exist.';
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'offers' and column_name = 'annual_salary'
  ) then
    raise exception 'offers.annual_salary is missing, so this offer table predates service-line pricing.';
  end if;
end $$;

alter table public.offers
  add column if not exists monthly_net_salary numeric(14,2);

alter table public.offers
  drop constraint if exists offers_monthly_net_salary_positive;
alter table public.offers
  add constraint offers_monthly_net_salary_positive
  check (monthly_net_salary is null or monthly_net_salary > 0);

comment on column public.offers.monthly_net_salary is
  'Direct hire only. What the candidate takes home each month after deductions, in the offer currency. Stated by the client, never derived from annual_salary.';

commit;
