-- 2026-12-02b: the browser reads; only the server writes
--
-- Run in the Supabase SQL editor of the Kongila project, after
-- 2026-12-02-security-hardening.sql. Safe to run more than once.
--
-- Why
--
-- Every write in both portals goes through the API, which uses the service
-- role. Nothing in the browser inserts, updates or deletes a table row. But
-- the tables still granted those rights to signed-in users, and several RLS
-- policies let a person update "their own" row with no limit on which
-- columns. In Postgres an UPDATE policy without WITH CHECK reuses its USING
-- clause, which only stops a row moving to another owner; every other column
-- is fair game. With the public anon key and a session, from the browser
-- console, that allowed:
--
--   users            set role = 'super_admin' (the server trusts this column)
--   client_profiles  set organization_id to another company, and be scoped
--                    into its contracts, invoices and candidates
--   talent_profiles  set vetting_stage / vetting_status / grade: pass vetting
--   talent_requests  change status and internal fields of a request
--   organizations    change account manager and contact fields
--   request_activity_logs  insert invented history
--
-- Removing the write privileges closes all of these at once and cannot break
-- a screen, because no screen uses them. Read policies are kept: realtime
-- and any direct read still go through them.

-- ── 0. Before: what is open now (read-only, run on its own to see) ─────────
--
-- select table_name, privilege_type
-- from information_schema.role_table_grants
-- where table_schema = 'public' and grantee in ('anon', 'authenticated')
--   and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
-- order by 1, 2;

-- ── 1. No writes from the browser, on any table, now or later ──────────────

revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;
revoke update on all sequences in schema public from anon, authenticated;

alter default privileges in schema public
  revoke insert, update, delete, truncate on tables from anon, authenticated;

-- ── 2. Remove the write policies, which now grant nothing ──────────────────
--
-- Left in place they would read as if self-service writes were intended,
-- and would come back to life if someone re-granted a privilege.

drop policy if exists "Allow authenticated users to insert their client profile" on public.client_profiles;
drop policy if exists "Allow authenticated users to update their client profile" on public.client_profiles;
drop policy if exists "Admins can insert interviews" on public.interviews;
drop policy if exists "Allow admins to insert matches" on public.matches;
drop policy if exists "Allow admins to update matches" on public.matches;
drop policy if exists "Allow admins to update any organization" on public.organizations;
drop policy if exists "Allow authenticated users to insert organizations" on public.organizations;
drop policy if exists "Allow authenticated users to update their organizations" on public.organizations;
drop policy if exists "Clients can insert logs for their own requests" on public.request_activity_logs;
drop policy if exists "Allow authenticated users to insert their talent profile" on public.talent_profiles;
drop policy if exists "Allow authenticated users to update their talent profile" on public.talent_profiles;
drop policy if exists "Allow admins to update any talent requests" on public.talent_requests;
drop policy if exists "Allow authenticated users to insert their talent requests" on public.talent_requests;
drop policy if exists "Allow authenticated users to update their talent requests" on public.talent_requests;
drop policy if exists "Allow authenticated users to update their user record" on public.users;
drop policy if exists "users_insert_self_unprivileged" on public.users;

-- ── 3. Reads that were open to the anon role ───────────────────────────────
--
-- This one applied to `public`, which includes signed-out visitors. The
-- anon role has no table privileges (2026-11-04e), so it was not reachable,
-- but the policy should say signed-in only.

drop policy if exists "Clients can view logs for their own requests" on public.request_activity_logs;
create policy "Clients can view logs for their own requests" on public.request_activity_logs
  for select to authenticated
  using (exists (
    select 1 from public.talent_requests tr
    where (tr.id)::text = (request_activity_logs.request_id)::text
      and tr.client_id = (auth.uid())::text
  ));

-- ── 4. After: this should return no rows ───────────────────────────────────
--
-- select table_name, grantee, privilege_type
-- from information_schema.role_table_grants
-- where table_schema = 'public' and grantee in ('anon', 'authenticated')
--   and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');
