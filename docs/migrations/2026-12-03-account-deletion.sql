-- 2026-12-03: deleting an account deletes everything about that person
--
-- Run in the Supabase SQL editor of the Kongila project. Safe to run more
-- than once. Adds public.delete_account(user_id), which the admin panel's
-- Delete account action calls with the service role. Nobody else can run it.
--
-- What it removes, by kind of account:
--
-- Candidate: their user row, talent profile, documents and signatures,
--   vetting, assessments, matches, interviews, offers, contracts (with both
--   parties' contract documents and signatures), assignments, invoices raised
--   on those contracts (with lines, instalments and payments), payouts,
--   messages, conversations, support tickets, notifications.
--
-- Client: if they are the only member of their company, the whole company
--   goes: requests, matches, interviews, offers, contracts, invoices,
--   payments, billing terms and the company record. If the company has other
--   members, the company's records are handed to the primary contact (or
--   another member) and only this person's own data is removed.
--
-- Operator: their user row, roles, notifications, sent messages. Records
--   they managed stay, with them taken off (account manager, supervisor,
--   created by and so on become empty).
--
-- Audit log entries are kept, as a record that something happened, with
-- the person's email replaced by "[deleted user]".
--
-- Platform set-up tables (roles, permissions, settings, skills, assessment
-- bank, fee rules, templates) are never deleted from; references in them to
-- the person are emptied.
--
-- Everything happens in one transaction: it all goes or none of it does.
-- The function returns the storage file links it found, so the app can
-- delete the files themselves, and counts of what it removed.

-- ── Helpers ─────────────────────────────────────────────────────────────────

create or replace function public.kz_is_setup_table(p_table text)
returns boolean language sql immutable as $$
  select p_table = any (array[
    'roles', 'role_permissions', 'permissions', 'platform_settings', 'settings',
    'skills', 'assessment_categories', 'assessments', 'assessment_questions',
    'fee_config', 'fee_rules', 'fee_audit_log', 'contract_templates',
    'auth_email_otp_ip_limits'
  ]);
$$;

create or replace function public.kz_has_col(p_table text, p_col text)
returns boolean language sql stable as $$
  select exists (
    select 1 from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.table_name = p_table
      and c.column_name = p_col and t.table_type = 'BASE TABLE');
$$;

-- Values of one column, from rows whose other column is in a list.
create or replace function public.kz_ids(p_table text, p_select text, p_where text, p_ids text[])
returns text[] language plpgsql stable as $$
declare r text[];
begin
  if p_ids is null or cardinality(p_ids) = 0
     or not public.kz_has_col(p_table, p_select) or not public.kz_has_col(p_table, p_where) then
    return '{}';
  end if;
  execute format(
    'select coalesce(array_agg(distinct %I::text) filter (where %I is not null), ''{}'') from public.%I where %I::text = any($1)',
    p_select, p_select, p_table, p_where) into r using p_ids;
  return r;
end $$;

-- Delete rows, in every table but the set-up ones, whose column is in a list.
create or replace function public.kz_delete_by(p_col text, p_ids text[], p_except text[] default '{}')
returns integer language plpgsql as $$
declare t record; n integer; total integer := 0;
begin
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = p_col and tb.table_type = 'BASE TABLE'
  loop
    continue when public.kz_is_setup_table(t.table_name) or t.table_name = any(p_except);
    execute format('delete from public.%I where %I::text = any($1)', t.table_name, p_col) using p_ids;
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  return total;
end $$;

-- Empty a column wherever it names one of these ids. Where the column cannot
-- be empty, it is left as it is.
create or replace function public.kz_null_by(p_col text, p_ids text[])
returns integer language plpgsql as $$
declare t record; n integer; total integer := 0;
begin
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  for t in
    select c.table_name, c.is_nullable from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = p_col and tb.table_type = 'BASE TABLE'
  loop
    continue when t.is_nullable <> 'YES';
    execute format('update public.%I set %I = null where %I::text = any($1)', t.table_name, p_col, p_col) using p_ids;
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  return total;
end $$;

-- Hand a column's references from one id to another, in every table.
create or replace function public.kz_reassign(p_col text, p_from text, p_to text)
returns integer language plpgsql as $$
declare t record; n integer; total integer := 0;
begin
  for t in
    select c.table_name, c.udt_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = p_col and tb.table_type = 'BASE TABLE'
  loop
    execute format('update public.%I set %I = $1::%s where %I::text = $2',
      t.table_name, p_col, t.udt_name, p_col) using p_to, p_from;
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  return total;
end $$;

-- File links in a column, for rows whose other column is in a list.
create or replace function public.kz_files(p_table text, p_file_col text, p_where text, p_ids text[])
returns text[] language plpgsql stable as $$
begin
  return public.kz_ids(p_table, p_file_col, p_where, p_ids);
end $$;

-- ── The deletion ────────────────────────────────────────────────────────────

create or replace function public.delete_account(p_user_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user record;
  v_kind text;
  v_ids text[];          -- the auth user id and any talent profile ids
  v_org text;
  v_others text[];
  v_heir text;
  v_requests text[] := '{}';
  v_offers text[] := '{}';
  v_contracts text[] := '{}';
  v_invoices text[] := '{}';
  v_assignments text[] := '{}';
  v_documents text[] := '{}';
  v_tickets text[] := '{}';
  v_convs text[] := '{}';
  v_files text[] := '{}';
  v_part_type text;
  v_removed integer := 0;
  v_company_removed boolean := false;
  col text;
begin
  select id::text as id, email, role into v_user from public.users where id::text = p_user_id;
  if not found then
    raise exception 'No account with id %', p_user_id using errcode = 'P0002';
  end if;

  v_kind := case
    when lower(coalesce(v_user.role, '')) in ('client') then 'client'
    when lower(coalesce(v_user.role, '')) in ('talent') then 'talent'
    else 'operator' end;

  if v_kind = 'operator' and lower(coalesce(v_user.role, '')) in ('super_admin', 'super admin')
     and (select count(*) from public.users where lower(role) in ('super_admin', 'super admin')) <= 1 then
    raise exception 'This is the only super admin. Promote someone else first.' using errcode = 'P0001';
  end if;

  v_ids := array[v_user.id] || public.kz_ids('talent_profiles', 'id', 'user_id', array[v_user.id]);

  -- ── What goes with this person ──────────────────────────────────────────
  if v_kind = 'talent' then
    v_offers := public.kz_ids('offers', 'id', 'talent_id', v_ids);
    v_contracts := public.kz_ids('contracts', 'id', 'talent_id', v_ids)
                || public.kz_ids('contracts', 'id', 'offer_id', v_offers);

  elsif v_kind = 'client' then
    select organization_id::text into v_org from public.client_profiles
      where user_id::text = v_user.id limit 1;
    if v_org is not null then
      v_others := public.kz_ids('client_profiles', 'user_id', 'organization_id', array[v_org]);
      v_others := array_remove(v_others, v_user.id);
    else
      v_others := '{}';
    end if;

    if cardinality(v_others) > 0 then
      -- The company stays. Its records move to someone still there.
      select primary_contact_user_id::text into v_heir from public.organizations where id::text = v_org;
      if v_heir is null or v_heir = v_user.id or not (v_heir = any(v_others)) then
        v_heir := v_others[1];
      end if;
      v_removed := v_removed + public.kz_reassign('client_id', v_user.id, v_heir);
      v_removed := v_removed + public.kz_reassign('primary_contact_user_id', v_user.id, v_heir);
      v_removed := v_removed + public.kz_reassign('created_by', v_user.id, v_heir);
    else
      -- The only member: the company goes too.
      v_company_removed := true;
      v_requests := public.kz_ids('talent_requests', 'id', 'client_id', array[v_user.id]);
      -- Older rows were matched by the id inside the request's payload.
      if public.kz_has_col('talent_requests', 'payload') then
        execute 'select coalesce(array_agg(distinct payload::jsonb->>''id'') filter (where payload::jsonb->>''id'' is not null), ''{}'') from public.talent_requests where client_id::text = $1'
          into v_requests using v_user.id;
        v_requests := v_requests || public.kz_ids('talent_requests', 'id', 'client_id', array[v_user.id]);
      end if;
      v_offers := public.kz_ids('offers', 'id', 'client_id', array[v_user.id])
               || public.kz_ids('offers', 'id', 'request_id', v_requests);
      v_contracts := public.kz_ids('contracts', 'id', 'client_id', array[v_user.id])
                  || public.kz_ids('contracts', 'id', 'offer_id', v_offers);
      v_invoices := public.kz_ids('invoices', 'id', 'client_id', array[v_user.id]);
    end if;
  end if;

  v_contracts := array(select distinct x from unnest(v_contracts) x);
  v_offers := array(select distinct x from unnest(v_offers) x);
  v_requests := array(select distinct x from unnest(v_requests) x);
  v_invoices := v_invoices || public.kz_ids('invoices', 'id', 'contract_id', v_contracts);
  v_invoices := array(select distinct x from unnest(v_invoices) x);
  v_assignments := public.kz_ids('assignments', 'id', 'contract_id', v_contracts);
  v_documents := public.kz_ids('documents', 'id', 'user_id', v_ids);
  v_tickets := public.kz_ids('support_tickets', 'id', 'talent_id', v_ids)
            || public.kz_ids('support_tickets', 'id', 'user_id', v_ids);
  if v_kind = 'client' and v_company_removed then
    v_tickets := v_tickets || public.kz_ids('support_tickets', 'id', 'client_id', array[v_user.id]);
  end if;

  -- ── Files to remove from storage (returned to the caller) ────────────────
  v_files := v_files
    || public.kz_files('documents', 'file_url', 'user_id', v_ids)
    || public.kz_files('contract_documents', 'issued_file_url', 'contract_id', v_contracts)
    || public.kz_files('contract_documents', 'signed_file_url', 'contract_id', v_contracts)
    || public.kz_files('messages', 'attachment_url', 'sender_id', v_ids);
  if public.kz_has_col('talent_profiles', 'avatar_url') then
    v_files := v_files || public.kz_ids('talent_profiles', 'avatar_url', 'user_id', array[v_user.id]);
  end if;
  if public.kz_has_col('talent_profiles', 'cv_url') then
    v_files := v_files || public.kz_ids('talent_profiles', 'cv_url', 'user_id', array[v_user.id]);
  end if;

  -- ── Delete, children before parents ──────────────────────────────────────
  v_removed := v_removed + public.kz_delete_by('invoice_id', v_invoices);
  if cardinality(v_invoices) > 0 then
    delete from public.invoices where id::text = any(v_invoices);
  end if;

  v_removed := v_removed + public.kz_delete_by('assignment_id', v_assignments);
  v_removed := v_removed + public.kz_delete_by('contract_id', v_contracts);
  if cardinality(v_contracts) > 0 then
    delete from public.contracts where id::text = any(v_contracts);
  end if;

  v_removed := v_removed + public.kz_delete_by('offer_id', v_offers);
  if cardinality(v_offers) > 0 then
    delete from public.offers where id::text = any(v_offers);
  end if;

  if v_company_removed then
    v_removed := v_removed + public.kz_delete_by('request_id', v_requests);
    delete from public.talent_requests where id::text = any(v_requests) or client_id::text = v_user.id;
  end if;

  v_removed := v_removed + public.kz_delete_by('document_id', v_documents);
  if cardinality(v_documents) > 0 then
    delete from public.documents where id::text = any(v_documents);
  end if;

  v_removed := v_removed + public.kz_delete_by('ticket_id', v_tickets);
  if cardinality(v_tickets) > 0 then
    delete from public.support_tickets where id::text = any(v_tickets);
  end if;

  -- Conversations: a client's or candidate's threads go with them. An
  -- operator is only taken out of the threads they were in.
  if public.kz_has_col('conversations', 'participant_ids') then
    select udt_name into v_part_type from information_schema.columns
      where table_schema = 'public' and table_name = 'conversations' and column_name = 'participant_ids';
    if v_kind <> 'operator' then
      if v_part_type = 'jsonb' then
        select coalesce(array_agg(id::text), '{}') into v_convs from public.conversations
          where participant_ids ?| array[v_user.id];
      else
        execute 'select coalesce(array_agg(id::text), ''{}'') from public.conversations where participant_ids::text[] && $1'
          into v_convs using array[v_user.id];
      end if;
      v_removed := v_removed + public.kz_delete_by('conversation_id', v_convs);
      delete from public.conversations where id::text = any(v_convs);
    elsif v_part_type <> 'jsonb' then
      execute 'update public.conversations set participant_ids = array_remove(participant_ids::text[], $1) where participant_ids::text[] && array[$1]'
        using v_user.id;
    end if;
  end if;

  -- Rows that are this person's own.
  foreach col in array array['sender_id', 'recipient_id', 'candidate_id', 'talent_id', 'user_id'] loop
    v_removed := v_removed + public.kz_delete_by(col, v_ids);
  end loop;
  if v_company_removed then
    v_removed := v_removed + public.kz_delete_by('client_id', array[v_user.id]);
    v_removed := v_removed + public.kz_delete_by('organization_id', array[v_org]);
    delete from public.organizations where id::text = v_org;
  end if;

  -- Where they are only mentioned, the mention is emptied.
  foreach col in array array[
    'created_by', 'updated_by', 'approved_by', 'decided_by', 'reviewed_by', 'marked_by',
    'assigned_to', 'invited_by', 'account_manager_id', 'assigned_account_manager_id',
    'talent_manager_id', 'kongila_supervisor_id', 'kongila_lead_id', 'supervisor_id',
    'primary_contact_user_id', 'owner_id', 'uploaded_by'
  ] loop
    v_removed := v_removed + public.kz_null_by(col, v_ids);
  end loop;

  -- The audit log keeps that things happened, not who this person was.
  if public.kz_has_col('audit_logs', 'actor') then
    update public.audit_logs
      set actor = 'Deleted user',
          details = replace(replace(coalesce(details, ''), coalesce(v_user.email, '#none#'), '[deleted user]'),
                            lower(coalesce(v_user.email, '#none#')), '[deleted user]')
      where actor_user_id::text = v_user.id
         or actor = v_user.email
         or (v_user.email is not null and details ilike '%' || v_user.email || '%')
         or entity_id::text = any(v_ids);
  end if;

  delete from public.talent_profiles where id::text = any(v_ids) or user_id::text = v_user.id;
  delete from public.client_profiles where user_id::text = v_user.id;
  delete from public.users where id::text = v_user.id;

  return jsonb_build_object(
    'userId', v_user.id,
    'kind', v_kind,
    'companyRemoved', v_company_removed,
    'companyHandedTo', v_heir,
    'contracts', cardinality(v_contracts),
    'invoices', cardinality(v_invoices),
    'rowsRemoved', v_removed,
    'files', to_jsonb(array(select distinct f from unnest(v_files) f where f is not null and f <> ''))
  );
end $$;

-- Only the server, with the service role, may call any of this.
revoke all on function public.delete_account(text) from public, anon, authenticated;
revoke all on function public.kz_is_setup_table(text) from public, anon, authenticated;
revoke all on function public.kz_has_col(text, text) from public, anon, authenticated;
revoke all on function public.kz_ids(text, text, text, text[]) from public, anon, authenticated;
revoke all on function public.kz_delete_by(text, text[], text[]) from public, anon, authenticated;
revoke all on function public.kz_null_by(text, text[]) from public, anon, authenticated;
revoke all on function public.kz_reassign(text, text, text) from public, anon, authenticated;
revoke all on function public.kz_files(text, text, text, text[]) from public, anon, authenticated;
