-- ───────────────────────────────────────────────────────────────────────────
-- Let an account be deleted without letting the audit log be rewritten
--
-- Run in the Supabase SQL editor, staging first. Safe to run more than once.
--
-- Deleting any account fails with:
--
--   Nothing was deleted: audit_logs is append only: UPDATE is not permitted
--
-- Two changes made a day apart contradict each other. The account deletion
-- function (2026-12-03) scrubs a deleted person's name and email out of
-- audit_logs, because an audit trail that still names somebody is not much
-- of a deletion. The append-only triggers refuse every UPDATE on that table
-- outright. The scrub is inside the same transaction as everything else, so
-- it takes the whole deletion down with it and nothing is removed at all —
-- for any account, not only the ones this was noticed on.
--
-- Both intentions are right. What was wrong is treating "nobody may rewrite
-- what happened" and "nobody may remove a name" as the same rule.
--
-- After this, an UPDATE on audit_logs is allowed only when the sole columns
-- it changes are `actor` and `details`, and only when `actor` is being set
-- to the redaction marker. Every other UPDATE, and every DELETE, is refused
-- exactly as before. So a row cannot be removed, the action it records
-- cannot be altered, what it points at cannot be moved, and its timestamp
-- cannot be touched — a name can come off it, and nothing else.
--
-- No flag and no change to delete_account: a rule that is true of the
-- statement itself cannot be switched off by the caller, and there is
-- nothing to remember to set.
--
-- Worth knowing: the browser has no write access to this table at all.
-- 2026-12-02b revoked insert, update and delete from anon and authenticated,
-- so the only thing that can reach it is server code holding the service
-- role.
-- ───────────────────────────────────────────────────────────────────────────

create or replace function public.audit_logs_are_append_only()
returns trigger
language plpgsql
as $function$
declare
  changed text[];
begin
  -- A row that exists stays. There is no case for removing one.
  if tg_op = 'DELETE' then
    raise exception 'audit_logs is append only: DELETE is not permitted';
  end if;

  if tg_op = 'UPDATE' then
    -- Which columns this statement actually changes. Read from the rows
    -- rather than named one by one, so a column added to the table later is
    -- refused by default instead of slipping through unnoticed.
    select coalesce(array_agg(n.key), '{}')
      into changed
      from jsonb_each(to_jsonb(new)) n
     where n.value is distinct from (to_jsonb(old) -> n.key);

    if changed = '{}' then
      return new;  -- nothing is being changed
    end if;

    -- Only the two redaction columns, and only in the one direction.
    if changed <@ array['actor', 'details']
       and new.actor = 'Deleted user'
    then
      return new;
    end if;

    raise exception
      'audit_logs is append only: only actor and details may be redacted (tried to change %)',
      array_to_string(changed, ', ');
  end if;

  raise exception 'audit_logs is append only: % is not permitted', tg_op;
end;
$function$;

comment on function public.audit_logs_are_append_only() is
  'Append-only guard for audit_logs. Refuses DELETE and refuses any UPDATE except the name redaction performed by public.delete_account.';


-- ── The triggers themselves are unchanged ──────────────────────────────────
--
-- audit_logs_no_delete and audit_logs_no_update both call the function
-- above, so replacing it is the whole change. Recreated here only so this
-- migration still works on a database where they were never created.

do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.audit_logs'::regclass and tgname = 'audit_logs_no_delete'
  ) then
    create trigger audit_logs_no_delete
      before delete on public.audit_logs
      for each row execute function public.audit_logs_are_append_only();
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.audit_logs'::regclass and tgname = 'audit_logs_no_update'
  ) then
    create trigger audit_logs_no_update
      before update on public.audit_logs
      for each row execute function public.audit_logs_are_append_only();
  end if;
end $$;


-- ── Check it, without leaving anything behind ──────────────────────────────
--
-- Rolled back either way, so this proves the rules on the real table and
-- changes nothing.

do $$
declare
  v_id text;
  v_blocked boolean;
begin
  insert into public.audit_logs (actor, action, details)
  values ('Check', 'Append Only Check', 'inserted by 2026-12-19 migration')
  returning id into v_id;

  -- A redaction must be allowed.
  update public.audit_logs
     set actor = 'Deleted user', details = '[deleted user]'
   where id = v_id;
  raise notice 'redaction allowed: yes';

  -- Changing what happened must not be.
  begin
    v_blocked := false;
    update public.audit_logs set action = 'Something Else' where id = v_id;
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'the guard let an action be rewritten; do not deploy this';
  end if;
  raise notice 'rewriting an action: refused';

  -- Removing a row must not be.
  begin
    v_blocked := false;
    delete from public.audit_logs where id = v_id;
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'the guard let a row be deleted; do not deploy this';
  end if;
  raise notice 'deleting a row: refused';

  raise exception 'check passed, rolling back';
exception
  when others then
    if sqlerrm = 'check passed, rolling back' then
      raise notice 'All three checks passed. Nothing was left behind.';
    else
      raise;
    end if;
end $$;
