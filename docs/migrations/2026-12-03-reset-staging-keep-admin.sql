-- 2026-12-03: reset STAGING to a clean app, keeping only admin@kongila.io
--
-- STAGING ONLY (bsmwuofugczuhdbintgs). This deletes every user but the one
-- below and every record they made. It cannot be undone. Take the backup
-- first and empty the storage buckets first (see the steps you were given).
--
-- HOW TO RUN
--   1. Run it as it is. v_dry_run is true, so it changes nothing: it lists
--      every table, how many rows it has, and whether those rows would be
--      kept or deleted. Send that list for a check before going on.
--   2. Change v_dry_run to false and run it again. It either completes in
--      full or changes nothing (one transaction).
--
-- KEPT
--   - The admin account: its auth login, its users row, its role links.
--   - Platform set-up: roles, permissions, settings, skills, the assessment
--     bank, fee rules, contract templates.
--   - Published compliance templates (documents with no owner).
-- EVERYTHING ELSE in the public schema is emptied, and every other login in
-- auth.users is deleted.

do $$
declare
  v_dry_run      boolean := true;                 -- set to false to delete
  v_admin_email  text    := 'admin@kongila.io';

  v_admin_id text;
  v_admin_role text;
  v_keep text[] := array[
    'roles', 'role_permissions', 'permissions', 'platform_settings', 'settings',
    'skills', 'assessment_categories', 'assessments', 'assessment_questions',
    'fee_config', 'fee_rules', 'contract_templates', 'auth_email_otp_ip_limits'
  ];
  v_partial text[] := array['users', 'user_roles', 'documents'];
  v_todo text[];
  v_left text[];
  v_pass int := 0;
  t record;
  fk record;
  n bigint;
  v_where text;
  v_name text;
  v_progress boolean;
begin
  -- ── The admin must exist, in both places, as a super admin ──────────────
  select id::text into v_admin_id from auth.users where lower(email) = lower(v_admin_email);
  if v_admin_id is null then
    raise exception 'No login for % in auth.users. Nothing was changed.', v_admin_email;
  end if;
  select role into v_admin_role from public.users where id::text = v_admin_id;
  if v_admin_role is null then
    raise exception '% has a login but no row in public.users. Nothing was changed.', v_admin_email;
  end if;
  if lower(v_admin_role) not in ('super_admin', 'super admin') then
    raise exception '% has role "%", not super_admin. Nothing was changed.', v_admin_email, v_admin_role;
  end if;

  -- ── The list ────────────────────────────────────────────────────────────
  raise notice '%', rpad('table', 34) || rpad('rows', 10) || 'what happens';
  for t in
    select table_name::text as name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name
  loop
    execute format('select count(*) from public.%I', t.name) into n;
    raise notice '%', rpad(t.name, 34) || rpad(n::text, 10) ||
      case
        when t.name = any(v_keep) then 'KEPT (platform set-up)'
        when t.name = 'users' then 'deleted except the admin'
        when t.name = 'user_roles' then 'deleted except the admin''s'
        when t.name = 'documents' then 'deleted except compliance templates (no owner)'
        when n = 0 then 'empty already'
        else 'DELETED'
      end;
  end loop;
  select count(*) into n from auth.users where id::text <> v_admin_id;
  raise notice '%', rpad('auth.users (logins)', 34) || rpad(n::text, 10) || 'deleted except the admin';

  if v_dry_run then
    raise notice 'DRY RUN: nothing was changed. Set v_dry_run to false to delete.';
    return;
  end if;

  -- ── Rows that stay must not point at people who are going ───────────────
  -- Any foreign key from a table whose rows survive (set-up tables, the
  -- admin's own rows, compliance templates) to public.users is pointed at the
  -- admin instead, so deleting the other users cannot be blocked by it.
  for fk in
    select c.conrelid::regclass::text as tbl, a.attname::text as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.contype = 'f' and c.confrelid = 'public.users'::regclass
      and c.connamespace = 'public'::regnamespace
  loop
    if replace(fk.tbl, 'public.', '') = any(v_keep) then
      execute format('update %s set %I = $1 where %I is not null and %I::text <> $1',
        fk.tbl, fk.col, fk.col, fk.col) using v_admin_id;
    elsif replace(fk.tbl, 'public.', '') = 'documents' then
      -- only the compliance templates stay
      execute format('update public.documents set %I = $1 where user_id is null and %I is not null and %I::text <> $1',
        fk.col, fk.col, fk.col) using v_admin_id;
    end if;
  end loop;

  -- ── Delete, retrying in passes until foreign keys allow every table ──────
  select array_agg(table_name::text) into v_todo from information_schema.tables
  where table_schema = 'public' and table_type = 'BASE TABLE'
    and not (table_name::text = any(v_keep));

  loop
    v_pass := v_pass + 1;
    v_left := '{}';
    v_progress := false;
    foreach v_name in array v_todo loop
      v_where := case v_name
        when 'users' then format('where id::text <> %L', v_admin_id)
        when 'user_roles' then format('where user_id::text <> %L', v_admin_id)
        when 'documents' then 'where user_id is not null'
        else '' end;
      begin
        execute format('delete from public.%I %s', v_name, v_where);
        v_progress := true;
      exception when foreign_key_violation then
        v_left := v_left || v_name;
      end;
    end loop;
    exit when cardinality(v_left) = 0;
    if not v_progress or v_pass > 20 then
      raise exception 'These tables could not be emptied because of foreign keys: %. Nothing was changed.', v_left;
    end if;
    v_todo := v_left;
  end loop;

  -- ── Logins ──────────────────────────────────────────────────────────────
  delete from auth.users where id::text <> v_admin_id;

  raise notice 'DONE in % pass(es). Only % remains. Platform set-up and compliance templates kept.', v_pass, v_admin_email;
end $$;
