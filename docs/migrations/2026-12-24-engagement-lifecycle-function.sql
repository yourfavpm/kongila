-- ============================================================================
-- The engagement lifecycle pass: create the function that was never created
--
-- Run on staging first. It creates one function and changes no data. Safe to
-- run more than once.
--
-- Why it is needed.
--
-- `advance_engagement_lifecycle` is in 2026-11-19_engagement_lifecycle.sql and
-- is not in the database — `select public.advance_engagement_lifecycle(...)`
-- answers 42883, no such function. Its sibling from the same file,
-- `activate_contract_engagement`, is there and works, so that migration was
-- applied in part or applied before this function was added to it.
--
-- What it does, and why the gap matters. Activating a contract whose start
-- date is in the future is the normal case: the assignment is created as
-- `pending_start` and the contract deliberately stays `fully_signed`, because
-- the work has not begun. This is the function that moves both on the morning
-- it does. Without it a contract activated ahead of its start date never
-- becomes active at all — the engagement shows under active work, because
-- those views count `pending_start` as live, while the contract module, the
-- client portal and the Activate button go on reading `fully_signed`.
--
-- It also ends placements whose guarantee period has run out with the
-- activation fee paid, which is the other half of the same pass.
--
-- Nothing calls it until the nightly cron change ships alongside this.
-- ============================================================================

begin;

-- ── Before: every table and column the function touches ─────────────────────
--
-- A function body is not checked against the schema when it is created, only
-- when it runs. Without this the file would report success and the first
-- nightly run would fail on a missing column, at 2am, where nobody sees it.
do $$
declare
  missing text[] := '{}';
  needed text[][] := array[
    ['assignments','status'], ['assignments','updated_at'], ['assignments','start_date'],
    ['assignments','contract_id'], ['assignments','engagement_group_id'],
    ['assignments','service_line'], ['assignments','guarantee_end_date'],
    ['assignments','talent_id'], ['assignments','ended_reason'],
    ['contracts','status'], ['contracts','updated_at'],
    ['engagement_groups','status'], ['engagement_groups','updated_at'],
    ['invoices','contract_id'], ['invoices','invoice_trigger'], ['invoices','status'],
    ['talent_profiles','status']
  ];
  i int;
begin
  for i in 1 .. array_length(needed, 1) loop
    if not exists (
      select 1 from information_schema.columns
       where table_schema = 'public'
         and table_name = needed[i][1]
         and column_name = needed[i][2]
    ) then
      missing := missing || (needed[i][1] || '.' || needed[i][2]);
    end if;
  end loop;

  if array_length(missing, 1) is not null then
    raise exception 'Not applied. These columns are missing: %. Run 2026-11-19_engagement_lifecycle.sql first.',
      array_to_string(missing, ', ');
  end if;
end $$;

create or replace function public.advance_engagement_lifecycle(p_today date)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  started_contract_ids text[];
  started_group_ids text[];
  converted_contract_ids text[];
  converted_talent_ids text[];
begin
  with started as (
    update public.assignments set status = 'active', updated_at = now()
    where status = 'pending_start' and start_date <= p_today
    returning contract_id, engagement_group_id
  )
    select coalesce(array_agg(distinct contract_id::text) filter (where contract_id is not null), '{}'),
         coalesce(array_agg(distinct engagement_group_id::text) filter (where engagement_group_id is not null), '{}')
    into started_contract_ids, started_group_ids from started;

  if cardinality(started_contract_ids) > 0 then
    update public.contracts set status = 'active', updated_at = now()
      where id::text = any(started_contract_ids) and status = 'fully_signed';
  end if;
  if cardinality(started_group_ids) > 0 then
    update public.engagement_groups set status = 'active', updated_at = now()
      where id = any(started_group_ids) and status = 'pending_start';
  end if;

  with converted as (
    update public.assignments a set status = 'ended', ended_reason = 'converted', updated_at = now()
    where a.service_line = 'placement' and a.status = 'active'
      and a.guarantee_end_date < p_today
      and exists (select 1 from public.invoices i where i.contract_id = a.contract_id
        and i.invoice_trigger = 'placement_activation' and i.status = 'paid')
    returning a.contract_id, a.talent_id
  )
    select coalesce(array_agg(distinct contract_id::text), '{}'), coalesce(array_agg(distinct talent_id::text), '{}')
    into converted_contract_ids, converted_talent_ids from converted;

  if cardinality(converted_contract_ids) > 0 then
    update public.contracts set status = 'ended', updated_at = now()
      where id::text = any(converted_contract_ids) and status in ('fully_signed','active');
  end if;
  if cardinality(converted_talent_ids) > 0 then
    update public.talent_profiles set status = 'placed_externally'
      where id::text = any(converted_talent_ids) and status in ('active','assigned');
  end if;

  return jsonb_build_object('started', cardinality(started_contract_ids),
    'converted', cardinality(converted_contract_ids));
end
$fn$;

-- Only the server may run it. It writes to contracts, assignments and talent
-- profiles, and the service role is the only caller there will ever be.
revoke all on function public.advance_engagement_lifecycle(date) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.advance_engagement_lifecycle(date) to service_role;
  end if;
end $$;

-- ── Check it landed, without touching a row ─────────────────────────────────
--
-- Called with a date before any record exists, so nothing matches and nothing
-- moves. It proves the body compiles against the real schema, which is the
-- thing that cannot be checked at creation time.
do $$
declare
  result jsonb;
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'advance_engagement_lifecycle'
  ) then
    raise exception 'Not applied: the function was not created.';
  end if;

  select public.advance_engagement_lifecycle(date '1900-01-01') into result;
  if coalesce((result ->> 'started')::int, -1) <> 0
     or coalesce((result ->> 'converted')::int, -1) <> 0 then
    raise exception 'Unexpected: the dry run moved something (%).', result;
  end if;

  raise notice 'advance_engagement_lifecycle created and verified against the live schema.';
end $$;

commit;
