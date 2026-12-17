-- ───────────────────────────────────────────────────────────────────────────
-- Client workspaces: real access levels, and invitations that exist
--
-- Run in the Supabase SQL editor, staging first. Safe to run more than once.
--
-- Two things were wrong with a client's own team.
--
-- The access level was three free-text strings written at signup and read by
-- nothing. 'Full Access', 'Billing Only' and 'View Only' went into
-- client_profiles.permission_level, and no route, no scope function and no
-- screen ever looked at them. Somebody invited as View Only could raise a
-- hiring request, shortlist a candidate, extend an offer and sign a contract.
-- Section 2 renames the stored values onto the four roles in
-- packages/auth/clientRoles.ts, which the server now enforces.
--
-- The invitation was a signed token and nothing else. There was no record of
-- it, so the person who sent it could not see it, send it again, or stop it.
-- A colleague who left the following week still held a working link into the
-- company account for the rest of its seven days, and nobody could tell.
-- Section 3 gives an invitation a row.
--
-- Nothing here grants the browser a write. Every change goes through an API
-- route that checks the caller's role first, the same as every other table
-- since 2026-12-02b-lock-browser-writes.sql.
-- ───────────────────────────────────────────────────────────────────────────


-- ── 1. Columns the team screen needs ───────────────────────────────────────

alter table public.client_profiles
  add column if not exists permission_level    text,
  add column if not exists settings            jsonb,
  -- Who brought this person in, and when they actually joined. The team list
  -- showed a position and nothing else, so an administrator looking at six
  -- colleagues could not tell which of them they had invited themselves.
  add column if not exists invited_by_user_id  varchar(255),
  add column if not exists joined_at           timestamptz,
  -- Removal is a tombstone, not a delete. A removed colleague's requests,
  -- offers and signatures are still part of the company's history, and the
  -- foreign keys that hold them would stop the delete anyway.
  add column if not exists removed_at          timestamptz,
  add column if not exists removed_by_user_id  varchar(255);

comment on column public.client_profiles.permission_level is
  'Client workspace role: admin, hiring_manager, billing or viewer. Defined in packages/auth/clientRoles.ts.';
comment on column public.client_profiles.removed_at is
  'Set when a colleague is removed from the company. A row with this set is not a member and is scoped out of every read.';

alter table public.organizations
  add column if not exists primary_contact_user_id varchar(255);

comment on column public.organizations.primary_contact_user_id is
  'The member who holds the account. Only this person can hand it over or remove another administrator.';


-- ── 2. The three strings become four roles ─────────────────────────────────
--
-- Matched case-insensitively and with spaces, hyphens and underscores treated
-- alike, because all three spellings of each are in the column.

update public.client_profiles
   set permission_level = 'admin'
 where lower(regexp_replace(coalesce(permission_level, ''), '[\s-]+', '_', 'g'))
       in ('full_access', 'fullaccess', 'full', 'owner', 'administrator');

update public.client_profiles
   set permission_level = 'billing'
 where lower(regexp_replace(coalesce(permission_level, ''), '[\s-]+', '_', 'g'))
       in ('billing_only', 'billingonly', 'finance');

update public.client_profiles
   set permission_level = 'viewer'
 where lower(regexp_replace(coalesce(permission_level, ''), '[\s-]+', '_', 'g'))
       in ('view_only', 'viewonly', 'read_only', 'readonly');

-- A row written before the column existed belongs to somebody who signed
-- their own company up, which is the one case where an empty value means
-- full access rather than none. resolveClientRoleOrDefault agrees, and the
-- two have to, or a person's access would change depending on which of them
-- answered.
update public.client_profiles
   set permission_level = 'admin'
 where permission_level is null or btrim(permission_level) = '';

-- Anything that survived both passes is a value nobody recognises. It is left
-- alone on purpose: the application floors an unreadable role at viewer, and
-- a row rewritten here would hide the fact that it was ever wrong. This query
-- lists them.
select id, user_id, organization_id, permission_level
  from public.client_profiles
 where permission_level not in ('admin', 'hiring_manager', 'billing', 'viewer');

alter table public.client_profiles
  drop constraint if exists client_profiles_permission_level_check;

alter table public.client_profiles
  add constraint client_profiles_permission_level_check
  check (permission_level in ('admin', 'hiring_manager', 'billing', 'viewer'))
  not valid;

-- `not valid` so an unrecognised row left by the pass above does not stop the
-- migration. Every new write is checked. Validate it once the select above
-- comes back empty:
--
--   alter table public.client_profiles validate constraint client_profiles_permission_level_check;


-- ── 3. A primary contact for every company ─────────────────────────────────
--
-- Falls back to whoever created the organisation, then to its oldest member.
-- A company with no primary contact has nobody who can hand it over or
-- administer its team, which reads as a broken account rather than a
-- decision.

update public.organizations o
   set primary_contact_user_id = o.created_by
 where o.primary_contact_user_id is null
   and o.created_by is not null
   and exists (
     select 1 from public.client_profiles cp
      where cp.user_id = o.created_by and cp.organization_id = o.id
   );

update public.organizations o
   set primary_contact_user_id = (
     select cp.user_id
       from public.client_profiles cp
      where cp.organization_id = o.id
        and cp.user_id is not null
        and cp.removed_at is null
      order by cp.joined_at nulls last, cp.id
      limit 1
   )
 where o.primary_contact_user_id is null;

-- The primary contact administers the account, so they hold the role that
-- can. A company whose owner was stored as View Only could not invite anyone.
update public.client_profiles cp
   set permission_level = 'admin'
  from public.organizations o
 where o.primary_contact_user_id = cp.user_id
   and cp.organization_id = o.id
   and cp.permission_level is distinct from 'admin';

-- Companies still without one, for a human to look at. Each is an
-- organisation with no client_profiles row at all.
select id, name, created_by, created_at
  from public.organizations
 where primary_contact_user_id is null;

-- multi_user_enabled is left in place and no longer read by anything. It
-- defaulted to false, nothing ever set it to true, and the entire invite
-- section of the client portal was hidden behind it — so in practice no
-- company could invite a colleague. Dropping the column is a separate change
-- once nothing references it.
comment on column public.organizations.multi_user_enabled is
  'Unused since 2026-12-16. Every company can invite colleagues; the ability is governed by the inviter role, not by this flag.';


-- ── 4. Invitations ─────────────────────────────────────────────────────────

create table if not exists public.team_invitations (
  id                   varchar(255) primary key default (gen_random_uuid())::text,
  organization_id      varchar(255) not null,
  email                text         not null,
  role                 text         not null,
  name                 text,
  job_title            text,
  -- pending, accepted or revoked. Expiry is not a status: it is read from
  -- expires_at at the moment of asking, so a lapsed invitation cannot sit
  -- here reading as pending because a nightly job stopped running.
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

  constraint team_invitations_status_check
    check (status in ('pending', 'accepted', 'revoked')),
  constraint team_invitations_role_check
    check (role in ('admin', 'hiring_manager', 'billing', 'viewer'))
);

comment on table public.team_invitations is
  'Invitations into a client company workspace. The signed token in the link carries the same facts; this row is what makes an invitation visible, repeatable and revocable. Rules in packages/auth/teamInvitations.ts.';

do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
     where constraint_name = 'team_invitations_organization_id_fkey'
       and table_name = 'team_invitations'
  ) then
    alter table public.team_invitations
      add constraint team_invitations_organization_id_fkey
      foreign key (organization_id) references public.organizations(id) on delete cascade;
  end if;
end $$;

-- One live invitation per address per company. A second one would mean two
-- working links at possibly different access levels, and whichever was
-- clicked would decide what the person could do.
create unique index if not exists team_invitations_one_live_per_email
  on public.team_invitations (organization_id, lower(email))
  where status = 'pending';

create index if not exists team_invitations_organization_idx
  on public.team_invitations (organization_id, status);

create index if not exists team_invitations_email_idx
  on public.team_invitations (lower(email))
  where status = 'pending';

create or replace function public.team_invitations_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists team_invitations_touch on public.team_invitations;
create trigger team_invitations_touch
  before update on public.team_invitations
  for each row execute function public.team_invitations_touch();


-- ── 5. Grants ──────────────────────────────────────────────────────────────
--
-- The server reads and writes this table with the service role. The browser
-- gets nothing at all, not even select: an invitation row names a colleague's
-- address and the access level they were offered, and the pending list is
-- served by /api/company/team, which checks that the caller manages the team
-- first.
--
-- 2026-12-02b set a default privilege that grants select on every new table
-- in this schema to anon and authenticated, so this table would otherwise be
-- world-readable by anyone signed in. Revoked explicitly.

alter table public.team_invitations enable row level security;

revoke all on public.team_invitations from anon, authenticated;

grant all on public.team_invitations to postgres, service_role;

-- RLS on with no policy denies anon and authenticated whatever the grants
-- say, which is the belt to that braces.


-- ── 6. After ───────────────────────────────────────────────────────────────

-- Every member of every company, with the role the server will now enforce.
select o.name                as company,
       u.email,
       cp.permission_level   as role,
       (o.primary_contact_user_id = cp.user_id) as is_primary_contact,
       cp.removed_at
  from public.client_profiles cp
  join public.organizations o on o.id = cp.organization_id
  left join public.users u on u.id = cp.user_id
 order by o.name, is_primary_contact desc, u.email;

-- The browser holds no privilege on the new table.
select grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name = 'team_invitations'
   and grantee in ('anon', 'authenticated');
