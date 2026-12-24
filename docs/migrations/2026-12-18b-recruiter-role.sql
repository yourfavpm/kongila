-- ───────────────────────────────────────────────────────────────────────────
-- A Recruiter role, and a role constraint that matches the code
--
-- Run after 2026-12-18-operator-invitations.sql. Safe to run more than once.
--
-- Two things.
--
-- The seventh role. A talent manager carries an assigned book; a recruiter
-- works the whole supply side — every candidate, assigned or not, because
-- finding people nobody is looking after is the job. No clients, no
-- contracts, no invoices.
--
-- And users_role_check, which has been wrong since the roles were settled on
-- 2 November. It allows twelve values, four of them title-case duplicates
-- ('Super Admin' alongside 'super_admin'), and it does NOT allow 'finance' or
-- 'skill_assessor' — two of the six roles the application has been offering
-- in its role picker since. Inviting a finance operator would have been
-- refused by the database. The constraint is replaced with the seven the code
-- knows, plus 'talent' and 'client'.
-- ───────────────────────────────────────────────────────────────────────────


-- ── 1. What is actually stored, before anything changes ────────────────────

select role, count(*) as accounts
  from public.users
 group by role
 order by accounts desc;


-- ── 2. Fold the title-case duplicates onto their snake_case twin ───────────
--
-- The same person stored two ways compared unequal, which is how an
-- 'Operations Manager' and an 'ops_manager' ended up with different access.

update public.users
   set role = lower(regexp_replace(btrim(role), '\s+', '_', 'g'))
 where role in ('Super Admin', 'Account Manager', 'Talent Manager', 'Operations Manager');

update public.users set role = 'super_admin' where role = 'superadmin';
update public.users set role = 'ops_manager' where role = 'operations_manager';

-- 'admin' was a catch-all that meant nothing specific. resolveRole() has
-- treated it as ops_manager since November rather than silently granting
-- everything; this makes the stored value agree with the resolved one.
update public.users set role = 'ops_manager' where role = 'admin';


-- ── 3. The constraint the code expects ─────────────────────────────────────

alter table public.users
  drop constraint if exists users_role_check;

alter table public.users
  add constraint users_role_check check (role in (
    'talent', 'client',
    'super_admin', 'account_manager', 'talent_manager', 'recruiter',
    'ops_manager', 'finance', 'skill_assessor'));

comment on column public.users.role is
  'One of the seven operator roles, or talent/client. Defined in packages/auth/roles.ts; permissions per role in role_permissions.';


-- ── 4. Invitations can offer the new role ──────────────────────────────────

alter table public.operator_invitations
  drop constraint if exists operator_invitations_role_check;

alter table public.operator_invitations
  add constraint operator_invitations_role_check
  check (role in (
    'super_admin', 'account_manager', 'talent_manager', 'recruiter',
    'ops_manager', 'finance', 'skill_assessor'));


-- ── 5. Candidate ownership, which has never had a column ──────────────────
--
-- talent_manager_id is what decides whose book a candidate is in. The code
-- has read it from talent_profiles since 9 November — index.ts calls it "the
-- column that arrives with 2026-11-11" — and that migration was never
-- written. So the column does not exist, and until now the only place an
-- owner was ever recorded was inside the JSON envelope in the bio text.
--
-- The effect was worse than a missing feature. scopeForTalentManager
-- filtered candidates on an owner that was always null, so a talent manager
-- opening the portal saw no candidates at all — not their own, not anyone's.
-- The role has been unusable for as long as it has existed.
--
-- The column, and the owners already recorded in the envelope moved onto it.

alter table public.talent_profiles
  add column if not exists talent_manager_id text;

do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
     where constraint_name = 'talent_profiles_talent_manager_id_fkey'
       and table_name = 'talent_profiles'
  ) then
    alter table public.talent_profiles
      add constraint talent_profiles_talent_manager_id_fkey
      foreign key (talent_manager_id) references public.users(id) on delete set null;
  end if;
end $$;

comment on column public.talent_profiles.talent_manager_id is
  'The operator who owns this candidate. Null means unassigned, which every talent manager and recruiter can see so somebody can pick them up.';

-- Owners recorded in the bio envelope, moved onto the column. The envelope
-- is the JSON object the bio starts with; telemetry.talentManagerId is where
-- assignTalentManager has been writing while there was nowhere else to put
-- it. A bio that is prose rather than JSON is skipped by the guard.
update public.talent_profiles
   set talent_manager_id = (bio::jsonb -> 'telemetry' ->> 'talentManagerId')
 where talent_manager_id is null
   and bio like '{"__kongila":%'
   and (bio::jsonb -> 'telemetry' ->> 'talentManagerId') is not null;

-- An id in the envelope that is not an operator any more would fail the
-- foreign key above, so anything that did not match is cleared rather than
-- left pointing at nobody.
update public.talent_profiles
   set talent_manager_id = null
 where talent_manager_id is not null
   and talent_manager_id not in (select id from public.users);

create index if not exists talent_profiles_talent_manager_idx
  on public.talent_profiles (talent_manager_id);

grant select (talent_manager_id) on public.talent_profiles to anon, authenticated;

-- How many candidates nobody is looking after. Visible to every talent
-- manager and recruiter now rather than to nobody, so this is a worklist
-- rather than a leak.
select count(*) filter (where talent_manager_id is null) as unassigned,
       count(*)                                          as total
  from public.talent_profiles;


-- ── 6. After ───────────────────────────────────────────────────────────────

select role, count(*) as accounts
  from public.users
 group by role
 order by accounts desc;

-- Anything the new constraint would have refused. Should be empty: the
-- constraint above is validated on add, so a row that breaks it would have
-- stopped this migration rather than appearing here.
select id, email, role
  from public.users
 where role not in (
   'talent', 'client',
   'super_admin', 'account_manager', 'talent_manager', 'recruiter',
   'ops_manager', 'finance', 'skill_assessor');
