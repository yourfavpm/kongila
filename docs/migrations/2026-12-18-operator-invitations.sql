-- ───────────────────────────────────────────────────────────────────────────
-- Operator invitations, and an admin portal that can accept them
--
-- Run in the Supabase SQL editor, staging first. Safe to run more than once.
--
-- Inviting an operator called supabase.auth.admin.generateLink({type:
-- 'invite'}), which mints a link to Supabase's own verify endpoint —
-- https://<project>.supabase.co/auth/v1/verify?token=…&redirect_to=… — and
-- that is the link the invited person received. It only ever reaches the
-- admin portal if the redirect is on the project's allow-list and its Site
-- URL is set, which the new production project's never were, so the
-- invitation landed on a Supabase page instead of on Kongila.
--
-- Depending on a setting in somebody's dashboard for an email to work is the
-- real problem; the missing setting was only how it showed up. An invitation
-- is now a row and a signed link to the admin portal's own signup page, the
-- same shape as a client's team invitation, and nothing outside this
-- codebase decides where it goes.
--
-- The auth account is created when the invited person signs up, not when the
-- invitation is sent. generateLink created one immediately, so a withdrawn or
-- never-accepted invitation left an auth user behind with no way to reach it.
-- ───────────────────────────────────────────────────────────────────────────


-- ── 1. Invitations ─────────────────────────────────────────────────────────

create table if not exists public.operator_invitations (
  id                   varchar(255) primary key default (gen_random_uuid())::text,
  email                text         not null,
  -- One of the six in packages/auth/roles.ts. The role is what the account
  -- is created with, so it is fixed when the invitation is sent rather than
  -- chosen by whoever opens the link.
  role                 text         not null,
  name                 text,
  status               text         not null default 'pending',
  invited_by_user_id   varchar(255),
  expires_at           timestamptz  not null,
  accepted_at          timestamptz,
  accepted_by_user_id  varchar(255),
  revoked_at           timestamptz,
  revoked_by_user_id   varchar(255),
  last_sent_at         timestamptz,
  send_count           integer      not null default 0,
  created_at           timestamptz  not null default now(),
  updated_at           timestamptz  not null default now(),

  constraint operator_invitations_status_check
    check (status in ('pending', 'accepted', 'revoked')),
  constraint operator_invitations_role_check
    check (role in (
      'super_admin', 'account_manager', 'talent_manager',
      'ops_manager', 'finance', 'skill_assessor'))
);

comment on table public.operator_invitations is
  'Invitations into the Kongila admin portal. The signed token in the link carries the same facts; this row is what makes an invitation visible, repeatable and revocable, and what acceptance checks so a withdrawn link stops working. Rules in packages/auth/teamInvitations.ts.';

-- One live invitation per address. A second would mean two working links,
-- possibly at different roles, and whichever was clicked would decide what
-- the person could do.
create unique index if not exists operator_invitations_one_live_per_email
  on public.operator_invitations (lower(email))
  where status = 'pending';

create index if not exists operator_invitations_status_idx
  on public.operator_invitations (status, created_at desc);

create or replace function public.operator_invitations_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists operator_invitations_touch on public.operator_invitations;
create trigger operator_invitations_touch
  before update on public.operator_invitations
  for each row execute function public.operator_invitations_touch();


-- ── 2. Grants ──────────────────────────────────────────────────────────────
--
-- Nothing for the browser, not even select. A row here names an address and
-- the role it was offered at, which is a map of who is about to be able to do
-- what. The pending list is served by /api/users, behind users.manage.
--
-- 2026-12-02b set a default privilege granting select on every new table in
-- this schema to anon and authenticated, so without the revoke below this
-- table would be readable by anyone signed in, including every candidate.

alter table public.operator_invitations enable row level security;

revoke all on public.operator_invitations from anon, authenticated;

grant all on public.operator_invitations to postgres, service_role;


-- ── 3. Operators who were invited and never arrived ────────────────────────
--
-- generateLink created the auth user and the public.users row at the moment
-- of inviting, both marked active. An invitation that was never accepted
-- therefore looks exactly like a working operator account: it is in the
-- operators list, it can be assigned work, and nobody can tell from the row
-- that no password was ever set.
--
-- This lists them. It changes nothing, because whether an account that has
-- never signed in should be removed is a judgement about people, not a
-- migration. Match on an auth user with no last_sign_in_at.

-- a.id is uuid and u.id is varchar(255), so the join needs the cast. The two
-- hold the same value and always have; only their declared types differ.
select u.id, u.email, u.role, u.created_at, a.last_sign_in_at, a.invited_at
  from public.users u
  join auth.users a on a.id::text = u.id
 where u.role in (
         'super_admin', 'account_manager', 'talent_manager',
         'ops_manager', 'finance', 'skill_assessor')
   and a.last_sign_in_at is null
 order by u.created_at;


-- ── 4. After ───────────────────────────────────────────────────────────────

select grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name = 'operator_invitations'
   and grantee in ('anon', 'authenticated');
