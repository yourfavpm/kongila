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


-- ── 5. Candidate ownership ─────────────────────────────────────────────────
--
-- talent_manager_id is what decides whose book a candidate is in, and a
-- recruiter can hold one too — that is what lets them work a new applicant
-- through early vetting before handing them over.
--
-- An unassigned candidate is now visible to every talent manager rather than
-- to nobody, so this is no longer a candidate nobody can see. It is still
-- worth knowing how many there are.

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
