-- ============================================================================
-- Skill assessments: close direct browser access to the six tables
--
-- Run on staging first. Nothing is dropped, no row is touched, and a re-run
-- is harmless.
--
-- Why it is needed.
--
-- talent_assessments_migration.sql ends with DISABLE ROW LEVEL SECURITY and
-- GRANT ALL ... TO anon, authenticated on all six assessment tables.
--
-- 2026-12-02b-lock-browser-writes.sql revoked insert, update and delete on
-- every table in the schema, so the write half of that grant is already
-- closed. What it could not close is reading: it kept read policies
-- deliberately, and these six tables have row level security switched off, so
-- there is no policy to narrow what a read returns. The SELECT privilege
-- stands on its own.
--
-- `anon` is the key that ships inside the browser bundle. So as things stand
-- anyone who loads the site can read:
--
--   * assessment_questions, correct_answer column included, which is the
--     answer key to every assessment in the system;
--   * talent_skill_assessments and skill_assessment_results, which hold every
--     candidate's answers, scores and reviewer notes.
--
-- Nothing in the product relies on that access. Every query against these
-- tables runs in a Next.js API route through getSupabaseClient(), which uses
-- SUPABASE_SERVICE_ROLE_KEY on the server. The service role bypasses row
-- level security, so enabling it here costs the application nothing. There is
-- no supabase.from( or createClient( call in any .tsx file in the repository,
-- so no browser code loses a query it was making.
--
-- No policies are created. With RLS enabled and no policy, the browser roles
-- read zero rows, which is the intent. A policy would be the thing to add if
-- a candidate's portal ever queried its own rows directly; today it does not.
-- ============================================================================

do $$
declare
  t text;
  tables text[] := array[
    'assessments',
    'assessment_categories',
    'assessment_questions',
    'assessment_assignments',
    'skill_assessment_results',
    'talent_skill_assessments'
  ];
  missing text[] := '{}';
begin
  -- Abort rather than half-apply if one of the tables is not there. A partial
  -- run that left two tables open would be worse than no run, because the
  -- verification at the bottom would be the only thing to catch it.
  foreach t in array tables loop
    if to_regclass('public.' || t) is null then
      missing := missing || t;
    end if;
  end loop;

  if array_length(missing, 1) is not null then
    raise exception 'Not applied. These tables are missing: %. Run talent_assessments_migration.sql first.',
      array_to_string(missing, ', ');
  end if;

  foreach t in array tables loop
    execute format('alter table public.%I enable row level security', t);

    -- Revoke only from roles that exist. On a local database without the
    -- Supabase roles this would otherwise fail on a name rather than do
    -- nothing, which is the behaviour we want for a re-run anywhere.
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on table public.%I from anon', t);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on table public.%I from authenticated', t);
    end if;
  end loop;
end $$;

-- ── Check it landed ─────────────────────────────────────────────────────────
-- Fails loudly rather than reporting success on a database where it did not
-- take. Run the file again after fixing whatever it names.
do $$
declare
  rls_off int;
  grants_left int;
begin
  select count(*) into rls_off
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in ('assessments', 'assessment_categories', 'assessment_questions',
                       'assessment_assignments', 'skill_assessment_results',
                       'talent_skill_assessments')
     and c.relrowsecurity = false;

  select count(*) into grants_left
    from information_schema.role_table_grants
   where table_schema = 'public'
     and table_name in ('assessments', 'assessment_categories', 'assessment_questions',
                        'assessment_assignments', 'skill_assessment_results',
                        'talent_skill_assessments')
     and grantee in ('anon', 'authenticated');

  if rls_off > 0 or grants_left > 0 then
    raise exception 'Not applied: % table(s) still without row level security, % grant(s) still held by anon or authenticated.',
      rls_off, grants_left;
  end if;

  raise notice 'Assessment tables closed: row level security on all six, no anon or authenticated grants.';
end $$;
